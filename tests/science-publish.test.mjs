import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {chunkFor} from '../public/report-chunks.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';

const sample=x=>({mode:'capture',id:'meter',dataset:{version:1,name:'Power',columns:[{id:'power',unit:'W'}],rows:[[x]]}});
const definition=(id,input)=>({version:1,id,name:id,engine:'transform',inputs:[{id:'primary',...input}],
  spec:{version:1,derive:[{id:'twice',unit:'W',refs:{a:'power'},formula:'2*a'}]},outputs:[{id:'values'}]});
const source=definition('source',{dataset:'meter'});
const downstream=definition('downstream',{request:{id:'watts',mode:'at'}});
function setup(t,initial){
  const calls=[];
  const session=createAutomationSession({initial,grants:['read','run','write'],worker:async(data,signal,receive)=>{
    calls.push(data.type);
    if(data.type==='transform')return analyzeTables(data,receive);
    assert.equal(data.type,'run');
    const g=buildGraph(data.project);
    const n=g.items.get(data.request.id);
    assert.equal(n.scienceState,'current');
    n.guardScience(g.objects);
    receive({chunk:chunkFor([[n.params.value]],0)});
    return {table:{name:n.id,columns:[{id:'power',unit:n.params.unit,type:'number'}]},total:1};
  }});
  t.after(()=>session.close());
  const call=async(a,tool='of_custom')=>{
    const reply=await session.call(tool,a);
    assert.ok(reply.ok,JSON.stringify(reply.error));
    return reply.data;
  };
  const edit=a=>call({...a,commit:true,revision:session.inspectLocal(false).revision});
  const define=definition=>edit({mode:'define',definition});
  const run=async(a,code)=>{
    const {id:job}=await call({mode:'run',...a});
    const status=await call({job},'of_wait');
    if(code){assert.equal(status.error?.code,code,JSON.stringify(status));return}
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    return job;
  };
  const retain=async job=>(await edit({mode:'retain',job})).preview;
  const link=async(analysis,id)=>{
    const runId=(await retain(await run({id:analysis}))).runs.at(-1).id;
    const args={mode:'link',id,runId,output:'values',column:'twice',row:0};
    await call(args);
    await edit(args);
    return runId;
  };
  const node=id=>buildGraph(session.snapshot()).items.get(id);
  return {session,calls,call,edit,define,run,retain,link,node};
}
async function chain(t){
  const b=setup(t);
  await b.edit(sample(5));await b.define(source);
  await b.link('source','watts');
  assert.equal(b.node('watts').scienceState,'current',b.node('watts').scienceReason);
  await b.define(downstream);
  await b.link('downstream','totalPower');
  return b;
}
test('live channels refresh a mixed chain atomically, reuse current results and detach without code',async t=>{
  const {session,calls,call,edit,run,retain,node}=await chain(t);
  assert.equal(node('totalPower').params.value,20);
  const count=calls.length;
  const {graph}=await call({mode:'graph',focus:'analysis:source'});
  assert.ok(graph.affected.includes('wb:totalPower'));
  await edit({mode:'style',id:'output/source/values',settings:{color:'#a5a5a5'}});
  await retain(await run({mode:'refresh',id:'totalPower'}));
  assert.equal(calls.length,count);
  await edit(sample(8));
  assert.equal(node('watts').scienceState,'stale');
  assert.throws(()=>node('totalPower').guardScience(new Map()),/stale|refresh/i);
  await run({id:'downstream'},'STALE_LINK');
  assert.equal(calls.length,count);
  const job=await run({mode:'refresh',id:'totalPower'});
  assert.deepEqual(calls.slice(count),['transform','run','transform']);
  assert.equal(node('totalPower').params.value,20);
  assert.deepEqual((await retain(job)).refreshed,['watts','totalPower']);
  assert.equal(node('totalPower').params.value,32);
  assert.equal(node('totalPower').scienceState,'current',node('totalPower').scienceReason);
  const archive=await packProject(session.snapshot(),{includePrivate:true});
  const copy=setup(t,(await unpackProject(archive.blob)).project);
  assert.equal(copy.node('totalPower').scienceState,'current');
  assert.equal(copy.calls.length,0);
  await edit({mode:'detach',id:'watts'});
  assert.equal(node('watts').scienceLink,undefined);
  await edit(sample(20));
  assert.equal(node('watts').params.value,16);
  assert.equal((await call({mode:'graph'})).graph.nodes.find(n=>n.id==='wb:watts').state,'frozen');
});

test('changes to validation alone refresh saved evidence, block transitive failures and preserve old snapshots',async t=>{
  const {session,define,run,retain,calls,node,call}=await chain(t);
  const count=calls.length;
  const checks=[{output:'values',column:'twice',expected:999}];
  await define({...source,checks});
  assert.equal(node('watts').scienceState,'stale');
  await define({...downstream,failurePolicy:'block'});
  await run({mode:'refresh',id:'totalPower'},'UPSTREAM_VALIDATION');
  assert.equal(calls.length,count);
  await define({...downstream,failurePolicy:'warn'});
  const refreshed=await run({mode:'refresh',id:'totalPower'});
  await retain(refreshed);
  assert.equal(calls.length,count);
  assert.deepEqual(node('totalPower').scienceLink.failedDependencies,['source']);
  const result=await call({job:refreshed},'of_results');
  assert.deepEqual(result.summary.table.run.failedDependencies,['source']);
  const cycle=await session.call('of_custom',{mode:'define',definition:definition('source',{request:{id:'totalPower'}})});
  assert.equal(cycle.error?.code,'CYCLE',JSON.stringify(cycle.error));
});
test('a stale refresh cannot overwrite an intervening producer edit even with historical access',async t=>{
  const {session,edit,run,node}=await chain(t);
  await edit(sample(11));
  const job=await run({mode:'refresh',id:'totalPower'});
  await edit(sample(12));
  const reply=await session.call('of_custom',{mode:'retain',job,commit:true,allowHistorical:true,revision:session.inspectLocal(false).revision});
  assert.equal(reply.error?.code,'STALE');
  assert.equal(node('totalPower').params.value,20);
});

test('a live clock keeps exclusions, gaps and interpolation. Redacted archives omit links',async t=>{
  const {session,call,edit,define,run,retain,node}=setup(t);
  const start=session.snapshot().start;
  await edit({mode:'capture',id:'meter',dataset:{version:1,name:'Power',time:'utc',
    columns:[{id:'utc',type:'time',unit:'ms'},{id:'power',unit:'W'}],
    rows:[[start,2],[start+5000,6],[start+10000,4]],quality:[{},{power:'excluded'},{}]}});
  await define(source);
  const runId=(await retain(await run({id:source.id}))).runs[0].id;
  const args={mode:'link',id:'series1',output:'values',column:'power',time:'utc',interpolation:'linear',gapSeconds:9,runId};
  await call(args);
  assert.equal(node('series1'),undefined);
  await edit(args);
  assert.equal(node('series1').scienceState,'current',node('series1').scienceReason);
  assert.match(node('series1').params.csv,/EXCLUDED/);
  assert.equal(node('series1').params.gapSeconds,9);
  assert.equal(node('series1').params.interpolation,'linear');
  const {project}=await unpackProject((await packProject(session.snapshot())).blob);
  assert.equal(project.science,undefined);
  assert.equal(project.lab?.nodes?.some(n=>n.scienceLink)??false,false);
});
