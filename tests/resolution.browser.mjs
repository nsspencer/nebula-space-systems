// Compare a known resolution-sensitive study using the visible browser controls.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';

const node=(id,op,params={},refs={})=>({action:'insert',kind:'component',id,spec:{name:id,op,params,refs}});
const commands=[node('clock','elapsed'),node('shape','constant',{value:1}),
  node('response','expression',{formula:'(1-b)*7 + b*(10-abs(a-30))'},{a:'clock',b:'shape'}),
  node('windows','formula',{formula:'max(10-a,10-abs(a-30))'},{a:'clock'}),
  node('within','threshold',{threshold:8},{value:'windows'}),
  node('gated','restrict',{},{value:'response',source:'within'}),
  {action:'insert',kind:'report',id:'peak',spec:{name:'Peak response',channels:['response'],stepSeconds:20}}];
const recipe={stepSeconds:20,dimensions:[{node:'shape',key:'value',values:[0,1,2]}],
  metrics:[{node:'response',stat:'max',direction:'max',relation:'gte',threshold:0}]};
const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,page,trace;
const errors=[];
const dir=process.env.ORBITAL_TEST_OUTPUT??'output/Experiment-followup/resolution';
await mkdir(dir,{recursive:true});
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1460,height:940},reducedMotion:'reduce',serviceWorkers:'block'});
  trace=await startTrace(page);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37,longitude:-75}}}));
  const loc=s=>page.locator(s);
  const menu=async(group,name)=>{
    await loc('[data-menu="'+group+'"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const button=(selector,name)=>loc(selector).getByRole('button',{name,exact:true});
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await loc('#st-create').waitFor({timeout:60000});
  for(const [key,val] of Object.entries({name:'Resolution check',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-15T00:01'}))
    await loc('#st-create [name='+key+']').fill(val);
  await loc('#st-create [type=submit]').click();
  await menu('Utilities',/Script console/);
  await loc('#st-source').fill(JSON.stringify({version:1,commands,request:{id:'peak',mode:'run'}}));
  await loc('#st-execute').click();
  await button('#st-plot','Check steps…').click();
  assert.equal(await loc('[name=precision-source]').inputValue(),'peak');
  assert.equal(await loc('[name=precision-step]').inputValue(),'20');
  await loc('[name=precision-sampling-axis]').selectOption('sample');
  await button('#sd-precision','Compare').click();
  await loc('#sd-precision table').waitFor();
  assert.match(await loc('#sd-precision').innerText(),/10 s sampling · 20 s event search/);
  await loc('#sd-precision [aria-label^=Close]').click();
  await menu('Analysis',/Parameter study/);
  await loc('#lt-file').setInputFiles({name:'recipe.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(recipe))});
  await page.waitForFunction(()=>document.querySelector('#lt-levels-0')?.value.replaceAll(' ','')==='0,1,2');
  await loc('#lt-run').click();
  await button('#lab-trade','Check rankings…').click();
  assert.equal(await button('#lab-trade','Comparison JSON').count(),0);
  await button('#lab-trade','Compare rankings').click();
  await loc('#lt-results').getByText(/1 case with pass\/fail changes · 2 with rank reversals/).waitFor();
  const [download]=await Promise.all([page.waitForEvent('download'),button('#lab-trade','Comparison JSON').click()]);
  const r=JSON.parse(await readFile(await download.path(),'utf8'));
  assert.equal(r.flips,1);assert.equal(r.reversals,2);
  assert.equal(r.cost.reusedOriginal,true);
  assert.deepEqual(r.cells.map(v=>[v.case,v.base,v.fine]),[[2,0,10],[3,-7,13]]);
  assert.equal(r.settings.sampleSeconds,20);assert.equal(r.refined.sampleSeconds,10);
  await button('#lab-trade','Changed cells…').click();
  await page.getByText(/Resolution sensitivity/).first().waitFor();
  const [table]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
  const csv=await readFile(await table.path(),'utf8');
  const metadata=JSON.parse(csv.split(/\r?\n/)[0].replace(/^\uFEFF?# Nebula Space Systems /,''));
  assert.equal(metadata.run.revision,r.revision);
  assert.equal(metadata.settings.sampleSeconds,20);
  assert.equal(metadata.cost.refined.nominalChecks,28);
  assert.match(csv,/Change,Crossed limits/);
  await loc('#se-close').click();
  const gated={...recipe,metrics:[{...recipe.metrics[0],node:'gated',threshold:-20}]};
  await loc('#lt-file').setInputFiles({name:'gated.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(gated))});
  await loc('.lt-cadence').filter({hasText:/16 event probes at 20 s/}).waitFor();
  assert.equal(await loc('#lt-event-step').inputValue(),'');
  await loc('#lt-run').click();
  await button('#lab-trade','Check rankings…').click();
  await loc('#lab-trade [aria-label="Refine one setting"]').selectOption('event');
  await button('#lab-trade','Compare rankings').click();
  await loc('#lt-results').getByText(/1 case with pass\/fail changes · 2 with rank reversals/).waitFor();
  await page.screenshot({path:join(dir,'gated.jpg')});
  const save=async label=>{
    const [d]=await Promise.all([page.waitForEvent('download'),button('#lab-trade',label).click()]);
    return JSON.parse(await readFile(await d.path(),'utf8'));
  };
  const comparison=await save('Comparison JSON');
  assert.equal(comparison.settings.sampleSeconds,20);
  assert.equal(comparison.settings.eventSeconds,20);
  assert.equal(comparison.refined.eventSeconds,10);
  assert.equal(comparison.cost.refined.eventProbes,28);
  await writeFile(join(dir,'gate-comparison.json'),JSON.stringify(comparison,null,2));
  await button('#lab-trade','Use checked timing').click();
  assert.equal(await loc('#lt-step').inputValue(),'20');
  assert.equal(await loc('#lt-event-step').inputValue(),'10');
  await loc('.lt-cadence').filter({hasText:/28 event probes at 10 s/}).waitFor();
  assert.equal(await button('#lab-trade','Run study').count(),1);
  assert.equal(await loc('#lt-results .lt-table').count(),0);
  const checked=await save('Save recipe');
  assert.equal(checked.eventStep,10);
  assert.equal(checked.stepSeconds,20);
  await writeFile(join(dir,'checked-recipe.json'),JSON.stringify(checked,null,2));
  await page.screenshot({path:join(dir,'checked.jpg')});
  await loc('#lt-run').click();
  await loc('#lt-results h3').filter({hasText:'3 of 3 feasible'}).waitFor();
  const report=await save('Save package · includes private data');
  const {rows}=report.study.result;
  assert.equal(report.study.result.experiment.estimate.eventProbes,28);
  assert.equal(report.study.result.experiment.estimate.nominalSamples,44);
  assert.deepEqual(rows.map(r=>[r.index,r.rank]),[[2,1],[1,2],[0,3]]);
  for(const v of comparison.cells)assert.equal(rows.find(row=>row.index===v.case-1).m0,v.fine);
  await writeFile(join(dir,'checked-result.json'),JSON.stringify(report.study,null,2));
  const [quick]=await Promise.all([page.waitForEvent('download'),loc('#lt-csv').click()]);
  const csvChecked=await readFile(await quick.path(),'utf8');
  assert.match(csvChecked,/Event search s/);
  await writeFile(join(dir,'checked.csv'),csvChecked);
  await loc('#lt-event-step').fill('');
  await loc('.lt-cadence').filter({hasText:/16 event probes at 20 s/}).waitFor();
  assert.equal((await save('Save recipe')).eventStep,undefined);
  assert.deepEqual(errors,[]);
  console.log('Report and ranking checks passed. Independent gate search found one flipped limit and two reordered designs. Saved timing reproduced all three cases.');
}catch(error){
  await trace?.(error);
  console.error(errors,await page?.locator('body').innerText().then(t=>t.slice(-2300)).catch(()=>undefined));
  throw error;
}finally{await trace?.();await browser?.close();await app.close();}
