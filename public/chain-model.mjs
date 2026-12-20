// A relay path is an ordered set of directed links. Every leg of a path
// must operate simultaneously, with independent regeneration at each relay.
import {normalizeLink} from './studio-link-budget.mjs';
export const routeId=(id,i)=>id+'-path'+(i+1);
// The inspector and the globe may open the same chain simultaneously.
// Coalesce that request while the worker is finding interval boundaries.
const pending=new WeakMap();
export function chainResults(ctx,project,id,stepSeconds){
  if(!pending.has(project))pending.set(project,new Map());
  const jobs=pending.get(project),key=id+'@'+stepSeconds;
  if(!jobs.has(key))jobs.set(key,ctx.compute({mode:'routes',id,stepSeconds},project).finally(()=>jobs.delete(key)));
  return jobs.get(key);
}
export const chainDefaults={mask:0,maxRangeKm:0,seconds:0,mode:'geometry',requiredDb:6,
  bitRateMbps:1,lossDb:2,zenithLossDb:0};
export function checkChain(spec,objects){
  const check=(v,m)=>{if(!v)throw new Error(m);};
  const {paths,mode}=spec;
  check(['geometry','radio','adaptive'].includes(mode),'Select geometry or radio service.');
  check([spec.mask,spec.maxRangeKm,spec.seconds,spec.lossDb,spec.requiredDb,spec.bitRateMbps,spec.zenithLossDb].every(Number.isFinite)&&
    spec.mask>=0&&spec.mask<90&&spec.maxRangeKm>=0&&spec.seconds>=0&&spec.lossDb>=0&&spec.bitRateMbps>=1e-6&&spec.zenithLossDb>=0,
    'Check the chain mask, range, duration, data rate and losses.');
  check(Array.isArray(paths)&&paths.length>=1&&paths.length<=6,'Choose 1–6 alternative routes.');
  for(const [i,path] of paths.entries()){
    const {nodes,legs}=path,label='Route '+(i+1);
    check(Array.isArray(nodes)&&nodes.length>=2&&nodes.length<=7&&Array.isArray(legs)&&legs.length===nodes.length-1,label+' requires 1–6 hops.');
    check(new Set(nodes).size===nodes.length,label+' repeats an endpoint. Choose a different relay.');
    check(nodes[0]===paths[0].nodes[0]&&nodes.at(-1)===paths[0].nodes.at(-1),'All routes must connect the same two endpoints.');
    for(const [j,leg] of legs.entries()){
      const from=nodes[j],to=nodes[j+1],a=objects.get(from),b=objects.get(to),part=label+' · hop '+(j+1);
      check((a?.record||a?.point)&&(b?.record||b?.point)&&(a.record||b.record),part+' needs at least one spacecraft.');
      if(mode==='adaptive'){
        normalizeLink(leg.profile);
      }
      if(leg.gate){
        const gate=objects.get(leg.gate);
        check(gate&&['condition','interval'].includes(gate.type),part+' needs a valid constraint.');
        const d=gate.device,s=gate.relationship;
        if(d||s)check([d?.parent??s?.from,d?.target??s?.to].every(id=>[from,to].includes(id)),part+' constraint endpoints changed.');
      }
      if(mode==='radio'){
        for(const [key,kind,parent,target] of [['tx','transmitter',from,to],['rx','receiver',to,from]]){
          const d=objects.get(leg[key])?.device;
          check(d&&d.kind===kind&&d.parent===parent&&d.target===target,
            part+' requires a '+kind+' on '+objects.get(parent).name+' pointing at '+objects.get(target).name+'.');
        }
      }
    }
  }
}
export function remapChain(chain,ref){
  for(const path of chain.paths){
    path.nodes=path.nodes.map(ref);
    for(const leg of path.legs){
      for(const key of ['tx','rx','gate'])if(leg[key])leg[key]=ref(leg[key]);
      for(const k of ['txAntennaId','rxAntennaId','rfSignalId','rfChannelId','rfEnvironmentId'])if(leg.profile?.[k])leg.profile[k]=ref(leg.profile[k]);
    }
  }
}
// First available path wins. Clip route changes to qualified intervals
// after the chain-level minimum-duration filter is applied.
export function serviceWindows(qualified,paths){
  // The interval engine emits ordered spans. Keep one cursor per path
  // instead of materializing and sorting two events per contact.
  function ordered(rows){
    for(let i=1;i<rows.length;i++)if(rows[i].start<rows[i-1].start)return rows.slice().sort((a,b)=>a.start-b.start);
    return rows;
  }
  const lists=paths.map(ordered),cursor=new Uint32Array(lists.length),out=[];
  let previousEnd=-Infinity;
  for(const interval of ordered(qualified)){
    let start=Math.max(interval.start,previousEnd);
    if(!(interval.end>start))continue;
    previousEnd=interval.end;
    while(start<interval.end){
      let end=interval.end,path=-1;
      for(let i=0;i<lists.length;i++){
        const list=lists[i];
        while(cursor[i]<list.length&&list[cursor[i]].end<=start)cursor[i]++;
        const pass=list[cursor[i]];
        if(!pass)continue;
        if(pass.start>start){end=Math.min(pass.start,end);continue;}
        end=Math.min(pass.end,end);path=i;break;
      }
      if(path>=0){
        const prev=out.at(-1);
        if(prev&&prev.end===start&&prev.path===path)prev.end=end;
        else out.push({start,end,path,handover:prev?.end===start});
      }
      if(!(end>start))throw Error('Invalid relay contact interval.');
      start=end;
    }
  }
  return out;
}
export function serviceAt(windows,time){
  // Choose the new route at an exact handover, also on reverse seeks.
  let lo=0,hi=windows.length;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2);
    if(windows[mid].end<=time)lo=mid+1;else hi=mid;
  }
  return windows[lo]?.start<=time?windows[lo]:null;
}

// Partition a complete scenario in linear time. A gap in the known domain
// must never count as a failed link, a hidden guide or a missed observation.
export function windowTimeline({start,end},{known,windows}){
  const segments=[];
  let activeMs=0,knownMs=0,handovers=0,index=0;
  const push=(start,end,state,w)=>{
    if(end<=start)return;
    const previous=segments.at(-1),path=w?.path;
    if(previous?.state===state&&previous.path===path&&previous.end===start)previous.end=end;
    else{
      const row={start,end,state};
      if(path!=null){
        row.path=path;
        row.handover=previous?.state==='active'&&previous.path!==path&&previous.end===start;
        if(row.handover)handovers++;
      }
      segments.push(row);
    }
    if(state==='active')activeMs+=end-start;
    if(state!=='unknown')knownMs+=end-start;
  };
  let cursor=start;
  for(const band of known){
    const a=Math.max(cursor,band.start),b=Math.min(end,band.end);
    if(b<=a)continue;
    push(cursor,a,'unknown');cursor=a;
    while(index<windows.length&&windows[index].start<b){
      const w=windows[index],lo=Math.max(cursor,w.start),hi=Math.min(b,w.end);
      if(hi>lo){
        push(cursor,lo,'inactive');push(lo,hi,'active',w);cursor=hi;
      }
      if(w.end>b)break;
      index++;
    }
    push(cursor,b,'inactive');cursor=b;
  }
  push(cursor,end,'unknown');
  return {start,end,segments,activeMs,knownMs,handovers};
}
