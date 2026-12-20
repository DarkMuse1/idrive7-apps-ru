'use strict';
// In-memory only. Count repeated muted leases separately so they cannot
// evict actual connections. Do not retain coordinates, files or camera IDs.
const LIMIT=24;
function state(s){
 if(!s.overlayHistory)s.overlayHistory={schema:1,requests:0,opened:0,released:0,errors:0,
  muted:{voice:0,beeper:0},history:[]};
 return s.overlayHistory;
}
function muted(s,channel){
 const log=state(s);
 log.muted[channel]++;
 log.lastMuted={at:new Date().toISOString(),channel};
 return {ok:true,muted:true};
}
function elapsed(start){
 const dt=process.hrtime(start);
 return Math.round(dt[0]*1000+dt[1]/1e6);
}
function begin(s,backend,reason,mix){
 const log=state(s);
 const row={id:++log.requests,requestedAt:new Date().toISOString(),backend,reason,
  diagnostic:!!s.diagnosticBusy,musicDuckEnabled:!!mix&&mix.musicDuck!==false,state:'opening'};
 if(log.history.length>=LIMIT)log.history.shift();
 log.history.push(row);
 const start=process.hrtime();
 let opened,releasing,finished=false;
 return {
  route(p){row.sourceID=p.sourceID;row.sinkID=p.sinkID;},
  accepted(id){row.connectionID=id;},
  opened(){
   log.opened++;opened=process.hrtime();row.openedAt=new Date().toISOString();
   row.openMs=elapsed(start);row.state='open';
  },
  input(kind){
   if(!finished&&row.reason!==kind&&['voice','beeper'].includes(row.reason))row.combined=true;
  },
  releasing(){
   if(finished||releasing||row.connectionID==null)return;
   releasing=process.hrtime();row.releaseRequestedAt=new Date().toISOString();
   row.state='releasing';
  },
  finish(error,cleanup,uncertain){
   if(finished)return;
   finished=true;
   row.endedAt=new Date().toISOString();
   if(error)row.error=String(error.message||error).slice(0,120);
   if(cleanup)row.cleanupError=String(cleanup.message||cleanup).slice(0,120);
   if(error||cleanup||uncertain)log.errors++;
   if(opened)row.durationMs=elapsed(opened);
   if(releasing)row.releaseMs=elapsed(releasing);
   if(uncertain||cleanup)row.state='unconfirmed';
   else if(row.connectionID!=null){
    row.state='released';row.releasedAt=row.endedAt;log.released++;
   }else row.state='failed';
  }
 };
}
function snapshot(s){return JSON.parse(JSON.stringify(state(s)));}
module.exports={begin,muted,snapshot};
