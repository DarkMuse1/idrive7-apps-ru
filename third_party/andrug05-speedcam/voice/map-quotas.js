'use strict';
// Run separately from the audio loop. Never take device paths or quota IDs from the client.
const fs=require('fs'),path=require('path'),cp=require('child_process');
const mounts=require('./hdd-mounts');
const errno={1:'EPERM',2:'ENOENT',3:'ESRCH',5:'EIO',13:'EACCES',19:'ENODEV',22:'EINVAL',38:'ENOSYS',95:'EOPNOTSUPP'};
function record(raw){
 if(!raw)return {status:'unavailable',error:'GROUP_NOT_VERIFIED'};
 if(raw.errno)return {status:raw.errno===3?'no_quota_record':'unavailable',errno:raw.errno,error:errno[raw.errno]||'QUOTA_ERROR'};
 if(!Number.isInteger(raw.valid))throw Error('INVALID_QUOTA_RESPONSE');
 function field(flag,key,factor){
  if(!(raw.valid&flag))return null;
  const n=raw[key]*(factor||1);
  return Number.isSafeInteger(n)&&n>=0?n:null;
 }
 const used=field(2,'usedBytes'),hard=field(1,'hardKiB',1024);
 return {status:'ok',valid:raw.valid,usedBytes:used,softLimitBytes:field(1,'softKiB',1024),hardLimitBytes:hard,
  remainingToHardLimitBytes:hard>0&&used!==null?Math.max(0,hard-used):null,
  usedInodes:field(8,'usedInodes'),softLimitInodes:field(4,'softInodes'),hardLimitInodes:field(4,'hardInodes'),
  blockGraceUntil:field(16,'blockGraceUntil'),inodeGraceUntil:field(32,'inodeGraceUntil')};
}
function groupFor(uid,pid,io){
 // Linux charges the filesystem IDs (fourth column), not supplementary groups.
 if(!Number.isInteger(pid)||pid<=0)return null;
 try{
  const s=io.readFileSync('/proc/'+pid+'/status','utf8');
  const u=/^Uid:\s+(\d+)\s+\d+\s+\d+\s+(\d+)/m.exec(s);
  const g=/^Gid:\s+\d+\s+\d+\s+\d+\s+(\d+)/m.exec(s);
  if(u&&g&&Number(u[1])===uid&&Number(u[2])===uid&&Number(g[1])<=2147483647)return Number(g[1]);
 }catch(e){}
 return null;
}
function probe(source,uid,gid){
 return JSON.parse(cp.execFileSync(path.join(__dirname,'map-quota'),[source,String(uid),gid===null?'-':String(gid)],
  {timeout:1400,killSignal:'SIGKILL',maxBuffer:4096,encoding:'utf8'}));
}
// Use the worker's actual filesystem credentials, also when the unit is overridden.
function identity(io){
 try{
  const status=io.readFileSync('/proc/self/status','utf8');
  const u=/^Uid:\s+(\d+)\s+(\d+)\s+\d+\s+(\d+)/m.exec(status);
  const g=/^Gid:\s+(\d+)\s+(\d+)\s+\d+\s+(\d+)/m.exec(status);
  if(u&&g&&[u[3],g[3]].every(n=>Number(n)<=2147483647))
   return {uid:+u[1],gid:+g[1],effectiveUid:+u[2],effectiveGid:+g[2],fsuid:+u[3],fsgid:+g[3]};
 }catch(e){}
 return {error:'HELPER_IDENTITY_UNAVAILABLE'};
}
function inspect(uid,pid,io,read){
 const gid=groupFor(uid,pid,io),table=io.readFileSync('/proc/self/mountinfo','utf8');
 const helper=identity(io);
 const result={uid,gid,helper,filesystems:[],errors:[]};
 if(gid===null)result.groupError='GROUP_NOT_VERIFIED';
 for(const name of ['/var/opt'].concat(mounts.SHARES)){
  try{
   const dir=io.realpathSync(name);
   if(dir!=='/var/opt'&&mounts.SHARES.indexOf(dir)<0)throw Error('UNEXPECTED_MOUNT_PATH');
   const m=mounts.mountFor(table,dir);
   if(!m||m.point==='/'||!/^\/dev\//.test(m.source))throw Error('NO_BLOCK_MOUNT');
   const st=io.statSync(dir),existing=result.filesystems.find(x=>x.device===st.dev);
   if(existing){existing.paths.push(name);continue;}
   const volume={device:st.dev,paths:[name],source:m.source,kind:mounts.storageKind(m,io)};
   result.filesystems.push(volume);
   try{
    const block=io.statSync(m.source);
    if(!block.isBlockDevice()||block.rdev!==st.dev)throw Error('BLOCK_DEVICE_MISMATCH');
    try{
     const data=read(m.source,uid,gid);
     volume.user=record(data.user);volume.group=record(data.group);
    }catch(e){volume.error=e.code||e.message.slice(0,120);}
    if(!helper.error){
     try{
      const data=read(m.source,helper.fsuid,helper.fsgid);
      volume.helper={user:record(data.user),group:record(data.group)};
     }catch(e){volume.helper={error:e.code||e.message.slice(0,120)};}
    }
   }catch(e){volume.error=e.code||e.message.slice(0,120);}
  }catch(e){result.errors.push({path:name,error:e.code||e.message.slice(0,120)});}
 }
 return result;
}
function collect(pid){
 if(process.platform!=='linux')return Promise.resolve({error:'NOT_LINUX'});
 return new Promise(resolve=>{
  cp.execFile(process.execPath,[__filename,String(Number.isInteger(pid)&&pid>0?pid:0)],
   {timeout:4500,killSignal:'SIGKILL',maxBuffer:16384},(err,out)=>{
    if(err)return resolve({error:err.killed?'QUOTA_TIMEOUT':err.code||'QUOTA_WORKER_FAILED'});
    try{resolve(JSON.parse(out));}catch(e){resolve({error:'INVALID_QUOTA_RESPONSE'});}
   });
 }).then(result=>{
  result.service=identity(fs);
  const last=require('./map-write-test').latest();
  if(last)result.lastWriteTest=last;
  return result;
 });
}
if(require.main===module){
 try{
  const uid=require('./map-storage-helper').appUid();
  process.stdout.write(JSON.stringify(inspect(uid,Number(process.argv[2]),fs,probe)));
 }catch(e){process.stdout.write(JSON.stringify({error:e.code||e.message.slice(0,120)}));}
}
module.exports={record,inspect,collect,identity,probe};
