import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {caseFor} from './coverage-stage-fixture.mjs';
import {coverageBasis,basisText,stageSummary,stageValues,cellChain} from '../public/coverage-stages.mjs';
import {computeCoverage,coverageReceiver} from '../public/coverage.mjs';
import {evaluateFigures,figureRows} from '../public/figures.mjs';
import {coverageDefinition} from '../public/definitions.mjs';
import {packCoverageTile} from '../public/coverage-stream.mjs';
import {importReport,exportReport,createReport,checkReproduction} from '../public/reports.mjs';

const start=Date.UTC(2026,3,1),end=start+450000;
test('wide definitions preserve more than twelve independently editable figures',()=>{
  const figures=Array.from({length:32},(_,threshold)=>({name:'Revisit '+threshold,metric:'meanRevisitS',relation:'lte',threshold}));
  const d=coverageDefinition({figures});
  assert.deepEqual(d.figures.map(f=>f.threshold),figures.map(f=>f.threshold));
});
for(const polar of [false,true])test((polar?'polar':'dateline')+' grid reconciles contacts, voter handovers and bytes',()=>{
  const input=caseFor(polar),result=computeCoverage(input,lib);
  const {basis,stages}=stageSummary(result);
  assert.equal(basis.required,2);
  assert.equal(basis.count,result.cells.length);
  assert.equal(basis.validSeconds,450);
  assert.ok(result.cells.some(s=>s.longitude<0)&&result.cells.some(s=>s.longitude>0));
  if(polar)assert.ok(result.cells.some(s=>s.north===90));
  assert.ok(stages[0].count>stages[1].count);
  for(let i=1;i<5;i++){
    assert.ok(stages[i].pct<=stages[i-1].pct+1e-9);
    const name=['','geometricPct','visiblePct','capturedPct','deliveredPct'][i];
    assert.ok(Math.abs(stages[i].pct-result.delivery.stats[name])<1e-8);
  }
  const site=result.cells.find(s=>s.delivery.deliveredPct);
  assert.ok(site);
  const chain=cellChain(result,site);
  const image=chain.images.find(r=>r.arrival!=null);
  assert.ok(image.arrival<=image.deadline&&image.opportunity>=1);
  const pass=chain.opportunities[image.opportunity-1];
  assert.ok(pass.start<=image.start&&image.end<=pass.end);
  assert.equal(new Set(pass.contributors.filter(w=>w.start<=image.start&&w.end>=image.end).map(w=>w.vote)).size,2);
  assert.equal(image.transferredBytes,image.bytes);
  for(const t of image.transfers)assert.ok(t.contact.start<=t.start&&t.end<=t.contact.end);
  const restored=importReport(exportReport(createReport('Grid',input,result),{includePrivate:true})).result;
  assert.deepEqual(stageSummary(restored),{basis,stages});
  const receiver=coverageReceiver(input);
  receiver.append({first:0,count:result.cells.length,data:packCoverageTile(result.cells,new Map(input.records.map((r,i)=>[r[0],i])))});
  assert.deepEqual(receiver.cells.map(s=>s.anyGeometric),result.cells.map(s=>s.anyGeometric));
  console.log(basis.count,stages.map(s=>s.pct),chain.location,image.id,image.transferredBytes);
});
test('legacy reports never imply an unmeasured raw miss',()=>{
  const site={stages:{geometric:0},contactMs:0},settings={requiredCount:2};
  assert.equal(stageValues(site,settings).geometric,null);
  assert.equal(stageValues({...site,anyGeometric:false},settings).geometric,false);
  assert.equal(stageValues({...site,assetContacts:[{geometric:[{}]}]},settings).geometric,true);
  assert.deepEqual(checkReproduction(site,{...site,anyGeometric:true}),{matches:true,exact:false,mismatch:''});
  assert.equal(checkReproduction({...site,anyGeometric:false},{...site,anyGeometric:true}).matches,false);
});
test('missing data and missing metric affect different denominators',()=>{
  const result={start,end,missingMs:50000,settings:{requiredCount:2,countBy:'sensor',sensor:{requirements:[{name:'East',ids:['a','b']}]}},
    cells:[{areaKm2:1,meanRevisitMs:3000},{areaKm2:3,meanRevisitMs:null}],targets:[{meanRevisitMs:3000}]};
  const specs=[{metric:'meanRevisitS',relation:'lte',threshold:5}];
  const rows=evaluateFigures(result,specs);
  assert.equal(rows[0].satisfiedPct,25);
  const basis=coverageBasis(result,rows);
  assert.equal(basis.weight,4);assert.equal(basis.validSeconds,400);assert.equal(basis.metrics[0].validPct,25);
  assert.match(basisText(basis),/2 simultaneous distinct sensors.*East.*≤ 5 s/);
  const data=figureRows(result,specs,[result.targets[0]]);
  assert.equal(data[1][data[0].indexOf('coverage_basis')],basisText(basis));
});
