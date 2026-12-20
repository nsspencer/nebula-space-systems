import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {applyActions,createScenario} from '../analysis.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {specialistPlan} from '../public/specialist-state.mjs';
import {studyConfigCatalog} from '../public/specialist-config.mjs';
import {checkArguments,definition,problem} from '../public/automation-tools.mjs';
import {comparisonTool,executeComparison,pairSettings,doseTables,signalStream,navigationTables,systemsTables} from '../public/automation-comparison.mjs';
import {bindIrenePair} from '../public/radiation-irene.mjs';
import {ireneEphemeris} from '../public/radiation-ephemeris.mjs';
import {checkBinding} from '../public/radiation-pedigree.mjs';
import {normalizeRadiation} from '../public/radiation-settings.mjs';
import {runCases} from '../public/radiation-model.mjs';
import {pntExecution,measurementRows,receptionRows,measurementHeader,receptionHeader} from '../public/pnt-model.mjs';
import {runVehicleSystems,normalizeVehicleSystems} from '../public/vehicle-systems-model.mjs';
import {systemsOutputs} from '../public/systems-schema.mjs';
import {headline} from '../public/specialist-fields.mjs';
import {products,settings} from './comparison-case.mjs';

const catalog=studyConfigCatalog(),{source,commands}=settings(catalog),{scenario}=catalog[0];
const project=applyActions(createScenario({...scenario,end:scenario.start+600000,lab:{},workspace:{}}),
  {version:1,commands}).project;
const graph=buildGraph(project);
function context(extra={}){
  return {source:project,problem,signal:new AbortController().signal,check:s=>assert.equal(s,'run'),checkRevision:()=>{},
    begin:(type,p,input,task,estimate,options)=>({type,input,estimate,...options}),...extra};
}
async function materialize(tables){
  const out={};
  for(const {id,columns,packed,rows} of tables){
    const list=packed?(await Promise.all(packed.chunks.map(async c=>JSON.parse(await c.blob.text())))).flat():[...rows];
    const keys=columns.map(c=>c.id);
    assert.equal(new Set(keys).size,keys.length);
    for(const row of list){
      assert.deepEqual(Object.keys(row).sort(),[...keys].sort(),id);
      for(const c of columns){
        const v=row[c.id];
        if(v===null)continue;
        if(c.type==='time'||c.type==='number')assert.ok(Number.isFinite(v),id+'.'+c.id);
        else assert.equal(typeof v,c.type==='text'?'string':c.type,id+'.'+c.id);
      }
    }
    out[id]=list;
  }
  return out;
}

test('comparison requests validate before starting work, protect deck downloads and avoid tracing raw inputs',async()=>{
  const tool=comparisonTool();
  assert.deepEqual(JSON.parse(JSON.stringify(tool)),definition('of_compare'));
  const request={mode:'pair',source,files:[{name:'a',text:'sensitive'},{name:'b',text:'local only'}]};
  checkArguments(tool,request);
  const job=await executeComparison(request,context());
  assert.ok(!JSON.stringify(job).includes('sensitive'));
  assert.ok(job.matches(project));
  await assert.rejects(executeComparison({...request,files:request.files.slice(0,1)},context()),{code:'INVALID_COMPARISON'});
  await assert.rejects(executeComparison({mode:'run',domain:'pnt',source:'@pnt:main',sources:['@pnt:main']},context()),/distinct/);
  const deny=context({check:s=>{if(s==='export')throw problem('DENIED','No export grant.');}});
  for(const mode of ['decks','download'])await assert.rejects(executeComparison({mode,source},deny),{code:'DENIED'});
  const current=await executeComparison({mode:'run',domain:'pnt',source:'@pnt:main'},context());
  const alt=structuredClone(project);
  alt.workspace.pnt.studies.find(c=>c.id==='highMask').seed++;
  assert.ok(current.matches(alt));
  const combined=await executeComparison({mode:'run',domain:'pnt',source:'@pnt:main',sources:['@pnt:highMask']},context());
  assert.ok(!combined.matches(alt));
});

test('verified pair preserves native endpoint exposure, dose thresholds, reference values and strict trajectory identity',async()=>{
  const record=project.records[0];
  const arc=await ireneEphemeris(project,record,{step:60,duration:600},lib);
  const pair=await bindIrenePair(products(arc.filename,await arc.blob.text()).map(f=>new File([f.text],f.name)),record,lib);
  const prior=project.workspace.radiation[record[0]];
  const spec=pairSettings({...prior,reference:'1,0.003\n2.54,0.0008\n5,0.000001',referenceDays:1},pair,.1,normalizeRadiation);
  assert.ok(Math.abs(spec.life*31557600-600)<1e-6);
  assert.equal(spec.binding.count,11);
  assert.equal(spec.model,'import');
  const result=await runCases(project,[record],spec,lib);
  const rows=await materialize(doseTables([{source,result}]));
  assert.equal(rows.spectralResiduals.length,6);
  assert.ok(rows.spectralResiduals.every(r=>r.value===r.expected&&r.percent===0));
  assert.ok(rows.doseResiduals.every(r=>!r.comparable&&r.percent===null));
  assert.ok(rows.shielding[0].total>rows.shielding.at(-1).total);
  const changed=structuredClone(record);
  changed[8]+=.5;
  assert.throws(()=>checkBinding(project,changed,spec),/trajectory changed/);
  const unbound=pairSettings(spec,{...pair,binding:undefined,id:undefined},.1,normalizeRadiation);
  assert.equal(unbound.life,0);
  assert.ok(!unbound.binding);
});

test('receiver channels preserve native timestamps, units, trials, candidate links and sample pressure',async()=>{
  const plan=specialistPlan(project,graph,{id:'pnt',source:'@pnt:main'});
  const iterator=pntExecution(plan.input.project,plan.input.workspace,lib,{compare:true});
  let step;
  while(!(step=iterator.next()).done){}
  const {result,inspect}=step.value;
  const links=signalStream('links',receptionHeader),measurements=signalStream('measurements',measurementHeader);
  for(let i=0;i<result.rows.length;i++){
    const sample=inspect(i);
    links.append(receptionRows(sample));measurements.append(measurementRows(sample));
  }
  const rows=await materialize(navigationTables(result,[links,measurements]));
  assert.equal(rows.ensemble.length,3);
  assert.equal(rows.summary[0].fixes,result.summary.fixes);
  assert.equal(rows.measurements.length,measurements.packed.total);
  assert.equal(rows.measurements[0].time,project.start);
  assert.equal(rows.links.filter(r=>r.selected).length,rows.measurements.length);
  assert.equal(rows.measurements[0].pseudorangeM,inspect(0).nav.observations[0].pseudorangeM);
});

test('spacecraft bus comparison keeps half-step and base data distinct with correctly signed differences',async()=>{
  const saved=graph.objects.get('bus'),record=project.records[0],cfg=normalizeVehicleSystems(project,saved.params);
  const base=runVehicleSystems(record,cfg,lib),stepS=cfg.stepS/2,orbitS=cfg.orbitS/2;
  const check=runVehicleSystems(record,{...cfg,stepS,orbitS},lib);
  const result=await materialize(systemsTables([{source:'bus',title:saved.name,result:base,
    finer:{summary:check.summary,stepS,orbitS}}],{headline,systemsOutputs}));
  assert.equal(result.summary[0].refined,false);
  assert.equal(result.summary[1].refined,true);
  assert.equal(result.states.length,base.rows.length);
  assert.ok(result.energy.length>0);
  for(const item of result.refinement)assert.equal(item.delta,check.summary[item.metric]-base.summary[item.metric]);
});
