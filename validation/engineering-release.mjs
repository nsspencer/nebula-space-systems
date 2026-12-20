// Development only. Package the same synthetic projects that Studio can run.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import * as lib from 'satellite.js';
import {meridianStudy} from '../public/engineering-meridian.mjs';
import {runAudit} from '../public/engineering-audit.mjs';
import {meridianFleet} from '../public/pnt-example.mjs';
import {engineeringFixture,runMission} from '../public/engineering-mission.mjs';
import {designCases,runComparison} from '../public/engineering-trades.mjs';
import {reviewPackage} from '../public/engineering-program.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';

const out=new URL('../output/Engineering/',import.meta.url);
await mkdir(out,{recursive:true});
const save=(file,text)=>writeFile(new URL(file,out),text);
function csv(name,rows,columns=Object.keys(rows[0])){
  const cell=v=>v==null?'':typeof v==='number'?String(v):'"'+String(v).replaceAll('"','""')+'"';
  return save(name,[columns,...rows.map(row=>columns.map(k=>row[k]))].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n');
}
const reported=JSON.parse(await readFile(new URL('./engineering-independent.json',import.meta.url),'utf8'));
assert.equal(reported.failedCases,0);
const {casesChecked}=reported;
assert.equal(casesChecked.length,20);
await csv('mission-comparison.csv',casesChecked.map(({failed,errors,...row})=>({...row,
  finalPositionDifferenceM:errors.finalPositionM,finalVelocityDifferenceMps:errors.finalVelocityMps,failedChecks:failed.length})));
const p=meridianFleet(),nominal=engineeringFixture(p);
async function pack(file,definition,studyName){
  const source=exportScenario({...p,name:studyName,workspace:{...p.workspace,engineering:definition}},{includePrivate:true});
  const restored=importScenario(source);
  assert.deepEqual(restored.workspace.engineering,definition);
  await save(file+'.json',source);
  return restored;
}
async function replay(file,definition,label){
  const restored=await pack(file,definition,'Meridian · '+label);
  const r=runMission(restored,restored.workspace.engineering,lib);
  const expected=casesChecked.find(x=>x.case===label);
  assert.equal(r.review.manifest.inputSha256,expected.inputSha256);
  assert.equal(r.metrics.delivered,expected.onTime);
  assert.equal(r.metrics.requested,expected.requests);
  assert.equal(r.metrics.passed,expected.requirementsPassed);
  assert.equal(r.metrics.budgetFailures,expected.budgetFailures);
  await save(file+'-review.json',reviewPackage(r.inputs,r.review));
  await csv(file+'-products.csv',r.products,[...new Set(r.products.flatMap(x=>Object.keys(x)))]);
  console.log(label,r.metrics.delivered,'of',r.metrics.requested,'on time',r.review.manifest.inputSha256);
  return r;
}
const original=await replay('meridian-reference',nominal,'Reference');
const revised=designCases(nominal).find(x=>x.name==='Combined redesign').config;
revised.baseline=structuredClone({inputs:original.inputs,review:original.review,metrics:original.metrics});
const redesign=await replay('meridian-redesign',revised,'Combined redesign');
assert.equal(redesign.review.changes.length,4);
await csv('design-changes.csv',redesign.review.changes);
const reserved=designCases(nominal).find(x=>x.name==='Reserved CPU').config;
reserved.baseline=structuredClone(revised.baseline);
const capped=await replay('meridian-reserved',reserved,'Reserved CPU');
assert.equal(capped.review.changes.length,5);
await csv('reserved-changes.csv',capped.review.changes);
const systems=[];
for(const mode of ['meridian-flight','meridian-network']){
  const mission=meridianStudy(mode);
  const loaded=await pack(mode,mission.workspace.engineering,mission.name);
  for(const {name,config} of designCases(loaded.workspace.engineering)){
    const r=runMission(loaded,config,lib);
    const m=r.metrics;
    const row={mode,name,status:r.review.decision.status,requested:m.requested,delivered:m.delivered,peakCpuPct:m.peakCpuPct,
      peakWheelPct:r.review.requirements.find(x=>x.id==='ATT-01').value,gnssAlerts:m.gnssAlerts,gnssExclusions:m.gnssExclusions,
      minBatteryPct:m.minBatteryPct,peakPowerW:m.peakPowerW,peakTemperatureK:m.peakTemperatureK,budgetFailures:m.budgetFailures,
      fleetRequested:m.fleetRequested,fleetDelivered:m.fleetDelivered,fleetOnTimePct:m.fleetOnTimePct,sha256:r.review.manifest.inputSha256};
    systems.push(row);
    console.log(mode,name,row.status,m.delivered,row.peakWheelPct,m.fleetDelivered);
    if(name==='Reference'){
      await save(mode+'-review.json',reviewPackage(r.inputs,r.review));
      await csv(mode+'-requirements.csv',r.review.requirements);
      if(mode==='meridian-network')for(const [key,table] of Object.entries(r.fleet))if(Array.isArray(table)&&table.length)
        await csv(mode+'-'+key+'.csv',table,[...new Set(table.flatMap(x=>Object.keys(x)))]);
    }
  }
}
await csv('systems-studies.csv',systems);
const audit=[];
for(const [name,c] of [['Reference',nominal],['Combined redesign',revised],['Reserved CPU',reserved]]){
  for(const row of runAudit(p,c,lib))audit.push({name,...row});
}
await csv('resolution-audit.csv',audit);

const fleet=[];
for(const [downlinkMbps,channels,groundServers,expected] of [[9,1,1,83],[2,1,1,72],[2,2,2,83]]){
  const c=structuredClone(nominal);
  Object.assign(c.fleet.settings,{enabled:true,channels,groundServers});
  c.operations.network.downlinkMbps=downlinkMbps;
  const {metrics}=runMission(p,c,lib);
  assert.equal(metrics.fleetRequested,105);assert.equal(metrics.fleetDelivered,expected);
  fleet.push({downlinkMbps,channels,groundServers,...Object.fromEntries(Object.entries(metrics).filter(([k])=>k.startsWith('fleet')))});
}
await csv('shared-terminals.csv',fleet);
const trials=structuredClone(nominal);
trials.study.draws=32;
trials.study.requireCompliance=true;
trials.study.alternatives=trials.study.alternatives.filter(x=>x.name==='Reserved CPU');
trials.study.uncertainties.forEach(x=>{x.enabled=true;});
trials.study.uncertainties.push(
  {enabled:true,path:'operations.network.weatherLossPct',distribution:'uniform',low:0,high:35,group:'ground',rho:.5},
  {enabled:true,path:'operations.network.groundProcessingS',distribution:'uniform',low:15,high:900,group:'ground',rho:.3});
const clean=await pack('meridian-uncertainty',trials,'Meridian · Paired uncertainty study');
const results=runComparison(clean,clean.workspace.engineering,lib);
for(const design of results.summary)assert.equal(design.valid,trials.study.draws);
for(let i=0;i<trials.study.draws;i++){
  const [a,b]=results.trials.filter(x=>x.trial===i+1);
  for(const opt of trials.study.uncertainties)assert.equal(a[opt.path],b[opt.path]);
  assert.equal(a.requested,52);assert.equal(b.requested,52);
}
await csv('paired-trials.csv',results.trials,['design','trial','pass','reason','requested','captured','delivered','onTimePct','minBatteryPct','clockP95Ns','budgetFailures',...trials.study.uncertainties.map(x=>x.path)]);
await csv('paired-summary.csv',results.summary);
await csv('sensitivity.csv',results.sensitivity);
console.table(results.summary);
