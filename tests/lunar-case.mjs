import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createScenario,applyActions} from '../analysis.mjs';
const read=file=>readFileSync(new URL('../validation/'+file,import.meta.url));
const hash=file=>createHash('sha256').update(read(file)).digest('hex');
export const policy=JSON.parse(read('inputs/lunar-policy.json')),ref=JSON.parse(read('inputs/lunar-reference.json'));
export const earthCase=JSON.parse(read('inputs/lunar-earth-policy.json'));
export function compareEarth(actual){
  const fixed=JSON.parse(read('inputs/lunar-earth-reference.json'));
  assert.equal(fixed.policy,hash('inputs/lunar-earth-policy.json'));
  assert.equal(fixed.generator,hash('lunar-earth-orekit.py'));
  assert.equal(actual.start,Date.parse(earthCase.epoch));
  assert.equal(actual.samples.length,fixed.samples.length);
  let maxAngleDeg=0,maxSeconds=0,contacts=0;
  for(const [i,[outer,inner]] of fixed.samples.entries()){
    const [t,v]=actual.samples[i];
    assert.equal(t,actual.start+i*policy.stepSeconds*1000);
    maxAngleDeg=Math.max(maxAngleDeg,Math.abs(v.earthShadowDeg-outer),Math.abs(v.earthUmbraDeg-inner));
  }
  for(const [kind,seq] of Object.entries(fixed.events)){
    assert.ok(seq.length>=earthCase.minimumContactsPerCondition);
    assert.equal(actual.events[kind].length,seq.length);
    for(const [i,[t,flag]] of seq.entries()){
      const [s,on]=actual.events[kind][i];assert.equal(on,flag);
      maxSeconds=Math.max(maxSeconds,Math.abs(s-t));contacts++;
    }
  }
  assert.ok(maxAngleDeg<=policy.tolerances.sunMarginDeg,String(maxAngleDeg));
  assert.ok(maxSeconds<=policy.tolerances.contactSeconds,String(maxSeconds));
  return {epoch:earthCase.epoch,samples:actual.samples.length,contacts,maxAngleDeg,maxSeconds};
}
export const start=Date.parse(policy.epoch),end=start+policy.hours*3600000;
export const relayId='sat:3000000290',relayCmd={action:'insert',id:relayId,kind:'vehicle',
  spec:{kind:'ideal',epoch:start,name:'Equatorial relay',propagator:'two-body',definition:{
    sourceType:'keplerian',anomalyType:'mean',...policy.relay}}};
export const initial=()=>applyActions(createScenario({start,end}),{version:1,commands:[relayCmd]}).project;
export const config={name:'Selene',id:'selene',relayId,start,end,epoch:start,orbit:policy.orbit,station:ref.station,
  stepSeconds:policy.stepSeconds,searchSeconds:policy.searchSeconds,mask:policy.mask};
export function compare(actual){
  assert.equal(ref.policy,hash('inputs/lunar-policy.json'));
  assert.equal(ref.generator,hash('lunar-orekit.py'));
  const worst={},counts={},contacts={};
  function record(key,error){
    assert.ok(Number.isFinite(error),'Missing '+key);
    worst[key]=Math.max(worst[key]??0,Math.abs(error));
    counts[key]=(counts[key]??0)+1;
  }
  assert.equal(actual.samples.length,ref.samples.length);
  for(const [i,[t,r]] of ref.samples.entries()){
    const [when,v]=actual.samples[i];
    assert.equal(when,start+t*1000);
    for(const key of ['moonRelative','earthGcrf','earthTeme','relayGcrf','stationGcrf'])
      record(key+'M',1000*Math.hypot(...v[key].map((x,j)=>x-r[key][j])));
    for(const key of ['latitudeDeg','longitudeDeg','stationElevationDeg','sunMarginDeg'])
      record(key,key==='longitudeDeg'?(v[key]-r[key]+540)%360-180:v[key]-r[key]);
    record('sunMarginDeg',v.umbraMarginDeg-r.umbraMarginDeg);
    record('relayRangeM',1000*(v.relayRangeKm-r.relayRangeKm));
    assert.equal(v.sight,r.sight);
  }
  for(const [kind,sequence] of Object.entries(ref.events)){
    assert.equal(actual.events[kind].length,sequence.length,kind+' count');
    contacts[kind]={edges:sequence.length,maxSeconds:0};
    for(const [i,[offset,entered]] of sequence.entries()){
      const [s,flag]=actual.events[kind][i];
      assert.equal(entered,flag);
      contacts[kind].maxSeconds=Math.max(contacts[kind].maxSeconds,Math.abs(offset-s));
      record('contactSeconds',s-offset);
    }
  }
  const failures=Object.keys(policy.tolerances).filter(k=>!(worst[k]<=policy.tolerances[k]));
  const stats={version:ref.version,policy:ref.policy,archive:ref.archive,counts,worst,contacts,tolerances:policy.tolerances,failures};
  assert.deepEqual(failures,[],JSON.stringify(stats));
  return stats;
}
