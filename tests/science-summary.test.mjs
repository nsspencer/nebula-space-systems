import test from 'node:test';
import assert from 'node:assert/strict';
import {freezeDataset} from '../public/science-data.mjs';
import {summarizeOutput,compareOutputs} from '../public/science-summary.mjs';

const epoch=Date.UTC(2026,0,1),utc=i=>epoch+i*1000;
const near=(got,expected,tolerance=1e-12)=>assert.ok(Number.isFinite(got)&&Math.abs(got-expected)<=tolerance,
  got+' differs from '+expected);
const fixture=()=>({
  kind:'series',epoch,time:'utc',metadata:{source:'internal record'},
  columns:[{id:'utc',type:'time'},{id:'x',unit:'m',frame:'GCRF'},{id:'q',type:'boolean'},
    {id:'tag',type:'text'},{id:'other',unit:'K'}],
  rows:[0,1,2,null,999999,5].map((x,i)=>[utc(i),x,i===0,'secret '+i,120+i]),
  quality:[{},{},{},{},{x:'excluded'},{}]
});
function variation(){
  const file=fixture();
  file.rows[1][1]=3;
  file.rows[2][1]=-1;
  file.rows[3][1]=901230;
  file.quality[3].x='excluded';
  file.rows[4][1]=8;
  file.quality[4]={};
  file.rows[5][1]=null;
  file.rows[1][2]=true;
  file.rows[1][3]='private memo';
  file.columns[4].id='uncertainty';
  file.columns.reverse();
  file.rows.forEach(row=>row.reverse());
  return file;
}
const series=async(rows,pageRows=2)=>freezeDataset({columns:[{id:'y',unit:'m'}],rows:rows.map(x=>[x])},{pageRows});

test('summary streams only the requested values, valid zeroes and both quality masks across pages',async()=>{
  const file=await freezeDataset(fixture(),{pageRows:2});
  const result=await summarizeOutput(file);
  assert.equal(result.total,6);
  assert.equal(result.epoch,epoch);
  assert.deepEqual(result.time,{id:'utc',start:epoch,end:utc(5),unit:'ms'});
  assert.deepEqual(result.columns.map(c=>c.id),['x','other']);
  const x=result.columns[0];
  assert.deepEqual([x.type,x.unit,x.frame],['number','m','GCRF']);
  assert.deepEqual([x.valid,x.missing,x.excluded,x.coverage],[4,1,1,4/6]);
  assert.deepEqual([x.min,x.max,x.mean],[0,5,2]);
  near(x.sd,Math.sqrt(14/3));
  near(x.rms,Math.sqrt(30/4));
  const selected=await summarizeOutput(file,{columns:['tag','q','x']});
  assert.deepEqual(selected.columns.map(c=>c.id),['tag','q','x']);
  assert.equal(selected.columns[0].mean,null);
  assert.equal(selected.columns[1].valid,6);
  assert.doesNotMatch(JSON.stringify(selected),/secret|internal record|999999|rows|pages/);
});

test('comparison aligns by exact rows and IDs across different page and column layouts, with right minus left sign',async()=>{
  const left=await freezeDataset(fixture(),{pageRows:2}),right=await freezeDataset(variation(),{pageRows:3});
  const pair=await compareOutputs(left,right);
  assert.deepEqual(pair.columns.map(c=>c.id),['x']);
  const x=pair.columns[0];
  assert.deepEqual(x.left,{valid:4,missing:1,excluded:1});
  assert.deepEqual(x.right,{valid:4,missing:1,excluded:1});
  assert.equal(x.paired,3);
  assert.equal(x.coverage,.5);
  assert.equal(x.maskChanges,3);
  assert.equal(x.changed,2);
  near(x.bias,-1/3);
  near(x.mae,5/3);
  near(x.rmse,Math.sqrt(13/3));
  assert.equal(x.maxAbs,3);
  assert.deepEqual(x.worst,{row:2,time:utc(2),left:2,right:-1,delta:-3});
  const selected=await compareOutputs(left,right,{columns:['q','tag','x']});
  assert.equal(selected.columns[0].changed,1);
  assert.equal(selected.columns[1].changed,1);
  assert.equal(selected.columns[0].mae,null);
  assert.equal(selected.columns[1].worst,null);
  assert.doesNotMatch(JSON.stringify(selected),/memo|secret|internal record|999999|901230|rows|pages/);
});

test('comparison requires compatible fields, frames, epochs, timestamps and shapes even in unselected time fields',async()=>{
  const original=await freezeDataset(fixture());
  for(const [code,change] of [
    ['UNIT',f=>f.columns[1].unit='km'],
    ['FRAME',f=>delete f.columns[1].frame],
    ['TYPE',f=>{f.columns[1].type='text';f.rows.forEach(row=>row[1]=String(row[1]??''));f.quality[3].x='missing'}],
    ['TIME',f=>f.epoch++],
    ['TIME',f=>delete f.time],
    ['TIME',f=>f.rows[5][0]+=.5],
    ['SHAPE',f=>f.kind='table'],
    ['SHAPE',f=>{f.rows.pop();f.quality.pop()}]
  ]){
    const f=fixture();change(f);
    await assert.rejects(compareOutputs(original,await freezeDataset(f),{columns:['x']}),{code:'COMPARE_'+code});
  }
  for(const columns of [[],['x','x'],['absent']])
    await assert.rejects(summarizeOutput(original,{columns}),{code:'COMPARE_COLUMNS'});
  await assert.rejects(compareOutputs(original,await series([1,2,3,4,5,6])),{code:'COMPARE_SHAPE'});
  const alt=fixture();
  alt.columns[1].id='vx';alt.quality[4]={vx:'excluded'};alt.columns[4].id='temperature';
  await assert.rejects(compareOutputs(original,await freezeDataset(alt)),{code:'COMPARE_COLUMNS'});
});

test('interval endpoints must match and masked timestamps stay hidden',async()=>{
  const interval=(end,quality)=>freezeDataset({kind:'interval',
    columns:[{id:'start',type:'time'},{id:'end',type:'time'},{id:'power',unit:'W'}],
    rows:[[0,end,9]],quality:[quality??{}]});
  const left=await interval(5),right=await interval(6);
  await assert.rejects(compareOutputs(left,right),{code:'COMPARE_TIME'});
  const hidden=await interval(123456789,{start:'excluded',end:'missing'});
  await assert.rejects(compareOutputs(hidden,hidden),{code:'COMPARE_TIME'});
  const summary=await summarizeOutput(hidden,{columns:['end','power']});
  assert.equal(summary.time.start,null);
  assert.equal(summary.columns[0].max,null);
  assert.doesNotMatch(JSON.stringify(summary),/123456789/);
});

test('match ordered axis IDs, units, frames and coordinates while ignoring notes and equivalent UTC encodings',async()=>{
  const grid=()=>({kind:'grid',shape:[2,3],axes:[
    {id:'t',type:'time',values:[new Date(0).toISOString(),1000]},
    {id:'lat',name:'Private latitude',unit:'deg',frame:'ITRF',values:[-1,0,1]}],
    columns:[{id:'power',unit:'W'}],rows:[[0],[1],[2],[3],[4],[5]]});
  const file=await freezeDataset(grid());
  const b=grid();
  b.axes[0].values[0]=0;
  b.axes[1].name='Label';b.axes[1].notes='Private comment';
  b.rows[4][0]=10;
  const pair=await compareOutputs(file,await freezeDataset(b));
  assert.deepEqual(pair.time,{id:'t',start:0,end:1000,unit:'ms'});
  assert.deepEqual(pair.columns[0].worst,{row:4,time:1000,left:4,right:10,delta:6});
  assert.doesNotMatch(JSON.stringify(pair),/latitude|Private|values/);
  for(const [code,change] of [
    ['AXES',g=>g.axes[1].id='lon'],['AXES',g=>g.axes[1].unit='rad'],
    ['AXES',g=>g.axes[1].frame='GCRF'],['AXES',g=>g.axes[1].values.reverse()],
    ['AXES',g=>delete g.axes],['TIME',g=>g.axes[0].values[1]++],
    ['SHAPE',g=>{g.shape.reverse();g.axes.reverse()}]
  ]){
    const candidate=grid();change(candidate);
    await assert.rejects(compareOutputs(file,await freezeDataset(candidate)),{code:'COMPARE_'+code});
  }
});

test('empty, entirely missing, singleton, equal, large-offset and extreme data have explicit finite results',async()=>{
  const empty=await series([]);
  const missing=await series([null,null]);
  assert.equal((await summarizeOutput(empty)).columns[0].coverage,null);
  assert.equal((await compareOutputs(empty,empty)).columns[0].rmse,null);
  const none=(await compareOutputs(missing,missing)).columns[0];
  assert.equal(none.coverage,0);
  assert.equal(none.bias,null);
  assert.equal(none.worst,null);
  const single=await series([0]);
  assert.equal((await summarizeOutput(single)).columns[0].sd,null);
  const equal=(await compareOutputs(single,single)).columns[0];
  assert.equal(equal.rmse,0);
  assert.equal(equal.maxAbs,0);
  assert.equal(equal.worst,null);
  const shifted=await series([1e15,1e15+1,1e15+2]);
  near((await summarizeOutput(shifted)).columns[0].sd,1);
  const cancel=await series([1e16,1,-1e16]);
  near((await summarizeOutput(cancel)).columns[0].mean,1/3);
  for(const x of [1e-280,1e280]){
    const values=(await summarizeOutput(await series([x,-x]))).columns[0];
    near(values.rms/x,1);
    near(values.sd/x,Math.SQRT2);
  }
  const opposite=await series([-Number.MAX_VALUE,Number.MAX_VALUE]);
  const pair=await compareOutputs(await series([0,0]),opposite);
  assert.equal(pair.columns[0].rmse,Number.MAX_VALUE);
  assert.equal(pair.columns[0].bias,0);
  await assert.rejects(compareOutputs(await series([-Number.MAX_VALUE]),await series([Number.MAX_VALUE])),{code:'COMPARE_RANGE'});
});

test('bounded page working set, cancellation and integrity checks survive projection and late-page corruption',async()=>{
  const make=async pageRows=>freezeDataset({columns:[{id:'sample'},{id:'note',type:'text'}],
    rows:Array.from({length:128},(_,i)=>[i,'a'.repeat(900)])},{pageRows});
  const file=await make(4),limit=64*1024;
  assert.ok(file.bytes>limit);
  const pair=await compareOutputs(file,file,{maxBytes:limit});
  assert.equal(pair.columns[0].paired,128);
  await assert.rejects(summarizeOutput(await make(128),{maxBytes:limit}),{code:'MEMORY'});
  const invalid=structuredClone(file);
  invalid.pages.at(-1).data=file.pages[0].data;
  await assert.rejects(compareOutputs(file,invalid,{columns:['sample']}),{code:'DATASET_INTEGRITY'});
  const controller=new AbortController();
  const comparing=compareOutputs(file,file,{signal:controller.signal});
  controller.abort();
  await assert.rejects(comparing,{name:'AbortError'});
  await assert.rejects(summarizeOutput(file,{signal:controller.signal}),{name:'AbortError'});
});
