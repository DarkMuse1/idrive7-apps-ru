'use strict';
const fs=require('fs'),path=require('path');
const {PcmMixer,RATE}=require('./pcm-mixer');
const {PulseRuntime}=require('./pulse-runtime');
const {OverlayOutput}=require('./overlay-output');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Independent pacat clients can drift. Reserve the worst-case voice peak even
// between words, so a late beep cannot clip a different frame of speech.
const VOICE_GAIN=.80,BEEP_GAIN=.45;
const VOICE_MAX=Math.round(.96*32767*VOICE_GAIN);
const BEEP_MAX=Math.floor(.96*32767)-VOICE_MAX;
class PulseOutput {
 constructor(service,options){
  this.s=service;this.o=options||{};this.root=this.o.root||'/var/opt/bmwcaminfo-voice/current';this.read=this.o.read||(n=>fs.readFileSync(path.join(this.root,'pcm',n)));
  this.now=this.o.now||Date.now;this.sleep=this.o.sleep||sleep;this.route=this.o.pulseRoute||new OverlayOutput(service,this.o);
  if(this.o.hybrid)this.activity=new (require('./hybrid-output').Activity)(this.o);
  this.pro=!!this.o.pro;this.clean=this.pro||!!this.o.clean;
  if(this.pro){
   this.o=Object.assign({},this.o,{clean:true});
   this.warmStats={state:'idle',idleMs:30000,predictions:0,starts:0,hits:0,reuses:0,expired:0,fallbacks:0};
  }
  const getPulse=()=>require('./beeper-sounds').pulse(service,this.read);
  const mixOptions={now:this.now,diagnostics:true,clean:this.clean,pro:this.pro,getPulse,getMix:()=>require('./mixer-settings').get(service,this.o)};
  this.beep=new PcmMixer(getPulse(),mixOptions);
  this.voice=this.clean?this.beep:new PcmMixer(Buffer.alloc(2),mixOptions);
  this.running=null;this.closed=false;this.retryAt=0;this.cache={};this.duck=1;this.completions=[];
  this.resetLevels();
 }
 resetLevels(){
  this.beepLimiter=1;
  this.levels=this.pro?{voiceGain:1,beeperGain:.60,singleStream:true,ceiling:.96}:this.clean?{voiceGain:VOICE_GAIN,beeperGain:BEEP_GAIN,singleStream:true}:{voiceGain:VOICE_GAIN,beeperGain:BEEP_GAIN,voicePeak:0,beeperPeak:0,limitedBeeperSamples:0,minBeeperGain:1};
 }
 pending(){return this.voice.pending()||(!this.clean&&this.beep.pending());}
 set(r,owner){
  if(this.closed)throw Error('Audio service stopping');
  if(r.volume===0||require('./mixer-settings').get(this.s,this.o).beeper===0){
   this.clear(owner);return require('./overlay-history').muted(this.s,'beeper');
  }
  if(this.now()<this.retryAt)throw Error(this.s.lastError||'PulseAudio retry pending');
  this.beep.set(r,owner);
  if(this.route.trace)this.route.trace.input('beeper');
  this.kick();return {ok:true};
 }
 clear(owner){this.beep.clear(owner);}
 async speak(file,volume,permit){
  if(this.closed)return {ok:false,error:'Audio service stopping'};
  if(this.now()<this.retryAt)return {ok:false,error:this.s.lastError};
  if(!/^[a-z0-9-]+\.m4a$/.test(file)||!Number.isInteger(volume)||volume<0||volume>100)throw Error('Invalid PulseAudio voice request');
  if(permit&&!permit.live())return {ok:false,skipped:true};
  const levels=require('./mixer-settings').get(this.s,this.o);
  if(!volume||levels.voice===0)return require('./overlay-history').muted(this.s,'voice');
  const name=file.replace(/\.m4a$/,'.pcm');if(!this.cache[name]){const b=this.read(name);if(!b.length||b.length%2||b.length>RATE*40)throw Error('Invalid PCM asset');this.cache[name]=b;}
  if(this.clean&&this.o.acceleratePreview&&levels.beeper!==0)this.demo=require('./audio-trial').pattern(this.cache[name].length/2);
  if(this.route.trace)this.route.trace.input('voice');
  const task=this.voice.enqueue(this.cache[name],volume,permit);this.kick();return task;
 }
 kick(){if(this.running||this.closed)return;this.running=this.run().catch(e=>{this.s.lastError='PulseAudio: '+e.message;this.s.ready=false;this.retryAt=this.now()+10000;this.voice.fail(this.s.lastError);if(!this.clean)this.beep.fail(this.s.lastError);this.completions.splice(0).forEach(j=>j.resolve({ok:false,error:this.s.lastError}));}).then(()=>{this.running=null;if(!this.closed&&this.pending()&&this.now()>=this.retryAt)this.kick();});}
 frames(){
  const talking=!!(this.voice.speech||this.voice.jobs.length),v=this.voice.render(RATE/50),b=this.beep.render(RATE/50),target=talking?require('./mixer-settings').get(this.s,this.o).duck/100:1;
  const levels=this.levels;
  for(let i=0;i<v.length;i+=2){
   this.duck+=Math.max(-1/(RATE*.025),Math.min(1/(RATE*.18),target-this.duck));
   const voice=Math.round(v.readInt16LE(i)*VOICE_GAIN);
   const raw=b.readInt16LE(i)*BEEP_GAIN*this.duck;
   // Only overlapping/loud pulses need limiting. Recover smoothly over 100 ms.
   const limit=Math.abs(raw)>BEEP_MAX?BEEP_MAX/Math.abs(raw):1;
   this.beepLimiter=Math.min(limit,this.beepLimiter+1/(RATE*.1));
   const beep=Math.round(raw*this.beepLimiter);
   v.writeInt16LE(voice,i);b.writeInt16LE(beep,i);
   levels.voicePeak=Math.max(levels.voicePeak,Math.abs(voice)/32768);
   levels.beeperPeak=Math.max(levels.beeperPeak,Math.abs(beep)/32768);
   if(this.beepLimiter<1){levels.limitedBeeperSamples++;levels.minBeeperGain=Math.min(levels.minBeeperGain,this.beepLimiter);}
  }
  return [v,b];
 }
 makeRuntime(){return this.o.makePulseRuntime?this.o.makePulseRuntime():new PulseRuntime(this.o);}
 scheduleIdle(){
  clearTimeout(this.idleTimer);
  this.idleTimer=setTimeout(()=>{this.warmStats.expired++;this.cool();},this.warmStats.idleMs);
  this.idleTimer.unref();
 }
 async prepare(){
  const stats=this.warmStats,rt=this.makeRuntime(),start=this.now();
  stats.starts++;stats.state='preparing';
  const live=()=>!this.closed&&!this.cooling&&this.now()-start<3000;
  try{
   await rt.check();if(!live())throw Error('Pulse Pro preflight cancelled');
   await rt.boot(live,true);
   stats.prepareMs=this.now()-start;stats.state='ready';return rt;
  }catch(e){
   stats.lastError=e.message;stats.state='idle';this.retryWarmAt=this.now()+30000;
   try{await rt.close();}catch(err){stats.cleanupError=err.message;}
   return null;
  }
 }
 prewarm(){
  if(!this.pro||this.closed||this.running||this.cooling||this.now()<this.retryWarmAt||this.now()<this.retryAt)return false;
  if(this.activity)this.activity.observe();
  this.warmStats.predictions++;
  if(!this.warmTask){
   const task=this.warmTask=this.prepare();
   task.then(rt=>{if(!rt&&this.warmTask===task){this.warmTask=null;clearTimeout(this.idleTimer);}});
  }
  this.scheduleIdle();return true;
 }
 cool(){
  if(this.cooling)return this.cooling;
  clearTimeout(this.idleTimer);
  const task=this.warmTask;this.warmTask=null;
  if(!task)return Promise.resolve();
  this.cooling=task.then(rt=>rt&&rt.close()).catch(e=>{this.warmStats.cleanupError=e.message;})
   .then(()=>{this.cooling=null;this.warmStats.state='idle';});
  return this.cooling;
 }
 async run(){
  if(!this.activity)return this.runOverlay();
  this.hybrid=new (require('./hybrid-output').Hybrid)(this);
  return this.hybrid.run();
 }
 async runOverlay(guard){
  let rt,connected=false,failure=null,detached=false;
  const start=this.now();
  this.voice.interrupted=this.beep.interrupted=false;
  this.resetLevels();
  const record={at:new Date().toISOString(),backend:'pulse',experimental:true,accepted:false,hardwareAudibilityConfirmed:false,frames:0,maxFeedGapMs:0,lateFeeds:0,outputLevels:this.levels};this.s.pulseDiagnostics=record;
  if(this.clean){
   record.backend=this.pro?'pulse-pro':'pulse-clean';
   if(this.demo)record.intervals=this.demo.intervals;
  }
  const live=()=>!this.closed&&!(guard&&guard.block)&&!!this.pending();
  try{
   if(this.pro){
    if(this.cooling)await this.cooling;
    clearTimeout(this.idleTimer);
    const task=this.warmTask;this.warmTask=null;
    record.prepared=!!task&&this.warmStats.state==='ready';
    if(task)rt=await task;
    else if(!(this.now()<this.retryWarmAt)&&live())rt=await this.prepare();
    detached=!!rt;
    if(!rt){this.warmStats.fallbacks++;record.fallback=this.warmStats.lastError;}
   }
   this.runtime=rt=rt||this.makeRuntime();
   if(!detached)await rt.check();
   await this.route.waitAvailable(live);
   if(guard){await guard.routes();if(guard.block){guard.skip();return;}}
   if(!live())return;
   const speech=!!(this.voice.speech||this.voice.jobs.length);
   const beeping=this.beep.live()||!!this.demo;
   await this.route.connectAudio('converter',live,speech?(beeping?'both':'voice'):'beeper',record.backend);connected=true;
   if(detached){
    try{
     await rt.attach(live);
     if(record.prepared)this.warmStats.hits++;
     if(rt.served)this.warmStats.reuses++;
    }catch(e){
     // No PCM has been sent yet. Never replay a partially delivered phrase.
     this.warmStats.lastError=record.fallback=e.message;this.warmStats.fallbacks++;
     this.retryWarmAt=this.now()+30000;await rt.close();if(!live())return;
     detached=false;this.runtime=rt=this.makeRuntime();
    }
   }
   if(!detached)await rt.start(live);
   if(guard){await guard.routes();if(guard.block){guard.skip();return;}}
   if(this.pro)this.warmStats.state='playing';
   this.s.lastError=null;this.s.ready=true;
   let idle=0,last=this.now(),next=last;this.duck=1;
   while(!this.closed){
    if(guard){
     guard.watch();
     if(guard.block){guard.skip();record.interrupted=true;return;}
    }
    // A phrase may have left the mixer but still be waiting for device acknowledgement.
    if(this.completions.length)this.completions=this.completions.filter(j=>{
     if(!j.permit||!j.permit.cancelled||!j.permit.cancelled())return true;
     this.voice.interrupted=true;j.resolve({ok:false,skipped:true});return false;
    });
    if(this.pending()){
     idle=0;
     this.voice.interrupted=this.beep.interrupted=false;
    }else if(!this.completions.length&&(this.voice.interrupted||this.beep.interrupted)){
     // No other owner has work. Release our route before shutting down the private stream.
     record.interrupted=true;
     if(connected){connected=false;await this.route.release();}
     return;
    }else if(++idle>12)break;
    const now=this.now(),gap=now-last;last=now;record.maxFeedGapMs=Math.max(record.maxFeedGapMs,gap);if(gap>80)record.lateFeeds++;
    if(this.clean){
     if(this.demo)this.demo.update(this.voice);
     await rt.writeMix(this.voice.render(RATE/50));
    }else{
     const pair=this.frames();await rt.writePair(pair[0],pair[1]);
    }
    if(!record.frames)record.firstWriteMs=this.now()-start;
    record.frames+=RATE/50;
    this.voice.completed.splice(0).forEach(j=>{j.ackAt=this.now()+450;this.completions.push(j);});
    this.completions=this.completions.filter(j=>{if(this.now()<j.ackAt)return true;j.resolve({ok:true,message:'PulseAudio voice submitted; audibility requires MGU test'});return false;});
    // Bounded 160 ms preroll. Never dump seconds of stale beeps after a scheduler stall.
    next+=20;if(next<this.now()-200)next=this.now();await this.sleep(Math.max(0,next-this.now()-160));
   }
   if(this.closed)throw Error('Audio service stopped');
   await rt.drain();record.accepted=true;
   this.completions.splice(0).forEach(j=>j.resolve({ok:true,message:'PulseAudio streams drained'}));
  }catch(e){failure=e;record.error=e.message;throw e;}
  finally{
   if(this.clean)record.mixSignal=this.voice.signalStats();
   else{record.voiceSignal=this.voice.signalStats();record.beeperSignal=this.beep.signalStats();}
   record.runtime=Object.assign({},rt&&rt.stats);record.endedAt=new Date().toISOString();
   let retain=detached&&record.accepted&&!failure&&!this.closed&&!this.o.acceleratePreview;
   if(retain)try{await rt.detach();}catch(e){
    record.detachError=this.warmStats.lastError=e.message;retain=false;this.retryWarmAt=this.now()+30000;
   }
   if(rt&&!retain)try{await rt.close();}catch(e){record.cleanupError=e.message;failure=failure||e;}
   try{if(connected)await this.route.release();}catch(e){record.cleanupError=e.message;failure=failure||e;}
   this.runtime=null;
   if(this.pro){
    this.warmStats.state='idle';
    if(retain){
     if(failure||this.closed)await rt.close();
     else{rt.served=true;this.warmTask=Promise.resolve(rt);this.warmStats.state='ready';this.scheduleIdle();}
    }
   }
   if(failure)throw failure;
  }
 }
 async finishSession(){if(this.pending())throw Error('Audio busy; wait for voice and beeper');if(this.running)await this.running;}
 async close(){this.closed=true;if(this.activity)this.activity.stop();this.voice.fail('Audio service stopped');if(!this.clean)this.beep.fail('Audio service stopped');if(this.pro)await this.cool();if(this.runtime)await this.runtime.close();if(this.running)await this.running;}
}
function createPulseOutput(s,o){return require('./music-ducker').wrapOutput(new PulseOutput(s,o),s,o);}
async function testPulseOutput(s,o,alive){
 const out=createPulseOutput(s,Object.assign({},o,{acceleratePreview:o.clean})),owner={},deadline=Date.now()+30000;let timer=null,beatError=null;
 const live=()=>alive()&&Date.now()<deadline&&!beatError;
 const beat=()=>{if(live())try{out.set({cameraId:'pulse-test',intervalMs:700,volume:40},owner);}catch(e){beatError=e;}};
 try{
  const levels=require('./mixer-settings').get(s,o);
  if(levels.voice===0&&levels.beeper===0)throw Error('Voice and beeper muted in mixer');
  if(levels.beeper!==0&&(!o.clean||levels.voice===0)){beat();timer=setInterval(beat,400);}
  const result=await out.speak(require('./speech-language').file('camera-500.m4a',o.language),40,{live});if(!result.ok)throw Error(result.error||'PulseAudio cancelled');
  await (o.sleep||sleep)(1000);clearInterval(timer);timer=null;out.clear(owner);if(out.running)await out.running;
  if(beatError)throw beatError;if(!live())throw Error('PulseAudio test cancelled');if(s.lastError)throw Error(s.lastError);
  const h=out.hybrid;
  if(h&&h.row.skipped)throw Error('DSP test skipped: '+h.row.skipped);
  const p=h?h.profile:out.route.profile;
  return {sourceID:p.sourceID,sinkID:p.sinkID,stream:s.pulseDiagnostics,outputMechanism:h&&h.row.route==='dsp'?'carplay-dsp':o.clean?'private-pulseaudio-single-stream':'private-pulseaudio-two-streams'};
 }finally{if(timer)clearInterval(timer);await out.close();}
}
module.exports={PulseOutput,createPulseOutput,testPulseOutput};
