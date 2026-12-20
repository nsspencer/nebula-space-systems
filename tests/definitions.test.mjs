import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import {exampleSurvey} from '../public/studies.mjs';
import {coverageDefinition,coverageInputs} from '../public/definitions.mjs';
import {compileExpression,evaluateFigures,figureCsv} from '../public/figures.mjs';
import {tradeCases,tradeSummary,tradeCSV} from '../public/trades.mjs';
import {validateScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {createReport,importReport,exportReport,checkReproduction} from '../public/reports.mjs';

const project=await exampleSurvey();
project.targets.forEach((t,i)=>t.id='site-'+i);
const def=coverageDefinition({id:'ocean',name:'Research',assetIds:project.records.slice(0,2).map(row=>row[0]),
  targetIds:['site-2'],window:{start:project.start,end:project.start+3600000},settings:{mask:15,requiredCount:2},
  figures:[{metric:'longestGapS',statistic:'p95',relation:'lte',threshold:1800},
    {metric:'custom',name:'Estimated volume',expression:'max(0, contactS - 15 * passes) * 3',unit:'MB'}],
  sweep:{parameter:'propagator',values:['two-body','j2','j3']}});
const scenario=validateScenario({...project,coverageDefinitions:[def,coverageDefinition({id:'all'})],activeCoverageId:'ocean'});

test('reproduction distinguishes floating roundoff from changed events and metrics',()=>{
  const a={coveragePct:0.03,intervals:[{start:project.start,end:project.end}]};
  assert.ok(checkReproduction(a,structuredClone(a)).exact);
  const b=structuredClone(a);
  b.coveragePct+=1e-14;
  assert.deepEqual(checkReproduction(a,b),{matches:true,exact:false,mismatch:''});
  b.intervals[0].start++;
  assert.equal(checkReproduction(a,b).mismatch,'result.intervals.0.start');
  assert.equal(checkReproduction(a,{...a,coveragePct:.031}).matches,false);
});

test('stable references survive reordering, names, file round trips and redaction',()=>{
  const reopened=importScenario(exportScenario(scenario,{includePrivate:true}));
  reopened.targets.reverse();
  reopened.targets[0].label='Changed';
  const input=coverageInputs(reopened);
  assert.deepEqual(input.targets,[reopened.targets[0]]);
  assert.equal(input.records.length,2);
  assert.equal(input.end-input.start,3600000);
  assert.equal(input.mask,15);
  assert.equal(coverageInputs(reopened,'all').records.length,3);
  assert.equal(coverageInputs(reopened,'all').targets.length,3);
  assert.equal(importScenario(exportScenario(scenario)).coverageDefinitions,undefined);
  assert.throws(()=>validateScenario({...reopened,targets:[],targetIndex:-1}),/missing target/);
  assert.throws(()=>validateScenario({...reopened,records:[],selectedId:null}),/missing spacecraft/);
  assert.throws(()=>coverageInputs(reopened,'absent'),/Unknown/);
  assert.throws(()=>validateScenario({...reopened,end:reopened.start+300000}),/window/);
});

test('weighted statistics and thresholds preserve undefined data in the denominator',()=>{
  const site=(areaKm2,gap)=>({areaKm2,coveragePct:gap==null?5:30,contactMs:5000,intervals:[],longestGapMs:500,
    revisitsMs:gap==null?[]:[gap],meanRevisitMs:gap,firstAccess:null,maxSimultaneous:0,stages:{geometric:0,attitude:0,daylight:0}});
  const cells=[site(3,3000),site(6,10000),site(1,null)];
  const result={cells,targets:[site(0,500)],start:0,end:60000};
  const [a,b,c,d]=evaluateFigures(result,[{metric:'meanRevisitS',threshold:4,relation:'lte'},
    {metric:'meanRevisitS',statistic:'p50'},{metric:'custom',expression:'contactS / passes'},
    {metric:'coveragePct'}]);
  assert.equal(a.validPct,90);
  assert.equal(a.satisfiedPct,30);
  assert.ok(Math.abs(a.value-23/3)<1e-12);
  assert.equal(b.value,10);
  assert.equal(c.value,null);
  assert.equal(c.validPct,0);
  assert.equal(d.value,27.5);
});

test('formula input accepts arithmetic only and protects spreadsheet text',()=>{
  assert.equal(compileExpression('abs(-contactS) * min(2, 3) + 4 / sqrt(4)')({contactS:6}),14);
  assert.equal(compileExpression('contactS / 0')({contactS:0}),null);
  assert.equal(compileExpression('meanRevisitS + 1')({meanRevisitS:null}),null);
  for(const formula of ['constructor','a.b','contactS = 5','fetch(1)','max(0)','10 -','sqrt(2, 3)','+'.repeat(500)])assert.throws(()=>compileExpression(formula));
  const input=coverageInputs(scenario);
  const result=computeCoverage(input,satellite);
  result.targets[0].label='=dangerous';
  assert.match(figureCsv(result,def.figures),/'=dangerous/);
});

test('case generation is independent, includes real propagator provenance and keeps reproducible metrics',()=>{
  const original=structuredClone(scenario);
  const cases=tradeCases(scenario,def,satellite);
  assert.equal(cases.length,3);
  const rows=cases.map(entry=>{
    const {inputs,name,definition}=entry;
    const result=computeCoverage(inputs,satellite);
    const report=createReport(name,inputs,result,definition);
    const file=exportReport(report,{includePrivate:true});
    const copy=importReport(file);
    assert.deepEqual(copy.figures,report.figures);
    assert.equal(copy.inputs.records[0][16].propagator,entry.value);
    assert.equal(copy.provenance.sources[0].provider,copy.inputs.records[0][16].provider);
    const bad=JSON.parse(file);
    bad.report.figures[0].value++;
    assert.throws(()=>importReport(JSON.stringify(bad)),/Reported figures/);
    return tradeSummary(entry,result);
  });
  assert.equal(tradeCSV(def,rows).trim().split('\n').length,4);
  assert.deepEqual(scenario,original);
  const varied=tradeCases(scenario,{...def,sweep:{parameter:'altitudeKm',values:[525,600]}},satellite);
  assert.equal(varied[1].inputs.records[0][16].definition.perigeeKm,600);
  assert.ok(varied[0].inputs.records[0][3]>varied[1].inputs.records[0][3]);
  assert.throws(()=>tradeCases(scenario,{...def,sweep:{parameter:'fleetSize',values:[1,2]}},satellite),/simultaneous/);
});
