import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {createScenario,applyActions} from '../analysis.mjs';
import {commandCatalog} from '../public/command-catalog.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {evaluateFigures,locationMetrics} from '../public/figures.mjs';
import {coverageSignature,coverageEstimateFor,computeCoverageTables,coverageTable} from '../public/automation-coverage.mjs';

const {exampleScenario,kinds}=commandCatalog();
const {setup,example}=kinds.find(k=>k.kind==='coverage');
const {id}=example;
function scenario(grid,settings={}){
  const spec={...example.spec,settings:{...example.spec.settings,grid,...settings},
    figures:[{id:'gap',metric:'longestGapS',statistic:'p95',relation:'lte',threshold:1500},
      {id:'fraction',metric:'custom',expression:'contactS / windowS',unit:'1'},
      {id:'revisit',metric:'p95RevisitS',statistic:'max',relation:'lte',threshold:1800}]};
  return applyActions(createScenario(exampleScenario),{version:1,commands:[...setup,{...example,spec}]}).project;
}

async function solve(project,cellIntervals=false){
  const snapshot=JSON.parse(coverageSignature(project,id)),pages=new Map(),progress=[];
  const result=await computeCoverageTables(snapshot,library,{store:null,cellIntervals,
    emit:({id,chunk})=>{
      const entry=pages.get(id)??{count:0,chunks:[]};
      assert.equal(chunk.offset,entry.count);
      assert.ok(chunk.count>0&&chunk.count<=512);
      entry.count+=chunk.count;
      entry.chunks.push(chunk);
      pages.set(id,entry);
    },progress:fraction=>progress.push(fraction)});
  assert.ok(progress.length&&progress.every(n=>Number.isFinite(n)&&n>=0&&n<=1));
  const tables={};
  for(const table of result.tables){
    const {id,columns,total}=table;
    const rows=[];
    for(const chunk of pages.get(id)?.chunks??[])rows.push(...JSON.parse(await chunk.blob.text()));
    assert.equal(rows.length,total);
    const keys=columns.map(c=>c.id);
    assert.equal(keys.length,new Set(keys).size);
    if(rows.length)assert.deepEqual(Object.keys(rows[0]).sort(),keys.sort());
    tables[id]=rows;
  }
  return {result,tables,snapshot,pages};
}

for(const [label,grid] of [['named target',null],['sampled',{spacing:20,mode:'sampled'}],
  ['refined',{spacing:30,mode:'refined'}],['packed',{spacing:2.5,mode:'sampled',streamed:true}]]){
  test('native solver and automation agree on '+label+' aggregates, point metrics, threshold failures, intervals and curve',async()=>{
    const project=scenario(grid);
    const {result,tables,snapshot}=await solve(project,true);
    const baseline=computeCoverage(snapshot.input,library);
    const reference=evaluateFigures(baseline,snapshot.definition.figures);
    const [summary]=tables.summary;
    assert.equal(summary.cells,coverageEstimateFor(project,{id}).cells);
    assert.equal(summary.targets,1);
    assert.ok(Math.abs(summary.meanCoveragePct-baseline.meanCoveragePct)<1e-10);
    assert.equal(result.basis.population,grid?'cells':'targets');
    assert.equal(tables.assets[0].id,'sat:3000000701');
    assert.equal(tables.targets[0].site,'point:gs');
    assert.ok(tables.targets[0].contactS>0);
    assert.equal(tables.targets[0].met_revisit,false);
    assert.equal(tables.targets[0].figure_revisit,null);
    for(const [i,row] of reference.entries()){
      const report=tables.figures[i];
      assert.equal(report.id,row.figure.id);
      if(row.value===null)assert.equal(report.value,null);
      else assert.ok(Math.abs(report.value-row.value)<1e-10);
      assert.equal(report.satisfiedPct,row.satisfiedPct);
    }
    for(const [table,sites] of [['cells',baseline.cells],['targets',baseline.targets]]){
      assert.equal(tables[table].length,sites.length);
      for(const i of new Set([0,Math.floor(sites.length/2),sites.length-1])){
        if(!sites[i])continue;
        const row=tables[table][i];
        for(const [k,v] of Object.entries(locationMetrics(sites[i],baseline)))assert.equal(row[k],v);
        assert.equal(row.figure_gap,reference[0].bySite.get(sites[i]));
      }
    }
    assert.equal(tables.intervals.length,[...baseline.targets,...baseline.cells].reduce((n,s)=>n+s.intervals.length,0));
    for(const row of tables.intervals)assert.equal(row.durationS,(row.end-row.start)/1000);
    assert.equal(tables.timeline.length,baseline.series.length);
    for(const [i,row] of baseline.series.entries()){
      assert.equal(tables.timeline[i].time,row.time);
      assert.ok(Math.abs(tables.timeline[i].coveragePct-row.coveragePct)<1e-9);
    }
  });
}

test('coverage key tracks selected station limits, window and figures, skips unrelated edits and sweep proposals',()=>{
  const project=scenario(null,{inheritStationConstraints:true});
  const key=coverageSignature(project,id);
  const def=project.coverageDefinitions.find(d=>'coverage:'+d.id===id);
  project.name='Independent';
  project.targets.push({id:'unselected',label:'Hidden',latitude:10,longitude:10,heightKm:0});
  def.sweep={parameter:'mask',values:[0,10]};
  assert.equal(coverageSignature(project,id),key);
  project.workspace={constraints:{'point:gs':{mask:15,maxRangeKm:0}}};
  assert.notEqual(coverageSignature(project,id),key);
  delete project.workspace.constraints['point:gs'];
  assert.equal(coverageSignature(project,id),key);
  project.end+=1000;
  assert.notEqual(coverageSignature(project,id),key);
  project.end-=1000;
  def.figures[0].threshold++;
  assert.notEqual(coverageSignature(project,id),key);
  assert.throws(()=>coverageEstimateFor(project,{id:'coverage:unknown'}),{code:'UNKNOWN_COVERAGE'});
});

test('table selection retains immutable pages, interval scope and temporal step semantics',async()=>{
  const project=scenario({spacing:15,mode:'sampled'});
  const {result,tables,pages}=await solve(project);
  assert.ok(tables.intervals.length>0&&tables.intervals.every(r=>r.kind==='target'));
  const owner={coverage:{...result,pages,run:{epoch:project.epoch,revision:'abc',cellIntervals:false}}};
  const job={controller:new AbortController(),input:{table:'timeline'}};
  const response=await coverageTable(job,owner);
  assert.equal(response.table.time,'time');
  assert.equal(response.table.columns[1].interpolation,'hold');
  assert.equal(job.chunks,pages.get('timeline').chunks);
  assert.equal(response.total,tables.timeline.length);
  job.input.table='unknown';
  await assert.rejects(coverageTable(job,owner),{code:'UNKNOWN_TABLE'});
  job.controller.abort();
  await assert.rejects(coverageTable(job,owner),{name:'AbortError'});
});
