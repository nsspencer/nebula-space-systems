import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
// PowerShell opt-in: $env:NEBULA_SCIENCE_LIVE='yes'
// node tests/science-studio.browser.mjs
const liveScience=process.env.NEBULA_SCIENCE_LIVE==='yes';
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true,liveScience});
let revision;
const downloads=[];
const call=async(tool,args={})=>{
  const r=await client.call(tool,args);
  assert.ok(r.ok,tool+' '+JSON.stringify(r.error));revision=r.revision;return r.data;
};
const num=[-84.35449309019546,-53.68013632543187,14.45685332932113];
const custom=args=>call('of_custom',args);
const q=s=>page.locator(s);
const editor=q('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const consent=q('.science-consent');
const approve=()=>consent.getByRole('button',{name:'Allow this run'}).click();
const result=editor.locator('.sci-run');
const waitRun=async()=>{await result.locator('table td').first().waitFor({timeout:30000})};
page.on('request',r=>{
  const url=new URL(r.url());
  if(url.pathname.startsWith('/science-python/'))downloads.push(url.pathname);
});
page.on('pageerror',e=>console.error(e.message));
try{
  await page.setViewportSize({width:1220,height:800});
  await connect(['write','run','export'],'live');
  await q('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Science · tracking',revision});
  await call('of_commands',{mode:'commit',revision,document:example.document});
  console.log('Paired live, synthetic look angles');
  const definition={version:1,id:'quantiles',name:'Elevation percentiles',engine:'python',packages:['numpy'],
    inputs:[{id:'angles',request:{id:'angles',stepSeconds:10},columns:['el']}],
    source:'import numpy as np\ndef analyze(inputs, parameters):\n    return {"percentiles": np.percentile(column(inputs["angles"], "el"), [5,50,95])}',
    outputs:[{id:'percentiles',kind:'vector',columns:[{id:'elevation',unit:'°'}]}],
    checks:num.map((expected,row)=>({column:'elevation',row,expected,atol:1e-10,output:'percentiles'}))};
  await custom({mode:'define',definition,revision,commit:true});
  const tree=q('[data-science=quantiles]');
  await tree.waitFor();
  const run=async()=> (await custom({mode:'run',id:definition.id})).id;
  const denied=await run();
  await consent.getByRole('button',{name:'Decline'}).click({timeout:liveScience?30000:8000}).catch(async e=>{console.log(await call('of_job',{job:denied}));throw e});
  assert.equal((await call('of_wait',{job:denied})).error.code,'DENIED');
  assert.equal(downloads.length,0);
  const job=await run();
  if(liveScience){
    assert.equal(await consent.locator('pre').first().textContent(),definition.source);
    assert.match(await consent.innerText(),/numpy/);
    assert.equal(downloads.length,0,'Python requested before operator approval');
  }
  await approve();
  const status=await call('of_wait',{job,timeoutMs:liveScience?65000:30000});
  assert.equal(status.state,'complete',JSON.stringify(status.error));
  const out=await call('of_results',{job});
  assert.deepEqual(out.summary.checks.map(c=>c.passed),[true,true,true]);
  const actual=out.rows.map(row=>row[0]);
  assert.equal(actual.length,3);
  assert.ok(actual.every(Number.isFinite));
  const maxError=Math.max(...actual.map((v,i)=>Math.abs(v-num[i])));
  assert.ok(maxError<=1e-10);
  const retained=await custom({mode:'retain',job,revision,commit:true});
  console.log('Notebook',JSON.stringify({actual,maxError}));
  const before=downloads.length;
  if(liveScience){
    const {sciencePack}=await import('../public/science-python-lock.mjs');
    for(const file of ['pyodide.asm.wasm',sciencePack.packages.numpy.file]){
      assert.ok(downloads.includes('/science-python/'+sciencePack.files[file].name),'Missing pinned asset '+file);
    }
    const runId=out.summary.runId;
    assert.ok(runId);
    assert.equal(retained.preview.runs[0].id,runId);
    const reopened=await custom({mode:'open',runId});
    assert.equal((await call('of_wait',{job:reopened.id})).state,'complete');
    const saved=await call('of_results',{job:reopened.id});
    assert.equal(saved.summary.runId,runId);
    assert.deepEqual(saved.rows,out.rows);
    assert.equal(await consent.count(),0);
    assert.equal(downloads.length,before);
  }
  await disconnect();
  if(liveScience)assert.equal((await client.call('of_status')).code,'PAIR_REQUIRED');
  if(await q('#of-pair').isVisible())await q('#of-pair [data-hide]').click();
  await tree.click();
  await click('Results');await waitRun();
  assert.equal(downloads.length,before);
  if(liveScience){
    // The GUI displays ten significant figures. MCP returned full precision.
    assert.deepEqual((await result.locator('table td').allTextContents()).map(Number),actual.map(x=>+x.toPrecision(10)));
    assert.match(await result.innerText(),/3 of 3 checks passed/);
    assert.equal(await consent.count(),0);
  }else await localChecks(definition,tree);
  assert.deepEqual(errors,[]);
  if(liveScience)console.log('Live consent, pinned runtime, retain, MCP reopen, revocation and disconnected Studio preview passed');
} catch(e){
  console.error('Studio:',(await q('#st-status').textContent().catch(()=>'')),(await editor.allTextContents()).join('').slice(-500),errors.slice(0,4));
  if(!liveScience)await page.screenshot({path:'.orbital-cache/science-failure.jpg',quality:80});
  throw e;
} finally{await close()}

async function localChecks(definition,tree){
  await click('Definition');await click('Fit example');
  await editor.locator('.sci-source').filter({hasText:'Sample observations'}).waitFor();
  await click('Save & run');await approve();
  await waitRun();
  const rows=await result.locator('table tr').allTextContents();
  assert.equal(rows.length,6);
  const fit=await result.locator('table td:nth-child(3)').allTextContents();
  assert.deepEqual(fit.map(Number),[10,12,14,16,18]);
  assert.match(await result.innerText(),/1 of 1 checks passed/);
  console.log('Fit and manual review passed after disconnect');
  await page.screenshot({path:'.orbital-cache/science-review.jpg',quality:85});
  await click('Definition');
  const draftId=editor.locator('input[name="ID"]'),originalId=await draftId.inputValue();
  assert.notEqual(originalId,definition.id);
  await draftId.fill(definition.id);
  await click('Results');await waitRun();await click('Definition');
  assert.equal(await draftId.inputValue(),definition.id);
  await click('Save');
  await editor.locator('.sd-notice').filter({hasText:'That ID is already in use.'}).waitFor({timeout:3000});
  assert.equal(await editor.locator('.sci-bar select[name="Analysis"]').inputValue(),originalId);
  assert.equal(await tree.textContent(),definition.name);
  await draftId.fill(originalId);
  console.log('Duplicate analysis ID refused after changing tabs');
  await editor.getByLabel('Polynomial order').fill('2');
  await click('Save & run');await approve();await waitRun();
  await click('Compare runs');
  await q('.ai-result').nth(1).waitFor();
  assert.equal(await q('.ai-result').count(),2);
  console.log('Compare retained results');
}
