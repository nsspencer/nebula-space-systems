import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {captureRun,runExport,savedRun} from '../public/run-manifest.mjs';
import {makeNode,studioExample} from '../public/studio-script.mjs';
import {serializeExport} from '../public/studio-export.mjs';
import {defineAccess} from '../public/studio-catalog.mjs';

const seed=await studioExample();
seed.epoch=seed.start;

test('run records use the requested dependency closure and distinguish parent orbit, event cadence and epoch',()=>{
  const p=structuredClone(seed);
  const {id,lab}=defineAccess(p,{from:'sat:'+p.records[0][0],to:'point:atlantic',name:'Contact',mask:10});
  p.lab=lab;
  const settings={eventStep:10,access:{mask:10}};
  const capture=()=>captureRun(p,buildGraph(p),id,settings);
  const run=capture();
  assert.equal(run.revision,capture().revision);
  p.records[0][2]+=1000;
  assert.notEqual(capture().revision,run.revision);
  p.records[0][2]-=1000;
  p.epoch+=1000;
  assert.notEqual(capture().revision,run.revision);
  p.epoch-=1000;
  settings.eventStep=60;
  assert.notEqual(capture().revision,run.revision);
  settings.access.mask=89;
  assert.equal(run.settings.access.mask,10);
  const snapshot={run,inputs:run.inputs,created:p.epoch};
  assert.equal(savedRun(snapshot).revision,run.revision);
  assert.equal(runExport(savedRun(snapshot),'frozen').run.state,'frozen');
});

test('changing only the epoch invalidates cached central body states',()=>{
  const p=structuredClone(seed);
  p.lab.nodes.push(makeNode('lunar','centralOrbit'));
  const engine=newEngine(library,astronomy);
  const series=solver=>solver.run(p,{id:'lunar',stepSeconds:3600}).series[0].values;
  const before=series(engine);
  p.epoch+=60000;
  const after=series(engine);
  assert.notDeepEqual(before,after);
  assert.deepEqual(after,series(newEngine(library,astronomy)));
});

test('empty exports preserve metadata through filtering and quoting',()=>{
  const metadata=runExport({source:'one, two\r\n</pre>',revision:'abc'},'stale');
  const data=[['UTC','Contact'],['2026-01-01T00:00:00Z',5]];
  for(const format of ['csv','tsv','txt','json','html']){
    const text=serializeExport(data,{format,metadata,includeMeta:true,field:1,low:9});
    if(format==='json')assert.deepEqual(JSON.parse(text),{metadata,columns:data[0],rows:[]});
    else if(format==='html')assert.match(text,/&lt;\/pre&gt;/);
    else {
      const lines=text.trimEnd().split('\r\n');
      assert.equal(lines.length,2);
      assert.deepEqual(JSON.parse(lines[0].slice('# Nebula Space Systems '.length)),metadata);
    }
  }
});
