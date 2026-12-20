import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';
import {exportPlan,serializeExport} from '../public/studio-export.mjs';

const csv=(rows,settings)=>parse(serializeExport(rows,settings),{skip_empty_lines:false});
const json=(rows,settings)=>JSON.parse(serializeExport(rows,{...settings,format:'json'}));
const rows=[
  ['Time','Station','Range','Good'],
  ['2026-01-07T01:05:00.000Z','Alpha',43.18574567314672,true],
  ['2026-01-07T01:05:01.250Z','Beta',null,false],
  ['2026-01-07T01:05:08.750Z','Alpha',-43.70671212345678,true]
];

test('default exports retain source precision, escape text and protect only formula-shaped spreadsheet text',()=>{
  const input=structuredClone(rows);
  input.push(['UTC','"one",two\nthree',Infinity,true],[' UTC','\t @X',-0.284,false],
    ['=X','＋X',-.2,false],['+14.4e-4','-1+3','-130.01',false]);
  const original=structuredClone(input),table=csv(input);
  assert.deepEqual(table[1],['2026-01-07T01:05:00.000Z','Alpha','43.18574567314672','true']);
  assert.deepEqual(table[4],['UTC','"one",two\nthree','','true']);
  assert.deepEqual(table[5],[' UTC',"'\t @X",'-0.284','false']);
  assert.deepEqual(table[6],["'=X","'＋X",'-0.2','false']);
  assert.deepEqual(table[7],['+14.4e-4',"'-1+3",'-130.01','false']);
  assert.equal(csv(input,{guard:false})[6][0],'=X');
  assert.equal(json(input)[5].Time,'=X');
  assert.deepEqual(input,original);
});

test('field order, units, numeric precision, delimiters and missing token flow through serialization',()=>{
  const options={columns:[2,1],labels:{2:'r'},units:['','','km',''],precision:3,missing:'no sample',delimiter:';',lineEnding:'lf',bom:true};
  const raw=serializeExport(rows,options);
  assert.equal(raw,'\uFEFFr (km);Station\n43.186;Alpha\nno sample;Beta\n-43.707;Alpha\n');
  assert.equal(serializeExport(rows,{...options,format:'tsv',showUnits:false,bom:false}).split('\n')[0],'r\tStation');
  assert.equal(serializeExport(rows,{...options,format:'txt',header:false,bom:false}).split('\n')[0],'43.186 | Alpha');
  assert.deepEqual(json(rows,options)[0],{'r (km)':43.186,Station:'Alpha'});
  assert.deepEqual(json(rows,{header:false})[1],rows[2]);
  assert.deepEqual(json(rows,{...options,includeMeta:true,metadata:{id:12}}).columns,['r (km)','Station']);
  assert.deepEqual(json(rows,{...options,metadata:{id:12}}),json(rows,options));
});

test('ISO, millisecond and second conversions retain time precision and use UTC in every local zone',()=>{
  const times=[['Time'],[rows[2][0]],['2026-01-07 01:05:01.250'],['2026-01-07T03:05:01.250+02:00'],[new Date(rows[2][0])],['site 2']];
  const epoch=Date.parse(rows[2][0]);
  for(const [key,value] of [['iso',rows[2][0]],['ms',epoch],['seconds',epoch/1000],['utc','2026-01-07 01:05:01.250']]){
    const r=json(times,{time:key,precision:0});
    assert.deepEqual(r.map(v=>v.Time),[value,value,value,value,'site 2']);
  }
});

test('range, filter, stable numeric order and sampling are deterministic without changing source rows',()=>{
  const original=structuredClone(rows);
  const more=[['ID','value'],[1,3],[2,20],[3,6],[4,null],[5,3],[6,-5],[7,10]];
  assert.deepEqual(exportPlan(more,{field:1,sort:'desc'}).values(6),[4,null]);
  assert.deepEqual(json(more,{first:2,last:7,field:1,sort:'asc',stride:2,complete:true,header:false}),[[6,-5],[3,6],[2,20]]);
  assert.deepEqual(json(more,{field:1,low:'3',high:10,sort:'asc',stride:2,header:false}),[[1,3],[3,6]]);
  assert.deepEqual(json(rows,{field:0,low:rows[2][0],high:rows[3][0],columns:[1],header:false}),[['Beta'],['Alpha']]);
  assert.deepEqual(json(rows,{field:1,contains:'phA',columns:[2],header:false}),[[rows[1][2]],[rows[3][2]]]);
  assert.deepEqual(json(rows,{field:1,contains:'none'}),[]);
  assert.deepEqual(original,rows);
});

test('large lazy data read only the chosen rows, including inclusive final rows and a bounded preview',()=>{
  let requests=0;
  const input={header:['i','v','tag'],count:5_500_000,rowAt:i=>{requests++;return [i,i*2,'s'];}};
  const p=exportPlan(input,{columns:[1,0]});
  assert.equal(requests,0);
  assert.equal(p.count,input.count);
  assert.deepEqual(p.values(1,1),[2]);
  assert.equal(requests,1);
  assert.deepEqual(json(input,{first:5_499_998,stride:2,header:false}),[[5499997,10999994,'s'],[5499999,10999998,'s']]);
  assert.equal(requests,3);
  assert.equal(exportPlan([['h']]).count,0);
});

test('saved tables are inert and duplicate JSON fields cannot silently drop cells',()=>{
  const raw=serializeExport([['<img src=x>'],['</td><script>']],{format:'html',title:'<script>',metadata:{notes:'<script>'},includeMeta:true});
  assert.doesNotMatch(raw,/<script>|<img/);
  assert.match(raw,/&lt;script&gt;/);
  const proto=json([['__proto__','constructor'],[1,2]])[0];
  assert.equal(proto.__proto__,1);assert.equal(proto.constructor,2);
  assert.throws(()=>json([['X','X'],[1,2]]),/unique/);
  assert.deepEqual(json([['X','X'],[1,2]],{header:false}),[[1,2]]);
  assert.throws(()=>exportPlan(rows,{columns:[1,1]}),/order/);
  assert.throws(()=>exportPlan(rows,{columns:[]}),/column/);
  assert.throws(()=>exportPlan(rows,{first:2,last:1}),/Last/);
  assert.throws(()=>exportPlan(rows,{stride:0}),/stride/);
  assert.throws(()=>exportPlan(rows,{precision:1.1}),/whole/);
  assert.throws(()=>exportPlan(rows,{field:3,low:'5',high:'2'}),/Maximum/);
});

test('column overrides convert dimensional values before precision and filter before conversion',()=>{
  const raw=[['UTC','Altitude','delay_us','Bearing (deg)','Power [dBm]','Input W'],
    [rows[1][0],1.234567,100.202,90,-138,0],[rows[2][0],1.4789,3400,120,-130,.001]];
  const s={units:['','km'],precision:2,perColumn:{
    1:{unit:'m',precision:1},2:{unit:'ms',notation:'exact'},3:{unit:'rad',precision:4},
    4:{unit:'W',notation:'scientific',precision:3},5:{unit:'dBm',precision:0}
  }};
  const table=csv(raw,s);
  assert.deepEqual(table[0],['UTC','Altitude (m)','delay (ms)','Bearing (rad)','Power (W)','Input (dBm)']);
  assert.deepEqual(table[1].slice(1),['1234.6','0.100202','1.5708','1.585e-17','']);
  assert.equal(table[2][5],'0');
  assert.equal(json(raw,s)[0]['Power (W)'],1.585e-17);
  assert.equal(json(raw,s)[0]['Input (dBm)'],null);
  assert.equal(json(raw,{...s,field:1,low:1.4}).length,1);
  assert.throws(()=>json([['Time'],[3]],{perColumn:{0:{unit:'m'}}}),/unit conversion/);
  assert.throws(()=>json([['Distance (km)'],['small']],{perColumn:{0:{unit:'m'}}}),/Only numeric/);
  const strings=[['Distance · km','ref'],['2.12e-1','09912345678912345890']];
  assert.equal(json(strings)[0]['Distance · km'],'2.12e-1');
  assert.deepEqual(json(strings,{parseNumbers:true,perColumn:{0:{unit:'m'}}}),
    [{'Distance (m)':212,ref:'09912345678912345890'}]);
});

test('formatting timestamps and numbers handles day of year, local punctuation, epoch and typed JSON',()=>{
  const input=[['UTC','Power'],['2024-03-01T12:00:00.250Z',-1234567.25]];
  const opts={time:'custom',pattern:'YYYY-DOY hh:mm:ss.SSS',decimal:',',grouping:'auto',precision:3};
  assert.deepEqual(csv(input,opts)[1],['2024-061 12:00:00.250','-1.234.567,250']);
  assert.equal(json(input,opts)[0].Power,-1234567.25);
  assert.match(serializeExport(input,{...opts,format:'txt'}),/-1\.234\.567,250/);
  assert.equal(json(input,{time:'elapsed',epoch:'2024-03-01T12:00'})[0].UTC,.25);
  assert.throws(()=>json(input,{time:'elapsed'}),/valid UTC epoch/);
});

test('explicit time metadata formats numeric UTC epochs without interpreting physical millisecond values as dates',()=>{
  const t=Date.UTC(2028,4,5,6),rows=[['Epoch','Delay','Untagged'],[t+1234,9.125,t+1234],[0,0,0],[null,null,null]];
  const options={timeColumns:[true,false,false],time:'iso'};
  const result=json(rows,options);
  assert.equal(result[0].Epoch,'2028-05-05T06:00:01.234Z');
  assert.equal(result[0].Delay,9.125);
  assert.equal(result[0].Untagged,t+1234);
  assert.equal(result[1].Epoch,'1970-01-01T00:00:00.000Z');
  assert.equal(result[2].Epoch,null);
  assert.equal(json(rows,{...options,time:'elapsed',epoch:new Date(t).toISOString()})[0].Epoch,1.234);
  assert.equal(json(rows,{...options,perColumn:{0:{time:'seconds'}}})[0].Epoch,(t+1234)/1000);
  assert.equal(csv(rows,{...options,time:'original',precision:2})[1][0],String(t+1234));
});
