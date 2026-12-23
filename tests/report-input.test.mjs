import test from 'node:test';
import assert from 'node:assert/strict';
import {captureStudio,captureJob,portableInput,inputTable} from '../public/report-input.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
const epoch=Date.UTC(2025,3,1);
const definition={version:1,time:'t',columns:[{id:'t',type:'time'},{id:'x',unit:'km',type:'number'}],rows:[[epoch,1],[epoch+1000,null]],quality:[{},{x:'excluded'}]};
test('Studio snapshots infer clock, disambiguate fields, preserve mixed text, units and blanks across chunk boundaries',async()=>{
  const data={header:['UTC','Distance (km)','Distance [m]','Note','constructor',''],count:1027,
    rowAt:i=>[new Date(epoch+i*1000),i,i*1000,i===900?'text':9,i===400?NaN:2,true]};
  const src=await captureStudio({data,title:'Telemetry',units:['','km','m'],metadata:{epoch}});
  assert.deepEqual(src.table.columns.map(c=>c.id),['UTC','Distance','Distance_2','Note','col5','Column_6']);
  assert.equal(src.table.time,'UTC');
  assert.equal(src.table.epoch,epoch);
  assert.equal(src.table.columns[2].unit,'m');
  const copy=await portableInput(src);
  assert.equal(copy.rows[400][4],null);
  assert.deepEqual(copy.rows[1026],[epoch+1026000,1026,1026000,'9',2,true]);
  assert.equal(copy.metadata.revision,src.table.revision);
  const replay=inputTable(copy);
  assert.equal(replay.total,1027);
  assert.equal(replay.table.revision,inputTable(copy).table.revision);
  assert.equal((await analyzeTables({sources:[replay],spec:{version:1}},()=>{})).total,1027);
});
test('repeated UTC values are valid event table cells but never silently used as a join clock',async()=>{
  const data={header:['Started'],count:2,rowAt:()=>['2025-04-01T00:00:00Z']};
  const src=await captureStudio({data});
  assert.equal(src.table.time,undefined);
  assert.equal(src.table.columns[0].type,'time');
  await assert.rejects(captureStudio({data},{signal:AbortSignal.abort()}),{name:'AbortError'});
});
test('GUI handoff preserves frame, zero and distinct masks across a page break',async()=>{
  const data={header:['UTC','Distance (km)'],count:515,
    rowAt:i=>[new Date(epoch+i*1000),i],
    qualityAt:(i,c)=>c===1?i===511?'excluded':i===512?'missing':undefined:undefined};
  const source=await captureStudio({data,units:['','km'],frames:[undefined,'GCRF']});
  const copy=await portableInput(source);
  assert.equal(copy.columns[1].frame,'GCRF');
  assert.equal(copy.rows[0][1],0);
  assert.equal(copy.rows[511][1],null);
  assert.equal(copy.rows[512][1],null);
  assert.equal(copy.quality[511].Distance,'excluded');
  assert.equal(copy.quality[512].Distance,'missing');
  assert.equal(copy.rows[513][1],513);
  assert.equal((await analyzeTables({sources:[inputTable(copy)],spec:{version:1}},()=>{})).total,515);
});
test('captured runs retain flags and provenance without modifying the original run',async()=>{
  const {total,table,chunks}=inputTable(definition);
  const job={id:'result-1',input:{resolution:10},output:{table},type:'run',revision:'scenario_a',total,chunks};
  const snapshot=captureJob(job,false);
  const copy=await portableInput(snapshot);
  assert.deepEqual(copy.quality,definition.quality);
  assert.equal(copy.metadata.run.scenarioRevision,'scenario_a');
  assert.equal(copy.metadata.run.historical,true);
  assert.equal(table.run.historical,undefined);
  assert.equal(chunks[0].blob,snapshot.chunks[0].blob);
  assert.notEqual(inputTable({...definition,quality:[{},{}]}).table.revision,table.revision);
});
test('datasets reject nested values, undeclared fields, mismatched masks and widths',()=>{
  for(const patch of [{rows:[[epoch,{}]],quality:[]},{rows:[[epoch,{}],[epoch,1]]},{rows:[[epoch],[epoch,1]]},
    {rows:[{bogus:1},{x:1}]},{quality:[{x:'valid'},{bogus:'excluded'}]}]){
    assert.throws(()=>inputTable({...definition,...patch}),{code:'INVALID_DATASET'});
  }
});
