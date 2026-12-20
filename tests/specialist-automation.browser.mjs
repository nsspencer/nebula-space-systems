import {automationFixture} from './automation-fixture.mjs';
import {commands,start,end,pnt,systems,move,station,formula,report} from './specialist-fixture.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const {client,connect,errors,close}=await automationFixture();
const output=process.env.ORBITAL_TEST_OUTPUT??'output/Study-outputs';
let revision;
const evidence={start,end};
const call=async(name,args={})=>{
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify({name,error:reply.error??reply}).slice(0,560));
  revision=reply.revision;
  return reply.data;
};
const batch=commands=>call('of_commands',{mode:'commit',revision,document:{version:1,commands}});
async function wait(job,expected='complete'){
  const deadline=Date.now()+40000;
  while(Date.now()<deadline){
    const state=await call('of_job',{job});
    if(state.state!=='running'){
      assert.equal(state.state,expected,JSON.stringify(state));return state;
    }
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw Error('Job timeout');
}
async function results(tool,args,count=175){
  const {id}=await call(tool,args);
  await wait(id);
  return {id,...await call('of_results',{job:id,count})};
}
try{
  await connect();await call('of_status');
  await call('of_new',{revision,name:'Clocks in orbit',start,end});
  await batch(commands);
  const catalog=await call('of_catalog',{section:'sources'});
  for(const {source} of [pnt,systems])assert.ok(catalog.rows.some(r=>r.source===source),JSON.stringify(catalog.rows));
  const history=await results('of_analysis',{request:pnt});
  const quantity='history/timingNs';
  const timing=history.rows.find(row=>row.quantity===quantity);
  assert.equal(timing?.unit,'ns',JSON.stringify(history.rows[0]));
  const sampled=await results('of_quantity',{job:history.id,quantity},11);
  const other=history.rows.find(r=>r.quantity!==quantity&&r.quantity.startsWith('history/')).quantity;
  const series=await results('of_quantity',{job:history.id,quantities:[quantity,other]},11);
  assert.deepEqual(series.rows.map(r=>r[quantity]),sampled.rows.map(r=>r.value));
  assert.deepEqual(series.rows.map(r=>r.time),sampled.rows.map(r=>r.time));
  assert.deepEqual(series.summary.keys,['time',quantity,other]);
  assert.equal(sampled.rows.length,11);
  assert.equal(sampled.next,11);
  assert.ok(sampled.rows.some(r=>Number.isFinite(r.value)));
  const bind=(id,behavior,mode='commit')=>call('of_bind',{revision,mode,id,name:id,behavior,request:pnt,quantity});
  const preview=await bind('liveTime','live','preview');
  assert.ok(!preview.committed);
  assert.equal((await call('of_catalog',{section:'bindings'})).rows.length,0);
  await bind('liveTime','live');
  await bind('fixedTime','frozen');
  await batch([formula,report]);
  const before=await results('of_run',{request:{id:report.id}});
  assert.ok(before.rows.every(row=>row[1]===row[2]&&row[3]===0),JSON.stringify(before.rows.slice(0,3)));
  const vehicle=await results('of_analysis',{request:systems});
  const charge=vehicle.rows.find(r=>r.quantity==='state/charge');
  assert.ok(charge);
  await call('of_bind',{revision,mode:'commit',request:systems,quantity:charge.quantity,behavior:'live',id:'battery',name:'Battery'});
  await batch([{...station,id:'point:other'}]);
  assert.equal((await call('of_job',{job:history.id})).current,true);
  await batch([move]);
  assert.equal((await call('of_job',{job:history.id})).current,false);
  assert.equal((await call('of_job',{job:vehicle.id})).current,true);
  const states=(await call('of_catalog',{section:'bindings'})).rows;
  assert.equal(states.find(s=>s.id==='liveTime').state,'stale');
  assert.equal(states.find(s=>s.id==='battery').state,'current');
  const blocked=await wait((await call('of_run',{request:{id:report.id}})).id,'failed');
  assert.match(JSON.stringify(blocked.error),/stale|of_refresh/i);
  const previewRefresh=await call('of_refresh',{revision,mode:'preview'});
  assert.deepEqual(previewRefresh.updated,['liveTime']);
  assert.ok(!previewRefresh.committed);
  const refreshed=await call('of_refresh',{revision,mode:'commit'});
  assert.deepEqual(refreshed.updated,['liveTime']);
  const after=await results('of_run',{request:{id:report.id}});
  assert.deepEqual(after.rows.map(r=>r[2]),before.rows.map(r=>r[2]));
  assert.ok(after.rows.some(row=>Math.abs(row[3])>1e-9));
  assert.deepEqual((await call('of_refresh',{revision,mode:'commit'})).updated,[]);
  const power=await results('of_run',{request:{id:'battery'}});
  assert.ok(power.rows.some(row=>Number.isFinite(Number(row[1]))));
  Object.assign(evidence,{timing,initial:before.rows.slice(0,4),states,after:after.rows.slice(0,4),refreshed:refreshed.updated,charge,
    sampled:sampled.rows,blocked:blocked.error});
  await mkdir(output,{recursive:true});
  await writeFile(output+'/automation.json',JSON.stringify(evidence,null,2));
  assert.deepEqual(errors,[]);
  console.log('Study output automation passed',output);
}finally{await close();}
