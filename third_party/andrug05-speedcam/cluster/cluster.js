#!/usr/bin/node
'use strict';
// Only two fixed SpeedCAM routes. Never accept filenames, scene IDs or shell commands.
// The local configuration is persistent. Changing trial to kept only changes a comment.
const fs=require('fs'),net=require('net'),path=require('path'),exec=require('child_process').execFileSync;
const MARK='# speedcam-cluster ',END=MARK+'end\n';
const SLOTS=['105','103'];
function block(mode,created,slot,previous){
 if(!SLOTS.includes(slot))throw Error('invalid');
 return '\n'+MARK+mode+(created?' new':'')+(previous?' from'+previous:'')+'\n'+
  'panel_slot = 0x'+slot+'\npanel_scene_id = 0x010004f1\npanel_content_class = 0\npanel_take_over_stock = 0\n'+END;
}
function status(cfg){return cfg.mode==='kept'&&cfg.slot==='103'?'kept103':cfg.mode;}
function read(file){
 try{
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.size>262144)throw Error('invalid');
  const bytes=fs.readFileSync(file),text=bytes.toString('utf8');
  if(!Buffer.from(text).equals(bytes))throw Error('invalid');
  return text;
 }catch(e){if(e.code==='ENOENT')return '';throw e;}
}
function parsePanel(text){
 if(!text.includes(MARK))return {mode:'stock',rest:text};
 for(const slot of SLOTS)for(const mode of ['trial','kept'])for(const created of [false,true]){
  const prior=mode==='trial'?[null,slot==='103'?'105':'103']:[null];
  for(const previous of prior){
   const part=block(mode,created,slot,previous);
   if(!text.includes(part))continue;
   const rest=text.replace(part,'');
   if(!rest.includes(MARK))return {mode,rest,created,slot,previous};
  }
 }
 // An incomplete or externally edited block must never truncate the file.
 throw Error('modified');
}
// One writer for both clients. A shared physical slot uses the existing PANEL
// compositor. Otherwise the ID7 sail target has its own scene and no takeover.
const LOGO='# logo-lab ';
function sail(panel,logo){
 if(!logo||panel===logo)return '';
 return 'targets = map,panel,hud,sail\nsail_slot = 0x'+logo+
  '\nsail_scene_id = '+(panel?'0x010004f8':'0x010004f1')+
  '\nsail_content_class = 0\nsail_size = 1920x720\n';
}
function logoBlock(panel,logo,trial,prev,created){
 if(!logo)return '';
 if(!SLOTS.includes(logo)||prev&&!SLOTS.includes(prev))throw Error('invalid');
 return '\n'+LOGO+logo+(trial?' trial '+(prev||'off'):'')+(created?' new':'')+'\n'+
  sail(panel,logo)+LOGO+'end\n';
}
function parse(text){
 const cfg=parsePanel(text);
 if(!cfg.rest.includes(LOGO))return cfg;
 const match=/\n# logo-lab (103|105)(?: trial (off|103|105))?( new)?\n/.exec(cfg.rest);
 if(!match)throw Error('modified');
 cfg.logo=match[1];cfg.logoTrial=!!match[2];cfg.oldLogo=match[2]==='off'?null:match[2];
 cfg.created=cfg.created||!!match[3];
 const part=logoBlock(cfg.slot,cfg.logo,cfg.logoTrial,cfg.oldLogo,!!match[3]);
 cfg.rest=cfg.rest.replace(part,'');
 if(cfg.rest.includes(LOGO)||cfg.logoTrial&&cfg.mode==='trial')throw Error('modified');
 return cfg;
}
function create(root,restart){
 const renderer=path.join(root,'var/opt/cluster-render'),file=path.join(renderer,'cluster-render.local.conf');
 let owner=null,timer;
 function conflict(text){
  return /# dante-slotlab begin|^\s*(?:panel_(slot|scene_id|content_class|take_over_stock)|sail_\w+|targets|scene_ids_allowed)\s*\+?=/mi.test(text)||
   fs.existsSync(path.join(renderer,'dante-slotlab.kept'))||
   /^mode=(trial|kept)\s*$/m.test(read(path.join(root,'dev/shm/dante-slotlab/state')));
 }
 function write(prev,next){
  if(prev===next)return;
  const tmp=file+'.speedcam-'+process.pid+'-'+Date.now();
  const fd=fs.openSync(tmp,'wx',0o644);
  try{
   try{
    if(fs.existsSync(file)){
     const stat=fs.lstatSync(file);
     if(!stat.isFile())throw Error('invalid');
     if(process.platform!=='win32')fs.fchownSync(fd,stat.uid,stat.gid);
     fs.fchmodSync(fd,stat.mode&0o777);
    }
    fs.writeFileSync(fd,next);fs.fsyncSync(fd);
   }finally{fs.closeSync(fd);}
   if(read(file)!==prev)throw Error('modified');
   fs.renameSync(tmp,file);
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
 }
 function stopTrial(){clearTimeout(timer);owner=null;}
 function change(src,cfg,slot,logo,trial){
  const created=cfg.created||!fs.existsSync(file);
  const next=cfg.rest+(slot?block(trial==='panel'?'trial':'kept',created,slot,trial==='panel'&&cfg.slot):'')+
   logoBlock(slot,logo,trial==='logo',trial==='logo'&&cfg.logo,created&&!slot);
  if(!next&&created){
   if(read(file)!==src)throw Error('modified');
   if(fs.existsSync(file))fs.unlinkSync(file);
  }else write(src,next);
  if(slot!==cfg.slot&&!!(slot||cfg.slot)||sail(cfg.slot,cfg.logo)!==sail(slot,logo))restart();
 }
 function restore(rollback=false){
  const src=read(file),cfg=parse(src);
  const slot=rollback?(cfg.mode==='trial'?cfg.previous:cfg.slot):null;
  const logo=rollback?(cfg.logoTrial?cfg.oldLogo:cfg.logo):null;
  stopTrial();
  if(cfg.slot||cfg.logo)change(src,cfg,slot,logo);
  return 'stock';
 }
 function disconnect(client){
  if(owner===client&&client){
   const cfg=parse(read(file));
   if(cfg.mode==='trial'||cfg.logoTrial)restore(true);else stopTrial();
  }
 }
 function command(client,line){
  const src=read(file),cfg=parse(src);
  if(line==='status')return cfg.logoTrial?'trial':status(cfg);
  if(line==='logostatus')return cfg.mode==='trial'||cfg.logoTrial?'trial':cfg.logo==='105'?'kept':cfg.logo?'kept103':'stock';
  if(owner&&owner!==client)throw Error('busy');
  if(line==='revert'){disconnect(client);return status(parse(read(file)));}
  if(!['stock','try','try103','swap103','swap105','keep','logo105','logo103','logooff'].includes(line))throw Error('invalid');
  if(conflict(cfg.rest))throw Error('busy');
  if(line==='keep'){
   if(!client||client!==owner||cfg.mode!=='trial'&&!cfg.logoTrial)throw Error('expired');
   change(src,cfg,cfg.slot,cfg.logo);stopTrial();
   return cfg.logoTrial?(cfg.logo==='105'?'kept':'kept103'):status(parse(read(file)));
  }
  if(owner||cfg.mode==='trial'||cfg.logoTrial)throw Error('busy');
  if(line==='stock'||line==='logooff'){
   if(line==='stock'?!cfg.slot:!cfg.logo)return 'stock';
   try{change(src,cfg,line==='stock'?null:cfg.slot,line==='logooff'?null:cfg.logo);}
   catch(e){
    const now=read(file);
    if(now!==src&&parse(now).rest===cfg.rest){write(now,src);restart();}
    throw e;
   }
   return 'stock';
  }
  const forLogo=line.startsWith('logo');
  const slot=line.endsWith('103')?'103':'105',swap=line.startsWith('swap');
  if(forLogo&&cfg.logo===slot)return slot==='105'?'kept':'kept103';
  if(!forLogo&&!swap&&cfg.mode==='kept'&&cfg.slot===slot)return status(cfg);
  if(!client||!forLogo&&(cfg.mode!==(swap?'kept':'stock')||cfg.slot===slot))throw Error('busy');
  if(!fs.existsSync(path.join(renderer,'current')))throw Error('missing');
  owner=client;
  try{change(src,cfg,forLogo?cfg.slot:slot,forLogo?slot:cfg.logo,forLogo?'logo':'panel');}
  catch(e){stopTrial();const c=parse(read(file));if(c.mode==='trial'||c.logoTrial)restore(true);throw e;}
  timer=setTimeout(()=>disconnect(client),30000);
  return 'trial';
 }
 function recover(){
  const cfg=parse(read(file));
  if(cfg.mode==='trial'||cfg.logoTrial)restore(true);
 }
 return {command,restore,recover,disconnect};
}
function serve(router,socket,ready){
 const server=net.createServer(client=>{
  let pending='';
  client.setTimeout(35000,()=>client.destroy());
  client.on('error',()=>client.destroy());
  client.on('close',()=>router.disconnect(client));
  client.on('data',data=>{
   pending+=data.toString('utf8');
   if(pending.length>32)return client.destroy();
   if(!pending.includes('\n'))return;
   const line=pending.trim();pending='';
   try{client.write(router.command(client,line)+'\n');}
   catch(e){
    console.error('speedcam-cluster:',e.message);
    client.write((['busy','modified','expired','missing'].includes(e.message)?e.message:'failed')+'\n');
   }
  });
 });
 server.maxConnections=6;
 return server.listen(socket,ready);
}
if(require.main===module){
 const router=create('/',()=>exec('systemctl',['restart','cluster-render.service'],{timeout:8000}));
 if(process.argv[2]==='--restore'){router.restore();process.exit(0);}
 const dir='/dev/shm/speedcam-cluster',socket=dir+'/control.sock';
 process.umask(0o022);
 if(!fs.existsSync(dir))fs.mkdirSync(dir,0o755);
 const stat=fs.lstatSync(dir);
 if(!stat.isDirectory()||stat.uid!==0||(stat.mode&0o022))throw Error('unsafe runtime directory');
 if(fs.existsSync(socket)){
  if(!fs.lstatSync(socket).isSocket())throw Error('invalid socket');
  fs.unlinkSync(socket);
 }
 router.recover();
 serve(router,socket,()=>{
  exec('chgrp',['tm_oap_app',socket]);fs.chmodSync(socket,0o660);
 });
 process.on('SIGTERM',()=>{router.recover();process.exit(0);});
}
module.exports={create,serve,parse};
