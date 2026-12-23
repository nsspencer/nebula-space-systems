import assert from 'node:assert/strict';
import test from 'node:test';
import {captureExportMetadata,serializeExport} from '../public/studio-export.mjs';
import {parameterRun} from '../public/lab-trade-panel.mjs';
import {intervalRun} from '../public/analysis-panel.mjs';

const start=Date.UTC(2026,10,5),end=start+7200000;
const record=['25544','Test',start,15.5,.0001,51.6,50,0,70,0,0,0];
const source={name:'Harbor',epoch:start,start,end,mask:12,records:[record],targets:[{id:'station'}]};
const result={recipe:{stepSeconds:20,method:'grid',dimensions:[{node:'angle'}],metrics:[{node:'duration'}]},
  baseline:{duration:240},rows:[{duration:235}]};

test('preserve saved inputs, selection and the explicit state when a result is edited after export opens',()=>{
  for(const state of ['current','frozen','stale','unavailable',undefined]){
    const run={...parameterRun(source,result),state};
    const selection={metric:'Duration',units:['s']};
    const captured=captureExportMetadata({run,selection});
    run.settings.stepSeconds=120;
    run.inputs='';selection.units[0]='min';
    assert.equal(captured.run.state,state??'frozen');
    assert.equal(captured.run.settings.stepSeconds,20);
    assert.equal(captured.selection.units[0],'s');
    assert.equal(JSON.parse(captured.run.inputs).mask,12);
  }
  const {run}=captureExportMetadata({run:{source:'unknown',state:'current'}});
  assert.equal(run.state,'unavailable');
  assert.equal(run.revision,'unknown');
});
test('archived parameter studies distinguish changes to mask, epoch, parent orbit and stored measurements',()=>{
  const run=parameterRun(source,result,true);
  assert.equal(run.state,'frozen');
  assert.equal(run.revision,parameterRun(source,result,true).revision);
  for(const change of [{mask:15},{epoch:start-60000},{records:[record.with(5,48)]}]){
    assert.notEqual(run.revision,parameterRun({...source,...change},result,true).revision);
  }
  assert.notEqual(run.revision,parameterRun(source,{...result,rows:[{duration:234}]},true).revision);
});
test('an empty data selection retains headers and run identity across all five table encodings',()=>{
  const run=parameterRun(source,result,true);
  const save=format=>serializeExport([['Time','Elevation']],{format,metadata:{run},includeMeta:true});
  for(const format of ['csv','tsv','txt']){
    const [header,headings,...blank]=save(format).trim().split('\r\n');
    assert.deepEqual(JSON.parse(header.replace(/^# Nebula Space Systems /,'')),{run});
    assert.match(headings,/Time.*Elevation/);
    assert.equal(blank.length,0);
  }
  const file=JSON.parse(save('json'));
  assert.deepEqual(file.rows,[]);
  assert.deepEqual(file.metadata.run,run);
  assert.ok(save('html').includes(run.revision));
});
test('lighting carries the orbital record without leaking the access observer',()=>{
  const period={start,end,epoch:start,requestedStart:start-1000,requestedEnd:end,minElevation:35};
  const point={label:'Private location',latitude:32,longitude:-50};
  const access=intervalRun(period,record,point,false),light=intervalRun(period,record,point,true);
  assert.deepEqual(JSON.parse(access.inputs).point,point);
  assert.equal(access.start,start-1000);
  assert.equal(access.settings.actualStart,start);
  assert.equal(JSON.parse(access.inputs).minElevation,35);
  assert.deepEqual(JSON.parse(light.inputs).record,record);
  assert.equal(light.inputs.includes(point.label),false);
  assert.notEqual(access.revision,light.revision);
});
