'use strict';
const {readList}=require('./command-control');
const {stereo48}=require('./audio-trial');
const {client}=require('./dsp-client');
const CALL=/^(?:HFPSource|TelRing|(?:Manual)?ECall|ServiceCall|eSimCall|CarPlayMediaTelephony|AndroidAutoTelephony|TencentTelephony|Voip|Telephone|Phone|CarPlaySpeech|AndroidAutoVoice)/i;
const active=c=>c.connectionState===2||c.connectionState==='CS_CONNECTED';
function callActive(sources,routes){
 return routes.some(c=>c.connectionState!=='CS_DISCONNECTED'&&sources.some(x=>x.sourceID===c.sourceID&&CALL.test(x.name)));
}
const mono=()=>{const t=process.hrtime();return t[0]*1000+Math.floor(t[1]/1e6);};
function history(s){
 if(!s.dspMix)s.dspMix={schema:1,sessions:0,dsp:0,overlay:0,skipped:0,switches:0,history:[]};
 return s.dspMix;
}
// The filter publishes a snapshot about once a second. A connected phone and
// an old "mixing" flag are insufficient evidence of ongoing PCM playback.
class Activity {
 constructor(options){
  this.io=options.dspClient||client();this.now=options.now||mono;
  this.progress=-Infinity;
 }
 async status(own){
  const r=await this.io.status(),cp=r&&r.carplay,f=cp&&cp.filter,m=r&&r.mix;
  if(!cp||!cp.enabled||!cp.active||cp.busy||!f||!m||f.negotiated!==1||f.rate!==48000||
     ![0,1,2].includes(f.mix_state)||!Number.isFinite(f.mix_frames))throw Error('filter-unavailable');
  if(own?(!m.active||m.source!=='SpeedCAM'):m.active!==false)throw Error('mix-busy');
  const count=f.processed_frames+f.bypassed_frames,now=this.now();
  if(!Number.isSafeInteger(count))throw Error('filter-counters');
  if(!this.last||this.last.pid!==cp.pid||count<this.last.count||now-this.last.at>1600)this.progress=-Infinity;
  else if(count>this.last.count)this.progress=now;
  this.last={pid:cp.pid,count,at:now};
  return {moving:now-this.progress<1350,frames:f.mix_frames,state:f.mix_state,underruns:f.mix_underruns};
 }
 // Short read-only observation before predicted warnings. Never claim a writer on prediction.
 observe(){
  this.until=this.now()+30000;
  if(this.timer||this.busy)return;
  const poll=()=>{
   if(this.now()>=this.until||this.busy){this.stop();return;}
   if(this.reading)return;
   this.reading=true;
   this.status(false).catch(()=>{this.progress=-Infinity;}).then(()=>{this.reading=false;});
  };
  this.timer=setInterval(poll,500);this.timer.unref();poll();
 }
 stop(){clearInterval(this.timer);this.timer=null;}
}
class Hybrid {
 constructor(out){
  this.out=out;this.s=out.s;this.a=out.activity;this.now=this.a.now;
  this.totals=history(this.s);
  this.row={id:++this.totals.sessions,at:new Date().toISOString(),route:'checking',frames48:0,confirmedMix:false};
  const rows=this.totals.history;rows.push(this.row);if(rows.length>100)rows.shift();
  this.nextCheck=0;this.nextStatus=0;
 }
 async init(){
  this.a.stop();this.a.busy=true;
  try{
   await this.s.init();
   if(this.s.inventoryError)throw Error('inventory');
   const [sources,sinks]=await Promise.all(['listOfMainSources','listOfMainSinks'].map(k=>readList(this.s.cc,k,450)));
   const ids=name=>sources.filter(x=>String(x.name).toLowerCase()===name.toLowerCase()).map(x=>x.sourceID);
   this.calls=sources.filter(x=>CALL.test(x.name));
   const music=ids('CarPlayMedia'),overlay=ids('OAPGenericOverlay'),front=sinks.filter(x=>x.name==='MediaSink_Front');
   if(front.length!==1||overlay.length!==1||overlay[0]!==1048)throw Error('overlay-1048-unavailable');
   this.profile={sourceID:1048,sinkID:front[0].sinkID};
   this.carplay=music.length===1?music[0]:null;
   await this.routes();this.row.carPlayBefore=this.music;
  }catch(e){this.block='inventory-unavailable';this.row.error=e.message.slice(0,100);}
 }
 async routes(){
  try{
   const list=await readList(this.s.cc,'listOfMainConnections',300);
   if(callActive(this.calls,list))this.block='call';
   this.music=list.some(c=>active(c)&&c.sourceID===this.carplay&&c.sinkID===this.profile.sinkID);
   if(this.stream&&!this.music)this.drop='carplay-inactive';
  }catch(e){this.block='route-unknown';}
  this.nextCheck=this.now()+100;
 }
 watch(){
  if(!this.check&&this.now()>=this.nextCheck)this.check=this.routes().then(()=>{this.check=null;});
  if(!this.stream||this.statusCheck||this.now()<this.nextStatus)return;
  this.nextStatus=this.now()+300;
  this.statusCheck=this.a.status(true).then(st=>{
   if(!this.stream)return;
   if(!st.moving)this.drop='music-stalled';
   if(st.frames>this.lastFrames){
    this.lastFrames=st.frames;this.progress=this.now();this.row.confirmedMix=true;
   }
   this.row.underruns=st.underruns;
   if(this.now()-this.progress>1500)this.drop='mix-stalled';
  }).catch(e=>{if(this.stream)this.drop=e.message;}).then(()=>{this.statusCheck=null;});
 }
 stopStream(){
  if(this.stream)this.stream.close();
  this.stream=null;
 }
 async start(){
  if(!this.music){this.drop='carplay-inactive';this.a.progress=-Infinity;return;}
  try{
   let st=await this.a.status(false);
   // The first handshake creates the ring. Do not send a warning into an unmapped ring.
   if(!st.state){
    const primer=await this.a.io.open();primer.close();
    if(!this.out.o.acceleratePreview)throw Error('ring-starting');
   }
   if(this.out.o.acceleratePreview){
    for(let i=0;i<8&&(!st.moving||!st.state);i++){
     await this.out.sleep(200);await this.routes();
     if(this.block||!this.out.pending()||this.out.closed)return;
     if(!this.music)throw Error('carplay-inactive');
     st=await this.a.status(false);
    }
   }
   if(!st.state||!st.moving)throw Error('music-unconfirmed');
   this.stream=await this.a.io.open();
   await this.routes();
   if(this.block||this.drop||this.out.closed||!this.out.pending())return;
   this.row.route='dsp';this.totals.dsp++;
   this.lastFrames=st.frames;this.progress=this.now();
   this.nextStatus=this.progress+300;
   this.row.startMs=this.now()-this.begin;
   await this.play();
  }catch(e){this.drop=e.message.slice(0,100);}
  finally{this.stopStream();}
 }
 async play(){
  const o=this.out,m=o.voice,convert=stereo48();
  let next=this.now(),idle=0;
  // Clear the 128 ms read-behind window from the previous writer.
  const silence=Buffer.alloc(3072*4);
  await this.stream.write(silence);await this.stream.write(silence);
  this.s.lastError=null;this.s.ready=true;
  while(!o.closed){
   this.watch();
   if(this.block||this.drop)return;
   if(this.stream.lost)throw Error('mix-disconnected');
   if(o.pending())idle=0;
   else if(m.interrupted){this.row.interrupted=true;break;}
   else if(++idle>12)break;
   if(o.demo)o.demo.update(m);
   const pcm=m.render(480);
   await this.stream.write(convert(pcm));
   this.row.frames48+=960;
   for(const j of m.completed.splice(0)){j.ackAt=this.now()+200;o.completions.push(j);}
   o.completions=o.completions.filter(j=>{
    if(j.permit&&j.permit.cancelled&&j.permit.cancelled()){j.resolve({ok:false,skipped:true});return false;}
    if(this.now()<j.ackAt)return true;
    j.resolve({ok:true,message:'DSP stream submitted'});return false;
   });
   next+=20;
   if(next<this.now()-60){this.row.late=(this.row.late||0)+1;next=this.now();}
   await o.sleep(Math.max(0,next-this.now()));
  }
 }
 finishJobs(result){
  const o=this.out,m=o.voice;
  for(const j of o.completions.splice(0).concat(m.completed.splice(0)))j.resolve(result);
 }
 skip(){
  const o=this.out,m=o.voice,why=this.block;
  const result={ok:false,skipped:true,reason:why};
  this.row.skipped=why;this.totals.skipped++;
  if(this.row.route==='checking')this.row.route='none';
  if(why==='call')this.a.progress=-Infinity;
  this.finishJobs(result);
  if(m.speech)m.speech.resolve(result);
  for(const j of m.jobs.splice(0))j.resolve(result);
  m.speech=null;m.beep=null;m.tails=[];o.demo=null;
 }
 async run(){
  const o=this.out;this.begin=this.now();
  o.voice.interrupted=false;
  this.s.pulseDiagnostics={backend:'pulse-dsp',at:this.row.at,accepted:false,hardwareAudibilityConfirmed:false};
  try{
   await this.init();
   if(!this.block&&o.pending()&&!o.closed)await this.start();
   if(this.check)await this.check;
   if(this.statusCheck)await this.statusCheck;
   if(this.block){this.skip();return;}
   if(this.row.route==='dsp')this.s.pulseDiagnostics.mixSignal=o.voice.signalStats();
   if(o.closed||!this.drop){
    this.finishJobs(o.closed?{ok:false,skipped:true}:{ok:true});
    this.s.pulseDiagnostics.accepted=!o.closed&&!this.row.interrupted&&this.row.frames48>0;return;
   }
   this.row.fallback=this.drop;
   // Continue unconsumed samples only. Never replay a voice from its start.
   this.finishJobs({ok:false,skipped:true,reason:'dsp-ended'});
   if(o.closed||!o.pending())return;
   await this.routes();if(this.block){this.skip();return;}
   if(this.row.frames48){this.totals.switches++;this.row.switchedAtMs=this.now()-this.begin;}
   this.row.route='overlay';this.totals.overlay++;
   await o.runOverlay(this);
   this.row.overlayReleased=!o.route.uncertain&&!o.route.busy;
   // Observe only. The driver may have deliberately paused or changed sources.
   if(this.check)await this.check;
   await this.routes();
   this.row.carPlayAfter=this.block==='route-unknown'?null:this.music;
  }catch(e){this.row.error=e.message.slice(0,100);throw e;}
  finally{
   this.a.busy=false;this.stopStream();
   this.row.durationMs=this.now()-this.begin;
   this.s.pulseDiagnostics.backend='pulse-dsp';
   this.s.pulseDiagnostics.hybrid=Object.assign({},this.row);
   if(!o.closed&&!o.o.acceleratePreview&&this.music&&!this.block)this.a.observe();
  }
 }
}
module.exports={Hybrid,Activity,callActive};
