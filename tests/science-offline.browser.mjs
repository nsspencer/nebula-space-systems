import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {preview} from '../hosting/preview.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {executablePath} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.SCIENCE_BUNDLE??'.orbital-cache/disconnected';
const plain=process.env.SCIENCE_STATIC;
const app=await preview(0,plain||join(dir,'www'),plain?null:JSON.parse(await readFile(join(dir,'headers.json'))));
let browser;
try{
  browser=await chromium.launch({executablePath,args:['--disable-gpu','--js-flags=--optimize-for-size']});
  const page=await browser.newPage({viewport:{width:940,height:680},serviceWorkers:'block'});
  const outside=[],errors=[];
  let files=0;
  page.on('console',msg=>{if(msg.type()==='error'||msg.text().startsWith('Stage'))console.log(msg.text().slice(0,140))});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request(),url=new URL(req.url());
    if(url.origin!==app.url||!['GET','HEAD'].includes(req.method())){
      outside.push(url.pathname);return r.abort();
    }
    if(url.pathname.startsWith('/science-python/'))files++;
    return r.continue();
  });
  // Keep the bundle's own HTTP headers, import map and styles, without the
  // live globe and feed timers competing with the offline run under test.
  await page.route(app.url+'/',async r=>{
    const response=await r.fetch();
    await r.fulfill({response,body:(await response.text()).replace(/<script type="module" src="[^"]+"><\/script>/,'')});
  });
  const launch=()=>page.goto(app.url+'/',{waitUntil:'domcontentloaded'});
  await launch();
  const initialize=()=>page.evaluate(async()=>{
    const {createAutomationSession}=await import('/automation-session.mjs');
    window.setup=initial=>{
      const session=createAutomationSession({initial,grants:['read','run','write']});
      const call=async(args,name='of_custom')=>{
        const reply=await session.call(name,args);
        if(!reply.ok)throw Error(reply.error.message);
        return reply.data;
      };
      const save=args=>call({...args,revision:session.inspectLocal(false).revision,commit:true});
      const finish=async args=>{
        const {id:job}=await call(args);
        const status=await call({job,timeoutMs:30000},'of_wait');
        if(status.state!=='complete')throw Error(JSON.stringify(status.error??status));
        return {job,data:await call({job},'of_results')};
      };
      return {session,save,finish};
    };
  });
  await initialize();
  const approve=()=>page.locator('.science-consent').getByRole('button',{name:'Allow this run'}).click({timeout:30000});
  const [result]=await Promise.all([page.evaluate(async()=>{
    const {session,save,finish}=setup();
    console.log('Stage prepare');
    const {saveScenario}=await import('/scenarios.mjs');
    const {packProject,unpackProject}=await import('/portable-project.mjs');
    const {fitData,fitExample}=await import('/science-contract.mjs');
    const dataset=fitData();
    dataset.rows.push([5,123],[6,null]);
    dataset.quality=[{},{},{},{},{},{angle:'excluded'},{angle:'missing'}];
    await save({mode:'capture',id:'sample',dataset});
    await save({mode:'define',definition:fitExample()});
    console.log('Stage executing');
    const {job,data}=await finish({mode:'run',id:'trend'});
    await save({mode:'retain',job});
    const snapshot=session.snapshot();session.close();
    console.log('Stage archiving');
    const runId=data.summary.runId;
    async function copy(options){
      const packed=await packProject(snapshot,options);
      console.log('Stage packed',packed.manifest.scope,packed.blob.size);
      return (await unpackProject(packed.blob)).project;
    }
    const shared=await copy({results:[{run:runId,output:'history'}]});
    if(shared.science.definitions.length||shared.science.runs.length||shared.science.datasets.length!==1)throw Error('Results-only leak');
    if((await copy({})).science)throw Error('Orbit-only leak');
    const full=await copy({includePrivate:true});
    console.log('Stage storing');
    const next=await saveScenario(full);
    console.log('Stage complete');
    return {id:next.id,runId,quality:data.quality.slice(-2),checks:data.summary.checks,rows:data.rows};
  }),approve()]);
  assert.equal(result.checks[0].state,'pass');
  assert.equal(result.quality[0].angle,'excluded');
  assert.equal(result.quality[1].angle,'missing');
  assert.equal(result.rows[5][1],null);
  const prior=files;
  assert.ok(prior>0);
  console.log('Reload');
  await launch();await initialize();
  const restored=await page.evaluate(async({id,runId})=>{
    const {openScenario}=await import('/scenarios.mjs');
    const {session,finish}=window.saved=setup(await openScenario(id));
    const {data}=await finish({mode:'open',runId,allowHistorical:true});
    return data.rows;
  },result);
  assert.deepEqual(restored,result.rows);
  assert.equal(await page.locator('.science-consent').count(),0);
  assert.equal(files,prior);
  const [replayed]=await Promise.all([page.evaluate(async runId=>{
    const {session,finish}=window.saved;
    const {data}=await finish({mode:'run',runId});
    session.close();
    return data.rows;
  },result.runId),approve()]);
  assert.deepEqual(replayed,result.rows);
  assert.deepEqual(outside,[]);
  assert.deepEqual(errors,[]);
  console.log('Static science, OFP privacy, IDB reload without execution, explicit replay',JSON.stringify({dir:plain||dir,files,rows:restored.length,rms:result.checks[0].actual}));
}finally{await browser?.close();await app.close()}
