import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {fitData} from '../public/science-contract.mjs';
guardGraphics(import.meta.url);
const {client,connect,close,errors,page}=await automationFixture({agentOnly:true});
let revision,calls=0,bytes=0,request;
async function call(name,args){
  request=name+' '+(args.mode??'')+(args.commit?' (commit)':'');
  const reply=await client.call(name,args,{signal:AbortSignal.timeout(12000)});
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  calls++;bytes+=Buffer.byteLength(JSON.stringify([name,args,reply]));
  revision=reply.revision;
  return reply.data;
}
const custom=args=>call('of_custom',args);
const commit=args=>custom({...args,revision,commit:true});
const id='telemetry',edits=[
  {mode:'capture',id:'observations',dataset:fitData()},
  {mode:'define',definition:{version:1,id,name:'Angle calibration',engine:'transform',
    inputs:[{id:'primary',dataset:'observations'}],outputs:[{id:'data'}],
    spec:{version:1,derive:[{id:'calibrated',unit:'°',refs:{a:'angle'},formula:'a'}]}}},
  ...[['spec.derive.calibrated.formula','2*a'],['description','Twice the observed angle'],['failurePolicy','block']].map(
    ([path,value])=>({mode:'patch',id,changes:[{path,value,op:'set'}]}))
];
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
try{
  page.setDefaultTimeout(12000);
  // A live project replacement pauses for human confirmation. Time the
  // repeated cases in a separate browser workspace with no operator project.
  await connect(['write','run','export'],'independent');
  await page.locator('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  const samples={individual:[],batch:[]};
  let expected;
  for(const method of ['individual','batch','batch','individual','individual','batch']){
    console.log('Measuring',method,samples[method].length+1);
    await call('of_new',{...example.scenario,name:'Synthetic angles',revision});
    await custom({mode:'list'});
    calls=bytes=0;
    const start=performance.now();
    if(method==='batch'){
      const {plan}=await custom({mode:'plan',id,edits,revision});
      assert.ok(plan.valid,JSON.stringify(plan.issues));
      assert.equal(plan.revision,revision);
      assert.ok(plan.dependencies.includes('dataset:observations'));
      await commit({mode:'batch',edits});
    }else for(const edit of edits){
      await custom({...edit,revision});await commit(edit);
    }
    const ms=Math.round(performance.now()-start);
    samples[method].push({ms,calls,bytes});
    const {definition}=await custom({mode:'inspect',id});
    expected??=definition;
    assert.deepEqual(definition,expected);
    const {id:job}=await custom({mode:'run',id});
    const status=await call('of_wait',{job,timeoutMs:8000});
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    const runId=(await commit({mode:'retain',job})).preview.runs[0].id;
    const {summary}=await custom({mode:'summary',runId,columns:['calibrated']});
    assert.equal(summary.columns[0].mean,28);
    const {comparison}=await custom({mode:'compare',runId,otherId:'observations',columns:['angle']});
    assert.equal(comparison.columns[0].rmse,0);
    assert.equal(comparison.columns[0].paired,5);
  }
  assert.deepEqual(errors,[]);
  for(const [method,results] of Object.entries(samples))console.log(method,JSON.stringify(results),'median ms',median(results.map(r=>r.ms)));
}catch(e){
  console.error('Last request',request,'calls',calls,errors.slice(0,3));throw e;
}finally{await close()}
