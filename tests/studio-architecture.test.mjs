import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {studioExample,makeNode} from '../public/studio-script.mjs';
import {validateScenario} from '../public/scenarios.mjs';
import {buildGraph,newEngine,reportCSV} from '../public/lab-engine.mjs';
import {defineAccess,readAccess,fieldsFor,materialize,reportStyle,bindStyle} from '../public/studio-catalog.mjs';
import {summarizePass,sampleIndex,passIndex,cursorIndex} from '../public/studio-time.mjs';
import {overlayResults,passAxis,eventReading} from '../public/studio-chart.mjs';
import {nativeParameters,parseMeasurements,measurementAt} from '../public/studio-data.mjs';
import {solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';
import {attachDevice,deviceOptions} from '../public/studio-devices.mjs';
const sample=await studioExample();
test('linked cursors do not cross gaps, empty passes, or overlay boundaries',()=>{
  const make=(name,time)=>({definition:{name},raw:{times:[time],start:0,end:120,
    passes:[{first:0,after:1,start:time-5,end:time+10},{first:1,after:1,start:100,end:120}],
    series:[{id:'altitude',name:'Height',unit:'km',values:[500]}]}});
  const a=make('A',15),b=make('B',55),both=overlayResults([a,b]);
  assert.equal(cursorIndex(both,22),0);
  assert.equal(cursorIndex(both,51),1);
  assert.equal(cursorIndex(both,35),-1);
  assert.equal(cursorIndex(both,104),-1);
  assert.equal(cursorIndex(b.raw,104),-1);
});
const from='sat:'+sample.records[0][0],to='point:atlantic';
test('the pass axis preserves relative duration and has no synthetic time in its gutters',()=>{
  const axis=passAxis([{start:5000,end:15000},{start:80000,end:100000}],65,840);
  const [a,b]=axis.spans;
  assert.ok(Math.abs((b.b-b.a)/(a.b-a.a)-2)<1e-8);
  for(const t of [5000,6001,15000,80000,89823,100000])assert.equal(axis.back(axis.x(t)),t);
  assert.ok(Number.isNaN(axis.x(30000)));
  assert.ok(Number.isNaN(axis.back((b.a+a.b)/2)));
  assert.equal(axis.back(b.a-1,true),80000);
  assert.equal(axis.back(a.b+1,true),15000);
});
test('bars honor sub-sample events and unknown windows, held measurements integrate without ramps',()=>{
  const s={intervals:[{start:1020,end:2020}],known:[{start:1000,end:3000}]};
  assert.deepEqual([500,1019,1020,2019,2020,3000].map(t=>eventReading(s,t)),[null,0,1,1,0,null]);
  const args=[{first:0,after:4},[0,1000,2000,4000],[0,1,1,0]];
  assert.equal(summarizePass(...args,'hold').integral,3);
  assert.equal(summarizePass(...args).integral,2.5);
});
test('pinning a field and generating a report from an older draft shares only identical bindings',()=>{
  const g=buildGraph(sample),lab=structuredClone(g.lab);
  const field=fieldsFor(g,from,to).find(f=>f.key==='field:eclipse');
  const id=materialize(lab,field,g);
  assert.equal(materialize(lab,field,g),id);
  const other=fieldsFor(g,'sat:'+sample.records[1][0],to).find(f=>f.key==='field:eclipse');
  assert.notEqual(materialize(lab,other,g),id);
  const visibility=fieldsFor(g,from,to).find(f=>f.key==='field:access');
  const first=materialize(lab,visibility,g);
  const copy=structuredClone(visibility);
  copy.node.id='';copy.node.params.mask=21;
  assert.notEqual(materialize(lab,copy,g),first);
});
test('battery under a threshold during eclipse grouped by ascending crossings with missing time explicit',()=>{
  const p=structuredClone(sample),e=newEngine(library,astronomy);
  p.lab.nodes.push(
    makeNode('north','northern',{refs:{satellite:from}}),
    makeNode('shadow','eclipse',{refs:{satellite:from}}),
    makeNode('low','threshold',{refs:{value:'panel-charge'},params:{relation:'lte',threshold:99}}),
    makeNode('both','and',{refs:{a:'low',b:'shadow'}}));
  p.lab.reports.push({id:'battery-test',name:'Storage',stepSeconds:60,channels:['panel-charge','both'],
    selection:{groupId:'north',eventStep:20}});
  const r=e.run(p,{id:'battery-test'}),total=r.groups.reduce((s,g)=>s+g.events[0].seconds,0);
  assert.ok(r.groups.length>12&&r.groups.length<18);
  assert.ok(total>0);
  assert.ok(Math.abs(total-r.series[1].intervals.reduce((s,c)=>s+(c.end-c.start)/1000,0))<1e-6);
  assert.ok(r.groups.every(g=>g.events[0].known===g.selected));
});
test('refined peak epochs drive every channel and stay within their individual contacts',()=>{
  const {p,el}=example(),report=p.lab.reports.find(r=>r.id==='passes');
  report.selection.extrema='max';report.selection.peakId=el;
  const e=newEngine(library,astronomy),r=e.run(p,{id:'passes'});
  assert.ok(r.times.length);
  for(const [i,time] of r.times.entries()){
    for(const dt of [-100,100])assert.ok(e.run(p,{id:el,mode:'at',time:time+dt}).value<=r.series[1].values[i]);
    assert.ok(passIndex(r.passes,time)>=0);
  }
});
test('spatial reductions across assets, time and space match independent evaluations',()=>{
  const p=structuredClone(sample),d=p.coverageDefinitions[0];
  d.settings.grid={spacing:60,mode:'sampled'};d.window={start:p.start,end:p.start+360000};
  const grid={id:'peak',name:'Peak elevation',coverageId:d.id,component:'elevation',pointId:to,
    assets:'max',assetId:from,stat:'instant',space:'mean',stepSeconds:60};
  p.lab.grids.push(grid);
  const e=newEngine(library,astronomy);
  const frame=e.run(p,{id:grid.id,time:p.start});
  assert.equal(frame.sites.length,18);
  const {history}=e.run(p,{id:grid.id,mode:'history',index:0});
  assert.equal(history.length,7);
  const q=structuredClone(p);
  Object.assign(q.targets.find(t=>'point:'+t.id===to),{latitude:frame.sites[0].latitude,longitude:frame.sites[0].longitude});
  const probe=q.lab.nodes.find(n=>n.id==='elevation');
  q.lab.grids=q.lab.grids.filter(n=>n.id!==grid.id);
  const reference=t=>Math.max(...q.records.map(r=>{
    probe.refs.to='sat:'+r[0];return e.run(q,{id:'elevation',mode:'at',time:t}).value;
  }));
  assert.equal(frame.sites[0].value,reference(p.start));
  for(const [t,v] of history)assert.equal(v,reference(t));
  grid.stat='mean';
  const report=e.run(p,{id:grid.id});
  const actual=history.slice(0,-1).reduce((sum,[t])=>sum+reference(t+30000),0)/6;
  assert.ok(Math.abs(report.sites[0].value-actual)<1e-9);
  grid.space='max';
  const changed=e.run(p,{id:grid.id});
  assert.equal(changed.stats.reused,1);
  assert.equal(changed.reduced.value,Math.max(...report.sites.map(s=>s.value)));
  grid.component='contact';grid.stat='coverage';grid.assets='any';
  assert.ok(e.run(p,{id:grid.id}).sites.every(s=>s.value>=0&&s.value<=100));
  grid.component='sunlight';assert.throws(()=>buildGraph(p),/statistic|target/);
});
test('arithmetic preserves units and prevents addition of unlike dimensions',()=>{
  const p=structuredClone(sample);
  const node=makeNode('powerAngle','arithmetic',{refs:{a:'panel-watts',b:'elevation'}});
  p.lab.nodes.push(node);
  assert.throws(()=>buildGraph(p),/matching units/);
  node.params.operator='multiply';
  assert.equal(buildGraph(p).unit(node.id),'W·°');
  node.params.operator='divide';node.refs.b=node.refs.a;
  assert.equal(buildGraph(p).unit(node.id),'1');
});
test('attached device validity, separate report outputs and portable owner tree',()=>{
  const p=structuredClone(sample),spec={kind:'receiver',name:'Radio',parent:from,target:to,mask:10,frequencyMHz:1727};
  assert.throws(()=>attachDevice(p,{...spec,target:from}),/distinct/);
  assert.throws(()=>attachDevice(p,{...spec,law:'zenith'}),/pointing/);
  const {id,lab}=attachDevice(p,spec);p.lab=lab;
  lab.reports.push({id:'rf',name:'Radio output',channels:[id+'-shift'],stepSeconds:60});
  const engine=newEngine(library,astronomy);
  assert.ok(engine.run(p,{id,mode:'intervals',stepSeconds:10}).yes.length>0);
  const copy=bindStyle(p,reportStyle(p,'rf','Radio report'),{[from]:'sat:'+sample.records[1][0],[to]:to});
  const g=buildGraph({...p,lab:copy.lab});
  const child=g.items.get(g.items.get(copy.id).channels[0]);
  assert.notEqual(child.owner,id);
  const settings=deviceOptions(g,child.owner);
  assert.equal(settings.frequencyMHz,1727);
  assert.equal(settings.parent,'sat:'+sample.records[1][0]);
  p.lab.nodes=p.lab.nodes.filter(n=>n.id!==id);
  assert.throws(()=>buildGraph(p),/owner/);
});
const example=()=>{
  const p=structuredClone(sample);
  const {lab,id}=defineAccess(p,{name:'Sunlit contacts',from,to,mask:10,light:'sunlit',seconds:60});
  p.lab=lab;
  const g=buildGraph(p);
  const fields=fieldsFor(g,from,to);
  const [rate,el]=['rangeRate','elevation'].map(k=>materialize(lab,fields.find(f=>f.key==='field:'+k),g));
  lab.nodes.push(makeNode('closing','formula',{name:'Closing speed',refs:{a:rate},params:{unit:'km/s',formula:'-a'}}));
  lab.reports.push({id:'passes',name:'By pass',channels:[rate,el,'closing'],chart:{x:el},selection:{intervalId:id,eventStep:10},stepSeconds:5});
  return {p:validateScenario(p),id,rate,el};
};
test('named contact masks, pass sampling, refined endpoints and dependent cache invalidation',()=>{
  const e=newEngine(library,astronomy),{p,id,rate}=example();
  const first=e.run(p,{id:'passes'});
  assert.ok(first.passes.length>1);
  assert.deepEqual(first.passes.map(({start,end})=>({start,end})),e.run(p,{id,mode:'intervals',stepSeconds:10}).yes);
  for(const pass of first.passes){
    assert.ok(pass.end-pass.start>=60000);
    assert.equal(first.times[pass.first],pass.start);
    assert.equal(first.times[pass.after-1],pass.end);
    assert.ok(first.series[1].values.slice(pass.first,pass.after).every(v=>v>=9.99));
    const summary=summarizePass(pass,first.times,first.series[2].values);
    assert.equal(summary.max,-Math.min(...first.series[0].values.slice(pass.first,pass.after)));
    assert.ok(summary.atMax>=pass.start&&summary.atMax<=pass.end);
  }
  assert.equal(passIndex(first.passes,first.passes[0].end+10),-1);
  assert.equal(sampleIndex(first.times,first.passes[1].start),first.passes[1].first);
  assert.equal(reportCSV(first).trim().split('\n').length,first.times.length+1);
  assert.match(reportCSV(first),/Sunlit contacts/);
  assert.equal(e.run(p,{id:'passes'}).stats.calculated,0);
  const spec=readAccess(p,id);assert.equal(spec.mask,10);
  const before=e.run(p,{id:rate,stepSeconds:60});
  p.lab=defineAccess(p,{...spec,mask:20}).lab;
  const revised=e.run(p,{id:'passes'});
  assert.ok(revised.stats.calculated>=3);
  assert.ok(revised.times.length<first.times.length);
  assert.ok(revised.times.every(t=>passIndex(first.passes,t)>=0));
  assert.equal(e.run(p,{id:rate,stepSeconds:60}).stats.reused,1);
  assert.ok(before.times.length>first.times.length);
  p.lab=defineAccess(p,{...spec,mask:89.99}).lab;
  assert.deepEqual(e.run(p,{id:'passes'}).times,[]);
});
test('rebind a report style to another vehicle without sharing editable components',()=>{
  const {p,id}=example(),style=reportStyle(p,'passes','Compare');
  const second='sat:'+p.records[1][0];
  const bound=bindStyle(p,style,{[from]:second,[to]:to});
  const project=validateScenario({...p,lab:bound.lab}),g=buildGraph(project);
  assert.equal(g.walk(bound.id).has(from),false);
  assert.equal(g.walk(bound.id).has(second),true);
  const rebound=g.items.get(bound.id).selection.intervalId;
  assert.equal(readAccess(project,rebound).from,second);
  project.lab=defineAccess(project,{...readAccess(project,rebound),mask:15}).lab;
  assert.equal(readAccess(project,id).mask,10);
  const e=newEngine(library,astronomy);
  assert.deepEqual(e.run(project,{id:'passes'}).times,e.run(p,{id:'passes'}).times);
  assert.notDeepEqual(e.run(project,{id:bound.id}).times,e.run(p,{id:'passes'}).times);
});
test('subranges, missing values, event edges and explicit instants',()=>{
  const {p,id}=example(),e=newEngine(library,astronomy);
  const {start}=p;
  const run=selection=>e.run(p,{id:'passes',selection});
  assert.deepEqual(run({start,end:start+1234}).times,[start,start+1234]);
  assert.deepEqual(run({instants:[start+2,start+5]}).times,[start+2,start+5]);
  assert.throws(()=>run({instants:[start+5,start+2]}),/increasing/);
  assert.throws(()=>run({intervalId:'closing'}),/interval list/);
  const edges=run({intervalId:id,edges:'both'});
  assert.equal(edges.times.length,edges.passes.length*2);
  const summary=summarizePass({first:0,after:4},[0,1000,2000,3000],[null,2,null,3]);
  assert.equal(summary.integral,null);assert.equal(summary.mean,2.5);
});

test('time series interpolate only within valid data and drive unit checked parameters',()=>{
  const {p}=example(),t=p.start,e=newEngine(library,astronomy);
  const csv=[0,10,40].map((dt,i)=>new Date(t+dt*1000).toISOString()+','+[200,220,240][i]).join('\n');
  const samples=parseMeasurements('Time,Frequency\n'+csv);
  assert.equal(measurementAt(samples,t+5000),210);
  assert.equal(measurementAt(samples,t+5000,{interpolation:'hold'}),200);
  assert.equal(measurementAt(samples,t+20000,{gapSeconds:15}),null);
  assert.equal(measurementAt(samples,t-1),null);
  assert.throws(()=>parseMeasurements(csv+'\n'+csv),/increase strictly/);
  p.lab.nodes.push(makeNode('driver','measurements',{params:{csv,unit:'MHz',gapSeconds:15}}),
    makeNode('shift','doppler',{refs:{from,to,'parameter-frequencyMHz':'driver'}}),
    makeNode('reference','doppler',{refs:{from,to},params:{frequencyMHz:210}}),
    makeNode('alt-input','property',{refs:{object:from},params:{key:'perigeeKm'}}));
  const at=(id,time)=>e.run(p,{id,time,mode:'at'}).value;
  assert.equal(at('alt-input',t),650);
  assert.equal(at('shift',t+5000),at('reference',t+5000));
  assert.equal(at('shift',t+20000),null);
  const driver=p.lab.nodes.find(n=>n.id==='driver');
  driver.params.unit='W';assert.throws(()=>validateScenario(p),/MHz/);
  assert.ok(nativeParameters(buildGraph(sample).items.get(from)).some(f=>f.key==='inclination'));
});
test('a joint orbit and mask sweep isolates cached states and matches separately promoted scenarios',()=>{
  const {p,id}=example(),source=structuredClone(p);
  const recipe={stepSeconds:30,dimensions:[{node:from,key:'perigeeKm',values:[540,810]},
    {node:id+'-limit',key:'value',values:[5,20]}],
    metrics:[{node:id,stat:'duration',direction:'max'},{node:'closing',stat:'max'}]};
  const r=solveLabTrade(p,recipe,library,astronomy);
  assert.equal(r.rows.length,4);assert.equal(r.baseline.parameters.p0,650);
  assert.notEqual(r.rows.find(r=>r.index===0).m1,r.rows.find(r=>r.index===2).m1);
  for(const row of r.rows){
    const project=labTradeProject(p,recipe,row.index,library);
    assert.equal(project.records[0][16].definition.perigeeKm,row.parameters.p0);
    const e=newEngine(library,astronomy);
    const duration=e.run(project,{id,mode:'intervals',stepSeconds:30}).yes.reduce((s,v)=>s+v.end-v.start,0)/1000;
    assert.equal(duration,row.m0);
    assert.equal(Math.max(...e.run(project,{id:'closing',stepSeconds:30}).series[0].values),row.m1);
  }
  assert.deepEqual(p,source);
});
