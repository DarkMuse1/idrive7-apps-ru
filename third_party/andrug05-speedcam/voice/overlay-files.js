'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const manifest=require('./audio-manifest.json');
const LIMIT=30;
const formats=[
 ['m4a-installed','.m4a',false],['m4a-temp','.m4a',true],
 ['wav24-installed','-24.wav',false],['wav48-installed','-48.wav',false],['wav48-temp','-48.wav',true]
];
const token=()=>crypto.randomBytes(12).toString('hex');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const message=e=>String(e.message||e).slice(0,320);

// The socket accepts only an experiment ID, never a path or a filename.
class OverlayFiles {
 constructor(routeFile,options){
  this.o=options||{};
  this.file=path.join(path.dirname(routeFile),'overlay-file-history.json');
  this.history=[];this.storageError=null;
  try{
   if(fs.statSync(this.file).size>65536)throw Error('Oversized file probe history');
   const data=JSON.parse(fs.readFileSync(this.file,'utf8'));
   if(!Array.isArray(data))throw Error('Invalid file probe history');
   this.history=data.filter(r=>r&&formats.some(f=>f[0]===r.test)&&typeof r.id==='string').slice(-LIMIT);
  }catch(e){if(e.code!=='ENOENT')this.storageError=message(e);}
 }
 persist(){
  const tmp=this.file+'.'+token();
  let owned=false;
  try{
   const fd=fs.openSync(tmp,'wx',0o600);owned=true;
   try{fs.writeFileSync(fd,JSON.stringify(this.history));}finally{fs.closeSync(fd);}
   fs.renameSync(tmp,this.file);this.storageError=null;
  }catch(e){
   this.storageError=message(e);
   if(owned)try{fs.unlinkSync(tmp);}catch(ignore){}
  }
 }
 snapshot(){return {limit:LIMIT,storageError:this.storageError,history:JSON.parse(JSON.stringify(this.history))};}
 result(record){return {ok:true,fileProbeProtocol:1,record,storageError:this.storageError};}
 feedback(request){
  const row=this.history.find(r=>r.id===request.id);
  if(!row||!['heard','silent'].includes(request.hearing))throw Error('Invalid file probe feedback');
  row.hearing=request.hearing;this.persist();return this.result(row);
 }
 async run(request,execute){
  const format=formats.find(f=>f[0]===request.test);
  if(!format)throw Error('Invalid Overlay file test');
  const language=['ru','de','en'].includes(request.language)?request.language:'ru';
  const base=require('./speech-language').file('camera-500',language);
  const rec={id:token(),at:new Date().toISOString(),test:format[0],language,volume:40,
   location:format[2]?'temporary':'installed',file:base+format[1],overlay:true,stage:'preflight',
   playerAccepted:false,completed:false,hearing:'unknown'};
  try{
   await execute(rec);
   rec.completed=true;rec.stage='finished';
  }catch(e){rec.error=message(e);}
  rec.endedAt=new Date().toISOString();
  this.history.push(rec);if(this.history.length>LIMIT)this.history.shift();
  this.persist();return this.result(rec);
 }
}

// Called only after the standard Overlay probe has acquired and verified its route.
async function playSample(o,mp,rec,alive,monitor,sleep){
 const check=()=>{if(!alive())throw Error('Overlay file test cancelled');};
 rec.stage='read-installed';check();
 const source=path.join(o.root||'/var/opt/bmwcaminfo-voice/current','audio/volume-40',rec.file);
 const data=fs.readFileSync(source);
 rec.bytes=data.length;rec.sha256=digest(data);
 const info=manifest[require('./speech-language').file('camera-500.m4a',rec.language)];
 const duration=info.durationSeconds;
 if(!data.length||!(duration>0&&duration<10))throw Error('Invalid probe asset');
 if(rec.file.endsWith('.wav')){
  rec.rate=data.readUInt32LE(24);rec.channels=data.readUInt16LE(22);
  if(data.toString('ascii',0,4)!=='RIFF'||data.readUInt32LE(40)!==data.length-44||
   rec.rate!==(rec.test==='wav24-installed'?24000:48000)||rec.channels!==(rec.rate===24000?1:2))throw Error('Invalid WAV probe header');
 }
 let file=source,owned=false;
 try{
  if(rec.location==='temporary'){
   rec.stage='copy-temp';
   file=path.join(o.trialDir||'/run/bmwcaminfo-voice','compare-'+rec.id+path.extname(source));
   const fd=fs.openSync(file,'wx',0o644);owned=true;
   try{fs.writeFileSync(fd,data);fs.fchmodSync(fd,0o644);}finally{fs.closeSync(fd);}
   rec.copyVerified=digest(fs.readFileSync(file))===rec.sha256;
   if(!rec.copyVerified)throw Error('Temporary recording checksum mismatch');
  }
  check();rec.stage='playFile';
  const response=await mp.callMethod('playFile',{path:file,languageCode:7695972},7000);
  rec.playerStatus=String(response&&response.EntError).slice(0,80);
  if(rec.playerStatus!=='OK')throw Error('BMW playFile: '+rec.playerStatus);
  rec.playerAccepted=true;rec.stage='monitor';
  for(let i=0;i<Math.ceil((duration*1000+1800)/250);i++){
   check();await sleep(250);check();await monitor();
  }
  rec.stage='release';
 }finally{
  if(owned){
   try{fs.unlinkSync(file);rec.tempRemoved=true;}
   catch(e){rec.tempRemoved=false;rec.tempError=message(e);if(rec.stage==='release')throw e;}
  }
 }
}
module.exports={OverlayFiles,playSample};
