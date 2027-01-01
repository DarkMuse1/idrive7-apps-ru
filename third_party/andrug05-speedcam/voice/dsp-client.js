'use strict';
// Equalizer PCM DSP v1. Only use the published status and second-stream sockets.
// No changes to EQ, CarPlay, device setup or music transport.
const net=require('net');
const ROOT='/run/mgu-equalizer-dsp/';
const HELLO={protocol:1,format:'s16le',channels:2,sampleRate:48000,source:'SpeedCAM',gain:1};
function exchange(path,request,keep,connect){
 return new Promise((resolve,reject)=>{
  const socket=connect(ROOT+path);
  let input='',done=false;
  const fail=reason=>{
   if(done)return;
   done=true;clearTimeout(timer);socket.destroy();reject(Error(reason));
  };
  const timer=setTimeout(()=>fail('dsp-timeout'),180);
  socket.on('error',e=>fail(e.code||'dsp-error'));
  socket.once('close',()=>fail('dsp-closed'));
  socket.once('connect',()=>socket.write(JSON.stringify(request)+'\n'));
  function reply(chunk){
   input+=chunk.toString('utf8');
   if(input.length>65536)return fail('dsp-oversize');
   const end=input.indexOf('\n');if(end<0)return;
   let r;try{r=JSON.parse(input.slice(0,end));}catch(e){return fail('dsp-json');}
   if(!r||r.ok!==true)return fail('dsp-refused');
   if(keep&&(r.protocol!==1||r.rate!==48000||r.capacity<16384||!Number.isInteger(r.capacity)))return fail('dsp-protocol');
   done=true;clearTimeout(timer);socket.removeListener('data',reply);
   if(!keep){socket.destroy();resolve(r.data);return;}
   resolve({
    get lost(){return socket.destroyed||!socket.writable;},
    write(pcm){
     if(this.lost)throw Error('dsp-disconnected');
     const block=Buffer.allocUnsafe(pcm.length+4);
     block.writeUInt32LE(pcm.length,0);pcm.copy(block,4);
     // A false write result means queued, not refused. Bound each flush
     // so a blocked server cannot retain a backlog of old camera alerts.
     return new Promise((ok,fail)=>{
      const deadline=setTimeout(()=>{socket.destroy();fail(Error('dsp-backpressure'));},80);
      socket.write(block,e=>{clearTimeout(deadline);if(e)fail(e);else ok();});
     });
    },
    close(){socket.destroy();}
   });
  }
  socket.on('data',reply);
 });
}
function client(connect){
 const dial=connect||(p=>net.connect(p));
 return {status:()=>exchange('control.sock',{op:'status'},false,dial),open:()=>exchange('mix.sock',HELLO,true,dial)};
}
module.exports={client};
