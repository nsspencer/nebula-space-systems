import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as lib from 'satellite.js';
import {studioExample,makeNode} from '../public/studio-script.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {linkField} from '../public/studio-links.mjs';
import {defineAccess} from '../public/studio-catalog.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {evaluateFigures} from '../public/figures.mjs';
import {solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';
import {frameBasis,inertialPV} from '../public/studio-frames.mjs';
import {convertOrbitDefinition} from '../public/orbit-inputs.mjs';
const base=await studioExample();
const role='sat:'+base.records[0][0],point='point:atlantic';
function setup(){
  const p=structuredClone(base);
  const d=p.coverageDefinitions[1];d.settings.grid=null;d.settings.sensitivity=false;d.targetIds=['atlantic'];
  return p;
}
test('result inspection distinguishes missing data and shows operating margins and bound members',()=>{
  const p=setup(),engine=newEngine(lib);
  p.lab.nodes.push(linkField('best','Best',{group:'fleet',role,source:'elevation',reduction:'max'}),
    linkField('instant','Targets',{source:'coverage:'+p.coverageDefinitions[1].id}));
  const explain=(id,time=p.start)=>engine.run(p,{id,time,mode:'explain'});
  const best=explain('best').rows[0];
  assert.equal(best.details.length,p.lab.groups[0].members.length);
  assert.equal(best.value,Math.max(...best.details.map(r=>r.value)));
  assert.ok(explain('instant').rows[0].details.length>1);
  const window=engine.run(p,{id:'contact',mode:'intervals'}).yes[0];
  const trace=explain('contact',window.start);
  assert.ok(trace.rows[0].details.some(r=>r.unit==='°'));
  assert.equal(trace.rows[0].transition.after,true);
  const contact=p.lab.nodes.find(n=>n.id==='contact');
  contact.params.mask+=1;
  assert.notEqual(explain('contact').revision,trace.revision);
});
test('linked outputs rebuild on group edits, include a single member, and support interval algebra',()=>{
  const p=setup(),engine=newEngine(lib),group='fleet';
  p.lab.nodes.push(linkField('best','Best',{group,role,source:'elevation',reduction:'max'}),
    linkField('relay','One or more',{group,role,source:'contact',reduction:'any'},true));
  const times=()=>engine.run(p,{id:'relay',mode:'intervals'}).yes;
  const all=times(),initial=engine.run(p,{id:'best',stepSeconds:120}).series[0];
  p.lab.groups[0].members=[role];
  assert.deepEqual(times(),engine.run(p,{id:'contact',mode:'intervals'}).yes);
  assert.notDeepEqual(times(),all);
  const r=engine.run(p,{id:'best',stepSeconds:120}).series[0];
  assert.equal(r.unit,'°');assert.ok(initial.values.some((v,i)=>v>r.values[i]));
  assert.deepEqual(r.values,engine.run(p,{id:'elevation',stepSeconds:120}).series[0].values);
  assert.deepEqual(engine.run(importScenario(exportScenario(p,{includePrivate:true})),{id:'best',stepSeconds:120}).series[0].values,r.values);
});
test('native and custom fields share active assets and masks, support a second gate and retain live point selection',()=>{
  const p=setup(),d=p.coverageDefinitions[1],engine=newEngine(lib);
  const grid={id:'valid',name:'Station service',coverageId:d.id,component:'contact',pointId:point,assetId:role,
    constraints:'inherit',assets:'any',stat:'coverage',space:'mean',stepSeconds:10};
  p.lab.grids.push(grid);
  p.lab.nodes.push(linkField('whole','Network',{source:'coverage:'+d.id}),
    linkField('native','Metric',{source:'figure:'+d.id+':'+d.figures[0].id}),
    linkField('summary','Custom',{source:grid.id}),
    linkField('local','Selected station',{source:grid.id,site:{...p.targets.find(t=>t.id==='atlantic')}}));
  const read=id=>engine.run(p,{id,mode:'at',time:p.start}).value;
  let prior=Infinity;
  for(const mask of [10,20]){
    d.settings.mask=mask;
    const result=computeCoverage(coverageInputs(p,d),lib);
    const v=read('summary');assert.ok(v>0&&v<prior);prior=v;
    assert.equal(read('native'),evaluateFigures(result,d.figures)[0].value);
    assert.ok(Math.abs(v-result.meanCoveragePct)<.00001);
    assert.ok(Math.abs(read('whole')-result.series[0].coveragePct)<1e-9);
    const h=engine.run(p,{id:'valid',mode:'history',index:0,stepSeconds:300});
    assert.deepEqual(engine.run(p,{id:'local',stepSeconds:300}).series[0].values,h.history.map(r=>+r[1]));
  }
  p.lab.nodes.push(makeNode('short','window',{params:{startSeconds:0,endSeconds:1800}}));
  Object.assign(grid,{constraints:'extend',gate:'short'});
  assert.ok(read('summary')<prior);
  grid.component='summary';grid.stat='mean';
  assert.throws(()=>buildGraph(p),/Circular/);
});
test('linked native coverage participates in parameter studies with current case geometry',()=>{
  const p=setup(),d=p.coverageDefinitions[1];
  p.lab.nodes.push(linkField('native','Metric',{source:'figure:'+d.id+':'+d.figures[0].id}));
  const recipe={dimensions:[{node:role,key:'inclination',values:[23,70]}],metrics:[{node:'native',stat:'mean',direction:'max'}],stepSeconds:3600};
  const result=solveLabTrade(p,recipe,lib);
  assert.notEqual(result.rows[0].m0,result.rows[1].m0);
  for(const r of result.rows){
    const q=labTradeProject(p,recipe,r.index,lib);
    const val=newEngine(lib).run(q,{id:'native',mode:'at'}).value;
    assert.ok(Math.abs(val-r.m0)<1e-8);
  }
});
test('station sensitivity drives managed access and linked coverage together through case promotion',()=>{
  const p=setup(),d=p.coverageDefinitions[1];
  d.assetIds=[base.records[0][0]];d.settings.inheritStationConstraints=true;
  Object.assign(d.settings,{mask:0,halfCone:90,attitude:'nadir',lighting:'any',daylight:'any'});
  const access=defineAccess(p,{from:point,to:role,name:'Managed'});
  p.lab=access.lab;
  Object.assign(d.figures[0],{metric:'coveragePct',statistic:'mean',unit:'%'});
  p.lab.nodes.push(linkField('managed','Time covered',{source:'figure:'+d.id+':'+d.figures[0].id}));
  const recipe={dimensions:[{node:point,key:'mask',values:[10,20]},{node:role,key:'inclination',values:[55,65]}],
    metrics:[{node:'managed',stat:'mean',direction:'max'},{node:access.id,stat:'coverage'}],stepSeconds:30};
  const run=solveLabTrade(p,recipe,lib);
  assert.equal(run.rows.length,4);
  assert.equal(new Set(run.rows.map(r=>r.m0)).size,4);
  for(const row of run.rows){
    assert.ok(Math.abs(row.m0-row.m1)<.00001,JSON.stringify(row));
    const q=labTradeProject(p,recipe,row.index,lib);
    assert.equal(q.workspace.constraints[point].mask,row.parameters.p0);
    assert.ok(Math.abs(newEngine(lib).run(q,{id:'managed',mode:'at'}).value-row.m0)<.00001);
  }
});
test('GCRF and EME2000 inertial PV round trips include frame rates',()=>{
  const start=base.start,positionKm=[7000,100,40],velocityKmS=[-.1,6.5,4];
  for(const frame of ['GCRF','EME2000','ITRF']){
    const spec={sourceType:'cartesian',frame,positionKm,velocityKmS};
    const teme=convertOrbitDefinition(spec,start,lib,{sourceType:'cartesian',frame:'TEME'});
    const out=convertOrbitDefinition(teme,start,lib,{sourceType:'cartesian',frame});
    for(const k of ['positionKm','velocityKmS'])assert.ok(Math.hypot(...out[k].map((v,i)=>v-spec[k][i]))<1e-8);
    if(frame!=='ITRF'){
      const [p,v]=inertialPV(frame,start,positionKm,velocityKmS);
      assert.ok(Math.hypot(...p.map((x,i)=>x-positionKm[i]))>1);
      assert.ok(Math.hypot(...v.map((x,i)=>x-teme.velocityKmS[i]))<1e-9);
    }
  }
  assert.notDeepEqual(frameBasis('GCRF',start),frameBasis('EME2000',start));
});
test('longest-gap study can identify its ground point, UTC boundaries and adjacent service',()=>{
  const p=setup(),d=p.coverageDefinitions[1],engine=newEngine(lib);
  Object.assign(d.figures[0],{metric:'longestGapS',statistic:'max',unit:'s'});
  p.lab.nodes.push(linkField('gap','Worst gap',{source:'figure:'+d.id+':'+d.figures[0].id}));
  const read=()=>engine.run(p,{id:'gap',mode:'at'}).value;
  const original=read();
  d.settings.mask=40;
  const result=engine.run(p,{id:'gap',mode:'explain'}).rows[0];
  assert.ok(read()>=original);
  assert.equal(read(),result.value);
  assert.equal(result.value,(result.gap.end-result.gap.start)/1000);
  const recipe={dimensions:[{node:'coverage:'+d.id,key:'mask',values:[5,20]}],metrics:[{node:'gap',stat:'initial',direction:'min'}],stepSeconds:3600};
  for(const row of solveLabTrade(p,recipe,lib).rows){
    const span=row.trace.m0;
    assert.equal(row.m0,(span.end-span.start)/1000);
    assert.ok(span.before.length||span.after.length);
  }
});
test('table columns retain exact report timestamps, units, availability, statistic and case inputs',()=>{
  const p=setup(),engine=newEngine(lib);
  p.lab.nodes.push(makeNode('x','constant',{params:{unit:'km',value:12}}));
  const r={id:'table',name:'Data',channels:['x','elevation'],stepSeconds:120};
  p.lab.reports.push(r);
  const linked=(id,column,stat)=>linkField(id,id,{source:'table',column,stat});
  p.lab.nodes.push(linked('levels','x','samples'),linked('mean-range','x','mean'),linked('high','elevation','max'));
  const at=(id,time=p.start)=>engine.run(p,{id,mode:'at',time}).value;
  assert.equal(at('levels'),12);
  assert.equal(at('levels',p.start+1),null);
  assert.equal(at('high'),Math.max(...engine.run(p,{id:r.id}).series[1].values));
  assert.equal(buildGraph(p).unit('mean-range'),'km');
  const recipe={dimensions:[{node:'x',key:'value',values:[2,4]}],
    metrics:[{node:'mean-range',stat:'mean',direction:'min'}],stepSeconds:3600};
  assert.deepEqual(solveLabTrade(p,recipe,lib).rows.map(row=>row.m0),[2,4]);
  r.channels.push('high');
  assert.throws(()=>buildGraph(p),/Circular/);
});
