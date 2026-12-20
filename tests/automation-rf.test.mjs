import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {scenario,setup,settings,mapFor} from './rf-automation-case.mjs';
import {applyActions,createScenario} from '../analysis.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {downlinkReader} from '../public/studio-link-pass.mjs';
import {normalizeRFOperations,runOperations,operationFactors,operationFields} from '../public/rf-operations-model.mjs';
import {runRFStudy} from '../public/rf-study.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {radioFields} from '../public/studio-link-budget.mjs';
import {rfTool,executeRF,rfTables} from '../public/automation-rf.mjs';
import {checkArguments,definition,problem} from '../public/automation-tools.mjs';
const p=applyActions(createScenario({...scenario,lab:{},workspace:{}}),{version:1,commands:setup}).project;
const graph=buildGraph(p),all=rfPaths(p),config=settings(all),paths=all.slice(0,2),{start,end}=p;
async function ask(a,source=p,more={}){
  checkArguments(definition('of_rf'),a);
  return executeRF(a,{source,signal:new AbortController().signal,check:s=>assert.equal(s,'run'),checkRevision:()=>{},
    runKey:(p,r)=>graph.items.has(r.id)?graph.signature(r.id,0):null,problem,...more});
}
function checkTables(tables){
  const rows={};
  for(const table of tables){
    const keys=table.columns.map(c=>c.id);
    assert.equal(keys.length,new Set(keys).size);
    rows[table.id]=[...table.rows];
    for(const row of rows[table.id]){
      assert.deepEqual(Object.keys(row).sort(),[...keys].sort(),table.id);
      for(const {id,type} of table.columns){
        if(row[id]===null)continue;
        if(type==='number'||type==='time')assert.ok(Number.isFinite(row[id]),table.id+' '+id);
        else assert.equal(typeof row[id],type==='text'?'string':type,table.id+' '+id);
      }
    }
  }
  return rows;
}

test('RF discovery and schema expose all native operation fields and the exact active path IDs',async()=>{
  assert.deepEqual(JSON.parse(JSON.stringify(rfTool())),definition('of_rf'));
  const a=await ask({mode:'inspect',count:2}),b=await ask({mode:'inspect',offset:a.next});
  assert.equal(a.next,2);
  assert.equal(b.next,null);
  assert.deepEqual([...a.paths,...b.paths].map(p=>p.id),all.map(p=>p.id));
  const schema=rfTool().inputSchema.properties.settings.properties;
  for(const [key,[,value]] of Object.entries(operationFields)){
    assert.ok(schema[key],key);
    assert.equal(a.paths[0].defaults.operations[key],value);
  }
  for(const params of [
    {domain:'spectrum',settings:{id:paths[0].id,sources:[paths[1].id]}},
    {domain:'operations',settings:{ids:['not-a-path']}},
    {domain:'study',settings:{id:paths[0].id,channels:2}},
    {domain:'validation',settings:{stepSeconds:.05}}
  ])await assert.rejects(ask({mode:'estimate',...params}),{code:'INVALID_RF'});
});

test('RF Studio settings replay across sessions and guard prior settings',async()=>{
  for(const [domain,spec] of Object.entries(config)){
    const {document,settings}=await ask({mode:'configure',domain,settings:spec});
    const {project}=applyActions(p,document);
    assert.deepEqual((await ask({mode:'inspect'},project)).saved[domain],settings);
    assert.deepEqual((await ask({mode:'estimate',domain},project)).settings,settings);
    assert.throws(()=>applyActions(project,document));
  }
  const map=mapFor(paths[0].id);
  const draft=await ask({mode:'map',map});
  assert.equal(draft.estimate.sites,9);
  assert.equal(applyActions(p,draft.document).project.lab.grids[0].pointId,paths[0].to);
  await assert.rejects(ask({mode:'map',map:{...map,stat:'max'}}),{code:'INVALID_RF'});
  const margin=paths[0].id.slice(0,-4)+'marginDb';
  const raw=await ask({mode:'map',map:{...map,component:margin,stat:'max',colorRange:[-10,5]}});
  assert.deepEqual(applyActions(p,raw.document).project.lab.grids[0].colorRange,[-10,5]);
});

test('paired receiver schedules retain every draw, both paths and measurement errors',async()=>{
  const settings=normalizeRFOperations({...config.operations,start,end});
  const readers=paths.map(path=>downlinkReader(path.profile,{...path,lib,includeReplay:true},'receive'));
  const request={trades:true,gate:[{start,end}],legWindows:paths.map(()=>[{start,end}])};
  const result=runOperations(paths,settings,readers,request);
  const plan={domain:'campaign',paths,settings,events:{gate:{id:settings.gate},legs:paths.map(p=>({id:p.id}))}};
  const tables=checkTables(rfTables(result,plan,{operationFactors},request));
  assert.deepEqual(Object.keys(tables),(await ask({mode:'inspect'})).tableNames.campaign);
  assert.equal(tables.draws.length,settings.draws*3);
  assert.deepEqual(tables.cases.map(r=>r.jointPct),[100,25,0]);
  for(const row of tables.cases){
    const cases=tables.draws.filter(v=>v.value===row.value);
    assert.equal(row.jointPct,100*cases.filter(v=>v.success).length/cases.length);
    assert.ok(cases.every(v=>v.shortestS===Math.min(v.lock_0,v.lock_1)));
  }
  assert.equal(tables.windows.length,3);
  assert.equal(tables.byPath.length,6);
  assert.equal(tables.observations.length,22);
  assert.equal(tables.differences.length,11);
  for(const d of tables.differences)assert.ok(Math.abs(d.error_delay-(d.observed_delay-d.truth_delay))<1e-10);
  const noData=checkTables(rfTables({...result,trade:null,observations:null},{...plan,domain:'operations'}, {},request));
  assert.equal(noData.accuracy.length,0);
});

test('link-budget Monte Carlo and tolerance columns are tagged with their native units',()=>{
  const path=paths[0],reader=downlinkReader(path.profile,{...path,lib});
  const settings={...config.study,start,end};
  const result=runRFStudy(path,settings,reader);
  const tables=rfTables(result,{domain:'study',settings},{radioFields});
  assert.equal(tables[0].columns[0].unit,'W');
  const q=checkTables(tables);
  assert.equal(q.draws.length,24);
  assert.deepEqual(q.summary.map(r=>r.nominalS),result.rows.map(r=>r.nominal.seconds));
  assert.deepEqual(q.draws.slice(0,8).map(d=>d.signalDb),q.draws.slice(8,16).map(d=>d.signalDb));
});
