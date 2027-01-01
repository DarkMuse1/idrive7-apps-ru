'use strict';
// Reference pattern shared by the two WAV probes and Pulse Clean preview.
// Drive from rendered samples: decoder startup and scheduling cannot shift a beat.
const {RATE,PcmMixer,wavHeader}=require('./pcm-mixer');
const fs=require('fs'),path=require('path');
const BLOCK=RATE/50;
function isWav(id){return id==='wav48-file'||id==='wav48-live';}
function isPulse(id){return id==='pulse'||id==='pulse-clean'||id==='pulse-pro'||id==='pulse-dsp';}
function pattern(samples){
 const owner={},intervals=[];
 return {intervals,update(core){
  const n=core.clock;
  if(n>=samples+RATE*.4){core.clear(owner);return;}
  const ms=n*1000/RATE,intervalMs=ms<600?600:ms<1000?400:300;
  if(intervals[intervals.length-1]!==intervalMs)intervals.push(intervalMs);
  core.set({cameraId:'audio-preview',volume:40,intervalMs},owner);
 }};
}
// 2x interpolation of the installed 24 kHz voice set. Preserve history across
// 20 ms blocks. The two channels carry identical samples, not synthetic stereo.
function stereo48(){
 const history=new Int16Array(16),weights=[];
 for(let i=0;i<16;i++){
  const x=i-7.5;
  weights.push(Math.sin(Math.PI*x)/(Math.PI*x)*(.5+.5*Math.cos(Math.PI*x/8)));
 }
 const norm=weights.reduce((a,b)=>a+b,0);
 let pos=0;
 return pcm=>{
  const out=Buffer.alloc(pcm.length*4);
  for(let i=0;i<pcm.length;i+=2){
   history[pos]=pcm.readInt16LE(i);
   const even=history[(pos+16-8)&15];
   let mid=0;
   for(let j=0;j<16;j++)mid+=weights[j]*history[(pos-j)&15];
   const odd=Math.max(-32768,Math.min(32767,Math.round(mid/norm)));
   pos=(pos+1)&15;
   out.writeInt16LE(even,i*4);out.writeInt16LE(even,i*4+2);
   out.writeInt16LE(odd,i*4+4);out.writeInt16LE(odd,i*4+6);
  }
  return out;
 };
}
function createTrial(s,o,language){
 const read=o.read||(n=>fs.readFileSync(path.join(o.root||'/var/opt/bmwcaminfo-voice/current','pcm',n)));
 const name=require('./speech-language').file('camera-500.pcm',language),voice=read(name);
 if(!voice.length||voice.length%2||voice.length>RATE*2*10)throw Error('Invalid WAV voice asset');
 const beep=require('./beeper-sounds').pulse(s,read);
 const core=new PcmMixer(beep,{diagnostics:true,clean:true,getMix:()=>require('./mixer-settings').get(s,o)});
 core.enqueue(voice,40);
 const beat=pattern(voice.length/2),convert=stereo48();
 // Include the longest possible final beep tail and a short silent decoder pad.
 const blocks=Math.ceil((voice.length/2+beep.length/2)/BLOCK)+30;
 return {blocks,name,beat,core,next(){
  beat.update(core);const data=convert(core.render(BLOCK));core.acknowledge();return data;
 }};
}
// FILE and LIVE use the same transport in the parking test and on the road.
// The duration of an approach is unknown. Use a long RIFF length for FIFO
// playback and terminate at EOF, including in the compatibility test.
async function playWav(o,mp,live,next,alive,monitor,record,onWritten){
 const sleep=o.sleep||(ms=>new Promise(r=>setTimeout(r,ms))),now=o.now||Date.now;
 const dir=o.trialDir||'/run/bmwcaminfo-voice';
 let sink=null,file=null,owned=false,playerError=null;
 const check=()=>{if(playerError)throw playerError;if(!alive())throw Error('WAV playback cancelled');};
 async function play(){
  check();
  const r=await mp.callMethod('playFile',{path:file,languageCode:7695972},7000);
  if(!r||r.EntError!=='OK')throw Error('BMW rejected WAV playback');
  record.playerAccepted=true;
 }
 record.playerAccepted=false;
 try{
  check();
  if(live){
   sink=o.makeWavSink?o.makeWavSink():new (require('./pcm-output').FifoSink)();
   file=await sink.open(wavHeader(0x7ffff000,48000,2),dir);
   // A decoder may wait for PCM data before acknowledging playFile.
   const started=play().catch(e=>{playerError=e;});
   let due=now(),nextCheck=due+250,checking=null;
   try{
    while(true){
     check();const data=next();if(!data)break;
     await sink.write(data);record.written++;
     if(record.playerAccepted&&onWritten)onWritten();
     if(monitor&&!checking&&now()>=nextCheck){
      checking=monitor().catch(e=>{playerError=e;}).then(()=>{checking=null;});
      nextCheck=now()+250;
     }
     due+=20;if(now()-due>100)due=now();
     await sleep(Math.max(0,due-now()));
    }
   }finally{sink.close();sink=null;if(checking)await checking;}
   await started;check();
   if(onWritten)onWritten();
  }else{
   const data=[];let bytes=0;
   for(;;){
    check();const block=next();if(!block)break;
    data.push(block);bytes+=block.length;record.written++;
   }
   if(!bytes)return;
   file=path.join(dir,'speedcam-'+require('crypto').randomBytes(12).toString('hex')+'.wav');
   const fd=fs.openSync(file,'wx',0o644);owned=true;
   try{
    fs.writeFileSync(fd,Buffer.concat([wavHeader(bytes,48000,2)].concat(data)));
    fs.fchmodSync(fd,0o644);
   }finally{fs.closeSync(fd);}
   await play();
   // Keep the file available to BMW until it has played the entire clip.
   let remaining=Math.ceil(bytes*1000/(48000*4));
   while(remaining>0){
    check();const t=now(),step=Math.min(monitor?250:40,remaining);
    await sleep(step);if(monitor)await monitor();
    remaining-=Math.max(step,now()-t);
   }
   check();if(onWritten)onWritten();
  }
  if(monitor)for(let i=0;i<6;i++){check();await sleep(250);await monitor();}
  check();
 }finally{
  if(sink)sink.close();
  if(owned)fs.unlinkSync(file);
 }
}
async function wavTest(s,o,mp,backend,language,alive,monitor,record){
 if(!isWav(backend))throw Error('Invalid WAV probe');
 const trial=createTrial(s,o,language);
 Object.assign(record,{rate:48000,channels:2,format:'s16le',inputRate:RATE,voice:trial.name,
  blocks:trial.blocks,written:0,intervals:trial.beat.intervals,playerAccepted:false});
 const next=()=>record.written<trial.blocks?trial.next():null;
 try{await playWav(o,mp,backend==='wav48-live',next,alive,monitor,record);}
 finally{record.signal=trial.core.signalStats();}
}
module.exports={isWav,isPulse,pattern,createTrial,wavTest,playWav,stereo48};
