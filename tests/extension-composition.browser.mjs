import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {runSession} from './estimation-session.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/extensions';
await mkdir(folder,{recursive:true});
const {client,connect,disconnect,errors,close}=await automationFixture();
let revision,compiled,example,study,output,results;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,700));
  revision=response.revision;
  return response.data;
};
async function until(job){
  const end=Date.now()+30000;
  while(Date.now()<end){
    const status=await call('of_job',{job});
    if(status.state!=='running'){
      assert.equal(status.state,'complete',JSON.stringify(status.error));
      return call('of_results',{job});
    }
    await new Promise(done=>setTimeout(done,50));
  }
  throw Error('Timed out waiting for '+job);
}
try{
  await connect([]);
  const discovery=await call('of_catalog',{section:'extension'});
  const [contract]=discovery.rows;
  assert.equal(contract.version,2);
  example=contract.example;study=contract.studyExample;
  assert.equal((await client.call('of_extension',{package:example})).error.code,'DENIED');
  await disconnect();await connect();
  await call('of_status');
  await call('of_new',{revision,name:'Power reserve',start:example.from,end:example.until,epoch:example.from});
  const base=revision;
  const bad=structuredClone(example);bad.instances[0].model='missing';
  const missing=await client.call('of_extension',{package:bad});
  assert.ok(!missing.ok);assert.match(missing.error.message,/Unknown model/);
  const remote=await client.call('of_extension',{package:{...example,url:'https://example.invalid/model'}});
  assert.ok(!remote.ok);assert.match(remote.error.message,/Unknown field/);
  compiled=await call('of_extension',{package:example,previewTime:example.from+300000});
  assert.equal(revision,base);
  assert.deepEqual(compiled.objectives,study.metrics);
  assert.equal(compiled.preview.find(r=>r.id==='reserve').value,-30);
  assert.equal((await call('of_status')).scenario.calculations,0);
  await call('of_commands',{revision,mode:'preview',document:compiled.document});
  assert.equal(revision,base);
  await call('of_commands',{revision,mode:'commit',document:compiled.document});
  output=await until((await call('of_run',{request:{id:compiled.reports[0]}})).id);
  assert.equal(output.total,61);
  results=await until((await call('of_study',{mode:'start',recipe:{...study,metrics:compiled.objectives}})).id);
  const rows=results.rows.sort((a,b)=>a.index-b.index);
  assert.deepEqual(rows.map(r=>r.m0),[-54,-30,18]);
  assert.deepEqual(rows.map(r=>r.feasible),[false,false,true]);
  assert.deepEqual(errors,[]);
  await writeFile(join(folder,'paired.json'),JSON.stringify({packageSha256:compiled.packageSha256,
    sha256:compiled.sha256,reportRows:output.total,rows,errors},null,2));
}finally{await close()}

const iso=t=>new Date(t).toISOString().slice(0,16);
const plan={name:'Power reserve',epoch:iso(example.from),end:iso(example.until),commands:[],openEstimation:false,area:'Automation/extensions'};
await runSession(plan,async({page,menu,snap})=>{
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=name=>page.locator('[name="'+name+'"]');
  await menu('Utilities',/Script console/);
  await page.getByText('Generate commands & register providers',{exact:true}).click();
  await page.getByText('Write a package or try an example',{exact:true}).click();
  await button('Load power model example').click();
  assert.deepEqual(JSON.parse(await field('extensionSource').inputValue()),example);
  await button('Check package').click();
  await page.getByText(/reserve · scalar · -30 W/).waitFor();
  await field('extensionLevels').fill('90, 120, 180');
  await snap('model-preview.jpg');
  await button('Install and review study').click();
  await page.locator('#lt-run').waitFor();
  assert.match(await page.locator('#lt-status').innerText(),/3 cases/);
  await page.locator('#lt-run').click();
  await page.locator('#lt-results tbody tr').first().waitFor();
  const summaries=await page.locator('.lt-table tbody tr').allInnerTexts();
  assert.equal(summaries.length,3);
  for(const row of results.rows){
    const text=summaries.find(s=>s.includes(String(row.parameters.p0)));
    assert.ok(text&&text.replaceAll('−','-').includes(String(row.m0)),JSON.stringify(summaries));
  }
  await snap('model-results.jpg');
  await writeFile(join(folder,'gui.json'),JSON.stringify({summaries,comparison:'Watt minima match by array setting'},null,2));
  console.log('V2 GUI and MCP extension workflows agree',summaries);
});
