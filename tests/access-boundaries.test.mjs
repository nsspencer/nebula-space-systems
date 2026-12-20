import assert from 'node:assert/strict';
import test from 'node:test';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {applyActions,createScenario,newEngine} from '../analysis.mjs';
const start=Date.UTC(2026,11,15),end=start+86400000;
const from='sat:3000000701',to='point:honolulu';
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const vehicle=insert('vehicle',from,{name:'Pacific relay',kind:'ideal',epoch:start,perigeeKm:35786,inclination:0,raan:0,anomaly:300});
const station=insert('point',to,{label:'Honolulu',latitude:21.31,longitude:-157.86,heightKm:0});
const request={mode:'intervals',id:'contact',stepSeconds:60};
const run=(spec={},asset=vehicle,extra=[],duration=end-start,stepSeconds=60)=>{
  const commands=[asset,station,...extra,insert('access','contact',{name:'Contact',from,to,mask:10,...spec})];
  const result=applyActions(createScenario({start,end:start+duration}),{version:1,commands,request:{...request,stepSeconds}});
  return newEngine(library,astronomy).run(result.project,result.request);
};
const leo={...vehicle,spec:{...vehicle.spec,perigeeKm:530,inclination:50,raan:18,anomaly:30}};
const sensor=insert('provider','observation',{name:'Site readiness',kind:'series',source:'synthetic',revision:'gap',unit:'m',frame:'Scalar',
  from:start,until:start+60000,gapSeconds:15,samples:[0,10000,40000,50000,60000].map(t=>[start+t,1])});
const gate=insert('component','valid',{name:'Valid readiness',op:'threshold',refs:{value:'observation'},params:{relation:'gte',threshold:0}});

test('continuous GEO access is clipped by the scenario, including both ends of the 24 h Honolulu case',()=>{
  const r=run({seconds:60});
  assert.deepEqual(r.yes,[{start,end}]);
  assert.deepEqual(r.boundaries,[{start:{kind:'scenario',label:'Scenario start'},end:{kind:'scenario',label:'Scenario end'}}]);
  assert.equal(r.run.settings.access.mask,10);
  assert.equal(r.run.settings.access.seconds,60);
  assert.equal(r.run.settings.eventStep,60);
  assert.equal(r.run.settings.boundaryMs,1);
  const empty=run({seconds:60,mask:89});
  assert.deepEqual(empty.yes,[]);
  assert.deepEqual(empty.boundaries,[]);
  assert.notEqual(empty.run.revision,r.run.revision);
  assert.equal(empty.run.settings.access.mask,89);
});

test('custom UTC millisecond cuts override physical attribution only at clipped edges',()=>{
  const pass=run({},leo).yes[0];
  for(const [a,b] of [[1,0],[0,1],[1,1]]){
    const period={start:pass.start+(a?1234:-4000),end:pass.end+(b?-2345:4000)};
    const r=run({period},leo);
    assert.deepEqual(r.yes,[{start:Math.max(pass.start,period.start),end:Math.min(pass.end,period.end)}]);
    assert.equal(r.boundaries[0].start.label,a?'Custom period start':'Above mask');
    assert.equal(r.boundaries[0].end.label,b?'Custom period end':'Above mask');
    assert.deepEqual(r.run.settings.access.period,period);
  }
  const equal=run({period:pass},leo);
  assert.equal(equal.boundaries[0].start.kind,'period');
  assert.equal(equal.boundaries[0].end.kind,'period');
});

test('simultaneous mask and geometric crossings remain distinct from a gate 1 ms later',()=>{
  const horizon=run({mask:0},leo);
  assert.ok(horizon.yes.length>0);
  for(const edges of horizon.boundaries)for(const edge of [edges.start,edges.end]){
    assert.equal(edge.kind,'constraint');
    assert.deepEqual(edge.limits.map(v=>v.id),['contact-geometry','contact-mask']);
  }
  const pass=horizon.yes[0];
  const shift=insert('component','schedule',{name:'Station hours',op:'window',params:{
    startSeconds:(pass.start-start+1)/1000,endSeconds:(pass.end-start-1)/1000}});
  const r=run({mask:0,extra:'schedule'},leo,[shift]);
  assert.deepEqual(r.yes,[{start:pass.start+1,end:pass.end-1}]);
  assert.equal(r.boundaries[0].start.label,'Station hours');
  assert.equal(r.boundaries[0].end.label,'Station hours');
});

test('the access geometry component distinguishes range-limited events from horizon crossings',()=>{
  const r=run({maxRangeKm:1200},leo);
  assert.ok(r.yes.length>0);
  for(const {start,end} of r.boundaries){
    assert.equal(start.label,'Range limit (1200 km)');
    assert.equal(end.label,start.label);
  }
});

test('a gap between known data spans clips both adjoining passes',()=>{
  const r=run({extra:'valid'},vehicle,[sensor,gate],60000,1);
  assert.deepEqual(r.yes,[{start,end:start+10001},{start:start+40000,end:start+60000}]);
  assert.deepEqual(r.known,r.yes);
  assert.deepEqual(r.boundaries[0].end,{kind:'unavailable',label:'Data ends',missing:['valid']});
  assert.deepEqual(r.boundaries[1].start,{kind:'unavailable',label:'Data resumes',missing:['valid']});
});

test('a coincident data boundary and known mask crossing remain unresolved even when AND is known false before entry',()=>{
  const first=run({},leo).yes[0];
  const data={...sensor,spec:{...sensor.spec,from:first.start,until:end,gapSeconds:90000,samples:[[start,1],[end,1]]}};
  const r=run({extra:'valid'},leo,[data,gate]);
  assert.deepEqual(r.yes[0],first);
  const edge=r.boundaries[0].start;
  assert.equal(edge.kind,'unresolved');
  assert.deepEqual(edge.missing,['valid']);
  assert.deepEqual(edge.limits.map(v=>v.id),['contact-mask']);
  assert.equal(r.boundaries[0].end.kind,'constraint');
});

test('interval command defaults to scenario event cadence, rejects a non-event and preserves the input document',()=>{
  const doc={version:1,commands:[vehicle,station,insert('access','contact',{from,to,name:'Contact'})],
    request:{mode:'intervals',id:'contact'}};
  const p=createScenario({start,end});
  p.workspace={...p.workspace,calculation:{eventStep:41}};
  const result=applyActions(p,doc);
  assert.equal(result.request.stepSeconds,41);
  assert.equal(result.request.includeRun,true);
  assert.deepEqual(doc.request,{mode:'intervals',id:'contact'});
  assert.throws(()=>applyActions(p,{...doc,request:{...doc.request,id:from}}),/condition or interval/);
});
