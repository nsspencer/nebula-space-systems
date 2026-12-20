import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {createScenario,applyActions,buildGraph,exportScenario,importScenario,newEngine,
  orbitOem,readOrbitFile,writeOrbitFile,attitudeAem,providerChannel,describeProvider} from '../analysis.mjs';
import {aemAttitudeCsv,selectedArc} from '../public/orbit-exchange.mjs';
import {parseAttitude} from '../public/attitude-history.mjs';
import {compareStudy} from '../public/analysis-api.mjs';

const start=Date.UTC(2026,11,15),end=start+3600000;
const fresh=()=>createScenario({start,end});
const apply=(p,...commands)=>applyActions(p,{version:1,commands});
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const meta={source:'Bench',revision:'r2',from:start+5000,until:start+50000,frame:'Scalar'};
const raw={...meta,kind:'series',unit:'m',name:'Distance',gapSeconds:35,samples:[[start,0],[start+30000,12000],[start+90000,22000]]};
const calc={...meta,kind:'formula',unit:'km',name:'Two way',refs:{range:'distance'},formula:'range * 2'};
const sample=insert('provider','distance',raw),formula=insert('provider','travel',calc);
const satellite='sat:3000000701',station='point:gs';
const vehicle=insert('vehicle',satellite,{name:'Survey',kind:'ideal',epoch:start,perigeeKm:550,inclination:52,raan:110,anomaly:0});
const site=insert('point',station,{label:'Survey ground',latitude:31,longitude:-84,heightKm:.1});
const at=(engine,p,id,time)=>engine.run(p,{mode:'at',id,time}).value;
const disk=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)));

test('commands use native GUI inputs, access, devices and reports, and commit only validated edits',()=>{
  const p=fresh();
  const access=insert('access','pass',{name:'Downlink',from:station,to:satellite,seconds:8,mask:10});
  const camera=insert('device','camera',{name:'Camera',kind:'sensor',parent:satellite,target:'earth',law:'nadir'});
  const report=insert('report','contacts',{name:'Flight windows',channels:['pass','camera'],stepSeconds:60});
  const spec={action:'describe',id:satellite,partner:station};
  const {project:q,responses}=apply(p,vehicle,site,access,camera,report,spec);
  assert.equal(p.records.length,0);
  assert.ok(responses.at(-1).fields.some(f=>f.key==='field:elevation'));
  const edited=apply(q,{action:'set',id:satellite,values:{perigeeKm:580}},{action:'set',id:station,values:{latitude:45}}).project;
  assert.equal(edited.records[0][16].definition.perigeeKm,580);
  assert.equal(edited.targets[0].latitude,45);
  assert.equal(q.targets[0].latitude,31);
  assert.throws(()=>apply(q,{action:'remove',id:station}),/references/);
  assert.throws(()=>apply(q,{action:'set',id:station,values:{latitude:45}},{action:'set',id:satellite,values:{inclination:300}}),/Command 2/);
  assert.throws(()=>apply(q,{action:'remove',id:'camera-cone'}),/owned/);
  assert.throws(()=>apply(q,site),/Duplicate/);
  const cleanup=['contacts','camera','pass',station,satellite].map(id=>({action:'remove',id}));
  assert.equal(apply(q,...cleanup).project.targets.length,0);
});

test('external providers respect inclusive validity, gaps, declared units and revision cache keys',()=>{
  const engine=newEngine(library,astronomy);
  const report=insert('report','sampled',{name:'Transit',channels:['travel'],stepSeconds:10});
  const {project:p}=apply(fresh(),sample,formula,report);
  const q=importScenario(exportScenario(p,{includePrivate:true}));
  for(const [elapsed,value] of [[0,null],[4999,null],[5000,4],[10000,8],[30000,24],[30001,null],[60000,null]])
    assert.equal(at(engine,q,'travel',start+elapsed),value);
  assert.deepEqual(describeProvider(providerChannel({id:'travel',...calc})),{id:'travel',...calc});
  const row=engine.run(q,{mode:'explain',id:'travel',time:start+5000}).rows[0];
  assert.equal(row.source,'Bench · r2');
  assert.deepEqual(row.validity,{from:meta.from,until:meta.until});
  assert.equal(engine.run(q,{id:'sampled'}).series[0].values[1],8);
  const replaced=apply(q,{...formula,action:'replace',spec:{...calc,revision:'r3',from:start+10001}}).project;
  assert.equal(engine.run(replaced,{id:'sampled'}).series[0].values[1],null);
  assert.equal(at(engine,q,'travel',start+10000),8);
  const clean=importScenario(exportScenario(p));
  assert.equal(clean.lab,undefined);
});

test('declarative extensions reject executable fields, unsafe expressions, incompatible frames and undeclared units',()=>{
  for(const patch of [{url:'https://example.org/'},{code:'7'},{unit:'secondsXYZ'},{unit:'s'}, {formula:'new Function(1)'},{formula:'a.b'},
    {revision:''},{formula:'range'.repeat(110)},{from:end+1},{frame:'NoFrame'}]){
    assert.throws(()=>apply(fresh(),sample,{...formula,spec:{...calc,...patch}}),/Command 2/);
  }
  assert.throws(()=>apply(fresh(),{...sample,spec:{...raw,frame:'TEME'}},{...formula,spec:{...calc,frame:'ITRF'}}),/frames differ/);
  assert.throws(()=>applyActions(fresh(),JSON.parse('{"version":1,"commands":[],"__proto__":{}}')),/Invalid scenario/);
  const p=apply(fresh(),sample,formula).project;
  p.lab.nodes[1].params.unitPolicy='manual';
  assert.throws(()=>buildGraph(p),/checked units/);
  assert.throws(()=>apply(fresh(),{...sample,spec:{...raw,samples:[[start,0],[start,1]]}}),/increase strictly/);
});

test('OEM KVN export resamples the actual propagator and imports an independent continuous arc',()=>{
  const p=apply(fresh(),vehicle).project;
  const objectId='2026-999A';
  const text=orbitOem(p,satellite,{objectId,stepSeconds:59.5,created:start});
  const arc=selectedArc(text);
  assert.equal(arc.objectId,objectId);assert.equal(arc.basis,'TEME');
  assert.equal(arc.rows.length,62);
  assert.equal(arc.start,start);assert.equal(arc.end,end);
  assert.deepEqual(readOrbitFile(writeOrbitFile([arc],{created:start}))[0].rows,arc.rows);
  const ephem='sat:3000000702';
  const q=apply(p,insert('ephemeris',ephem,{text})).project;
  const engine=newEngine(library,astronomy);
  for(const [t] of arc.rows)assert.deepEqual(at(engine,p,satellite,t),at(engine,q,ephem,t));
  const file=writeOrbitFile([arc,arc],{created:start});
  assert.throws(()=>selectedArc(file),/continuous arcs/);
  assert.equal(selectedArc(file,1).name,arc.name);
  assert.throws(()=>orbitOem(p,satellite,{objectId,stepSeconds:.001}),/50,000/);
});

test('AEM body rotation survives UTC/elapsed interchange, quaternion order and direction',()=>{
  const csv='seconds,qx,qy,qz,qw\n0,0,0,0,1\n5,0,0,0.7071067811865476,0.7071067811865476';
  const options={name:'Survey',objectId:'2026-999A',epoch:start,created:start};
  const text=attitudeAem(csv,options);
  const rows=parseAttitude(aemAttitudeCsv(text,library)).rows;
  assert.equal(rows[0].t,start);assert.equal(rows[1].t,start+5000);
  const first=text.replace('A2B','B2A').replace('= LAST','= FIRST')
    .replace('00:00:00.000 0 0 0 1','00:00:00.000 1 0 0 0')
    .replace(/00:00:05\.000 0 0 [^\n]+/,'00:00:05.000 0.7071067811865476 0 0 -0.7071067811865476');
  for(const result of [rows,parseAttitude(aemAttitudeCsv(first,library)).rows]){
    assert.ok(Math.abs(result[1].q[2]-Math.SQRT1_2)<1e-12);
    assert.ok(Math.abs(result[1].q[3]-Math.SQRT1_2)<1e-12);
  }
  assert.throws(()=>attitudeAem('0,0,0,0,1,2\n1,0,0,0,1,3',options),/hinge/);
});

test('Tidewatch command inputs reconstruct the GUI mission and archive checks detect changed measurements',()=>{
  const {scenario,recipe}=disk('../examples/tidewatch-study.json');
  const p=applyActions(createScenario(scenario),disk('../examples/tidewatch-commands.json')).project;
  const {project,study}=disk('../output/Tidewatch-fleet-study.json');
  for(const key of ['targets','records','coverageDefinitions','activeCoverageId'])
    assert.deepEqual(JSON.parse(JSON.stringify(p[key])),project[key]);
  assert.equal(p.lab.nodes.length,project.lab.nodes.length);
  assert.deepEqual(recipe,study.recipe);
  const saved={...study.result,recipe};
  const fake=structuredClone(saved);
  fake.rows[0].m1+=1;
  assert.equal(compareStudy(saved,fake).differences[0].computed,fake.rows[0].m1);
});
