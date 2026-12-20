// Use the actual GUI, including a file handoff between isolated browser
// profiles. Cross-check every measured column, front and input against script.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {unpackProject} from '../public/portable-project.mjs';
import {startTrace} from './release-support.mjs';
const dir=process.env.ORBITAL_TEST_OUTPUT??'output/Experiment';
await mkdir(dir,{recursive:true});
const exe=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,page,trace;
const errors=[],uploads=[];
const loc=q=>page.locator(q);
const button=(q,name)=>loc(q).getByRole('button',{name,exact:true});
const study=async()=>{
  await loc('[data-menu=Analysis]').click();
  await loc('.sd-popup').getByRole('menuitem',{name:/Parameter study/}).click();
};
async function profile(name,query){
  const out=join(dir,name);await mkdir(out,{recursive:true});
  page=await browser.newPage({viewport:{width:1450,height:975},reducedMotion:'reduce',serviceWorkers:'block'});
  trace=await startTrace(page,process.env.ORBITAL_TEST_OUTPUT?out:null);
  page.setDefaultTimeout(45000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))uploads.push(r.method()+' '+r.url());});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  await page.goto(app.url+'/?'+query,{waitUntil:'domcontentloaded'});
}
async function save(btn){
  const [d]=await Promise.all([page.waitForEvent('download'),btn.click()]);
  return readFile(await d.path());
}
try{
  browser=await chromium.launch({executablePath:exe,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  await profile('author','studio=aurora');
  await loc('#st-plot .st-traces canvas').first().waitFor();
  await loc('[data-menu=Utilities]').click();
  await loc('.sd-popup').getByRole('menuitem',{name:/Computation/}).click();
  await loc('#sd-compute [name=workers]').fill('1');
  await loc('#sd-compute [name=studyBatch]').fill('4');
  await loc('#cp-apply').click();
  await button('#sd-compute','Close Computation & benchmarks').click();
  await study();await loc('#lt-sizing').click();
  await loc('#lt-method').selectOption('latin');
  for(const [id,value] of Object.entries({samples:64,step:20,'event-step':10,seed:1977,'levels-0':'0.21..0.55','levels-1':'150..600'})){
    await loc('#lt-'+id).fill(String(value));await loc('#lt-'+id).blur();
  }
  await loc('.lt-cost').waitFor();
  await page.screenshot({path:join(dir,'design.jpg')});
  await loc('#lt-run').click();
  await page.waitForFunction(()=>Number(document.querySelector('#lt-status')?.textContent.match(/Evaluated (\d+)/)?.[1])>=5);
  await button('#lab-trade','Pause').click();
  await loc('#lt-recover').filter({hasText:/Resume/}).waitFor();
  await loc('#lt-close').click();
  await loc('#st-files').click();await loc('#st-inspect input[type=checkbox]').check();await loc('#st-portable').click();
  await loc('#st-portable-dialog input').check();
  await button('#st-portable-dialog','Calculate size').click();
  const bytes=await save(button('#st-portable-dialog','Download .ofp'));
  const saved=await unpackProject(new Blob([bytes]));
  assert.equal(saved.checkpoint.recipe.eventStep,10);
  const recovered=saved.checkpoint.rows.length;
  assert.ok(recovered>=5&&recovered<64);
  await trace();await page.context().close();
  await profile('clean','mode=analysis');
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),loc('#st-open-portable').click()]);
  await chooser.setFiles({name:'resume.ofp',mimeType:'application/octet-stream',buffer:bytes});
  await loc('#st-portable-dialog input').check();
  await button('#st-portable-dialog','Verify & open copy').click();
  await loc('#st-portable-dialog').waitFor({state:'detached'});
  await study();await loc('#lt-recover').click();
  await loc('.lt-table tbody tr').first().waitFor({timeout:120000});
  assert.equal(await loc('.lt-table tbody tr').count(),64);
  assert.equal(await loc('#lt-event-step').inputValue(),'10');
  assert.match(await loc('#lt-promote-diff').innerText(),/2 input changes/);
  const raw=JSON.parse(await save(button('#lab-trade','Save package · includes private data')));
  const outcome=await page.evaluate(async({project,study})=>{
    const {runParameterStudy}=await import('/studio-jobs.mjs');
    const {labTradeProject}=await import('/lab-trade.mjs');
    const lib=await import('/assets/satellite.mjs');
    const batches=[];
    const result=await runParameterStudy(project,study.recipe,{keep:false,onBatch:b=>batches.push(b.length)});
    const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const read=r=>r.rows.map(x=>[x.index,x.parameters,x.m0,x.m1,x.m2,x.feasible,x.front,x.rank]);
    const front=r=>r.rows.filter(x=>x.pareto).map(x=>x.index);
    const winner=result.rows[0],copy=labTradeProject(project,study.recipe,winner.index,lib,winner.parameters);
    const values=study.recipe.dimensions.map(d=>copy.lab.nodes.find(n=>n.id===d.node).params[d.key]);
    return {batches,seed:result.recipe.seed,timing:result.experiment.timing,revision:result.experiment.revision,feasible:result.stats.feasible,
      equal:equal(read(study.result),read(result)),front:front(result),sameFront:equal(front(result),front(study.result)),
      winner:winner.index+1,replayed:equal(values,Object.values(winner.parameters)),parameters:winner.parameters};
  },raw);
  assert.equal(outcome.seed,1977);
  assert.deepEqual(outcome.timing,{sampleSeconds:20,eventSeconds:10,linked:false,boundaryMs:1});
  assert.ok(outcome.equal&&outcome.sameFront&&outcome.replayed&&outcome.front.length);
  assert.equal(outcome.batches.reduce((a,b)=>a+b),64);
  assert.equal(raw.study.result.experiment.revision,outcome.revision);
  await loc('#lt-promote-diff').scrollIntoViewIfNeeded();
  await page.screenshot({path:join(dir,'promotion.jpg')});
  await loc('#lt-open').click();
  await loc('#st-scenario').filter({hasText:'Case '+outcome.winner}).waitFor();
  await loc('#st-return').click();
  await loc('#st-scenario').filter({hasText:/Aurora/}).waitFor();
  await page.goto(app.url+'/?studio=integrated',{waitUntil:'domcontentloaded'});
  await button('#sd-engineering','Compare designs').click();
  const alternative=button('#sd-engineering','Combined redesign');
  await alternative.waitFor({timeout:90000});
  const review=alternative.locator('..').locator('details');
  await review.locator('summary').click();
  await review.getByText(/→/).first().waitFor();
  await page.screenshot({path:join(dir,'engineering-copy.jpg')});
  await review.getByRole('button',{name:'Open as new scenario'}).click();
  await loc('#st-scenario').filter({hasText:/Combined redesign/}).waitFor();
  assert.deepEqual(errors,[]);assert.deepEqual(uploads,[]);
  const summary={...outcome,recovered,executed:64-recovered,cleanProfile:true,engineeringCopy:true,uploads};
  await writeFile(join(dir,'trade.json'),JSON.stringify(summary,null,2));
  console.log(summary);
}catch(e){
  console.error(errors,uploads,(await page?.locator('body').innerText().catch(()=>''))?.slice(-1100));
  await trace?.(e);throw e;
}finally{await trace?.();await browser?.close();await app.close();}
