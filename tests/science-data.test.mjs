import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scienceDigest,validateDataset,freezeDataset,restoreDataset,datasetPages,
  scriptAxes,scriptPages,scriptDataset,datasetPageCount,sharedDataset} from '../public/science-data.mjs';
import {chunkFor,readChunks,cellQuality,visualValue} from '../public/automation-reports.mjs';
import {transformReport} from '../public/report-transform.mjs';
import {captureJob,inputTable} from '../public/report-input.mjs';

const asJSON=x=>JSON.parse(JSON.stringify(x));
const collect=async seq=>{const result=[];for await(const item of seq)result.push(item);return result};
const epoch=Date.UTC(2026,5,21);
const example=()=>({
  version:1,name:'Pointing',epoch,time:'time',metadata:{campaign:'field',owner:'private'},
  columns:[{id:'time',type:'time'},{id:'bias',name:'Pointing error',unit:'°',frame:'GCRF',interpolation:'linear'},
    {id:'ok',type:'boolean'},{id:'sample',type:'text'}],
  rows:[{time:new Date(epoch).toISOString(),bias:0,ok:false,sample:'δ 1'},
    [epoch+1000,null,true,''],[epoch+2000,3.5,true,'⚝'],[epoch+3000,12.3,false,'\uFEFFline\n2']],
  quality:[{bias:'valid'},{},[null,'excluded'],{}]
});

test('portable scientific identity matches independent SHA-256 on canonical JSON',()=>{
  const value={z:3,b:{x:1,a:0},a:[false,true,null,'Ω',undefined],c:undefined};
  const canonical=JSON.stringify({a:[false,true,null,'Ω',null],b:{a:0,x:1},z:3});
  assert.equal(scienceDigest(value),createHash('sha256').update(canonical).digest('hex'));
  assert.throws(()=>scienceDigest({n:Infinity}),/finite/);
  assert.throws(()=>scienceDigest(new Map()),/finite/);
  const loop={};loop.child=loop;
  assert.throws(()=>scienceDigest(loop),/Circular/);
});

test('immutable binary pages preserve timestamps, qualities, typed fields, observed excluded values and provenance',async()=>{
  const source=example(),frozen=await freezeDataset(source,{kind:'series',pageRows:2});
  assert.equal(frozen.pages.length,2);
  assert.equal(frozen.table.columns[1].frame,'GCRF');
  assert.equal(frozen.table.columns[1].unit,'°');
  assert.equal(frozen.table.epoch,epoch);
  assert.equal(frozen.table.run.metadata.owner,'private');
  for(const p of frozen.pages){
    const bytes=Buffer.from(p.data,'base64');
    assert.equal(bytes.length,p.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),p.sha256);
  }
  source.rows[0].bias=4;source.columns[1].unit='m';
  assert.throws(()=>{frozen.pages[0].count=191});
  assert.throws(()=>{frozen.table.columns[1].unit='s'});
  const roundTrip=asJSON(frozen);
  assert.equal(validateDataset(roundTrip),roundTrip);
  const report=await restoreDataset(roundTrip),pages=await collect(readChunks(report));
  assert.equal(report.total,4);
  assert.deepEqual(pages.flatMap(p=>p.rows),[[epoch,0,false,'δ 1'],...example().rows.slice(1)]);
  assert.deepEqual(pages.flatMap(p=>p.quality),[{},{bias:'missing'},{bias:'excluded'},{}]);
  const field={...report.table.columns[1],index:1};
  assert.equal(cellQuality(pages[1].rows[0],pages[1].quality[0],field),'excluded');
  assert.equal(visualValue(pages[1].rows[0],pages[1].quality[0],field),null);
  report.table.columns[1].unit='m';
  assert.equal(frozen.table.columns[1].unit,'°');
});

test('content identity omits job/session/label changes and page boundaries but includes physical semantics',async()=>{
  const first=await freezeDataset(example(),{pageRows:1});
  const second=example();second.name='Renamed';second.metadata={trace:'unrelated'};second.columns[1].name='Another label';
  const same=await freezeDataset(second,{pageRows:4});
  assert.equal(same.contentSha256,first.contentSha256);
  assert.notEqual(same.sha256,first.sha256);
  for(const alter of [s=>s.quality[2][1]='missing',s=>s.rows[2][1]=123,s=>s.columns[1].unit='rad',
    s=>s.columns[1].frame='ITRF',s=>s.columns[1].interpolation='exact',s=>s.epoch--]){
    const changed=example();alter(changed);
    assert.notEqual((await freezeDataset(changed)).contentSha256,first.contentSha256);
  }
  const job={id:'local-secret',type:'run',input:{apiKey:'keep-private'},output:{table:inputTable(example()).table},
    total:4,chunks:inputTable(example()).chunks,compute:{slots:3},revision:'scenario-one'};
  const capture=captureJob(job,true);
  const a=await freezeDataset(capture);
  job.id='different-session';job.revision='scenario-two';
  const b=await freezeDataset(captureJob(job,true));
  assert.notEqual(a.sha256,b.sha256);
  assert.equal(a.contentSha256,b.contentSha256);
  assert.equal(a.contentSha256,first.contentSha256);
  assert.equal(JSON.stringify(await scriptDataset(a)).includes('private'),false);
});

test('script pages include only bound fields, mask invalid numbers and drop sensitive source details',async()=>{
  const source=example();
  source.columns[1].provenance={owner:'secret'};
  const saved=await freezeDataset(source,{pageRows:3});
  const config={columns:['bias','ok'],pageRows:2};
  const parts=await collect(scriptPages(saved,config));
  assert.equal(datasetPageCount(saved,config),3);
  assert.deepEqual(parts.map(p=>p.rows.length),[2,1,1]);
  const script=await scriptDataset(saved,config);
  assert.deepEqual(script,{kind:'table',shape:[4],epoch,
    columns:[{id:'bias',type:'number',unit:'°',frame:'GCRF'},{id:'ok',type:'boolean',unit:''}],
    rows:[[0,false],[null,true],[null,true],[12.3,false]],
    quality:['valid','missing','excluded','valid'].map(bias=>({bias,ok:'valid'}))});
  assert.equal(script.time,undefined);
  assert.equal(JSON.stringify(parts).includes('secret'),false);
  const page=await restoreDataset(saved,{columns:['ok','time']});
  assert.equal(page.table.time,'time');
  assert.deepEqual(page.table.columns.map(c=>c.id),['ok','time']);
  assert.deepEqual((await collect(readChunks(page))).flatMap(p=>p.rows)[1],[true,epoch+1000]);
  for(const columns of [[],['bias','bias'],['no-such-field']]){
    await assert.rejects(scriptDataset(saved,{columns}));
    await assert.rejects(freezeDataset(source,{columns}));
  }
});

test('a projected qualityColumn remains explicit and a native report transform reads the durable table',async()=>{
  const source={version:1,time:'time',columns:[{id:'time',type:'time'},{id:'v',unit:'K',qualityColumn:'flag'},
    {id:'flag',type:'text'}],rows:[[0,0,'valid'],[1,5,'excluded'],[2,null,'missing'],[3,8,null]]};
  const frozen=await freezeDataset(source);
  assert.equal(validateDataset(frozen),frozen);
  const projected=await freezeDataset(frozen,{columns:['time','v']});
  assert.equal(projected.table.columns[1].qualityColumn,undefined);
  const transform=transformReport([{...projected.table,pages:datasetPages(projected)}],
    {version:1,select:[{column:'time'},{column:'v'}]});
  const [page]=await collect(transform);
  assert.deepEqual(page.rows.map(r=>r.v),[0,null,null,8]);
  assert.deepEqual(page.quality,[{},{v:'excluded'},{v:'missing'},{}]);
  const back=await freezeDataset({table:projected.table,pages:[page]});
  assert.equal((await scriptDataset(back)).quality[1].v,'excluded');
  source.quality=[{},{v:'valid'},{},{}];
  await assert.rejects(freezeDataset(source),/conflicting/i);
});

test('row-major scientific kinds and axes round trip with dimensions checked against populated rows',async()=>{
  for(const [kind,shape] of Object.entries({scalar:[],series:[5],vector:[3],matrix:[2,3],grid:[3,5],
    array:[2,3,4,5],interval:[2],event:[4],table:[0]})){
    const total=shape.reduce((a,b)=>a*b,1),rows=Array.from({length:total},(_,i)=>[i]);
    const axes=shape.map((n,i)=>({name:'Axis '+i,values:Array.from({length:n},(_,j)=>j)}));
    const saved=await freezeDataset({version:1,columns:[{id:'v'}],rows},{kind,shape,axes,pageRows:7});
    validateDataset(asJSON(saved));
    assert.deepEqual(saved.axes,axes);
    assert.deepEqual(saved.shape,shape);
    assert.equal(saved.kind,kind);
    assert.deepEqual((await scriptDataset(saved)).rows,rows);
  }
  const source=example();
  for(const options of [{kind:'unsupported'},{kind:'matrix',shape:[4]},{kind:'scalar'},
    {shape:[4,-1]},{shape:[2,3]},{axes:['x','y']},{axes:[{id:'x',values:[1]}]}])
    await assert.rejects(freezeDataset(source,options));
});

test('streaming input, variable-width rows and bounded pages require ordered complete output',async()=>{
  const k=300000;
  const source={table:{columns:[{id:'payload',type:'text'}]},async *pages(){
    for(let i=0;i<3;i++)yield {offset:i,rows:[['λ'.repeat(k)]]};
  }};
  const steps=[];
  const result=await freezeDataset(source,{progress:v=>steps.push(v)});
  assert.deepEqual(result.pages.map(p=>p.bytes),[600005,600005,600005]);
  assert.equal(steps.at(-1),1);
  assert.equal(datasetPageCount(result),3);
  await assert.rejects(freezeDataset({...source,total:2}),/count/);
  await assert.rejects(freezeDataset({table:source.table,chunks:[chunkFor([['x']],2)]}),/incomplete/i);
  const controller=new AbortController();
  await assert.rejects(freezeDataset(example(),{signal:controller.signal,progress:()=>controller.abort()}),{name:'AbortError'});
  let seen=0;
  const second=new AbortController();
  await assert.rejects(async()=>{
    for await(const _ of datasetPages(result,{signal:second.signal})){seen++;second.abort()}
  },{name:'AbortError'});
  assert.equal(seen,1);
  for(const maxBytes of [-1,0,1,NaN,20]){
    await assert.rejects(freezeDataset(example(),{maxBytes}),{code:'DATASET_BUDGET'});
    await assert.rejects(scriptDataset(result,{maxBytes}),{code:'DATASET_BUDGET'});
  }
});

test('malformed schemas, masks, lengths and digests fail before a durable result is usable',async()=>{
  const saved=await freezeDataset(example(),{pageRows:2});
  for(const mutate of [s=>s.pages.reverse(),s=>s.pages[0].count++,s=>s.pages[0].bytes++,
    s=>s.table.columns[1].unit='m',s=>s.table.columns[0].frame='changed',
    s=>s.pages[0].sha256='0'.repeat(64),s=>s.contentSha256='0'.repeat(64),s=>s.table.time='ok',
    s=>s.pages[0].data='!!!!',s=>s.pages[0].data='A'+s.pages[0].data.slice(1)]){
    const corrupt=asJSON(saved);
    mutate(corrupt);
    assert.throws(()=>validateDataset(corrupt));
    await assert.rejects(restoreDataset(corrupt));
  }
  for(const mutate of [s=>s.rows[0].time='2026-02-31T00:00:00Z',s=>s.rows[0].bias=NaN,
    s=>s.quality[0].time='missing',s=>s.quality[1].bias='valid',s=>s.quality[1].bias='available',
    s=>s.rows[2][2]='yes',s=>s.rows[0].extra=7,s=>s.columns[1].id='__proto__',
    s=>s.columns[2].id='bias',s=>s.columns[1].type='function',s=>s.quality[0].unknown='missing']){
    const malformed=example();
    mutate(malformed);
    await assert.rejects(freezeDataset(malformed));
  }
});

test('axis transfer requires opt-in, exposes only typed coordinates and exact stream offsets, and stays private in shared results',async()=>{
  const axes=[{id:'utc',type:'time',values:[new Date(epoch).toISOString(),epoch+1000],notes:'private'},
    {id:'latitude',name:'Private location',unit:'deg',frame:'ITRF',values:[-1,0],owner:'private'},
    {name:'Hidden name',values:['β\n','A'],metadata:{token:'private'}}];
  const file=await freezeDataset({kind:'grid',shape:[2,2,2],axes,columns:[{id:'v',unit:'m'},{id:'hidden',unit:'m'}],
    rows:Array.from({length:8},(_,i)=>[i,999])},{pageRows:3});
  assert.deepEqual(scriptAxes(file),{bytes:0});
  assert.equal((await scriptDataset(file)).axes,undefined);
  assert.equal((await collect(scriptPages(file)))[0].axes,undefined);
  const options={columns:['v'],includeAxes:true,pageRows:2};
  const expected=[{id:'utc',type:'time',unit:'ms',values:[epoch,epoch+1000]},
    {id:'latitude',type:'number',unit:'deg',frame:'ITRF',values:[-1,0]},
    {id:'axis3',type:'text',unit:'',values:['β\n','A']}];
  const all=await scriptDataset(file,options),parts=await collect(scriptPages(file,options));
  assert.deepEqual(all.axes,expected);
  assert.equal(JSON.stringify(all).match(/private|notes|owner|hidden|999/i),null);
  assert.deepEqual(parts.map(p=>p.offset),[0,2,3,5,6]);
  for(const page of parts){
    assert.deepEqual(page.axes,expected);
    assert.deepEqual(page.rows,all.rows.slice(page.offset,page.offset+page.rows.length));
    assert.deepEqual(page.shape,[2,2,2]);
  }
  assert.throws(()=>{parts[0].axes[0].values[0]=0});
  const clean=await sharedDataset(file);
  assert.equal(clean.axes,undefined);
  assert.equal((await scriptDataset(clean,options)).axes,undefined);
  assert.equal(JSON.stringify(clean).match(/private|latitude|ITRF/i),null);
  const {bytes}=scriptAxes(file,options);
  const stripped=await scriptDataset(file,{columns:['v']});
  assert.equal(bytes,Buffer.byteLength(JSON.stringify(all))-Buffer.byteLength(JSON.stringify(stripped)));
  assert.deepEqual((await scriptDataset(file,{...options,maxAxisBytes:bytes})).axes,expected);
  await assert.rejects(scriptDataset(file,{...options,maxAxisBytes:bytes-1}),{code:'DATASET_BUDGET'});
  await assert.rejects(scriptDataset(file,{...options,maxBytes:file.bytes+bytes-1}),{code:'DATASET_BUDGET'});
  await assert.rejects(collect(scriptPages(file,{...options,maxAxisBytes:bytes-1})),{code:'DATASET_BUDGET'});
  await assert.rejects(scriptDataset(file,{includeAxes:'true'}),/boolean/);
});

test('coordinate transfer rejects unsupported axis metadata and oversized text before any stream batch',async()=>{
  const capture=axis=>freezeDataset({shape:[1],axes:[axis],columns:[{id:'score',unit:'1'}],rows:[[1]]});
  for(const axis of [
    {id:'time',type:'time',unit:'s',values:[1]},
    {id:'x',unit:{secret:'private'},values:[1]},
    {id:'x',frame:{secret:'private'},values:[1]},
    {id:'a',type:'number',values:['not a number']},
    {id:'a',type:'unknown',values:[2]}
  ]){
    const file=await capture(axis);
    assert.equal(scriptAxes(file).bytes,0);
    assert.throws(()=>scriptAxes(file,{includeAxes:true}));
  }
  const big=await capture({id:'x',values:['x'.repeat(1024)]});
  await assert.rejects(scriptPages(big,{includeAxes:true,maxAxisBytes:64}).next(),{code:'DATASET_BUDGET'});
  const empty=await freezeDataset({kind:'grid',shape:[0],axes:[{id:'lon',unit:'deg',values:[]}],columns:[{id:'score'}],rows:[]});
  assert.deepEqual((await scriptDataset(empty,{includeAxes:true})).axes,[{id:'lon',unit:'deg',type:'number',values:[]}]);
});
