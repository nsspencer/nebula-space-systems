import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import {satelliteRecord,rideState} from '../public/astro.mjs';
import {linkGeometry,linkSeries,receivingSite,sampleLink,defaultLink,plotWindow} from '../public/link-geometry.mjs';
import {createScenario,validateScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {instantiateTemplate} from '../public/component-catalog.mjs';

const start=Date.UTC(2026,11,15);
const record=['12345','Test orbiter',start,15.5,.0001,51.6,50,0,70,0,0,0];
const point={id:'station',label:'Station',latitude:38.125,longitude:-77.123,heightKm:1.5};
const options={...defaultLink,frequencyMHz:437.5,metric:'doppler',satelliteId:record[0],pointId:point.id};
const project=createScenario({start,records:[record],targets:[point],workspace:{link:options}});
const close=(a,b,tol)=>assert(Math.abs(a-b)<tol,a+' vs '+b);

test('live receiver values, worker series and three-channel report agree at common times',()=>{
  const end=start+5400000;
  const sat=satelliteRecord(record,lib);
  const samples=sampleLink(sat,point,start,end,lib);
  const series=linkSeries(samples,options);
  const nodes=instantiateTemplate('signals',{satellite:'sat:12345',point:'point:station'},'rf',{frequencyMHz:437.5});
  const id='rf-report';
  const p={...project,end,lab:{nodes,reports:[{id,name:'Radio',channels:nodes.map(n=>n.id),stepSeconds:4}]}};
  const report=newEngine(lib).run(p,{id});
  assert.equal(report.times.length,samples.times.length);
  for(let i=0;i<report.times.length;i+=37) {
    const focus=rideState(sat,point,report.times[i],lib,null,()=>null);
    const g=linkGeometry(focus,receivingSite(point,lib));
    close(g.range,samples.range[i],1e-9);
    close(g.rate,samples.rate[i],1e-12);
    close(series.delay[i],report.series[0].values[i],1e-10);
    close(series.dopplerFactor[i],report.series[1].values[i],1e-14);
    close(series.doppler[i],report.series[2].values[i],1e-7);
  }
  const higher=linkSeries(samples,{...options,frequencyMHz:875});
  assert.deepEqual(higher.delay,series.delay);
  assert.deepEqual(higher.dopplerFactor,series.dopplerFactor);
  assert.deepEqual(higher.doppler,series.doppler.map(v=>v*2));
});

test('coverage distinguishes below-horizon geometry and a limited beam without resampling',()=>{
  const samples={times:[0,1,2,3,4],range:[400,500,600,700,NaN],rate:[1,0,-1,0,NaN],
    elevation:[90,45,5,-10,NaN],angle:[0,25,65,50,NaN]};
  const geometry=linkSeries(samples,options);
  assert.deepEqual([...geometry.visible],[1,1,1,0,0]);
  assert(Number.isFinite(geometry.delay[3]));
  assert(Number.isNaN(geometry.delay[4]));
  const masked=linkSeries(samples,{...options,mask:10});
  const narrow=linkSeries(samples,{...options,halfCone:15});
  assert.deepEqual([...masked.visible],[1,1,0,0,0]);
  assert.deepEqual([...narrow.visible],[1,0,0,0,0]);
});

test('plot windows stay inside scenario limits, including short intervals and endpoints',()=>{
  assert.deepEqual(plotWindow(start,'15',project),{start,end:start+900000});
  assert.deepEqual(plotWindow(project.end,'15',project),{start:project.end-900000,end:project.end});
  assert.deepEqual(plotWindow(start,'scenario',project),{start,end:project.end});
  assert.deepEqual(plotWindow(start,'90',{start,end:start+60000}),{start,end:start+60000});
  assert.deepEqual(plotWindow(start,'90'),{start:start-2700000,end:start+2700000});
});

test('saved footprint settings keep validated references and stay out of public exports',()=>{
  assert.deepEqual(importScenario(exportScenario(project,{includePrivate:true})).workspace.link,options);
  assert.equal(importScenario(exportScenario(project)).workspace,undefined);
  for(const invalid of [{frequencyMHz:0},{mask:90},{halfCone:0},{pointId:'missing'},{metric:'unknown'},{satelliteId:'missing'}]) {
    assert.throws(()=>validateScenario({...project,workspace:{link:{...options,...invalid}}}));
  }
});
