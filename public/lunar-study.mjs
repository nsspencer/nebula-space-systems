import {satelliteRecord,stateAt} from './astro.mjs';
import {createVehicle} from './vehicles.mjs';
import {lunarFrame,moonOrbiter,moonStation,lunarGeometry,checkOrbit} from './body-services.mjs';
import {lunarEvents,lunarFields} from './lunar-schema.mjs';

export function lunarEstimate({start,end,epoch=start,stepSeconds=30,searchSeconds=15,mask=0}){
  if(![start,end,epoch].every(Number.isSafeInteger)||start>=end)throw Error('Specify increasing UTC times in milliseconds.');
  if(!Number.isFinite(mask)||mask<0||mask>90)throw Error('Choose a lunar elevation mask from 0° to 90°.');
  const [step,search]=[stepSeconds,searchSeconds].map(s=>Math.round(1000*s));
  if(![step,search].every(s=>Number.isSafeInteger(s)&&s>0))throw Error('Use positive sampling and search intervals of at least 1 ms.');
  const rows=Math.ceil((end-start)/step)+1;
  return {step,search,rows,brackets:Math.ceil((end-start)/search),workingMiB:32+rows*1800/1048576};
}

export function analyzeLunar(input,library,{progress=()=>{},sample,retain=true}={}){
  const {orbit,station,start,end,epoch=start,mask=0,name='Moon'}=input;
  const relay=input.relay??(input.relayCommand&&createVehicle({...input.relayCommand.spec,id:input.relayCommand.id.slice(4)},library));
  const {step,search}=lunarEstimate(input);
  checkOrbit(orbit);
  if(!relay)throw Error('Select an Earth spacecraft with a valid trajectory throughout this interval.');
  const sat=satelliteRecord(relay,library);
  function at(t){
    const p=stateAt(sat,t,library)?.position;
    if(!p||![p.x,p.y,p.z].every(Number.isFinite))
      throw Error('No relay trajectory at '+new Date(t).toISOString()+'. Adjust the preview interval or choose another relay.');
    const f=lunarFrame(t);
    return lunarGeometry(f,moonOrbiter(orbit,epoch,f),moonStation(station,f),[p.x,p.y,p.z]);
  }
  const names=Object.keys(lunarEvents),events=Object.fromEntries(names.map(k=>[k,[]]));
  function active(k,row){
    const [,quantity,relation]=lunarEvents[k],limit=k==='station'?mask:0;
    return relation==='lte'?row[quantity]<=limit:row[quantity]>=limit;
  }
  // Search independently from output times. Each changed predicate gets
  // its own bracket, even when two contacts fall in the same interval.
  let previous=at(start),last=start,percent=-1;
  const samples=[],initial=Object.fromEntries(names.map(k=>[k,active(k,previous)]));
  function emit(t,row){
    if(retain)samples.push([t,row]);
    sample?.(t,row);
  }
  emit(start,previous);
  for(let nextSample=Math.min(start+step,end),nextSearch=Math.min(start+search,end);;){
    const t=Math.min(nextSample,nextSearch),current=at(t);
    if(nextSample===t){emit(t,current);nextSample=Math.min(end,t+step);}
    if(nextSearch===t){
      for(const k of names){
        const now=active(k,current);
        if(active(k,previous)===now)continue;
        let left=last,right=t;
        while(right-left>1){
          const mid=left+Math.floor((right-left)/2);
          if(active(k,at(mid))===now)right=mid;else left=mid;
        }
        events[k].push([(right-start)/1000,now]);
      }
      previous=current;last=t;nextSearch=Math.min(end,t+search);
    }
    const done=Math.floor((t-start)*100/(end-start));
    if(done>percent)progress(percent=done);
    if(t===end)break;
  }
  return {format:'orbital.lunar.v1',name,start,end,epoch,mask,stepSeconds:step/1000,searchSeconds:search/1000,
    frame:'Moon-centred GCRF two-body, DE440, IAU Moon spherical, Earth TEME relay',orbit,station,
    relay,fields:lunarFields,samples,initial,events,eventOrigin:'seconds from start, true on entry'};
}
