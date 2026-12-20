import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import { createVehicle } from '../public/vehicles.mjs';
import { createScenario, exportScenario, importScenario } from '../public/scenarios.mjs';
import { missionSummary, EARTH_MU as MU } from '../public/trajectory.mjs';
import { satelliteRecord, stateAt } from '../public/astro.mjs';
import { createEvaluator } from '../public/components.mjs';
import { buildGraph, newEngine } from '../public/lab-engine.mjs';
import { fieldsFor, materialize } from '../public/studio-catalog.mjs';
import { makeNode } from '../public/studio-script.mjs';
import { labTradeOptions, labTradeProject, solveLabTrade } from '../public/lab-trade.mjs';

const epoch=Date.UTC(2026,1,10,17),R=6378.137,id='3000000056',owner='sat:'+id;
const coast=seconds=>({type:'coast',seconds});
const transfer=[{type:'transfer',altitudeKm:900,name:'Private first burn'},{type:'coast',stop:'apogee'},{type:'circularize'}];
const finite={type:'finite',seconds:133.33,direction:[.3,.97,-.22],thrustN:15};
const vehicle=(segments,options={})=>createVehicle({
  name:'Surveyor',epoch,id,kind:'ideal',perigeeKm:550,inclination:0,
  sequence:{massKg:100,propellantKg:20,ispSeconds:310,segments},...options,
},library);
const close=(v,expected,tol)=>assert.ok(Math.abs(v-expected)<tol,v+' vs '+expected);
const stateVector=s=>[...Object.values(s.position),...Object.values(s.velocity)];

test('Tidewatch targets the propagated J2 apsis, legacy targets retain their original ellipse',()=>{
  const p={perigeeKm:475,inclination:97.55,raan:285,propagator:'j2'};
  const sequence=[{type:'transfer',altitudeKm:550},...transfer.slice(1)];
  const old=satelliteRecord(vehicle(sequence,p),library).mission.segments;
  close(old[0].apogeeKm,550,1e-6);
  assert.ok(old[2].apogeeKm<545);
  for(const [altitudeKm,stop] of [[550,'apogee'],[405,'perigee']]){
    const transfer={type:'transfer',altitudeKm,targeting:'propagated'};
    const record=vehicle([transfer,{type:'coast',stop},{type:'circularize'}],p);
    const [a,b,c]=satelliteRecord(record,library).mission.segments;
    assert.equal(a.apsisTime,b.end);
    close(a.residualM,0,.01);
    close(Math.hypot(...Object.values(b.state.position))-R,altitudeKm,1e-5);
    close(c.perigeeKm,altitudeKm,1e-5);
    close(c.apogeeKm,altitudeKm,1e-5);
  }
});

test('opposite apsis solve and circularization match the analytic coplanar transfer',()=>{
  const orbit=satelliteRecord(vehicle(transfer),library);
  const [first,middle,last]=orbit.mission.segments;
  const a=R+550,b=R+900,axis=(a+b)/2;
  const d1=(Math.sqrt(MU*(2/a-1/axis))-Math.sqrt(MU/a))*1000;
  const d2=(Math.sqrt(MU/b)-Math.sqrt(MU*(2/b-1/axis)))*1000;
  close(first.deltaVMps,d1,1e-6);
  close(first.residualM,0,1e-5);
  close(middle.end-epoch,1000*Math.PI*Math.sqrt(axis**3/MU),1.01);
  close(last.deltaVMps,d2,1e-6);
  close(last.perigeeKm,900,1e-7);
  close(last.apogeeKm,900,1e-7);
  close(last.massKg,100*Math.exp(-(d1+d2)/(9.80665*310)),1e-7);
  const after=stateAt(orbit,last.end,library);
  close(Math.hypot(...Object.values(after.velocity)),Math.sqrt(MU/b),1e-10);
  const far=stateVector(stateAt(orbit,epoch+86400000,library));
  close(Math.hypot(...far.slice(0,3)),b,1e-7);
  stateAt(orbit,epoch+70000,library);
  assert.deepEqual(stateVector(stateAt(orbit,epoch+86400000,library)),far);
});

test('long coasts, impulses and event searches continue after the first month',()=>{
  const record=vehicle([coast(100*86400),{type:'impulse',ricMps:[0,2,0]},
    {type:'coast',stop:'custom',stepSeconds:10,maxSeconds:100*86400,
      stops:[{formula:'t',target:60,direction:'increasing'}]}]);
  const rows=missionSummary(record);
  assert.equal(rows[1].end,epoch+100*86400000);
  assert.equal(rows[2].end,epoch+100*86400000+60000);
  assert.equal(rows[2].cumulativeDeltaVMps,2);
});

test('continuous RIC thrust matches independent SciPy Radau integration with mass depletion',()=>{
  // solve_ivp(Radau,rtol=1e-12,atol=1e-13), 133.33 s with
  // r=(6928.137,0,0), v=(0,sqrt(mu/r),0), 15 N, m(t)=100−15t/(310 g0).
  const reference=[6854.78158976733,1008.9942237041715,-.28269192627695544,-1.0988253817178608,7.52345152825828,-.004239417104973589];
  for(const options of [{},{propagator:'advanced',forces:{gravity:0,sun:false,moon:false,srp:false,massKg:100}}]){
    const orbit=satelliteRecord(vehicle([finite],options),library);
    const t=epoch+133330;
    const checkpoint=orbit.mission.at(epoch+60000);
    close(checkpoint.massKg,100-15*60/(9.80665*310),1e-10);
    assert.equal(checkpoint.thrustN,15);
    assert.equal(orbit.mission.at(t).thrustN,0);
    const actual=stateVector(stateAt(orbit,t,library));
    actual.forEach((v,i)=>close(v,reference[i],i<3?2e-8:1e-10));
    close(orbit.mission.at(t).deltaVMps,9.80665*310*Math.log(100/orbit.mission.at(t).massKg),1e-10);
  }
});

test('nodes and impulses preserve the boundary convention across all four propagation models',()=>{
  for(const propagator of ['two-body','j2','j3','advanced']){
    const orbit=satelliteRecord(vehicle([{type:'coast',stop:'descending'},{type:'impulse',ricMps:[0,12,4]},finite,{type:'coast',stop:'ascending'}],
      {inclination:61,propagator}),library);
    const rows=orbit.mission.segments;
    assert.ok(rows[0].end>epoch+2500000);
    assert.ok(rows[0].state.position.z<=0 && rows[3].state.position.z>=0);
    assert.ok(stateAt(orbit,rows[0].end-1,library).position.z>0);
    assert.ok(stateAt(orbit,rows[3].end-1,library).position.z<0);
    const boundary=stateAt(orbit,rows[0].end,library);
    const v=Object.values(rows[0].state.velocity);
    close(1000*Math.hypot(...Object.values(boundary.velocity).map((x,i)=>x-v[i])),Math.hypot(12,4),1e-6);
    assert.equal(orbit.mission.at(rows[0].end).thrustN,15);
    assert.equal(orbit.mission.at(rows[3].end+1).segmentName,'Final coast');
  }
});

test('mission definitions survive private and redacted scenario export, with usable Workbench history',()=>{
  const record=vehicle([coast(10),finite,...transfer]);
  const ops=['missionMass','missionFuel','missionDeltaV','missionSegment','missionThrust'];
  const nodes=ops.map(op=>makeNode(op,op,{refs:{satellite:owner}}));
  const project=createScenario({records:[record],start:epoch,end:epoch+86400000,lab:{nodes}});
  const privateCopy=importScenario(exportScenario(project,{includePrivate:true}));
  assert.deepEqual(privateCopy.records[0],record);
  const portable=exportScenario(project);
  assert.ok(!portable.includes('Private first burn'));
  const redacted=importScenario(portable);
  assert.equal(missionSummary(redacted.records[0]).at(-1).massKg,missionSummary(record).at(-1).massKg);
  const graph=buildGraph(privateCopy);
  const providers=fieldsFor(graph,owner).filter(f=>f.group==='Mission sequence');
  // This legacy burn has an orbital force direction and no defined body axis.
  assert.deepEqual(providers.map(f=>f.node.op).sort(),[...ops,'missionThrustDirection'].sort());
  const ev=createEvaluator({project:privateCopy,library,objects:graph.objects});
  assert.deepEqual(ops.map(op=>ev.at(op,epoch)),[100,20,0,1,0]);
  const active=ops.map(op=>ev.at(op,epoch+30000));
  assert.ok(active[0]<100&&active[1]<20&&active[2]>0);
  assert.equal(active[3],2);
  assert.equal(active[4],15);
});

test('invalid events, unsupported orbits and exhausted propellant fail at their source',()=>{
  assert.throws(()=>vehicle([{type:'coast',stop:'apogee'}]),/circular orbit/);
  assert.throws(()=>vehicle([{type:'coast',stop:'ascending'}]),/Equatorial/);
  assert.throws(()=>vehicle([{...finite,direction:[0,0,0]}]),/nonzero/);
  assert.throws(()=>vehicle([{...finite,thrustN:1000}]),/Insufficient propellant/);
  assert.throws(()=>vehicle([{type:'impulse',ricMps:[0,1000,0]}]),/Insufficient propellant/);
  assert.throws(()=>vehicle([{type:'impulse',ricMps:[0,-500,0]}]),/bound Earth orbit/);
  assert.throws(()=>vehicle([coast(8*86400)],{propagator:'advanced',forces:{arcDays:7}}),/exceeds/);
  assert.throws(()=>vehicle([coast(1)],{kind:'tle'}),/designed orbit/);
  assert.throws(()=>vehicle([coast(1)],{propagator:'advanced',forces:{massKg:500}}),/Match the initial mass/);
});

test('a mission trade varies mass and target altitude, preserving the segment binding and original project',()=>{
  const record=vehicle(transfer,{propagator:'advanced',forces:{gravity:0,srp:false,sun:false,moon:false}});
  const fuel=makeNode('remaining','missionFuel',{refs:{satellite:owner}});
  const project=createScenario({records:[record],start:epoch,end:epoch+7200000,lab:{nodes:[fuel]}});
  const fields=labTradeOptions(buildGraph(project)).inputs;
  assert.ok(fields.some(f=>f.key==='seq1_altitudeKm'&&f.value===900));
  const recipe={dimensions:[{node:owner,key:'seq1_altitudeKm',values:[700,900]},{node:owner,key:'seq_massKg',values:[100,125]}],
    metrics:[{node:'remaining',stat:'final',direction:'max'}],stepSeconds:60};
  const result=solveLabTrade(project,recipe,library);
  assert.equal(result.rows.length,4);
  assert.ok(result.rows.every(row=>row.m0>0&&row.m0<20));
  const best=labTradeProject(project,recipe,0,library),worst=labTradeProject(project,recipe,3,library);
  assert.equal(best.records[0][16].sequence.segments[0].altitudeKm,700);
  assert.equal(worst.records[0][16].forces.massKg,125);
  assert.equal(worst.records[0][16].sequence.massKg,125);
  assert.ok(missionSummary(best.records[0]).at(-1).propellantKg>missionSummary(worst.records[0]).at(-1).propellantKg);
  assert.equal(project.records[0][16].sequence.segments[0].altitudeKm,900);
  assert.equal(project.records[0][16].forces.massKg,100);
});

test('mission windows use stable IDs and exact boundaries through edits, clipping and report sampling',()=>{
  const segments=[{...coast(7.225),uid:10},{...finite,uid:43,seconds:.037},{...coast(20),uid:13},
    {type:'impulse',uid:42,ricMps:[0,2,0]}];
  const start=epoch-30000,end=epoch+600000;
  const project=createScenario({records:[vehicle(segments)],start,end});
  const graph=buildGraph(project),lab=structuredClone(graph.lab);
  const windows=fieldsFor(graph,owner).filter(f=>f.node.op==='missionWindow');
  assert.deepEqual(windows.map(f=>f.node.params.uid),[10,43,13]);
  assert.notEqual(windows[0].node.name,windows[2].node.name);
  const id=materialize(lab,windows[1],graph);
  assert.equal(materialize(lab,windows[1],graph),id);
  const elapsed=makeNode('clock','elapsed');
  lab.nodes.push(elapsed,makeNode('outside','not',{refs:{source:id}}));
  lab.reports.push({id:'history',name:'During burn',stepSeconds:300,channels:['clock'],selection:{eventStep:240,intervalId:id}});
  const p={...project,lab},engine=newEngine(library);
  const evaluator=createEvaluator({project:p,objects:buildGraph(p).objects,library});
  assert.deepEqual(evaluator.intervalSets(id,250),{yes:[{start:epoch+7225,end:epoch+7262}],known:[{start:epoch,end}]});
  assert.equal(evaluator.at('outside',epoch-1),null);
  assert.equal(evaluator.at(id,epoch+7225),true);
  assert.equal(evaluator.at(id,epoch+7262),false);
  assert.deepEqual(engine.run(p,{id:'history'}).times,[epoch+7225,epoch+7262]);
  const reorder={...p,records:[vehicle([segments[2],segments[1],segments[0],segments[3]])]};
  assert.deepEqual(engine.run(reorder,{id:'history'}).times,[epoch+20000,epoch+20037]);
  const rebound=fieldsFor(buildGraph(reorder),owner).find(f=>f.key===windows[1].key);
  assert.equal(rebound.node.id,id);
  const clipped={...reorder,start:epoch+20005,time:epoch+20005};
  assert.deepEqual(engine.run(clipped,{id:'history'}).times,[epoch+20005,epoch+20037]);
  assert.throws(()=>buildGraph({...p,records:[vehicle([segments[0],segments[2]])]}),/missing mission segment 43/);
  assert.throws(()=>buildGraph({...p,records:[vehicle([{...segments[3],uid:43}])]}),/zero duration/);
});

test('event-based coast window starts at the transfer impulse and ends on the solved apsis',()=>{
  const record=vehicle(transfer),end=epoch+7200000;
  const p=createScenario({records:[record],start:epoch,end});
  const g=buildGraph(p),lab=structuredClone(g.lab);
  const field=fieldsFor(g,owner).find(f=>f.node.op==='missionWindow');
  const id=materialize(lab,field,g);
  const result=newEngine(library).run({...p,lab},{id,mode:'intervals',stepSeconds:7200});
  assert.deepEqual(result.yes,[{start:epoch,end:missionSummary(record)[1].end}]);
});

test('long histories are sized before expansion and stream in the original nested order', async()=>{
  const {normalizeSequence,sequenceEstimate,sequenceSteps}=await import('../public/mission-sequence.mjs');
  const base={massKg:100,propellantKg:20,ispSeconds:310};
  const many=normalizeSequence({...base,segments:[{type:'repeat',count:100000000,segments:[coast(1),coast(5)]}]});
  assert.equal(sequenceEstimate(many).count,200000000);
  assert.equal(sequenceEstimate(many).elapsedMs,600000000000);
  assert.equal(sequenceSteps(many).next().value.occurrence,1);
  assert.throws(()=>normalizeSequence({...many,repeats:[{...many.repeats[0],count:2**31}]}),/address range/);
  let part=coast(1);
  for(let i=0;i<10;i++)part={type:'repeat',count:2,segments:[part]};
  const plan=normalizeSequence({...base,segments:[part,...Array.from({length:100},()=>coast(1))]});
  assert.equal(sequenceEstimate(plan).count,1124);
  assert.equal(sequenceEstimate(plan).depth,10);
  const rows=[...sequenceSteps(plan)];
  assert.deepEqual(rows[1023].passes,Array(10).fill(2));
  const orbit=satelliteRecord(vehicle([part,coast(10)]),library);
  for(const i of [1023,0,500,1024,9]){
    const t=epoch+i*1000;
    assert.equal(orbit.mission.at(t).segmentIndex,i+1);
    assert.equal(orbit.mission.at(t).massKg,100);
    assert.equal(orbit.mission.at(t).deltaVMps,0);
  }
});

test('eight days of continuous low thrust retain exact mass accounting across a multi-day burn',()=>{
  const seconds=8*86400,thrustN=.001;
  const r=vehicle([{...finite,seconds,thrustN,direction:[0,1,0]}]);
  const orbit=satelliteRecord(r,library);
  for(const t of [seconds,seconds/2,12,seconds-1]){
    const state=orbit.mission.at(epoch+t*1000),mass=100-t*thrustN/(9.80665*310);
    close(state.massKg,mass,1e-10);
    close(state.deltaVMps,9.80665*310*Math.log(100/mass),1e-9);
    assert.equal(state.thrustN,t===seconds?0:thrustN);
    assert.ok(stateVector(stateAt(orbit,epoch+t*1000,library)).every(Number.isFinite));
  }
});

test('an advanced coast hands the integrated endpoint to both finite and impulsive starts',()=>{
  const settings={gravity:8,iau:true,inertialAxes:true,srp:true,solidTides:true,relativity:true};
  const make=(burn,exactIgnition)=>{
    const record=vehicle([coast(2490),burn],{inclination:52,raan:79,anomaly:348,propagator:'advanced',forces:settings});
    if(exactIgnition!=null)record[16].sequence.exactIgnition=exactIgnition;
    return satelliteRecord(record,library).mission;
  };
  for(const burn of [finite,{type:'impulse',ricMps:[0,0.5,0]}]){
    const fixed=make(burn),old=make(burn,false),explicit=make(burn,true);
    const entry=fixed.segments[0],start=entry.end;
    assert.deepEqual(entry.state,explicit.segments[0].state);
    assert.equal(entry.massKg,old.segments[0].massKg);
    assert.deepEqual(fixed.at(start),old.at(start));
    assert.deepEqual(fixed.propagate(start-500),old.propagate(start-500));
    assert.notDeepEqual(entry.state.velocity,old.segments[0].state.velocity);
    assert.deepEqual(fixed.propagate(start+86400000),explicit.propagate(start+86400000));
    assert.deepEqual(fixed.propagate(start).position,entry.state.position);
  }
});
