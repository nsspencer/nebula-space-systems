import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import {readFileSync} from 'node:fs';
import {epoch,day,chaser,reference,circle,circularReference,expectedMetres} from './campaign-case.mjs';
import {applyActions,createScenario} from '../analysis.mjs';
import {campaignTool,correctionTables,forecastTables,executeCampaign} from '../public/automation-campaign.mjs';
import {checkArguments,definition,problem} from '../public/automation-tools.mjs';
import {correctMission} from '../public/mission-targeting.mjs';
import {replayForecasts} from '../public/orbit-estimation.mjs';
import {exportScenario} from '../public/scenarios.mjs';

const truth=JSON.parse(readFileSync(new URL('../validation/inputs/mission-rendezvous.json',import.meta.url)));
const scenario=(...commands)=>applyActions(createScenario({start:epoch,end:epoch+7*day,epoch}),{version:1,commands}).project;
const operations=(source,other={})=>({source,signal:new AbortController().signal,problem,check:scope=>assert.equal(scope,'run'),
  checkRevision:()=>{},...other});
function readTables(tables){
  const output={};
  for(const {id,columns,rows} of tables){
    const keys=columns.map(c=>c.id);
    assert.equal(new Set(keys).size,keys.length,id);
    output[id]=[...rows];
    for(const row of output[id]){
      assert.deepEqual(Object.keys(row).sort(),keys.sort(),id);
      for(const {id:key,type} of columns){
        const value=row[key];
        if(value===null)continue;
        if(type==='time'||type==='number')assert.ok(Number.isFinite(value),id+'.'+key);
        else assert.equal(typeof value,type==='text'?'string':type,id+'.'+key);
      }
    }
  }
  return output;
}

test('campaign schema in tools/list stays JSON-safe, validates nested profiles and refuses mixed requests',async()=>{
  const tool=campaignTool();
  assert.deepEqual(tool,JSON.parse(JSON.stringify(definition(tool.name))));
  const inspect={mode:'inspect',id:chaser.id,reference:reference.id};
  checkArguments(tool,inspect);
  const ctx=operations(scenario(chaser,reference));
  const {rendezvous:profile}=await executeCampaign(inspect,ctx);
  const request={mode:'targeting',id:chaser.id,profile};
  checkArguments(tool,request);
  assert.throws(()=>checkArguments(tool,{...request,profile:{...profile,unexpected:1}}),{code:'INVALID_ARGUMENT'});
  assert.throws(()=>checkArguments(tool,{...request,profile:{...profile,controls:[]}}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(executeCampaign({...request,recovery:'none'},ctx),{code:'INVALID_ARGUMENT'});
  await assert.rejects(executeCampaign({mode:'forecast',references:[{name:'../bad.oem',text:'x'}]},ctx),{code:'INVALID_ARGUMENT'});
  await assert.rejects(executeCampaign({mode:'forecast',references:[{name:'a',text:'x',transfer:'b'}]},ctx),{code:'INVALID_ARGUMENT'});
  await assert.rejects(executeCampaign({mode:'forecast'},ctx),{code:'INVALID_ARGUMENT'});
  await assert.rejects(executeCampaign({...request,table:'gaps'},ctx),{code:'INVALID_ARGUMENT'});
  await assert.rejects(executeCampaign({...inspect,id:reference.id},ctx),{code:'NO_SEQUENCE'});
  await assert.rejects(executeCampaign({...request,profile:{...profile,referenceId:chaser.id.slice(4)}},ctx),{code:'INVALID_PROFILE'});
});

test('targeting tables preserve native path, control and shooting values through the Orekit transfer',async()=>{
  const project=scenario(chaser,reference);
  const details=await executeCampaign({mode:'inspect',id:chaser.id,reference:reference.id},operations(project));
  const profile=details.rendezvous;
  const result=await correctMission(project.records[0],profile,satellite,()=>{},project);
  const row=readTables(correctionTables(result,{...details,profile}));
  assert.ok(row.summary[0].success);
  assert.equal(row.history.length,result.history.length);
  assert.equal(row.paths[0].samples,36);
  assert.equal(row.continuity[0].uid,profile.shooting.uids[0]);
  assert.ok(row.continuity[0].pass);
  assert.ok(Math.abs(row.summary[0].finalKg-truth.finalMassKg)<2e-6);
  assert.ok(Math.abs(row.summary[0].deltaVMps-truth.deltaVMps)<5e-5);
  const burns=[...truth.departureRICHatMps,...truth.arrivalRICHatMps];
  assert.ok(row.controls.every((c,i)=>Math.abs(c.solved-burns[i])<5e-5));
  for(const g of row.goals){
    assert.equal(row.summary[0]['residual_'+g.index],g.residual);
    assert.ok(g.pass);
    assert.ok(Math.abs(g.residual)<=g.tolerance);
  }
});

test('targeting requests depend on both linked orbits, unrelated spacecraft leave the run current',async()=>{
  const source=scenario(chaser,reference),id=chaser.id;
  const {rendezvous:profile}=await executeCampaign({mode:'inspect',id,reference:reference.id},operations(source));
  const ctx=operations(source,{begin:(mode,p,args,run,estimate,fields)=>({mode,estimate,...fields})});
  const job=await executeCampaign({mode:'targeting',profile,id},ctx);
  assert.equal(job.mode,'targeting');
  assert.equal(job.estimate.variables,12);
  assert.ok(job.matches(scenario(chaser,reference,circle)));
  assert.ok(!job.matches(scenario(chaser,{...reference,spec:{...reference.spec,anomaly:.2}})));
  assert.ok(!job.matches(scenario({...chaser,spec:{...chaser.spec,perigeeKm:541}},reference)));
});

const sourceFile=(source,name='test.json')=>new File([exportScenario(source,{includePrivate:true})],name);
test('forecast replay distinguishes missing, duplicated, and shifted exact reference positions',async()=>{
  const scenarios=[sourceFile(scenario(circle))],text=circularReference('Arc');
  const solve=async(...files)=>readTables(forecastTables(await replayForecasts({
    scenarios,references:files.map((body,index)=>new File([body],'test'+index+'.oem'))},satellite)));
  const valid=await solve(text);
  assert.equal(valid.issues.length,0);
  assert.equal(valid.summary[0].scored,3);
  for(const [i,c] of valid.checks.entries())assert.ok(Math.abs(c.metres-expectedMetres[i])<1e-4);
  const missing=new Date(epoch+3*day).toISOString();
  const short=await solve(text.split('\n').filter(line=>!line.startsWith(missing)).join('\n'));
  assert.equal(short.checks[1].metres,null);
  assert.equal(short.summary[0].scored,2);
  assert.equal(short.summary[0].day3M,null);
  assert.match(short.checks[1].error,/No exact reference/);
  assert.equal(short.gaps.length,1);
  assert.equal(short.gaps[0].spanSeconds,7200);
  const ambiguous=await solve(text,text);
  assert.ok(ambiguous.summary[0].overlap);
  assert.ok(ambiguous.checks.every(r=>r.metres===null&&/Ambiguous/.test(r.error)));
  const incompatible=await solve('bad input');
  assert.equal(incompatible.checks.length,0);
  assert.equal(incompatible.issues.length,2);
});

test('file and stage inputs stay out of job metadata, replay staleness depends on the selected source',async()=>{
  const source=scenario(circle);
  const ctx=operations(source,{begin:(mode,p,input,run,estimate,fields)=>({input,estimate,...fields})});
  const reference={name:'truth.oem',text:circularReference()};
  const request={mode:'forecast',references:[reference],aliases:'Arc=Truth'};
  const active=await executeCampaign(request,ctx);
  assert.ok(!JSON.stringify(active).includes('CCSDS_OEM_VERS'));
  assert.ok(active.matches(scenario(circle)));
  assert.ok(!active.matches(scenario(circle,chaser)));
  const archived=await executeCampaign({...request,scenarios:[{name:'example.json',text:exportScenario(source)}]},ctx);
  assert.ok(!JSON.stringify(archived).includes('CCSDS_OEM_VERS'));
  assert.ok(archived.matches(scenario(chaser)));
});
