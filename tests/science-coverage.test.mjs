import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import {freezeDataset,restoreDataset,scriptDataset} from '../public/science-data.mjs';
import {geographicLayer} from '../public/agent-render.mjs';
import {readChunks} from '../public/report-chunks.mjs';
import {transformReport} from '../public/report-transform.mjs';
import {reportMapData} from '../public/report-map.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {shellRecords} from '../public/trades.mjs';
import {rideState,satelliteRecord} from '../public/astro.mjs';
import {publishTypedColumn} from '../public/result-channel.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {newEngine} from '../public/lab-engine.mjs';

const start=Date.UTC(2026,5,14),end=start+120000;

test('axis coordinates cross page and time boundaries into the native Earth layer and MCP maps',async()=>{
  const file=await freezeDataset({kind:'grid',shape:[2,2,4],
    axes:[{id:'utc',type:'time',values:[new Date(start).toISOString(),end]},
      {id:'latitude',values:[-45,45],unit:'deg'},
      {id:'longitude',values:[-135,-45,45,135],unit:'deg'}],
    name:'Weather-adjusted service',columns:[{id:'coverage',unit:'%'}],
    rows:Array.from({length:16},(_,i)=>[i]),
    quality:Array.from({length:16},(_,i)=>i===2?{coverage:'excluded'}:i===12?{coverage:'missing'}:{})
  },{pageRows:3});
  const capture=await restoreDataset(file,{includeAxes:true});
  assert.deepEqual(capture.table.columns.map(c=>c.id),['coverage','utc','latitude','longitude']);
  assert.deepEqual((await restoreDataset(file)).table.columns.map(c=>c.id),['coverage']);
  assert.deepEqual((await scriptDataset(file)).columns.map(c=>c.id),['coverage']);
  assert.notEqual(capture.table.revision,file.table.revision);
  const settings={value:'coverage',clock:true,globe:true,shape:'auto',range:'fixed',minimum:0,maximum:100};
  const mcp=await geographicLayer(capture,settings);
  let gui;
  for await(const page of transformReport([{...capture.table,pages:readChunks(capture)}],{version:1})){
    gui??=reportMapData(page.columns,settings);
    gui.append(page);
  }
  for(const layer of [gui,mcp]){
    const first=layer.frame(start),last=layer.frame(end);
    assert.equal(first.cells.length,8);
    assert.equal(last.cells.length,8);
    assert.deepEqual(first.cells.map(c=>c.value),[0,1,null,3,4,5,6,7]);
    assert.equal(first.cells[2].quality,'excluded');
    assert.deepEqual(last.cells.map(c=>c.value),[8,9,10,11,null,13,14,15]);
    assert.equal(last.cells[4].quality,'missing');
    assert.equal(first.cells[0].west,-180);
    assert.equal(first.cells[7].east,180);
    assert.equal(first.cells[0].south,-90);
    assert.equal(first.cells[7].north,90);
    assert.equal(layer.settings.globe,true);
  }
  await assert.rejects(restoreDataset(file,{includeAxes:true,maxBytes:file.bytes}),{code:'DATASET_BUDGET'});
});

test('a saved scientific time series drives a Workbench calculation, threshold and extended coverage gate',async()=>{
  const records=shellRecords({planes:1,perPlane:1,altitudeKm:600,inclination:53,phase:10,
    propagator:'two-body'},start,lib,new Set(),256);
  const {latitude,longitude}=rideState(satelliteRecord(records[0],lib),{latitude:0,longitude:0},start,lib,null,()=>null);
  const assetId='sat:'+records[0][0],pointId='point:home';
  const project=createScenario({start,end,records,targets:[{id:'home',latitude,longitude,label:'Center'}],
    coverageDefinitions:[{id:'pass',settings:{stepSeconds:5,mask:5,assets:[{id:assetId}]}}]});
  const file=await freezeDataset({columns:[{id:'time',type:'time'},{id:'loss',unit:'1'}],time:'time',epoch:start,
    kind:'series',rows:[[start,0],[end,1]]});
  const {project:p}=await publishTypedColumn(project,{origin:'source-1',source:await restoreDataset(file),
    args:{column:'loss',id:'loss',interpolation:'linear',gapSeconds:180}});
  p.lab.nodes.push(makeNode('seen','access',{refs:{from:pointId,to:assetId},params:{mask:5}}),
    makeNode('margin','formula',{refs:{a:'loss'},params:{formula:'1 - a',unit:'1'}}),
    makeNode('available','threshold',{refs:{value:'margin'},params:{relation:'gte',threshold:0.5}}));
  const base={name:'Test pass',coverageId:'pass',component:'seen',pointId,assetId,assets:'single',
    stat:'coverage',space:'mean',stepSeconds:5};
  p.lab.grids=[{...base,id:'allPass',constraints:'inherit'},
    {...base,id:'qualifiedPass',constraints:'extend',gate:'available'}];
  const engine=newEngine(lib);
  const at=t=>engine.run(p,{id:'margin',mode:'at',time:t}).value;
  assert.equal(at(start),1);
  assert.equal(at(start+60000),0.5);
  assert.equal(at(end),0);
  const read=id=>engine.run(p,{id,stepSeconds:5}).sites[0].value;
  assert.equal(read('allPass'),100);
  assert(Math.abs(read('qualifiedPass')-50)<0.01);
});
