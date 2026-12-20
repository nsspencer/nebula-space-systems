import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {createScenario,analyzeLunar,lunarEstimate,lunarRecipe,applyActions,createEvaluator,buildGraph,
  lunarFields,exportScenario,importScenario,newEngine,orbitAt,bodies,lunarFrame} from '../analysis.mjs';
import {elapsedSeconds,surfacePoint} from '../public/body-services.mjs';
import {norm,sub,dot} from '../public/component-math.mjs';
import {config,initial,ref,compare,start,end,relayCmd,policy,earthCase,compareEarth} from './lunar-case.mjs';

const request={...config,relayCommand:relayCmd};
const evaluate=project=>createEvaluator({project,library,objects:buildGraph(project).objects,astronomy});
test('Orekit 13.1.9 independent Moon, station, relay, eclipse samples and events',()=>{
  const progress=[],result=analyzeLunar(request,{progress:x=>progress.push(x)});
  const report=compare(result);
  assert.equal(report.counts.contactSeconds,48);
  assert.equal(progress.at(-1),100);
  assert.ok(progress.every((p,i)=>!i||p>progress[i-1]));
  const dense=analyzeLunar({...request,searchSeconds:7.5,stepSeconds:137},{retain:false});
  assert.deepEqual(dense.events,result.events);
  assert.equal(dense.samples.length,0);
});
test('full scenario roundtrip, units and all native Workbench events reproduce the wizard',()=>{
  const source=initial(),project=applyActions(source,lunarRecipe(config)).project;
  assert.deepEqual(project.records,source.records);
  assert.equal(source.lab?.nodes?.length??0,0);
  const saved=importScenario(exportScenario(project,{includePrivate:true}));
  const c=evaluate(saved),graph=buildGraph(saved);
  const result=analyzeLunar({...config,relay:saved.records[0]});
  for(const [k,[,unit]] of Object.entries(lunarFields)){
    const id=config.id+'-'+k;
    assert.equal(graph.unit(id),unit);
    for(const [t,r] of result.samples)assert.equal(c.at(id,t),r[k],id+' '+t);
  }
  for(const [kind,sequence] of Object.entries(ref.events)){
    const times=c.intervals('selene-'+kind,start,end,15).flatMap(v=>[v.start,v.end]).filter(t=>t>start&&t<end);
    assert.equal(times.length,sequence.length,kind);
    for(const [i,t] of times.entries())assert.ok(Math.abs((t-start)/1000-sequence[i][0])<=policy.tolerances.contactSeconds);
  }
  const report=newEngine(library,astronomy).run(saved,{id:'selene-report'});
  assert.equal(report.series.length,20);
  assert.equal(report.eventStep,config.searchSeconds);
  assert.equal(report.series[0].values.length,result.samples.length);
  assert.ok(report.series.every(s=>s.provenance));
});
test('independent Earth transit compares Earth outer and inner shadow margins and contacts',()=>{
  const epoch=Date.parse(earthCase.epoch),stop=epoch+earthCase.hours*3600000;
  const actual=analyzeLunar({...request,epoch,start:epoch,end:stop,relayCommand:{...relayCmd,spec:{...relayCmd.spec,epoch}}});
  const score=compareEarth(actual);
  assert.equal(score.contacts,8);
  console.log(score);
});
test('eclipse and station analyses are usable without Earth assets or a dummy relay',()=>{
  const doc=lunarRecipe(config);
  const commands=doc.commands.filter(c=>['lunarOrbit','lunarStation','lunarValue','lunarStationValue'].includes(c.spec.op));
  const p=applyActions(createScenario({start,end}),{version:1,commands}).project;
  const c=evaluate(p);
  assert.ok(c.at('selene-stationElevationDeg',start+900000)>87);
  assert.ok(c.at('selene-altitudeKm',start)>110);
  assert.ok(Number.isFinite(c.at('selene-sunMarginDeg',start)));
  assert.equal(p.records.length,0);
});
test('epoch in TT, GCRF basis, mass parameter and surface radius are independently selectable',()=>{
  const before=Date.parse('2016-12-31T23:59:59Z'),after=before+1000;
  assert.equal(elapsedSeconds(before,after),2);
  for(const body of [bodies.moon,bodies.earth]){
    const p={...config.orbit,axisKm:body.radiusKm+200,eccentricity:0};
    const a=orbitAt(p,before,after,body),b=orbitAt({...p,epochOffsetS:-2},before,before,body);
    assert.ok(norm(sub(a.position,b.position))<1e-9);
    assert.ok(Math.abs(dot(a.velocity,a.position))<1e-8);
    assert.ok(Math.abs(norm(a.velocity)-Math.sqrt(body.muKm3s2/p.axisKm))<1e-11);
    assert.ok(Math.abs(norm(surfacePoint(config.station,lunarFrame(before).axes,body))-body.radiusKm)<1e-8);
  }
});
test('outside span, out of range, collision and absent spacecraft fail explicitly',()=>{
  assert.throws(()=>analyzeLunar({...request,start:start-1000}),/No relay trajectory/);
  assert.throws(()=>analyzeLunar(config),/Select an Earth spacecraft/);
  assert.throws(()=>lunarFrame(Date.parse('2170-01-01T00:00Z')),/DE440/);
  assert.throws(()=>analyzeLunar({...request,orbit:{...request.orbit,eccentricity:.2}}),/Periapsis/);
  assert.throws(()=>lunarEstimate({...request,mask:-1}),/elevation/);
  assert.throws(()=>lunarEstimate({...request,searchSeconds:0}),/positive/);
});
test('streaming emits exact boundary samples without retaining rows',()=>{
  const times=[],r=analyzeLunar({...request,end:start+275001},{sample:t=>times.push(t),retain:false});
  assert.deepEqual(times,[start,start+120000,start+240000,start+275001]);
  assert.equal(r.samples.length,0);
  assert.equal(lunarEstimate({...request,end:start+275001}).rows,4);
});
