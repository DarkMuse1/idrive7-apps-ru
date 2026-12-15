'use strict';
// Explicit test only. No path, owner, payload or file size comes from the socket.
const fs=require('fs'),cp=require('child_process'),mounts=require('./hdd-mounts'),q=require('./map-quotas');
const SIZE=65536;
// Linux x86-64 O_TMPFILE | O_EXCL | O_RDWR. O_EXCL prevents linking it later.
const ANONYMOUS=0x410000|0x80|0x20000|2; // Also O_NOFOLLOW.
function measure(share,uid,io,read){
 const result={at:new Date().toISOString(),share,uid,helper:q.identity(io),status:'inconclusive'};
 let fd;
 try{
  const h=result.helper;
  if(h.error)throw Error(h.error);
  if(h.fsuid===uid)throw Error('SAME_UID');
  if(mounts.SHARES.indexOf(share)<0)throw Error('UNEXPECTED_SHARE');
  const m=mounts.inspect(share,'/var/opt',io);
  if(!m.ok)throw Error(m.reason);
  if(mounts.SHARES.indexOf(m.realPath)<0||!/^\/dev\//.test(m.mount.source))throw Error('UNEXPECTED_MOUNT_PATH');
  const dev=io.statSync(m.mount.source);
  if(!dev.isBlockDevice()||dev.rdev!==m.device)throw Error('BLOCK_DEVICE_MISMATCH');
  result.source=m.mount.source;result.device=m.device;
  function snapshot(){
   const app=q.record(read(result.source,uid,null).user);
   const worker=q.record(read(result.source,h.fsuid,null).user);
   return {appBytes:app.usedBytes,helperBytes:worker.usedBytes,appError:app.error,helperError:worker.error};
  }
  result.before=snapshot();
  if(!Number.isSafeInteger(result.before.appBytes))throw Error('APP_ACCOUNTING_UNAVAILABLE');
  fd=io.openSync(m.realPath,ANONYMOUS,0o600);
  const st=io.fstatSync(fd);
  result.fileUid=st.uid;result.fileGid=st.gid;
  if(st.dev!==m.device||st.uid!==h.fsuid||st.nlink!==0||!st.isFile())throw Error('UNEXPECTED_TEST_FILE');
  const bytes=Buffer.alloc(SIZE,0x53);
  if(io.writeSync(fd,bytes,0,SIZE,0)!==SIZE)throw Error('SHORT_WRITE');
  io.fsyncSync(fd);
  const actual=io.fstatSync(fd);
  if(actual.size!==SIZE||actual.blocks*512<SIZE)throw Error('ALLOCATION_NOT_CONFIRMED');
  result.allocatedBytes=actual.blocks*512;
  result.during=snapshot();
  const closing=fd;fd=undefined;io.closeSync(closing);
  result.after=snapshot();
  const b=result.before,d=result.during,a=result.after;
  if(!Number.isSafeInteger(d.appBytes)||!Number.isSafeInteger(a.appBytes))throw Error('APP_ACCOUNTING_UNAVAILABLE');
  if(b.appBytes===d.appBytes&&a.appBytes===b.appBytes){
   result.status='app_usage_unchanged';
   if(Number.isSafeInteger(b.helperBytes)&&d.helperBytes-b.helperBytes===result.allocatedBytes&&a.helperBytes===b.helperBytes)
    result.status='separate_accounting_observed';
  }else result.error='APP_USAGE_CHANGED';
 }catch(e){result.error=e.code||e.message.slice(0,100);}
 finally{if(fd!==undefined)try{io.closeSync(fd);}catch(e){result.closeError=e.code||'CLOSE_FAILED';}}
 return result;
}
let last=null,busy=false,next=0;
async function run(r){
 if(!r||r.action!=='map-storage-test'||!Number.isInteger(r.share)||!mounts.SHARES[r.share]||
    Object.keys(r).some(k=>k!=='action'&&k!=='share'))throw Error('MAP_HDD_HELPER_REQUEST');
 if(process.platform!=='linux'||process.arch!=='x64')throw Error('UNSUPPORTED_PLATFORM');
 if(busy||Date.now()<next)throw Error('MAP_HDD_HELPER_BUSY');
 busy=true;next=Date.now()+15000;
 try{
  last=await new Promise(resolve=>{
   cp.execFile(process.execPath,[__filename,String(r.share)],{timeout:8000,killSignal:'SIGKILL',maxBuffer:8192},(err,out)=>{
    if(!err)try{return resolve(JSON.parse(out));}catch(e){}
    resolve({at:new Date().toISOString(),status:'inconclusive',error:err&&err.killed?'TEST_TIMEOUT':'TEST_FAILED'});
   });
  });
  if(!Number.isInteger(last.uid))throw Error(last.error||'TEST_FAILED');
  return {ok:true,mapStorageProtocol:1,uid:last.uid,test:{status:last.status}};
 }finally{busy=false;}
}
if(require.main===module){
 if(process.platform!=='linux'||process.arch!=='x64'||process.argv.length!==3||! /^[01]$/.test(process.argv[2]))process.exit(2);
 const uid=require('./map-storage-helper').appUid();
 process.stdout.write(JSON.stringify(measure(mounts.SHARES[Number(process.argv[2])],uid,fs,q.probe)));
}
module.exports={run,measure,latest:()=>last};
