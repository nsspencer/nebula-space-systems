// Collect projects exported via the four Studio GUI journeys, preserving
// the old downloads. Fail if any GUI export or numerical output is stale.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs';
import {parse} from 'csv-parse/sync';
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {importScenario,exportScenario,SCENARIO_PROVENANCE} from '../public/scenarios.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {check,compare,studio} from './compare.mjs';

const cache=name=>new URL('../.orbital-cache/'+name,import.meta.url);
const out=new URL('../output/Validated-studies/',import.meta.url);
const target=name=>new URL(name,out);
const read=file=>readFileSync(cache(file),'utf8');
const s=studio();
check(compare(s));
mkdirSync(out,{recursive:true});
const files=[['field','Blue-Ridge','blue'],['refined-atlantic','Atlantic-imaging','atlantic'],
  ['derived','Coastal-link','coastal'],['trade','Coast-watch','coast']];
for(const [prefix,name,key] of files){
  const source=read(prefix+'-scenario.json');
  const p=importScenario(source),base=s[key];
  assert.equal(JSON.parse(source).project.provenance.analysis,SCENARIO_PROVENANCE.analysis);
  assert.equal(p.start,base.start);assert.equal(p.end,base.end);
  assert.deepEqual(p.records[0].slice(1),base.record.slice(1));
  const {id,...point}=p.targets[0],{id:unused,...original}=base.target;
  assert.deepEqual(point,original);
  if(key==='atlantic'){
    // Changing coverage timing intentionally leaves a user's old point
    // history frozen. In this new copy, recapture that same grid center.
    const input=coverageInputs(p);
    assert.equal(input.grid.mode,'refined');
    const result=computeCoverage(input,satellite);
    assert.equal(result.meanCoveragePct,base.refinedWeightedMeanPct);
    const sample=p.lab.nodes.find(o=>o.sampleSource&&o.name.startsWith('39.00°, -73.00°'));
    const series=result.cells.find(c=>c.latitude===39&&c.longitude===-73);
    const timeline=[[p.start,0],...series.intervals.flatMap(({start,end})=>[[start,1],[end,0]]),[p.end,0]];
    sample.params.csv=timeline.map(([t,v])=>new Date(t).toISOString()+','+v).join('\n');
    sample.params.source='Atlantic coast · refined WGS84 access · 39° N, 73° W';
    p.lab.reports.find(o=>o.channels.includes(sample.id)).selection.instants=timeline.map(pair=>pair[0]);
    assert.equal(result.cells.flatMap(c=>c.intervals).length,321);
  }else if(key==='coast'){
    const trade=solveLabTrade(p,JSON.parse(read('trade-recipe.json')),satellite,astronomy);
    for(const row of trade.rows)assert.equal(row.m0,base.cases[row.index].durationS);
    assert.equal(trade.rows.length,9);
  }else if(key==='blue'){
    const frozen=p.workspace.desk.frozen[0];
    assert.equal(frozen.provenance.analysis,SCENARIO_PROVENANCE.analysis);
    const report=newEngine(satellite,astronomy).run(p,{id:frozen.source});
    assert.deepEqual(report.series,frozen.raw.series);
    for(const c of report.series)assert.deepEqual(c.intervals.map(v=>[v.start,v.end]),base.lighting[p.lab.nodes.find(n=>n.id===c.id).op]);
    const rows=parse(read('field-lighting.csv'),{columns:true});
    const expected=report.series.flatMap(c=>c.intervals.map(v=>[c.name,v.start,v.end]));
    assert.deepEqual(rows.map(r=>[r.Channel,Date.parse(r['Start UTC']),Date.parse(r['End UTC'])]),expected);
  }else{
    const r=newEngine(satellite,astronomy).run(p,{id:p.lab.reports.find(r=>r.view==='table').id});
    assert.deepEqual(r.times.map((t,i)=>[t,r.series[0].values[i]]),base.samples);
  }
  const json=exportScenario(p,{includePrivate:true});
  importScenario(json);
  writeFileSync(target(name+'.json'),json);
}
for(const [local,file] of Object.entries({'trade-recipe.json':'Bergen-recipe.json','trade-grid.csv':'Bergen-cases.csv',
  'field-lighting.csv':'Lighting.csv','field-geometry.csv':'Geometry.csv','field-contacts.csv':'Contacts.csv','field-passes.csv':'Pass-statistics.csv',
  'refine-short-pass.jpg':'Recovered-contact.jpg','refine-map.jpg':'Refined-map.jpg','field-lighting.jpg':'Lighting.jpg',
  'skyfield.json':'Skyfield-summary.json','skyfield.csv':'Skyfield-transitions.csv'}))copyFileSync(cache(local),target(file));
console.log('Verified and saved four corrected projects and matching exports.');
