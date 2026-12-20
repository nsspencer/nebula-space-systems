import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {rfLab} from '../examples/rf-lab.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {receiverReport,durationMetrics} from '../public/rf-studio.mjs';
import {newEngine,buildGraph,reportCSV} from '../public/lab-engine.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';
import {displaySeries} from '../public/studio-chart.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';

test('receiver comparisons preserve distinct source labels, units and samples through Workbench export',()=>{
  const p=rfLab(),g=buildGraph(p),paths=rfPaths(p).slice(0,2);
  const one=receiverReport(g,paths,['sinrDb']);
  assert.equal(one.chart.overlay,true);
  const item={id:'comparison',name:'Comparison',stepSeconds:1,...receiverReport(g,paths,['sinrDb','dopplerHz'])};
  assert.equal(item.chart.overlay,false);
  p.lab.reports.push(item);
  const saved=importScenario(exportScenario(p,{includePrivate:true}));
  const graph=buildGraph(saved),engine=newEngine(lib);
  const result=engine.run(saved,{id:item.id});
  const series=displaySeries(result,graph.items.get(item.id).chart);
  assert.deepEqual(series.map(s=>s.unit),['dB','dB','Hz','Hz']);
  assert.equal(new Set(series.map(s=>s.name)).size,4);
  const index=result.times.indexOf(p.time);
  for(const s of series){
    assert.ok(Number.isFinite(s.values[index]));
    assert.equal(s.values[index],engine.run(saved,{id:s.id,mode:'at',time:p.time}).value);
  }
  const header=reportCSV({...result,series}).split('\n')[0];
  assert.match(header,/Calibration uplink.*In-band C.* dB/);
  assert.match(header,/Reference carrier.*Doppler shift Hz/);
});

test('receiver report rejects incompatible, duplicate or empty channels before insertion',()=>{
  const p=rfLab(),g=buildGraph(p),paths=rfPaths(p);
  assert.throws(()=>receiverReport(g,paths,['sinrDb']),/every selected/);
  assert.throws(()=>receiverReport(g,paths.slice(0,2),['rate']),/every selected/);
  assert.throws(()=>receiverReport(g,paths.slice(0,2),Array(9).fill('sinrDb')),/distinct/);
  assert.throws(()=>receiverReport(g,paths.slice(0,2),[]),/at least one/);
  const wide=receiverReport(g,paths.slice(0,2),['marginDb','delayMs','powerDbw','eirpDbw','passbandDbw','noiseDbw','txDbw','backoffDb','snrDb','sinrDb']);
  assert.equal(wide.channels.length,20);
  assert.equal(Object.keys(wide.chart.columns).length,20);
});

test('one shared array input recomputes each duration, with no implicit sum or missing routes',()=>{
  const p=rfLab(),paths=rfPaths(p).slice(0,2);
  const metrics=durationMetrics(paths);
  assert.deepEqual(metrics.map(m=>m.direction),['max','max']);
  const result=solveLabTrade(p,{dimensions:[{node:'survey-array',key:'columns',values:[2,4]}],metrics,stepSeconds:1},lib);
  const byIndex=result.rows.toSorted((a,b)=>a.index-b.index);
  assert.deepEqual(byIndex.map(r=>[r.m0,r.m1]),[[86.195,0],[61.095,14.201]]);
  const routes=Array.from({length:17},(_,i)=>({route:'r'+i}));
  const many=durationMetrics(routes);
  assert.equal(many.length,17);
  assert.deepEqual(many.map(m=>m.node),routes.map(r=>r.route));
  assert.ok(many.every((m,i)=>m.direction===(i?null:'max')));
  assert.throws(()=>durationMetrics([]),/at least one/);
});
