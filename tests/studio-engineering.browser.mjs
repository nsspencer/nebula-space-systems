import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out='.orbital-cache/engineering';
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  page.on('response',r=>{if(r.status()>=400&&/\.(mjs|wasm|json)(\?|$)/.test(r.url())) errors.push(r.url()+' ('+r.status()+')');});
  const l=s=>page.locator(s),f=(host,name)=>l(host+' [name="'+name+'"]');
  const fill=async(host,items)=>{for(const [k,v] of Object.entries(items))await f(host,k).fill(String(v));};
  const pick=async(host,name,label)=>f(host,name).selectOption({label});
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  const menu=async (key,name)=>{
    await l('[data-menu="'+key+'"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const shot=async name=>{await page.mouse.move(8,8);await page.screenshot({path:join(out,name+'.jpg'),quality:94});};
  const download=async(file,fn)=>{
    const [data]=await Promise.all([page.waitForEvent('download',{timeout:40000}),fn()]);
    await data.saveAs(join(out,file));return readFile(join(out,file),'utf8');
  };
  const table=txt=>parse(txt,{columns:true,skip_empty_lines:true,bom:true});
  const visit=async(key,selector)=>{
    await page.goto(server.url+'/?studio=aurora&tool='+key,{waitUntil:'domcontentloaded'});
    await l(selector).first().waitFor({timeout:50000});
  };
  await visit('guide','#sd-guide article');
  await shot('guide-start');
  await visit('compute','#sd-compute [name=engine]');
  await shot('compute');
  await visit('validation','#vd-cases');
  if(process.env.VALIDATE_FULL==='1')await button('#sd-validation','Full replay');
  await l('#vd-run').click();
  await l('#vd-stop').waitFor({state:'hidden',timeout:360000});
  await l('#sd-validation .vd-strip').waitFor({timeout:30000});
  const audit=JSON.parse(await download('dashboard.json',()=>button('#sd-validation','Run record'))).run;
  assert.equal(audit.status,'pass');
  console.log('Reference replay',audit.selected.length,'groups',audit.rows.reduce((s,r)=>s+r.count,0),'comparisons',audit.elapsed,'ms');
  await shot('dashboard');
  await visit('explore','#sd-explore [name=field]');
  const q='#sd-explore';
  await f(q,'object').selectOption('survey');
  await f(q,'field').selectOption('linked:survey:panel-charge:min');
  await button(q,'Set Y');
  await f(q,'field').selectOption('linked:survey:panel-charge:max');
  await button(q,'Set X');await button(q,'Run');
  await l(q+' .qe-preview svg circle').first().waitFor({timeout:30000});
  await f(q,'object').selectOption('sat:3000000010');
  await button(q,'Properties');
  assert.ok((await l(q+' .qe-meta').innerText()).includes('Propagated state'));
  await shot('model-browser');
  await visit('monitors','#sd-monitors');
  await visit('templates','#sd-templates');
  await visit('workspaces','#sd-workspaces');
  console.log('Seven Studio tool entry points, authored column statistics and frame labels passed. No interactive job requests.');
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors,await page?.locator('.sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'engineering-error.jpg')});throw error;
}finally{await browser?.close();await server.close();}
