'use strict';
const {MixedOutput}=require('./pcm-output');
const {RATE}=require('./pcm-mixer');
const {playWav,stereo48}=require('./audio-trial');
const BLOCK=RATE/50;

// Ordinary notifications use the caller's recording, volume and live beeper
// lease. Never enqueue the diagnostic phrase or its synthetic acceleration.
class WavOutput extends MixedOutput {
 constructor(route,options,backend){
  super(route,options);
  this.o=options;this.backend=backend;
  this.core.clean=true;this.core.diagnostics=true;
 }
 async run(){
  const route=this.service,core=this.core;
  const live=this.backend==='wav48-live';
  const record=route.s.wavDiagnostics={backend:this.backend,at:new Date().toISOString(),
   rate:48000,channels:2,format:'s16le',written:0,files:0,playerAccepted:false};
  core.resetSignalStats();
  const active=()=>!this.closed&&!!core.pending();
  let connected=false;
  try{
   if(!active())return;
   await route.waitAvailable(active);
   if(!active())return;
   await route.connectAudio(this.backend,active);connected=true;
   if(!active())return;
   route.lastError=null;route.ready=true;
   const send=async next=>{
    record.files++;
    await playWav(this.o,route.mp,live,next,()=>!this.closed,null,record,()=>core.acknowledge());
   };
   if(live){
    const convert=stereo48();
    let idle=0;
    await send(()=>{
     if(core.pending())idle=0;
     else if(++idle>12)return null;
     return convert(core.render(BLOCK));
    });
   }else{
    const convert=stereo48();
    // One complete utterance per file. A new interval can only affect the
    // next file. Keep beeper-only chunks short so speech is not queued behind
    // a full approach. Advance the clock through silence without opening files.
    while(active()){
     const job=core.jobs[0];
     if(!job&&!core.tails.length&&core.live()&&
        (core.clock+BLOCK-core.lastBeat)*1000/RATE<=core.beep.intervalMs){
      core.render(BLOCK);await this.sleep(20);continue;
     }
     let remaining=job?job.pcm.length/2:RATE*.30;
     await send(()=>{
      if(remaining<=0)return null;
      const n=Math.min(remaining,BLOCK);remaining-=n;
      return convert(core.render(n));
     });
    }
   }
  }catch(e){
   if(e.message==='Overlay playback cancelled'&&!active())return;
   record.error=e.message;throw e;
  }
  finally{
   record.signal=core.signalStats();record.endedAt=new Date().toISOString();
   if(connected)try{await route.release();}catch(e){record.cleanupError=e.message;throw e;}
  }
 }
}
module.exports={WavOutput};
