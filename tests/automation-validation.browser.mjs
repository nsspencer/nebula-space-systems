// Use an ephemeral browser and the real controller, worker, reference bundle
// and paired client. Advance only the browser clock between completed runs.
import {automationFixture} from './automation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/validation';
const {page,client,connect,disconnect,errors,close}=await automationFixture();
const evidence={clock:'Playwright fastForward between real browser worker runs',rejections:[]};
let launches=0;
page.on('worker',worker=>{if(worker.url().includes('/validation-worker.mjs'))launches++});
async function call(name,args){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify(reply.error??reply.code));
  return reply.data;
}
const control=(mode,args={})=>call('of_controls',{mode,...args});
async function reject(mode,args,code='INVALID_ARGUMENT'){
  const reply=await client.call('of_controls',{mode,...args});
  assert.equal(reply.ok,false,mode);
  assert.equal(reply.error.code,code,JSON.stringify(reply.error));
  evidence.rejections.push([mode,code]);
}
async function waitFor(query,predicate){
  const deadline=Date.now()+30000;
  do{
    const value=await query();
    if(predicate(value))return value;
    assert.ok(Date.now()<deadline,JSON.stringify(value).slice(0,1400));
    await new Promise(r=>setTimeout(r,50));
  }while(true);
}
const status=job=>call('of_job',{job});
const settled=job=>waitFor(()=>status(job),x=>x.state!=='running');
const interval=(job,n)=>waitFor(()=>control('history',{job}),x=>x.completed===n&&Number.isSafeInteger(x.nextUTC));
async function result(job){
  const end=await settled(job);
  assert.equal(end.state,'complete',JSON.stringify(end.error));
  return call('of_results',{job,count:100});
}
const l=s=>page.locator(s),dashboard=l('#sd-validation');
const button=name=>dashboard.getByRole('button',{name,exact:true});
const field=name=>dashboard.locator('[name="'+name+'"]');
async function download(name){
  const [file]=await Promise.all([page.waitForEvent('download'),button(name).click()]);
  return JSON.parse(await readFile(await file.path(),'utf8'));
}
try{
  await connect([]);
  await reject('plan',{options:{selected:['frames']}},'DENIED');
  await disconnect();
  await connect(['run']);
  const before=await call('of_status',{});
  await l('#of-pair [data-open]').click();
  await l('[data-menu="Analysis"]').click();
  await page.getByRole('menuitem',{name:/Validation dashboard/}).click();
  await dashboard.locator('.vd-checks').waitFor();
  for(const key of ['geometry','radio','atmosphere','systems'])await dashboard.locator('[name=suite][value='+key+']').uncheck();
  await l('#vd-run').click();
  await dashboard.locator('.vd-strip').waitFor();
  await l('#vd-stop').waitFor({state:'hidden'});
  const initial=(await download('Run record')).run;
  assert.deepEqual(initial.selected,['frames']);
  assert.equal(initial.status,'pass');
  const metric='frames.position';
  const guiMetric=initial.rows.find(r=>r.id===metric);
  assert.ok(guiMetric.peak>0);
  await dashboard.locator('[data-metric="'+metric+'"]').click();
  await field('limit').fill('0');
  await button('Apply limit').click();
  const zeroStatus=await dashboard.locator('.vd-strip .vd-pill').getAttribute('data-v-state');
  assert.equal(zeroStatus,'fail');
  await l('#vd-options').click();
  await field('runLabel').fill('Frame regression');
  await field('allowancePct').fill('0');
  await field('keep').fill('2');
  await field('auto').selectOption('repeat');
  await field('minutes').fill('5');
  const profile=await download('Export settings');
  assert.equal(profile.auto,'off');
  assert.equal(profile.limits[metric],0);
  await l('#vd-history').click();
  assert.equal(await dashboard.locator('.vd-session').count(),1);

  const supplied={...profile,auto:'repeat'};
  assert.deepEqual(await control('profile',{profile:supplied}),profile);
  await reject('profile',{profile:{...profile,reference:'wrong'}});
  await reject('plan',{options:{auto:'repeat'}});
  await reject('plan',{profile:supplied,runs:2});
  await reject('plan',{options:{minutes:4}});
  await reject('plan',{options:{limits:{'frames.shape':10}}});
  await reject('plan',{options:{limits:{'frames.position':-1}}});
  await reject('plan',{options:{selected:['bogus']}});
  assert.equal(launches,1);

  const baseline=(await control('validation',{options:{selected:['frames']}})).id;
  const original=await result(baseline);
  const first=original.summary.summary;
  assert.equal(first.status,initial.status);
  assert.equal(first.reference,initial.reference);
  assert.deepEqual(first.sources,initial.sources);
  for(const row of original.rows){
    const gui=initial.rows.find(r=>r.id===row.id);
    for(const key of ['count','peak','rms','median','worst','original','unit'])assert.deepEqual(row[key],gui[key],key);
  }
  const changed=await result((await control('record',{job:baseline,runId:first.id,options:{limits:profile.limits}})).id);
  assert.equal(changed.summary.summary.status,zeroStatus);
  assert.equal(changed.summary.summary.recordedStatus,'pass');
  const failed=changed.rows.find(r=>r.id===metric);
  assert.equal(failed.threshold,0);
  assert.equal(failed.original.threshold,guiMetric.original.threshold);
  assert.equal(failed.over,guiMetric.points.filter(p=>p[3]>0).length);
  assert.equal((await control('history',{job:baseline})).rows[0].status,'pass');
  assert.equal(launches,2);
  evidence.comparison={reference:first.reference,metric,unit:guiMetric.unit,peak:guiMetric.peak,checks:first.checks,
    recordedStatus:first.status,originalLimit:guiMetric.original.threshold,override:0,displayedStatus:zeroStatus,
    over:failed.over,identicalSummary:true,rescoredWithoutWorker:true};

  await page.clock.install();
  const options={auto:'repeat'};
  const job=(await control('plan',{profile:supplied,options,runs:3,baseline})).id;
  const one=await interval(job,1);
  const snapshot=await status(job);
  assert.equal(snapshot.progress,1/3);
  assert.equal(snapshot.completed,1);
  assert.equal(snapshot.total,3);
  assert.match(snapshot.stage,/Waiting/);
  const runId=one.rows[0].runId;
  assert.equal(one.rows[0].compared,3);
  assert.equal(one.rows[0].status,'fail');
  const p1=await control('samples',{job,runId,metric,count:12});
  const p2=await control('samples',{job,runId,metric,offset:p1.next});
  assert.equal(p2.next,null);
  const points=[...p1.rows,...p2.rows].map(r=>[r.sample,r.current,r.reference,r.absoluteError]);
  assert.deepEqual(points,guiMetric.points);
  await page.clock.fastForward(240000);
  assert.equal(launches,3);
  await page.clock.fastForward(63000);
  const two=await interval(job,2);
  assert.equal(two.rows[1].samples,false);
  await reject('samples',{job,runId,metric},'NO_SAMPLES');
  const old=await result((await control('record',{job,runId,options:{limits:{}}})).id);
  assert.equal(old.summary.summary.status,'pass');
  assert.equal(old.summary.summary.recordedStatus,'fail');
  await page.clock.fastForward(301000);
  const final=await result(job);
  assert.equal(final.summary.summary.status,'fail');
  assert.equal(final.summary.summary.matched,3);
  assert.ok(final.rows.every(r=>r.delta===0));
  const head=await control('history',{job,count:1});
  assert.equal(head.completed,3);
  assert.equal(head.total,2);
  assert.equal(head.next,1);
  assert.equal(head.nextUTC,null);
  const tail=await control('history',{job,offset:head.next});
  assert.equal(tail.rows[0].runId,two.rows[0].runId);
  assert.equal(tail.next,null);
  await reject('record',{job,runId},'NO_RUN');
  assert.equal(launches,5);
  evidence.plan={profile,completed:head.completed,kept:head.total,compared:final.summary.summary.matched,
    samplesMatched:points.length,progress:snapshot.progress,history:[...head.rows,...tail.rows]};

  const waiting=(await control('plan',{runs:2,profile,options})).id;
  await interval(waiting,1);
  await call('of_job',{job:waiting,action:'cancel'});
  assert.equal((await settled(waiting)).state,'cancelled');
  const retained=await control('history',{job:waiting});
  assert.equal(retained.completed,1);
  assert.equal(retained.nextUTC,null);
  await page.clock.fastForward(301000);
  assert.equal(launches,6);
  const running=(await control('plan',{options:{selected:['envelopes']}})).id;
  await call('of_job',{job:running,action:'cancel'});
  assert.equal((await settled(running)).state,'cancelled');
  const stopped=await control('history',{job:running});
  assert.equal(stopped.rows[0].cancelled,true);
  assert.equal(stopped.rows[0].status,'missing');
  const pending=(await control('plan',{profile,options,runs:2})).id;
  await interval(pending,1);
  const count=launches;
  assert.equal(await dashboard.locator('.vd-session').count(),1);
  await l('#vd-options').click();
  assert.equal(await field('auto').inputValue(),'off');
  assert.equal(await field('runLabel').inputValue(),'');
  assert.deepEqual((await call('of_status',{})).scenario,before.scenario);
  await disconnect();
  await page.clock.fastForward(301000);
  assert.equal(launches,count);
  await connect(['run']);
  await reject('history',{job:pending},'NO_JOB');
  assert.equal((await call('of_status',{})).jobs.length,0);
  assert.deepEqual(errors,[]);
  evidence.isolation={cancelledWhileWaiting:true,cancelledDuringRun:true,revokedTimer:true,
    priorHistoryUnavailable:true,dashboardHistoryUntouched:true,scenarioUnchanged:true,runOnlyGrant:true};
  await mkdir(out,{recursive:true});
  await writeFile(out+'/verified.json',JSON.stringify(evidence,null,2)+'\n');
  console.log('Validation dashboard and paired session matched all 61 checks and 30 position samples. Repeat, retention, rescore, cancellation and revocation passed.');
}finally{
  if(errors.length)console.error(errors);
  await close();
}
