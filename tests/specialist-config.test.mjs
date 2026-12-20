import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {applyActions,createScenario,exportScenario,importScenario,buildGraph} from '../analysis.mjs';
import {validateCommands} from '../public/command-catalog.mjs';
import {studyConfigCatalog} from '../public/specialist-config.mjs';
import {specialistPlan} from '../public/specialist-state.mjs';
import {specialistSources} from '../public/specialist-dispatch.mjs';
import {engineeringAdapter} from '../public/specialist-engineering.mjs';
import {radiationAdapter} from '../public/specialist-radiation.mjs';
import {studyFields,studySamples} from '../public/study-outputs.mjs';
import {runMission} from '../public/engineering-mission.mjs';

const rows=studyConfigCatalog(), {scenario,setup}=rows[0];
const row=id=>rows.find(r=>r.domain===id);
const plan=(project,id)=>specialistPlan(project,buildGraph(project),row(id).request);
const fresh=()=>createScenario(scenario);
function apply(project,...commands){
  const document={version:1,commands};
  assert.deepEqual(validateCommands(document),[]);
  return applyActions(project,document);
}
const patch=(id,spec)=>({...row(id).example,mode:'update',spec});
const all=()=>apply(fresh(),...setup,...rows.map(r=>r.example)).project;

test('all configuration examples execute independently and round-trip normalized study settings and revision keys',()=>{
  assert.deepEqual(JSON.parse(JSON.stringify(rows)),rows);
  for(const {example,domain,inputSchema,request} of rows){
    const {project,responses}=apply(fresh(),...setup,example);
    assert.deepEqual(responses.at(-1).request,request);
    assert.equal(inputSchema.properties.domain.const,domain);
    assert.ok(specialistSources(project).some(r=>r.source===request.source));
    const before=plan(project,domain);
    const q=importScenario(exportScenario(project,{includePrivate:true}));
    assert.equal(plan(q,domain).run.revision,before.run.revision);
    assert.throws(()=>apply(q,example),/already exists/);
    assert.equal(plan(apply(q,{...example,mode:'replace'}).project,domain).run.revision,before.run.revision);
  }
  const data=studyConfigCatalog();data.find(r=>r.domain==='radiation').defaults.depth=12;
  assert.equal(row('radiation').defaults.depth,studyConfigCatalog().find(r=>r.domain==='radiation').defaults.depth);
});

test('partial edits preserve unrelated domains and update only affected receipts',()=>{
  const project=all();
  const changes={radiation:{depth:4},engineering:{operations:{timing:{durationS:300}}},
    pnt:{gnss:{maskDeg:5}},'spacecraft-systems':{params:{baseW:47}}};
  for(const [domain,settings] of Object.entries(changes)){
    const q=apply(project,patch(domain,settings)).project;
    const changed=rows.filter(r=>plan(project,r.domain).run.revision!==plan(q,r.domain).run.revision).map(r=>r.domain);
    assert.deepEqual(changed,[domain]);
  }
  assert.equal(project.workspace.radiation['3000000701'].depth,2.54);
  const extra=apply(project,{action:'insert',id:'point:spare',kind:'point',spec:{label:'Spare',latitude:10,longitude:0}}).project;
  for(const r of rows)assert.equal(plan(project,r.domain).run.revision,plan(extra,r.domain).run.revision);
});

test('bad inputs cannot overwrite an existing configuration or produce a partially applied batch',()=>{
  const project=all(),before=structuredClone(project);
  for(const [command,message] of [
    [patch('radiation',{depth:0}),/aluminum/],
    [patch('radiation',{compare:['3000000999']}),/Unknown spacecraft/],
    [patch('radiation',{model:'import'}),/external model/],
    [patch('pnt',{receiver:'point:removed'}),/receiver/],
    [patch('pnt',{gnss:{bad:6}}),/Unknown/],
    [patch('pnt',{transmitters:['sat:missing']}),/transmitters/],
    [patch('engineering',{operations:{timing:{stepS:0}}}),/step/],
    [patch('engineering',{operations:{timing:{spanS:30}}}),/Unknown/],
    [patch('engineering',{spacecraft:'missing'}),/spacecraft/],
    [patch('spacecraft-systems',{params:{sampleS:0}}),/Use/],
    [patch('spacecraft-systems',{refs:{satellite:'earth'}}),/spacecraft/],
    [{...patch('spacecraft-systems',{name:'Bus'}),source:'earth'},/another object/]
  ]){
    assert.throws(()=>apply(project,patch('radiation',{depth:7}),command),message);
    assert.deepEqual(project,before);
  }
});

test('engineering adapter preserves GUI telemetry, time axis, input digest and summary',()=>{
  const p=all(),prepared=plan(p,'engineering');
  const {project,config}=prepared.input;
  const mission=runMission(project,config,library);
  const fields=studyFields(prepared.run,engineeringAdapter.batches(mission,prepared));
  const read=id=>studySamples(fields.find(r=>r.study.metadata.quantity===id));
  const trajectory=read('flight/altitudeKm');
  assert.equal(trajectory.count,mission.samples.length);
  assert.deepEqual(trajectory.at(0),{time:scenario.start,value:mission.samples[0].altitudeKm});
  assert.ok(Math.abs(trajectory.at(0).value-475)<1e-8);
  assert.equal(read('metrics/minBatteryPct').at(0).value,mission.metrics.minBatteryPct);
  assert.equal(engineeringAdapter.summary(mission).inputSha256,mission.review.manifest.inputSha256);
});

test('radiation fields separate instantaneous rate, integrated arc dose and lifetime totals even without a time history',()=>{
  const p=all(),prepared=plan(p,'radiation');
  const run={id:'3000000701',model:'worst',name:'Sample',source:'Synthetic dose',interval:{start:scenario.start},stats:{bins:1},focus:{total:5000},
    history:[{end:scenario.start+60000,rate:1,cumulative:60},{end:scenario.start+120000,rate:2,cumulative:180}]};
  const fields=studyFields(prepared.run,radiationAdapter.batches({runs:[run,{...run,model:'import',history:[]}]},prepared));
  const read=id=>studySamples(fields.find(r=>r.study.metadata.quantity===id));
  assert.equal(read('dose-3000000701-worst/total').at(0).value,5000);
  assert.equal(read('dose-3000000701-import/total').at(0).value,5000);
  assert.equal(read('belt-3000000701-worst/tid').at(0).value,0);
  assert.equal(read('belt-3000000701-worst/tid').at(2).value,180);
  assert.equal(read('belt-3000000701-worst/rate').at(1).value,7200);
  assert.ok(!fields.some(r=>r.study.metadata.quantity.startsWith('belt-3000000701-import/')));
  assert.throws(()=>radiationAdapter.batches({runs:[run,run]},prepared),/Duplicate radiation case/);
  assert.throws(()=>radiationAdapter.batches({runs:[{...run,model:'both'}]},prepared),/resolved environment/);
});
