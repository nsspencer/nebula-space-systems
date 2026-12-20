import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {epoch,scenario,setup,settings} from './rf-automation-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/rf-study-outputs';
const {client,page,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,args,error:response.error??response}).slice(0,1200));
  revision=response.revision;
  return response.data;
};
const edits=commands=>call('of_commands',{revision,mode:'commit',document:{version:1,commands}});
const configure=async(domain,settings)=>edits((await call('of_rf',{mode:'configure',domain,settings})).document.commands);
async function run(tool,args,count=500,expected='complete'){
  const {id:job}=await call(tool,args),end=Date.now()+35000;
  while(Date.now()<end){
    const result=await call('of_job',{job});
    if(result.state!=='running'){
      assert.equal(result.state,expected,JSON.stringify({tool,args,error:result.error}));
      return expected==='complete'?{...await call('of_results',{job,count}),job}:result;
    }
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  throw Error('Job timed out');
}
const bind=(request,quantity,id,behavior='live')=>call('of_bind',{revision,mode:'commit',request,quantity,id,behavior,name:id});
const spectrum={id:'rf-spectrum',source:'@spectrum',at:epoch},late={...spectrum,at:epoch+60000};
const operation={id:'rf-operations',source:'@rfOperations'},trade={id:'rf-study',source:'@rfStudy'};
const campaign={id:'rf-campaign',source:'@rfOperations'};
const q=(res,name)=>res.rows.find(row=>row.quantity===name);
try{
  await connect();
  await call('of_status');await call('of_new',{revision,...scenario});await edits(setup);
  const {paths}=await call('of_rf',{mode:'inspect'});
  for(const [domain,params] of Object.entries(settings(paths)))await configure(domain,params);
  const sources=(await call('of_catalog',{section:'sources'})).rows;
  for(const {id,source} of [spectrum,operation,trade,campaign])assert.ok(sources.some(row=>row.id===id&&row.source===source));
  const first=await run('of_analysis',{request:spectrum}),last=await run('of_analysis',{request:late});
  assert.equal(q(first,'frame/integratedDbm').start,epoch);
  assert.equal(q(last,'frame/integratedDbm').start,epoch+20000);
  const waterfall=await run('of_rf',{mode:'run',domain:'spectrum',time:epoch});
  const native=await run('of_rf',{mode:'table',job:waterfall.job,table:'waterfall'});
  const bin='bin/2200.0625MHz-0.125MHz';
  assert.equal(q(first,bin).unit,'dBm');
  const pageOne=await run('of_quantity',{job:first.job,quantity:bin},9);
  assert.equal(pageOne.next,9);
  const samples=[...pageOne.rows,...(await call('of_results',{job:pageOne.job,offset:9,count:11})).rows];
  assert.deepEqual(samples,native.rows.map(row=>({time:row.time,value:row.bin_32})));
  await bind(spectrum,'frame/integratedDbm','startPower');
  await bind(spectrum,'frame/integratedDbm','fixedPower','frozen');
  await bind(late,'frame/integratedDbm','endPower');
  await bind(spectrum,'frame/integratedW','watts');
  const ops=await run('of_analysis',{request:operation});
  const nominal=await run('of_rf',{mode:'run',domain:'operations'});
  const path=paths[0].id,lock='receiver/'+path+'/locked',obs='observations/'+path+'/frequency';
  assert.equal(q(ops,'allocation/'+path+'/allocatedS').value,nominal.rows[0].allocatedS);
  assert.equal(q(ops,lock).interpolation,'hold');
  assert.equal(q(ops,obs).interpolation,'exact');
  assert.equal(q(ops,obs).unit,'Hz');
  await bind(operation,lock,'receiverLock');
  await bind(operation,obs,'measuredHz');
  const study=await run('of_analysis',{request:trade});
  const draws=await run('of_rf',{mode:'run',domain:'study'});
  const metric='level/txPowerW/10/successPct';
  assert.equal(q(study,metric).value,draws.rows.find(row=>row.value===10).successPct);
  await bind(trade,metric,'trialPct');
  const paired=await run('of_analysis',{request:campaign});
  const cases=await run('of_rf',{mode:'run',domain:'campaign',table:'cases'});
  const level='level/lossDb/33/';
  const point=cases.rows.find(row=>row.value===33);
  for(const field of ['jointPct','low95Pct','high95Pct','winPct','p05','median','p95']){
    assert.equal(q(paired,level+field).value,point[field]);
  }
  await bind(campaign,level+'jointPct','jointPct');
  const comparison={action:'insert',kind:'component',id:'delta',spec:{name:'Power residual',
    op:'expression',refs:{a:'startPower',b:'fixedPower'},params:{formula:'a-b',unitPolicy:'manual',unit:'dB'}}};
  const converted={action:'insert',kind:'component',id:'milliwatts',spec:{name:'Linear power',
    op:'formula',refs:{a:'watts'},params:{formula:'a',unitPolicy:'checked',unit:'mW'}}};
  const report={action:'insert',kind:'report',id:'comparison',spec:{name:'Receiver comparison',stepSeconds:5,
    channels:['startPower','fixedPower','endPower','delta','receiverLock','measuredHz','trialPct','milliwatts','jointPct']}};
  await edits([comparison,converted,report]);
  const rows=async()=>(await run('of_run',{request:{id:report.id}})).rows;
  const before=await rows();
  assert.equal(before[0][1],null);
  assert.equal(before[0][9],point.jointPct);
  assert.ok(Math.abs(10*Math.log10(before[1][8])-before[1][1])<1e-8,JSON.stringify(before.slice(0,2)));
  assert.equal(before[1][4],0);
  assert.equal(before[1][3],null);
  assert.equal(before.at(-1)[1],null);
  assert.ok(before.some(row=>Number.isFinite(row[6])));
  assert.ok(before.some(row=>row[5]===1));
  await configure('spectrum',{scale:'manual',top:-20});
  assert.ok((await call('of_catalog',{section:'bindings'})).rows.every(b=>b.state==='current'));
  await configure('spectrum',{sources:[]});
  const stale=(await call('of_catalog',{section:'bindings'})).rows.filter(b=>b.state==='stale').map(b=>b.id).sort();
  assert.deepEqual(stale,['endPower','startPower','watts']);
  const blocked=await run('of_run',{request:{id:report.id}},20,'failed');
  assert.match(JSON.stringify(blocked.error),/stale|refresh/i);
  const refreshed=await call('of_refresh',{revision,mode:'commit'});
  assert.deepEqual(refreshed.updated.sort(),stale);
  const after=await rows();
  assert.deepEqual(after.map(row=>row[2]),before.map(row=>row[2]));
  assert.equal(after[1][3],null);assert.equal(after.at(-1)[1],null);
  assert.ok(after.some(row=>Math.abs(row[4])>1e-8));
  const saved=await call('of_export',{kind:'project',private:true});
  await call('of_import',{revision,text:saved.text});
  assert.deepEqual(await rows(),after);

  // Pairing only creates the isolated mission. Now operate the actual Studio copy.
  if(!await page.locator('#of-pair').isVisible())await page.locator('#of-connected').click();
  await page.locator('#of-pair [data-open]').click();
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/^Study outputs/}).click();
  const panel=page.locator('#sd-specialist'),btn=name=>panel.getByRole('button',{name,exact:true});
  const input=name=>panel.locator('[name="'+name+'"]');
  async function status(pattern){
    const note=panel.locator('.sd-notice');
    await note.filter({hasText:pattern}).or(panel.locator('.sd-notice.error')).waitFor();
    assert.match(await note.innerText(),pattern);
  }
  for(const [req,quantity,id,behavior] of [[spectrum,bin,'frozenBin','frozen'],[operation,lock,'liveLock','live']]){
    await input('studySource').selectOption(req.id+'/'+req.source);
    if(req.at!=null)await input('studyAt').fill(new Date(req.at).toISOString().slice(0,-1));
    await btn('Run study').click();await status(/available outputs/);
    await input('studyQuantity').selectOption(quantity);
    await input('studyBehavior').selectOption(behavior);
    await input('studyId').fill(id);
    await btn('Bind output').click();await status(/Bound /);
  }
  assert.equal(await panel.locator('[data-binding=liveLock] [data-state]').innerText(),'current');
  assert.deepEqual(errors,[]);
  const evidence={spectrum:first.total,operations:ops.total,trade:study.total,campaign:paired.total,jointPct:point.jointPct,alignedBins:samples.length,
    lockSeconds:nominal.rows[0].allocatedS,tradeSuccessPct:q(study,metric).value,stale,refreshed:refreshed.updated,
    rows:before.length,initialDbm:before[1][1],changedDbm:after[1][1],preservedDbm:after[1][2],
    gui:['Frozen frequency bin at selected UTC','Live receiver lock'],roundtrip:true,errors};
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'rf-study-results.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('Verified RF study bindings',JSON.stringify(evidence));
}finally{if(errors.length)console.error(errors);await close();}
