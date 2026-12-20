import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {applyActions,createScenario} from '../analysis.mjs';
import {studyConfigCatalog} from '../public/specialist-config.mjs';
import {engineeringInputs} from '../public/engineering-batch.mjs';
import {runComparison,engineeringDesign,engineeringExperiment,promoteEngineeringDesign} from '../public/engineering-trades.mjs';
import {engineeringTool,engineeringTables,engineeringPaths,executeEngineering} from '../public/automation-engineering.mjs';
import {channelUnits} from '../public/engineering-design.mjs';
import {setupCampaign} from './engineering-automation-case.mjs';

function scenario(){
  const {commands,scenario}=setupCampaign(studyConfigCatalog(),3);
  const source=applyActions(createScenario({...scenario,lab:{},workspace:{}}),{version:1,commands}).project;
  const config=source.workspace.engineering;
  return {source,config,project:engineeringInputs(source,config)};
}
test('Engineering discovery exposes editable inputs and protects common verification gates',()=>{
  const {config}=scenario();
  const {rows,total,next}=engineeringPaths(config,channelUnits,{count:100000});
  assert.equal(total,rows.length);
  assert.equal(next,null);
  assert.ok(rows.some(r=>r.path==='qualification.mechanics.fasteners'&&r.baseline===4));
  assert.ok(!rows.some(r=>/^program\.(requirements|reviews|budgets|gates)\./.test(r.path)));
  const page=engineeringPaths(config,channelUnits,{query:'BATTERY',offset:1,count:2});
  assert.equal(page.next,3);
  assert.deepEqual(page.rows,rows.filter(r=>r.path.toLowerCase().includes('battery')).slice(1,3));
});
test('Native engineering results preserve failed qualification, paired uncertainty and typed parameter values',async()=>{
  const {source,config,project}=scenario();
  const study=runComparison(project,config,lib),tables=engineeringTables(study,config,channelUnits);
  assert.deepEqual(tables.map(t=>t.id),engineeringTool().inputSchema.properties.table.enum);
  const byId=Object.fromEntries(tables.map(t=>[t.id,t]));
  assert.deepEqual(byId.summary.rows.map(r=>[r.design,r.passPct,r.feasible]),[['Reinforced',100,true],['Reference',0,false]]);
  const rows=byId.trials.rows;
  assert.equal(rows[0]['vehicle.battery.initialPct'],rows[1]['vehicle.battery.initialPct']);
  assert.equal(byId.designs.rows[1]['vehicle.battery.capacityWh'],240);
  assert.equal(byId.designs.rows[0]['vehicle.battery.capacityWh'],96);
  for(const [key,unit] of [['objective','%'],['programCostUsd','USD'],['minStressMarginMpa','MPa'],['impulseNs','N·s']])
    assert.equal(byId.trials.columns.find(c=>c.id===key)?.unit,unit);
  assert.equal(byId.paired.columns.find(c=>c.id==='meanDelta').unit,'%');
  assert.ok(byId.gates.rows.some(r=>r.id==='MOUNT'&&r.status==='fail'));
  const context={source,signal:new AbortController().signal,checkRevision(){}};
  const result=await executeEngineering({mode:'estimate'},context);
  assert.deepEqual(result.run.settings.experiment,study.experiment);
  assert.equal(result.estimate.evaluations,6);
  assert.equal(result.run.settings.inputSha256.length,64);
});
test('Native Latin hypercube design reconstruction is deterministic and promotion preserves the source',()=>{
  const {source,config,project}=scenario();
  Object.assign(config.study,{search:'Latin hypercube',designBudget:40,variables:[{enabled:true,path:'vehicle.battery.capacityWh',low:120,high:160}]});
  assert.equal(engineeringExperiment(config,project).estimate.count,42);
  const design=engineeringDesign(config,'Search 37');
  const promoted=promoteEngineeringDesign(source,config,'Search 37');
  assert.notEqual(promoted.id,source.id);
  assert.equal(source.workspace.engineering.vehicle.battery.capacityWh,96);
  const capacity=promoted.workspace.engineering.vehicle.battery.capacityWh;
  assert.equal(capacity,design.config.vehicle.battery.capacityWh);
  assert.ok(capacity>=120&&capacity<=160);
});
test('Checkpoint export and design promotion require their own scopes before side effects',async()=>{
  const {source}=scenario();
  for(const [mode,scope] of [['checkpoint','export'],['promote','write']]){
    const ctx={source,signal:new AbortController().signal,checkRevision(){},check(grant){throw Error('Denied '+grant)}};
    await assert.rejects(executeEngineering({mode},ctx),new RegExp('Denied '+scope));
  }
});
