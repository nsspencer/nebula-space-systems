import test from 'node:test';
import assert from 'node:assert/strict';
import {createScenario,applyActions} from '../analysis.mjs';
import {validateScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {registry} from '../public/studio-registry.mjs';
import {recordedEdit} from '../public/script-program.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {transferFixture} from './published-fixture.mjs';
import * as library from 'satellite.js';

const start=Date.UTC(2025,2,20),end=start+7200000;
const fresh=()=>createScenario({name:'Relay network',start,end});
const a='point:ridge',b='point:coast',x='sat:3000000901',y='sat:3000000902';
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const point=(id,label,heightKm)=>insert('point',id,{label,latitude:35,longitude:-86,heightKm});
const vehicle=(id,name,inclination)=>insert('vehicle',id,{name,kind:'ideal',epoch:start,perigeeKm:550,inclination,raan:110,anomaly:0});
const camera=(id,parent,halfCone)=>insert('device',id,{name:id,kind:'sensor',parent,target:'earth',law:'nadir',halfCone});
const antenna=(id,parent,diameterM)=>insert('rfAntenna',id,{name:id,parent,antenna:{model:'parabolic',diameterM,law:'track',frequencyMHz:2200}});
const constant=(id,unit,value)=>insert('component',id,{op:'constant',name:id,params:{value,unit}});
const stations=[point(a,'Ridge',.9),point(b,'Coast',.1)];
const sats=[vehicle(x,'Relay A',52),vehicle(y,'Relay B',67)];
const run=(p,...commands)=>applyActions(p,{version:1,commands});
const edit=(p,...commands)=>run(p,...commands).project;
const tpl=(mode,spec={},templateId='shared')=>({action:'template',mode,templateId,...spec});
const create=(id,keys,ids,templateId='shared')=>tpl('create',{name:'Standard '+templateId,id,keys,ids},templateId);
const update=(values,id)=>tpl('update',{values},id);
const state=p=>p.workspace.objectTemplates;
const read=(p,id,key)=>run(p,{action:'templates',id}).responses[0].object.fields.find(f=>f.key===key).value;
const revision=(p,id)=>registry(p).describe(id).revision;

test('live site inheritance, independent membership, reset, sticky overrides, detach and replay',()=>{
  const before=edit(fresh(),...stations);
  const p=edit(before,create(a,['heightKm'],[a,b]),create(a,['mask'],[a,b],'limits'),update({mask:8},'limits'));
  assert.equal(read(p,b,'heightKm'),.9);
  assert.equal(read(p,b,'mask'),8);
  const custom=edit(p,{action:'set',id:b,values:{heightKm:1}},update({heightKm:1}),update({heightKm:2}));
  assert.equal(read(custom,a,'heightKm'),2);
  assert.equal(read(custom,b,'heightKm'),1);
  assert.deepEqual(state(custom).bindings[1].overrides,['heightKm']);
  const reset=edit(custom,tpl('reset',{ids:[b]}),tpl('detach',{ids:[a]}),update({heightKm:3}));
  assert.equal(read(reset,a,'heightKm'),2);
  assert.equal(read(reset,b,'heightKm'),3);
  const round=validateScenario(JSON.parse(JSON.stringify(reset)));
  assert.deepEqual(state(round),state(reset));
  const replay=edit(before,recordedEdit(before,reset));
  assert.deepEqual(state(replay),state(reset));
  assert.equal(read(replay,b,'mask'),8);
  assert.equal(read(replay,b,'heightKm'),3);
  const removed=edit(reset,tpl('detach',{ids:[b]}),tpl('remove'));
  assert.equal(state(removed).templates.length,1);
  assert.equal(state(removed).templates[0].id,'limits');
});

test('typed native spacecraft edits regenerate orbital states and preserve unrelated revisions',()=>{
  const p=edit(fresh(),...sats,...stations,create(x,['inclination'],[x,y]));
  const q=edit(p,tpl('override',{ids:[y],values:{inclination:52}}),update({inclination:72}));
  assert.equal(read(q,x,'inclination'),72);
  assert.equal(read(q,y,'inclination'),52);
  assert.notDeepEqual(q.records[0].slice(0,16),p.records[0].slice(0,16));
  assert.deepEqual(q.records[1],p.records[1]);
  assert.notEqual(revision(q,x),revision(p,x));
  assert.equal(revision(q,y),revision(p,y));
  assert.equal(revision(q,a),revision(p,a));
  assert.deepEqual(registry(q).describe(y).templates,[{source:'@template:shared',inherited:[],overrides:['inclination']}]);
  const impact=registry(q).impact('@template:shared');
  assert.deepEqual(impact.affected.map(o=>o.id),[x]);
});

test('antenna settings, sensor child parameters and station constraints affect only linked records',()=>{
  const initial=edit(fresh(),...stations,...sats,camera('east',x,25),camera('west',y,40),antenna('dishA',a,.5),antenna('dishB',b,1),
    insert('access','passA',{name:'Station A',from:a,to:x,seconds:0,mask:1}),insert('access','passB',{name:'Station B',from:b,to:y,seconds:0,mask:1}),
    create('east',['halfCone','tiltDeg'],['east','west'],'cameras'),create('dishA',['diameterM','efficiency'],['dishA','dishB'],'dishes'),
    create(a,['mask'],[a],'limit'),tpl('override',{ids:['dishB'],values:{diameterM:.85}},'dishes'));
  const dishes=edit(initial,update({diameterM:1.2},'dishes'));
  assert.equal(read(dishes,'dishA','diameterM'),1.2);
  assert.equal(buildGraph(dishes).items.get('dishA').antenna.diameterM,1.2);
  assert.equal(read(dishes,'dishB','diameterM'),.85);
  assert.equal(revision(dishes,'dishB'),revision(initial,'dishB'));
  assert.notEqual(revision(dishes,'dishA'),revision(initial,'dishA'));
  const cameraEdit=edit(dishes,update({halfCone:20,tiltDeg:15},'cameras'));
  const graph=buildGraph(cameraEdit);
  for(const cam of ['east','west']){
    assert.equal(graph.items.get(cam+'-cone').params.halfCone,20);
    assert.equal(graph.items.get(cam+'-axis').params.tiltDeg,15);
    assert.equal(graph.items.get(cam+'-horizontal').params.tiltDeg,15);
    assert.notEqual(revision(dishes,cam),revision(cameraEdit,cam));
  }
  assert.equal(revision(cameraEdit,'dishA'),revision(dishes,'dishA'));
  const local=edit(cameraEdit,update({mask:25},'limit'));
  assert.notEqual(revision(local,'passA'),revision(cameraEdit,'passA'));
  assert.equal(revision(local,'passB'),revision(cameraEdit,'passB'));
  const wider=validateScenario({...local,end:end+3600000});
  assert.notEqual(revision(wider,'passA'),revision(local,'passA'));
  assert.notEqual(revision(wider,'passB'),revision(local,'passB'));
});

test('recomputes one changed channel and retains a published time-transfer series',()=>{
  const p=edit(fresh(),constant('a','km',3),constant('b','km',4),create('a',['value'],['a','b']),
    tpl('override',{ids:['b'],values:{value:5}}),insert('report','dimensions',{name:'Design',channels:['a','b'],stepSeconds:60}));
  const engine=newEngine(library),request={id:'dimensions'};
  assert.deepEqual(engine.run(p,request).stats,{reused:0,calculated:2});
  const updated=edit(p,update({value:15}));
  const results=engine.run(updated,request);
  assert.deepEqual(results.stats,{reused:1,calculated:1});
  assert.deepEqual(results.series.map(s=>s.values[0]),[15,5]);
  const {p:base,sigma}=transferFixture();
  const q=edit(base,create('point:station',['latitude'],['point:station']));
  const after=edit(q,update({latitude:16}));
  const impact=registry(after).impact('@template:shared');
  assert.ok(impact.preserved.some(o=>o.id===sigma&&!o.modified));
  assert.deepEqual(registry(after).provider(sigma),registry(q).provider(sigma));
  assert.deepEqual(after.lab.publications,q.lab.publications);
});

test('numeric components enforce units, disjoint fields and atomic validation',()=>{
  const p=edit(fresh(),constant('low','km',3),constant('high','km',4),constant('time','s',5),...stations,create('low',['value'],['low']));
  const before=structuredClone(p);
  assert.throws(()=>edit(p,tpl('assign',{ids:['high','time']})),/matching editable properties/);
  assert.throws(()=>edit(p,create('low',['value'],['low'],'duplicate')),/already has a template/);
  assert.throws(()=>edit(p,{action:'remove',id:'low'}),/Detach/);
  assert.throws(()=>edit(p,tpl('remove')),/Detach/);
  assert.throws(()=>edit(p,create(a,['constructor'],[a],'bad')),/editable numeric/);
  assert.throws(()=>edit(p,create(a,['mask'],[b],'bad'),update({mask:90},'bad')),/Check mask/);
  assert.throws(()=>edit(p,update({bogus:1})),/No field/);
  assert.deepEqual(p,before);
  const q=edit(p,tpl('assign',{ids:['high']}),update({value:8}));
  assert.equal(read(q,'high','value'),8);
  assert.equal(read(q,'time','value'),5);
  assert.deepEqual(state(importScenario(exportScenario(q,{includePrivate:true}))),state(q));
  assert.equal(importScenario(exportScenario(q)).workspace?.objectTemplates,undefined);
  const bad=structuredClone(q);
  state(bad).templates[0].fields[0].unit='s';
  assert.throws(()=>validateScenario(bad),/Detach/);
});
