// UTC in integer milliseconds. Event membership is half open. Sampled series
// include both refined endpoints and keep an independent index span per pass.
function check(ok,msg){if(!ok)throw new Error(msg);}
const validStep=n=>Number.isFinite(n)&&n>=0.1&&n<=86400;
export function validateTimeSelection(project,selection,objects) {
  if(selection==null)return;
  check(typeof selection==='object'&&!Array.isArray(selection),'Invalid time selection.');
  const {start=project.start,end=project.end,intervalId,eventStep=10,instants,edges}=selection;
  check([start,end].every(Number.isSafeInteger)&&start>=project.start&&end<=project.end&&start<end,
    'Choose a report period inside the scenario.');
  check(validStep(eventStep),'Choose an event search step between 0.1 and 86400 seconds.');
  if(selection.groupId)check(['condition','interval'].includes(objects.get(selection.groupId)?.type),'Select a valid grouping interval.');
  if(selection.timeId)check(!edges&&!instants&&objects.get(selection.timeId)?.op==='measurements','Choose a time series to supply sample instants.');
  if(selection.extrema)check(!edges&&!instants&&!selection.timeId&&['min','max','both'].includes(selection.extrema)&&
    objects.get(selection.peakId)?.type==='scalar','Choose a scalar to locate extrema.');
  if(intervalId!=null) {
    const source=objects.get(intervalId);
    check(source&&['interval','condition'].includes(source.type),'Select an existing condition or interval list.');
  }
  if(edges!=null)check(intervalId&&['entry','exit','both'].includes(edges),'Select an interval source for event instants.');
  if(instants!=null) {
    check(!edges&&Array.isArray(instants)&&instants.length>0&&
      instants.every((t,i)=>Number.isSafeInteger(t)&&t>=start&&t<=end&&(!i||t>instants[i-1])),
      'Supply strictly increasing UTC instants inside the report period.');
  }
}
export function clipIntervals(rows,start,end) {
  const clipped=[];
  for(const r of rows)if(r.start<end&&r.end>start)clipped.push({start:Math.max(start,r.start),end:Math.min(end,r.end)});
  return clipped;
}
// Refine each strict local extremum bracketed by three valid samples.
// Brackets never cross a pass boundary. Report the original event time
// array separately from a resampled curve.
export function peakTimes(schedule,at,mode){
  const result=[];
  const value=at;
  for(const pass of schedule.passes){
    const times=schedule.times.slice(pass.first,pass.after),values=times.map(value);
    for(let i=1;i<times.length-1;i++){
      const a=values[i-1],b=values[i],c=values[i+1];
      if(![a,b,c].every(Number.isFinite))continue;
      const sign=b>a&&b>=c?1:b<a&&b<=c?-1:0;
      if(!sign||mode==='max'&&sign<0||mode==='min'&&sign>0)continue;
      let l=times[i-1],r=times[i+1],best=times[i],score=sign*b,valid=true;
      while(r-l>3){
        const d=Math.floor((r-l)/3),x=l+d,y=r-d,u=value(x),v=value(y);
        if(!Number.isFinite(u)||!Number.isFinite(v)){valid=false;break;}
        if(sign*u>score){score=sign*u;best=x;}
        if(sign*v>score){score=sign*v;best=y;}
        if(sign*u<sign*v)l=x;else r=y;
      }
      if(!valid)continue;
      for(let t=l;t<=r;t++){const v=value(t);if(Number.isFinite(v)&&v*sign>score){best=t;score=v*sign;}}
      result.push(best);
    }
  }
  return [...new Set(result)].sort((a,b)=>a-b);
}
export function eventGroups(schedule,starts,series){
  const {start,end,passes}=schedule;
  const edges=[start,...starts.filter(t=>t>start&&t<end),end];
  // Each list is sorted and disjoint. Advance once instead of comparing every
  // event against every group, including groups with no data.
  function duration(rows){
    let j=0;
    return (a,b)=>{
      while(j<rows.length&&rows[j].end<=a)j++;
      let ms=0;
      for(let i=j;i<rows.length&&rows[i].start<b;i++)
        ms+=Math.max(0,Math.min(rows[i].end,b)-Math.max(rows[i].start,a));
      return ms/1000;
    };
  }
  const selected=duration(passes);
  const signals=series.filter(c=>c.intervals).map(c=>({id:c.id,name:c.name,seconds:duration(c.intervals),known:duration(c.known)}));
  return edges.slice(1).map((b,i)=>{
    const a=edges[i];
    return {start:a,end:b,selected:selected(a,b),events:signals.map(s=>({
      id:s.id,name:s.name,seconds:s.seconds(a,b),known:s.known(a,b)
    }))};
  });
}
// Plan for a worker result, retained values and a displayed copy. A vector
// includes its row object and three expanded display series. This estimate
// budgets the sample matrix only, not upstream propagation or export buffers.
export function reportBudget(channels,vectors=0) {
  const bytesPerRow=32+48*(channels-vectors)+256*vectors;
  const maxRows=Math.max(1,Math.floor(128*1024**2/bytesPerRow));
  const message=span=>'Estimated report exceeds 128 MiB. Use streaming for this period or a time step of at least '+
    Math.max(.1,Math.ceil(span/Math.max(1,maxRows-1))/1000)+' s to reduce memory.';
  return {bytesPerRow,maxRows,message};
}
export function reportEstimate(project,graph,request){
  const item=graph.items.get(request.id);
  if(!item||request.mode&&request.mode!=='run'||!item.op&&!item.channels)return null;
  const channels=item.channels??[item.id];
  const selection=request.selection??item.selection??{};
  const count=selection.instants?.length??Math.ceil(((selection.end??project.end)-(selection.start??project.start))/
    Math.round(1000*(request.stepSeconds??item.stepSeconds??1)))+1;
  const {bytesPerRow}=reportBudget(channels.length,channels.filter(id=>graph.items.get(id)?.type==='vector').length);
  return {count,bytesPerRow,bytes:count*bytesPerRow,estimate:!!(selection.intervalId||selection.timeId||selection.extrema)};
}
// Block indices are in the emitted schedule, never the source timeline.
// Clipping by UTC instead would change phase and duplicate pass boundaries.
export function sampleSchedule(project,selection,sets,step,channels,vectors=0,block) {
  const {start=project.start,end=project.end,instants,edges}=selection??{};
  const spans=sets?clipIntervals(sets.yes,start,end):[{start,end}];
  const known=sets?clipIntervals(sets.known,start,end):spans;
  const times=[],passes=[];
  const offset=block?.offset??0,count=block?.count??Number.MAX_SAFE_INTEGER;
  check(Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(count)&&count>0,'Invalid sample block.');
  check(Number.isSafeInteger(step)&&step>0,'Invalid report step.');
  let cursor=0,total=0;
  for(const {start:a,end:b} of spans){
    const first=times.length;
    let n,at;
    if(instants){
      while(cursor<instants.length&&instants[cursor]<a)cursor++;
      const i=cursor;
      while(cursor<instants.length&&instants[cursor]<=b)cursor++;
      n=cursor-i;at=j=>instants[i+j];
    }else if(edges){
      n=edges==='both'?2:1;at=j=>j||edges==='exit'?b:a;
    }else{
      n=Math.ceil((b-a)/step)+1;at=j=>j===n-1?b:a+j*step;
    }
    const until=Math.min(n,offset+count-total);
    for(let j=Math.max(0,offset-total);j<until;j++)times.push(at(j));
    total+=n;
    passes.push({start:a,end:b,first,after:times.length});
  }
  return {times,passes,start,end,known,...(block&&{block:{offset,count,total}})};
}
export function sampleIndex(times,t) {
  if(!times.length)return -1;
  let lo=0,hi=times.length-1;
  while(lo<hi){
    const m=(lo+hi)>>>1;
    if(times[m]<t)lo=m+1;else hi=m;
  }
  return lo>0&&t-times[lo-1]<=times[lo]-t?lo-1:lo;
}
export function passIndex(passes,t) {
  let a=0,b=passes.length;
  while(a<b){
    const mid=(a+b)>>>1;
    if(passes[mid].end<t)a=mid+1;else b=mid;
  }
  return passes[a]?.start<=t?a:-1;
}
// A list of event instants may have no samples in a qualifying pass. Do
// not borrow the last point of another pass for the linked cursor.
export function cursorIndex({times,passes,domains},t){
  if(domains){
    let best=-1;
    for(const d of domains){
      const local=cursorIndex(d,t);
      if(local<0)continue;
      const i=d.indices[local];
      if(best<0||Math.abs(times[i]-t)<Math.abs(times[best]-t))best=i;
    }
    return best;
  }
  const i=sampleIndex(times,t);
  if(!passes||i<0)return i;
  const pass=passes[passIndex(passes,t)];
  if(!pass||pass.after<=pass.first)return -1;
  return Math.min(pass.after-1,Math.max(pass.first,i));
}
// Integrate only adjacent valid samples, respecting held measurements.
export function summarizePass(pass,times,values,interpolation='linear') {
  let min=null,max=null,atMin=null,atMax=null,count=0,integral=0,seconds=0,sum=0;
  for(let j=pass.first;j<pass.after;j++){
    const v=values[j];
    if(!Number.isFinite(v))continue;
    if(min===null||v<min){min=v;atMin=times[j];}
    if(max===null||v>max){max=v;atMax=times[j];}
    count++;sum+=v;
    if(j>pass.first&&Number.isFinite(values[j-1])){
      const dt=(times[j]-times[j-1])/1000;
      integral+=dt*(interpolation==='hold'?values[j-1]:(v+values[j-1])/2);seconds+=dt;
    }
  }
  return {min,max,atMin,atMax,count,seconds,mean:count?sum/count:null,integral:seconds?integral:null};
}
