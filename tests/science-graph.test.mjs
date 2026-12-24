import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,validateScenario} from '../public/scenarios.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {scienceGraph,linkedRequests,scienceCycles,assertScienceGraph} from '../public/science-graph.mjs';
import {environmentFor,freshness} from '../public/science-environment.mjs';
import {workbenchRequestKey} from '../public/science-links.mjs';
import {linkOutput,detached} from '../public/science-publish.mjs';
import {freshScience,withDefinition,withDataset,withRun,calculationKey} from '../public/science-model.mjs';
import {freezeDataset,scienceDigest} from '../public/science-data.mjs';

const start=Date.UTC(2026,6,10),end=start+600000;
const columns=[{id:'watts',name:'Power',type:'number',unit:'W'}];
const observation=n=>freezeDataset({version:1,name:'Sensor',columns,rows:[[n]]});
const units={watts:'W'};
const definition={version:1,id:'load',name:'Bus load',engine:'python',
  source:'raise RuntimeError("opening a graph must never run scripts")',
  inputs:[{id:'input',dataset:'raw',units}],outputs:[{id:'sample',columns,kind:'scalar'}],
  parameters:[{id:'gain',value:2}],seed:9};
const lookup=(g,id)=>g.nodes.find(node=>node.id===id);
const metric={id:'summary',name:'Summary',version:1,engine:'transform',
  inputs:[{id:'measure',request:{id:'telemetry'}}],spec:{version:1},outputs:[{id:'data'}]};

async function mission(){
  const p=createScenario({start,end,workspace:{},lab:{nodes:[makeNode('clock','elapsed')]}});
  const raw=await observation(5),out=await observation(10);
  const model=withDefinition(withDataset(freshScience(),'raw','Telemetry',raw),definition);
  const d=model.definitions[0];
  const run={id:'saved',created:start,analysis:d.id,key:calculationKey(d),definition:d,seed:d.seed,checks:[],
    parameters:{gain:2},environment:environmentFor(d),inputs:[{id:'input',digest:raw.sha256,binding:raw.contentSha256}],
    outputs:[{id:'sample',digest:out.sha256}]};
  run.digest=scienceDigest(run);
  p.science=withRun(model,{run,files:{[out.sha256]:out}});
  const keys=freshness(r=>workbenchRequestKey(p,buildGraph(p),r));
  const {project}=await linkOutput(p,run,{id:'demand',name:'Demand',output:'sample',column:'watts',row:0},
    {keys,signal:new AbortController().signal,maxBytes:1048576});
  project.lab.nodes.push(makeNode('scaled','expression',{refs:{a:'demand',b:'demand'},params:{formula:'a+b',unit:'W'}}),
    makeNode('ok','threshold',{refs:{value:'scaled'},params:{threshold:18}}));
  project.lab.reports.push({id:'telemetry',name:'Telemetry report',channels:['scaled','ok'],stepSeconds:10});
  project.science=withDefinition(project.science,metric);
  return validateScenario(project);
}

test('trace a live named output through formula roles, condition, report, custom consumer and viewer',async()=>{
  const p=await mission(),v=p.workspace.views[0];
  v.display={blocks:[{text:'Load {value:scaled} W',when:'ok'}]};
  p.workspace.desk={lanes:['ok'],open:[{key:'chart',id:'telemetry'}]};
  const native=buildGraph(p);
  const g=scienceGraph(p,{graph:native,focus:'dataset:raw'});
  assert.equal(g.warning,undefined);
  assert.deepEqual(g.cycles,[]);
  assert.equal(lookup(g,'analysis:load').state,'current');
  assert.equal(lookup(g,'analysis:summary').state,'uncomputed');
  assert.equal(lookup(g,'wb:ok').kind,'condition');
  assert.equal(lookup(g,'wb:demand').link.analysis,'load');
  assert.deepEqual(lookup(g,'wb:scaled').inputs.map(i=>[i.role,i.id,i.unit]),[['a','wb:demand','W'],['b','wb:demand','W']]);
  assert.deepEqual(linkedRequests(p,{id:'telemetry'},native),['load']);
  assert.deepEqual(linkedRequests(p,{id:'clock',selection:{intervalId:'ok'}},native),['load']);
  assert.deepEqual(g.effects.find(n=>n.id==='analysis:summary').path,
    ['dataset:raw','analysis:load','wb:demand','wb:scaled','wb:telemetry','analysis:summary']);
  assert.ok(g.affected.includes('display:'+v.id));
  assert.ok(g.affected.includes('timeline:ok'));
  assert.ok(g.affected.includes('tab:chart'));
  assert.ok(!g.affected.includes('run:saved'));
  for(const {from,to} of g.edges)assert.ok(g.order.indexOf(from)<g.order.indexOf(to),from+' → '+to);
  assert.ok(!JSON.stringify(g).includes('RuntimeError'));
  assert.deepEqual(JSON.parse(JSON.stringify(g)),g);
});

test('pending changes propagate to live consumers only, with exact paths and frozen history',async()=>{
  const p=await mission(),baseline=scienceGraph(p);
  p.science.views=[{id:'output/load/sample',settings:{title:'Review'}}];
  p.workspace.views[0].name='Restyled camera';
  const styled=scienceGraph(p);
  assert.deepEqual(styled.refresh,baseline.refresh);
  assert.deepEqual(styled.stale,baseline.stale);
  p.science=withDataset(p.science,'raw','Updated sensor',await observation(8));
  const g=scienceGraph(p,{focus:'wb:ok'});
  assert.equal(lookup(g,'wb:demand').state,'stale');
  assert.equal(lookup(g,'wb:clock').state,'current');
  assert.equal(lookup(g,'run:saved').state,'frozen');
  assert.equal(lookup(g,'view:output/load/sample').state,'stale');
  assert.deepEqual(g.refresh,['wb:demand']);
  assert.deepEqual(g.stale.find(x=>x.id==='wb:ok').path,
    ['dataset:raw','analysis:load','wb:demand','wb:scaled','wb:ok']);
  assert.ok(g.blockers.some(x=>x.id==='analysis:load'&&x.path.at(-1)==='wb:ok'));
  const frozen=detached(p,'demand'),f=scienceGraph(frozen,{focus:'dataset:raw'});
  assert.deepEqual(linkedRequests(frozen,{id:'telemetry'}),[]);
  assert.equal(lookup(f,'wb:demand').state,'frozen');
  assert.equal(lookup(f,'wb:ok').state,'current');
  assert.ok(!f.affected.includes('wb:ok'));
});

test('cross-boundary cycles are found before and after native validation, even on a damaged draft',async()=>{
  const p=await mission();
  p.science=withDefinition(p.science,{...definition,inputs:[{id:'source',request:{id:'telemetry'}}]});
  const cycles=scienceCycles(p,buildGraph(p));
  assert.ok(cycles.some(c=>c[0]===c.at(-1)&&['analysis:load','wb:demand','wb:scaled','wb:telemetry'].every(id=>c.includes(id))));
  assert.throws(()=>assertScienceGraph(p),{code:'CYCLE'});
  assert.throws(()=>validateScenario(p),{code:'CYCLE'});
  const g=scienceGraph(p);
  assert.equal(lookup(g,'wb:demand').state,'cycle');
  assert.equal(lookup(g,'analysis:summary').state,'stale');
  delete p.lab.nodes.find(n=>n.id==='demand').scienceLink.fileDigest;
  assert.throws(()=>buildGraph(p));
  assert.throws(()=>assertScienceGraph(p),{code:'CYCLE'});
  assert.ok(scienceGraph(p).warning);
  assert.doesNotThrow(()=>assertScienceGraph(detached(p,'demand')));
});

test('unresolved references and request selection dependencies are explicit',async()=>{
  const p=await mission();
  const d=p.science.definitions[0];
  d.inputs=[{id:'look',request:{id:'clock',selection:{intervalId:'ok'}}}];
  assert.throws(()=>assertScienceGraph(p),{code:'CYCLE'});
  d.inputs=[{id:'look',request:{id:'missing'}}];
  const g=scienceGraph(p,{focus:'analysis:load'});
  assert.equal(lookup(g,'wb:missing').state,'unavailable');
  assert.deepEqual(g.blockers.find(x=>x.id==='wb:missing').path,['wb:missing','analysis:load']);
  assert.throws(()=>scienceGraph(p,{focus:'wb:unknown'}),{code:'MISSING_INPUT'});
});

test('native coverage, frozen desk snapshots, schedule and specialist study edges remain distinct',()=>{
  const p=createScenario({start,end,workspace:{},targets:[{id:'site',label:'Site',latitude:0,longitude:0}],
    records:[createVehicle({kind:'ideal',epoch:start,name:'LEO',perigeeKm:550,inclination:50},satellite)],
    coverageDefinitions:[{id:'network'}],lab:{nodes:[makeNode('clock','elapsed'),
      makeNode('gate','threshold',{refs:{value:'clock'},params:{threshold:35}})]}});
  const sat=p.records[0][0],id='sat:'+sat;
  p.workspace.pnt={clocks:[{name:'Receiver oscillator',id:'local'}],studies:[
    {id:'nav',name:'Timing',source:'scenario',receiver:'point:site',transmitters:[id],local:'local'}]};
  p.workspace.radiation={[sat]:{compare:[]}};
  p.workspace.engineering={spacecraft:sat,appliedDose:true};
  p.workspace.schedules=[{id:'ops',name:'Operations',recipe:{budget:{},tasks:[{id:'t',owner:id,event:'gate'}]}}];
  p.workspace.desk={frozen:[{id:'evidence',source:'gate'}],open:[{key:'history',snapshot:'evidence',id:'gate'}]};
  const g=scienceGraph(p,{focus:'wb:'+id});
  assert.equal(g.warning,undefined);
  assert.ok(g.affected.includes('wb:coverage:network'));
  assert.ok(g.affected.includes('solver:pnt:@pnt:nav'));
  assert.ok(g.affected.includes('solver:radiation:@radiation:'+sat));
  assert.ok(g.affected.includes('solver:engineering:@engineering'));
  assert.ok(g.affected.includes('solver:resource-schedule:@schedule:ops'));
  assert.ok(g.edges.some(e=>e.from==='wb:gate'&&e.to==='solver:resource-schedule:@schedule:ops'));
  assert.deepEqual(lookup(g,'tab:history').inputs.map(i=>i.id),['frozen:evidence']);
  assert.ok(!scienceGraph(p,{focus:'wb:gate'}).affected.includes('tab:history'));
});
