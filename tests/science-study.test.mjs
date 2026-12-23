import test from 'node:test';
import assert from 'node:assert/strict';
import {planStudy,summarizeStudy,studySchema} from '../public/science-study.mjs';
import {freezeDataset,scriptDataset,scienceDigest} from '../public/science-data.mjs';

const definition={
  version:1,id:'sampling',name:'Sensor sampling',engine:'python',source:'def analyze(inputs, parameters): return {}',
  parameters:[
    {id:'step',type:'integer',unit:'s',value:1,min:1,max:9},
    {id:'gain',value:0,unit:'1',min:0,max:2},
    {id:'profile',value:'normal',options:['normal','quiet'],type:'string'},
    {id:'tracking',value:false,type:'boolean'}
  ],
  outputs:[
    {id:'score',kind:'scalar',columns:[{id:'bias',unit:'m'}]},
    {id:'budget',kind:'table',columns:[{id:'temperature',unit:'K'},{id:'power',unit:'W'}]}
  ]
};
const objective={output:'score',column:'bias',direction:'min'};
const constraints=[{output:'budget',column:'power',max:6},{output:'budget',column:'temperature',min:250,max:315}];
const grid=()=>({mode:'grid',variables:[{id:'gain',values:[0,2]},{id:'step',min:1,max:5,steps:3}],objective,constraints});
const monte=()=>({mode:'monteCarlo',count:4,seed:0,variables:[{id:'gain',min:0,max:1},{id:'step',min:1,max:4}],objective});
function evaluate({id,parameters:{gain,step}}){
  return {id,outputs:{score:(gain-2)**2+(step-1)**2,budget:{rows:[[260+step,4*gain-step+1]]}}};
}

test('grid plans are lazy, stable after edits, ordered and preserve fixed typed overrides',async()=>{
  const spec=grid(),p=planStudy(definition,spec,{parameters:{tracking:true,profile:'quiet'}});
  assert.equal(p.count,6);
  assert(!Array.isArray(p.cases));
  const input=[...p.cases];
  spec.variables[0].values[0]=7;
  assert.deepEqual(input,[...p.cases]);
  assert.deepEqual(input.map(c=>[c.parameters.gain,c.parameters.step]),[[0,1],[0,3],[0,5],[2,1],[2,3],[2,5]]);
  assert(input.every(c=>c.parameters.tracking&&c.parameters.profile==='quiet'));
  assert.throws(()=>{p.summary.variables[0].values[0]=10});
  const progress=[];
  async function* results(){for(const c of p.cases)yield evaluate(c)}
  const {table,best,feasible}=await summarizeStudy(p,results(),{progress:f=>progress.push(f)});
  assert.equal(best.id,'case1'); // case4 has the lowest bias but exceeds power. Case5 ties case1.
  assert.equal(best.value,4);
  assert.equal(feasible,5);
  assert.equal(progress.at(-1),1);
  const read=await scriptDataset(await freezeDataset(table));
  assert.deepEqual(read.columns.map(c=>c.id),['case','param_step','param_gain','param_profile','param_tracking',
    'objective','constraint1','constraint2','feasible','optimum']);
  assert.deepEqual(read.columns.slice(5,8).map(c=>c.unit),['m','W','K']);
  assert.deepEqual(read.rows[0],['case1',1,0,'quiet',true,4,0,261,true,true]);
  assert.equal(read.rows[3].at(-2),false);
  assert.equal(read.rows[4].at(-2),true);
  assert.deepEqual(read.rows.filter(r=>r.at(-1)),[read.rows[0]]);
  assert.equal(table.metadata.study.digest,p.summary.digest);
});

test('Monte Carlo has a fixed seed vector, exact integer support and uniform choices',()=>{
  const p=planStudy(definition,monte());
  const values=[...p.cases].map(({parameters:{gain,step}})=>[gain,step]);
  assert.deepEqual(values,[[0.0003297457525673897,3],[0.4673278230580149,1],[0.6489853799473511,4],[0.24625753008244822,3]]);
  assert.deepEqual([...p.cases],[...p.cases]);
  assert.notDeepEqual([...p.cases],[...planStudy(definition,{...monte(),seed:1}).cases]);
  const choices={...monte(),variables:[{id:'profile',values:['normal','quiet']},{id:'tracking',values:[true,false]}],count:1000};
  const rows=[...planStudy(definition,choices).cases];
  const quiet=rows.filter(r=>r.parameters.profile==='quiet').length;
  assert(quiet>435&&quiet<565);
  assert(rows.some(r=>r.parameters.tracking)&&rows.some(r=>!r.parameters.tracking));
  assert.equal(studySchema.properties.variables.minItems,1);
});

test('excluded, null and infeasible rows cannot win. Valid zero remains a numeric score',async()=>{
  const p=planStudy(definition,{...monte(),objective:{...objective,direction:'max'}});
  const outputs=[{rows:[[12]],quality:[{bias:'excluded'}]},null,[0],-2];
  const results=[...p.cases].map(({id},i)=>({id,outputs:{score:outputs[i]}}));
  const {best,table,feasible}=await summarizeStudy(p,results);
  assert.equal(best.id,'case3');assert.equal(best.value,0);
  assert.equal(feasible,2);
  assert.deepEqual(table.quality,[{objective:'excluded'},{objective:'missing'},{},{}]);
  assert.equal(table.rows[0].at(-3),null);
  const fail=planStudy(definition,{...monte(),constraints:[{output:'score',column:'bias',min:1}]});
  const none=await summarizeStudy(fail,results);
  assert.equal(none.best,null);
  assert.equal(none.feasible,0);
  assert(none.table.rows.every(r=>!r.at(-1)));
});

test('snapshot and recorded run reducers reject stale provenance, unit mismatches and multivalued outputs',async()=>{
  const p=planStudy(definition,{...monte(),count:1});
  const [{id,parameters}]=[...p.cases];
  const scalar=async(unit='m',rows=[[5]])=>freezeDataset({columns:[{id:'bias',unit}],rows});
  const file=await scalar();
  const evidence={analysis:definition.id,parameters,key:p.summary.key,inputs:[],environment:{digest:'sample'},
    outputs:[{id:'score',digest:file.sha256}]};
  const run={...evidence,digest:scienceDigest(evidence)};
  const saved={id,run,files:{[file.sha256]:file}};
  const fromHistory=await summarizeStudy(p,[saved]);
  assert.equal(fromHistory.best.value,5);
  assert.deepEqual((await summarizeStudy(p,[{id,outputs:{score:file}}])).best,fromHistory.best);
  await assert.rejects(summarizeStudy(p,[{...saved,run:{...run,parameters:{...parameters,gain:1.9}}}]),{code:'STALE'});
  await assert.rejects(summarizeStudy(p,[{id,outputs:{score:await scalar('km')}}]),/units/);
  await assert.rejects(summarizeStudy(p,[{id,outputs:{score:await scalar('m',[[1],[2]])}}]),/single-row/);
  await assert.rejects(summarizeStudy(p,[{id,outputs:{score:NaN}}]),/finite/);
  await assert.rejects(summarizeStudy(p,[{id,outputs:{score:{rows:[[null]],quality:[{bias:'valid'}]}}}]),/finite/);
});

test('invalid axes, duplicate choices, unsafe counts and untyped metrics reject before execution',()=>{
  const reject=patch=>assert.throws(()=>planStudy(definition,{...grid(),...patch}));
  for(const axis of [
    {id:'step',min:1,max:4,steps:3},{id:'gain',values:[0,3]}, {id:'gain',values:[1,1]},
    {id:'profile',values:['test']},{id:'tracking',values:[0]}, {id:'gain',values:[true]},
    {id:'unknown',min:0,max:1,steps:2}, {id:'gain',values:[0],steps:1}
  ])reject({variables:[axis]});
  reject({count:5});reject({unknown:true});reject({seed:2**32});reject({variables:[]});
  reject({variables:[{id:'step',values:[1]},{id:'step',values:[2]}]});
  reject({objective:{...objective,column:'invalid'}});
  reject({constraints:[{...constraints[0],min:8}]});
  reject({constraints:[{output:'budget',column:'power'}]});
  assert.throws(()=>planStudy(definition,{...monte(),count:Number.MAX_SAFE_INTEGER}),{code:'MEMORY'});
  assert.throws(()=>planStudy(definition,grid(),{maxBytes:32}),{code:'MEMORY'});
  assert.throws(()=>planStudy(definition,{...monte(),count:0}));
  assert.throws(()=>planStudy(definition,grid(),{parameters:{gain:-1}}));
});

test('a study never returns partial or misordered cases, and cancellation closes async input',async()=>{
  const p=planStudy(definition,grid()),items=[...p.cases].map(evaluate);
  await assert.rejects(summarizeStudy(p,items.slice(1)),/order/);
  await assert.rejects(summarizeStudy(p,items.slice(0,4)),/incomplete/);
  await assert.rejects(summarizeStudy(p,[...items,items[0]]),/order/);
  const abort=new AbortController(),cancelled=planStudy(definition,grid(),{signal:abort.signal});
  let closed=false;
  async function* slow(){
    try{yield items[0];abort.abort();yield items[1];}
    finally{closed=true}
  }
  await assert.rejects(summarizeStudy(cancelled,slow(),{signal:abort.signal}),{name:'AbortError'});
  assert(closed);
  assert.throws(()=>[...cancelled.cases],{name:'AbortError'});
});
