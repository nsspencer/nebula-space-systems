import test from 'node:test';
import assert from 'node:assert/strict';
import {describeTransform,transformReport,reportSource} from '../public/report-transform.mjs';
import {transformSchema} from '../public/report-transform-schema.mjs';

const source=(columns,rows=[],options={})=>({id:'sample',revision:'src-1',columns:columns.map(x=>typeof x==='string'?{id:x}:x),rows,...options});
const text=id=>({id,type:'text'});
const length=(id,unit='m')=>({id,unit});
const qualitySource=()=>source([text('tag'),{id:'v',unit:'m',qualityColumn:'state'},text('state')],[
  ['A',0,'valid'],['A',12,'excluded'],['B',null,'missing'],['A',8,'valid'],['A',null,'missing']]);
async function read(sources,spec={},options={}){
  const pages=await Array.fromAsync(transformReport(sources,{version:1,...spec},options));
  return {...pages.at(-1),pages,rows:pages.flatMap(p=>p.rows),quality:pages.flatMap(p=>p.quality)};
}
const ordered=(values,id='vehicle',unit='m')=>source(['time',length('range',unit)],values,{id,time:'time',epoch:0});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,JSON.stringify([a,b]));

test('discovery examples execute with mixed units, checked expressions, grouping, sorting and projection',async()=>{
  const [speeds,difference]=transformSchema().examples;
  const run={revision:'r',settings:{tolerance:1e-9},inputs:'{"x":41}',epoch:0};
  const a=source([text('vehicle'),length('vx','km/s'),length('vy','m/s')],[
    ['A',3,4000],['B',1,0],['C',0,10],['A',0,1000],['A',0,null]
  ],{run});
  const output=await read([a],speeds);
  assert.deepEqual(output.rows,[{vehicle:'A',n:2,average:3000},{vehicle:'B',n:1,average:1000}]);
  assert.equal(output.columns[2].unit,'m/s');
  assert.equal(output.columns[2].name,'Mean speed');
  assert.deepEqual(output.provenance.sources[0].run,run);
  assert.deepEqual(output.provenance.spec,speeds);
  assert.equal(describeTransform([a],speeds).revision,output.revision);
  a.revision='src-2';
  assert.notEqual(describeTransform([a],speeds).revision,output.revision);
  run.inputs='changed';
  speeds.groupBy[0]='changed';
  assert.equal(output.provenance.sources[0].run.inputs,'{"x":41}');
  assert.equal(output.provenance.spec.groupBy[0],'vehicle');
  const result=await read([ordered([[50,3000]]),ordered([[0,1],[100,3]],'baseline','km')],difference);
  assert.deepEqual(result.rows,[{time:50,delta:1000}]);
});

test('apply time expressions on a declared epoch, frame aliases and conversions, reusing earlier expressions',async()=>{
  const s=source(['time',{id:'a',unit:'km',frame:'ECEF'},{id:'b',unit:'m',frame:'ITRF'}],
    [['1970-01-01T00:00:01.500Z',2,1000],[2500,null,0]],{epoch:500,time:'time'});
  const out=await read([s],{derive:[{id:'d',formula:'a-b',refs:{a:'a',b:'b'}},{id:'rate',formula:'d/t',refs:{d:'d'},unit:'km/s'}],
    select:[{column:'time'},{column:'rate'},{column:'rate',as:'meters',unit:'m/s'}]});
  assert.deepEqual(out.rows,[{time:1500,rate:1,meters:1000},{time:2500,rate:null,meters:null}]);
  assert.deepEqual(out.quality,[{},{rate:'missing',meters:'missing'}]);
  assert.equal(out.columns[1].frame,'ITRF');
});

test('quality columns, quality predicates, chained filters, explicit zeros and missing propagation',async()=>{
  const derived=await read([qualitySource()],{derive:[{id:'w',formula:'v+v',refs:{v:'v'}}]});
  assert.deepEqual(derived.rows.map(x=>x.w),[0,null,null,16,null]);
  assert.deepEqual(derived.quality.map(x=>x.w),[undefined,'excluded','missing',undefined,'missing']);
  for(const [op,count] of Object.entries({present:2,missing:2,excluded:1,gt:1,ge:2,lt:0,le:1,eq:1,ne:1})){
    const result=await read([qualitySource()],{filters:[{op,column:'v',...(op.length===2&&{value:0})}]});
    assert.equal(result.rows.length,count,op);
  }
  const rows=await read([qualitySource()],{filters:[{column:'tag',op:'eq',value:'A'},{column:'v',op:'missing'}]});
  assert.equal(rows.total,1);
  const byStatus=await read([qualitySource()],{groupBy:['v'],aggregates:[{id:'n',op:'count'}]});
  assert.deepEqual(byStatus.rows,[{v:0,n:1},{v:8,n:1},{v:null,n:2},{v:null,n:1}]);
  assert.deepEqual(byStatus.quality,[{},{},{v:'missing'},{v:'excluded'}]);
});

test('reducers preserve multikey groups, ties, stable first/last, counts, nulls and population statistics',async()=>{
  const input=source([text('vehicle'),text('pass'),'v'],[
    ['two','a',4],['one','b',null],['one','b',0],['two','a',3],['one','a',null],['two','a',null]
  ],{quality:[{},{v:'excluded'},{},{},{},{}]});
  const ops=['valid','excluded','missing','first','last','min','max','sum','rms','stddev','mean'];
  const out=await read([input],{groupBy:['vehicle','pass'],aggregates:[
    {id:'total',op:'count'},...ops.map(op=>({id:op,op,column:'v'})),{id:'strict',op:'mean',column:'v',missing:'propagate'}
  ],sort:[{column:'vehicle',direction:'desc'},{column:'pass',direction:'asc'}]});
  const {rms,...first}=out.rows[0];
  assert.deepEqual(first,{vehicle:'two',pass:'a',total:3,valid:2,excluded:0,missing:1,first:4,last:3,min:3,max:4,sum:7,stddev:.5,mean:3.5,strict:null});
  near(rms,Math.sqrt(12.5));
  assert.equal(out.quality[0].strict,'missing');
  assert.equal(out.rows[1].mean,null);
  assert.equal(out.rows[1].pass,'a');
  assert.equal(out.rows[2].mean,0);
  assert.equal(out.quality[2].strict,'excluded');
  const robust=await read([source(['x'],[[1e16],[1],[-1e16]])],{aggregates:[{id:'result',column:'x',op:'sum'}]});
  assert.equal(robust.rows[0].result,1);
});

test('all alignment modes use UTC timestamps, bounded gaps, earlier ties and no extrapolation',async()=>{
  const sources=[ordered([[-1,4],[0,5],[50,6],[90,7],[100,8],[150,9]]),ordered([[0,2],[100,6]],'baseline')];
  for(const [mode,maxGapMs,expected] of [
    ['exact',0,[null,2,null,null,6,null]],['nearest',50,[null,2,2,6,6,null]],
    ['previous',80,[null,2,2,null,6,null]],['linear',99,[null,2,null,null,6,null]],
    ['linear',100,[null,2,4,5.6,6,null]]
  ]){
    const out=await read(sources,{align:{mode,maxGapMs}});
    out.rows.forEach((row,i)=>expected[i]===null?assert.equal(row['baseline.range'],null):near(row['baseline.range'],expected[i]));
    assert.equal(out.quality[0]['baseline.range'],'missing');
  }
  const inner=await read([...sources,ordered([[100,42]],'third')],{align:{mode:'exact',join:'inner'}});
  assert.equal(inner.total,1);
  assert.equal(inner.rows[0]['third.range'],42);
  const gap=await read([sources[0],{...sources[1],quality:[{range:'excluded'},{}]}],{align:{mode:'linear',maxGapMs:100}});
  assert.equal(gap.quality[2]['baseline.range'],'excluded');
  assert.equal(gap.rows[2]['baseline.range'],null);
});

test('typed source pages, stable null-last sort, streaming backpressure, page offsets and cancellation',async()=>{
  let opened=0,closed=0;
  const s=source(['v']);
  delete s.rows;
  s.pages=async function*(){
    try{for(let i=0;i<10;i++){opened++;yield {rows:[{v:i}],quality:[i===3?{v:'missing'}:{}]};}}
    finally{closed++;}
  };
  const controller=new AbortController();
  const stream=transformReport([s],{version:1},{pageSize:2,signal:controller.signal});
  assert.equal(opened,0);
  const first=(await stream.next()).value;
  assert.equal(opened,3);
  assert.equal(first.offset,0);assert.equal(first.total,null);assert.equal(first.next,2);
  const second=(await stream.next()).value;
  assert.deepEqual(second.rows,[{v:2},{v:null}]);
  controller.abort();
  await assert.rejects(stream.next(),{name:'AbortError'});
  assert.equal(closed,1);
  const out=await read([s],{sort:[{column:'v',direction:'desc'}]},{pageSize:2});
  assert.equal(out.pages.length,5);
  assert.equal(out.offset,8);assert.equal(out.total,10);assert.equal(out.next,null);
  assert.deepEqual(out.rows.map(x=>x.v),[9,8,7,6,5,4,2,1,0,null]);
  assert.equal(closed,2);
});

test('zero data has a final page and global empty aggregates have a zero count but no fabricated values',async()=>{
  const empty=await read([source(['v'])]);
  assert.deepEqual(empty.rows,[]);assert.equal(empty.total,0);assert.equal(empty.pages.length,1);
  const out=await read([source(['v'])],{aggregates:[{id:'n',op:'count'},{id:'x',op:'sum',column:'v'}]});
  assert.deepEqual(out.rows,[{n:0,x:null}]);
  assert.deepEqual(out.quality,[{x:'missing'}]);
  const groups=await read([source(['v'])],{groupBy:['v'],aggregates:[{id:'n',op:'count'}]});
  assert.equal(groups.total,0);
});

test('Workbench adapter supports vector components, gated samples, events and grid cells without CSV',async()=>{
  const run={epoch:0,revision:'revision-01',inputs:'{}'};
  const result={kind:'report',id:'r',times:[100,200,300],series:[
    {id:'vector',type:'vector',unit:'km',name:'Vector',values:[[1,2,3],null,[4,5,6]],excluded:[[1,2]]},
    {id:'visible',type:'condition',name:'Gate',values:[false,true,null]}
  ]};
  const s=reportSource(result,{id:'base',run});
  const out=await read([s]);
  assert.deepEqual(out.rows[0],{time:100,'vector.x':1,'vector.y':2,'vector.z':3,visible:0});
  assert.deepEqual(out.quality[1],{'vector.x':'excluded','vector.y':'excluded','vector.z':'excluded'});
  assert.equal(out.quality[2].visible,'missing');
  assert.equal(out.provenance.sources[0].revision,run.revision);
  assert.deepEqual(out.rows,(await read([s])).rows);
  const grid={kind:'grid',id:'depth',unit:'m',sites:[{latitude:10,longitude:20,heightKm:5,value:0}]};
  const before=reportSource(grid);
  assert.deepEqual((await read([before])).rows,[{latitude:10,longitude:20,heightKm:5,depth:0}]);
  grid.sites[0].value=1;
  assert.notEqual(reportSource(grid).revision,before.revision);
});

test('invalid definitions fail before reading input and do not expose prototype properties',()=>{
  let seen=false;
  const s=source([length('x'),length('y','s')],function*(){seen=true;yield [1,2];});
  for(const spec of [
    {version:2},{extra:'rule'},{derive:[{id:'x',formula:'1'}]},{derive:[{id:'a',formula:'x+y',refs:{x:'x',y:'y'}}]},
    {derive:[{id:'a',formula:'t'}]},{derive:[{id:'a',formula:'bad()'}]},{select:[{column:'x',unit:'s'}]},
    {filters:[{column:'x',op:'lt'}]},{filters:[{column:'x',op:'lt',value:'12'}]},
    {filters:[{column:'x',op:'missing',value:1}]},{groupBy:['x']},{groupBy:['x','x']},
    {aggregates:[{id:'a',op:'sum'}]},{aggregates:[{id:'a',op:'count',column:'x'}]},
    {sort:[{column:'unknown'}]},{select:[]},{select:[{column:'x',as:'constructor'}]},
    JSON.parse('{"__proto__":{"id":"malicious"}}')
  ])assert.throws(()=>describeTransform([s],{version:1,...spec}),JSON.stringify(spec));
  assert.equal(seen,false);
  const mixed=source([{id:'x',frame:'GCRF'},{id:'y',frame:'TEME'}]);
  assert.throws(()=>describeTransform([mixed],{version:1,derive:[{id:'sum',formula:'a+b',refs:{a:'x',b:'y'}}]}),/frames differ/);
  const many=[ordered([]),ordered([],'other')];
  assert.throws(()=>describeTransform(many,{version:1}),/align/);
  assert.throws(()=>describeTransform(many,{version:1,align:{mode:'nearest'}}),/maxGapMs/);
  assert.throws(()=>describeTransform([source(['__proto__'])],{version:1}),/ID/);
});

test('invalid samples, malformed time scales, disabled spill storage and cancellation throw explicitly',async()=>{
  for(const value of [NaN,Infinity,false,'1',{},[]])await assert.rejects(read([source(['x'],[[value]])]),/expects number/);
  for(const value of ['2027-02-29T00:00:00Z','1970-01-01',null])await assert.rejects(read([ordered([[value,1]])]),/UTC|time/);
  await assert.rejects(read([source(['x'],[[1]],{quality:[{x:'bad'}]})]),/quality/);
  await assert.rejects(read([ordered([[1,0],[1,1]]),ordered([],'other')],{align:{mode:'exact'}}),/increasing/);
  await assert.rejects(read([source(['x'],[[1],[2]])],{sort:[{column:'x'}]},{runRows:1}),/IndexedDB/);
  await assert.rejects(read([source(['x'])],{},{pageSize:0}),/pageSize/);
  await assert.rejects(read([source(['x'])],{},{signal:AbortSignal.abort()}),{name:'AbortError'});
});
