// UTC change points in the reader's clock. Shared emission windows and
// other incident fields are specified at the receiver. Local availability,
// weather, pointing and manually specified blockers use the path clock.
import {routeBreaks} from './geography.mjs';
export function radioEdges({profile:p,interferers,station,uplink},read,clock=p.clock,start=-Infinity,end=Infinity){
  const cuts=new Set();
  const local=p.clock??clock;
  function insert(t,basis){
    if(t==null)return;
    if(clock!==basis&&clock!=='simultaneous'&&basis!=='simultaneous'){
      const receive=clock==='receive',key=receive?'transmitTime':'receiveTime';
      const mapped=at=>{
        const row=read(at);
        return row?.[key]??at+(receive?-1:1)*1000*(row?.delayS??0);
      };
      // Solve the inverse light-time mapping, then choose the earliest
      // integer millisecond on or after the physical transition.
      let at=t;
      for(let i=0;i<3;i++)at+=t-mapped(at);
      const first=Math.ceil(at);
      t=mapped(first-1)>=t?first-1:mapped(first)<t?first+1:first;
    }
    if(t>start&&t<end)cuts.add(t);
  }
  function rows(profile,basis){
    for(const table of [profile.environment,profile.rfEnvironment?.history,
      profile.txAntenna?.mountHistory,profile.rxAntenna?.mountHistory]){
      if(table)for(const entry of table)insert(entry[0],basis);
    }
  }
  const window=p.rfSignalId?'receive':local;
  insert(p.start,window);insert(p.end,window);
  rows(p,local);
  // Each mechanism runs on its own physical endpoint clock.
  if(read?.driveEdges){
    const receiveUntil=clock==='transmit'&&Number.isFinite(end)?read(end)?.receiveTime??Infinity:end;
    for(const [t,basis] of read.driveEdges(Math.max(end,receiveUntil)))insert(t,basis);
  }
  for(const t of routeBreaks(station?.geometry)){
    if(read.routeTime)insert(read.routeTime(t),clock);
    else insert(t,uplink?'transmit':'receive');
  }
  for(const s of p.signals??[]){insert(s.start,local);insert(s.end,local);}
  for(const {profile:q} of interferers??[]){
    insert(q.start,'receive');insert(q.end,'receive');
    rows(q,'receive');
  }
  return [...cuts].sort((a,b)=>a-b);
}
