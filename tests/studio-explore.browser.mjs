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
  await page.goto(server.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
  await l('#st-list [data-key="sat:3000000010"]').first().waitFor({timeout:30000});
  const q='#sd-explore',field=n=>f(q,n),choose=(n,v)=>field(n).selectOption(v),act=t=>button(q,t);
  const open=async()=>{await menu('Analysis',/Quantity explorer/);await field('object').waitFor();};
  const qty=async(id,key,axis='Y')=>{
    await choose('object',id);await choose('field',key);await act('Set '+axis);
  };
  const chart=()=>l(q+' .qe-preview svg').waitFor();
  await open();await qty('panel-watts','component:panel-watts');
  await choose('kind','histogram');await field('bins').fill('14');
  await field('name').fill('Generation histogram');await act('Run');await chart();
  assert.equal(await l(q+' svg g rect').count(),14);
  await shot('distribution');
  await act('Export…');
  await l('#studio-export [name=format]').selectOption('json');
  const {metadata,rows:data}=JSON.parse(await download('hist.json',()=>l('#se-download').click()));
  assert.ok(metadata.run.revision);assert.equal(metadata.run.state,'current');
  assert.equal(data.length,14);assert.ok(data.reduce((s,r)=>s+r.Samples,0)>20);
  await l('#se-close').click();
  await act('Save view');
  await field('saved').locator('option').filter({hasText:'Generation histogram'}).waitFor({state:'attached'});
  await chart();await qty('elevation','component:elevation','X');await act('Run');await chart();await shot('scatter');
  assert.ok(await l(q+' svg circle').count()>20);
  await act('Properties');await shot('schema');await act('Connections');await shot('lineage');
  await act('Analyze');await choose('kind','line');await act('Run');await chart();
  await page.setViewportSize({width:390,height:844});
  await shot('explorer-phone');
  assert.ok(await l(q).evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await page.setViewportSize({width:1620,height:1020});
  await qty('panel-watts','component:panel-watts');
  await act('Use quantity');await choose('destination','trade');await shot('explorer-trade');
  await l('#qe-apply').click();await l('#lt-run').waitFor();
  assert.ok(await l('#lt-run').isEnabled());
  await l('#lt-run').click();await l('#lt-open').waitFor({timeout:60000});await l('#lt-close').click();
  await open();await qty('elevation','component:elevation');await field('name').fill('Elevated passes');
  await act('Use quantity');await choose('destination','threshold');await field('limit').fill('10');await act('Create & pin event');
  await l('.sd-lane').filter({hasText:'Elevated passes'}).first().waitFor();
  await open();await qty('panel-watts','input:areaM2');await act('Run');await chart();
  await act('Use quantity');await choose('destination','graphics');await choose('effect','size');
  await fill(q,{minValue:0,maxValue:3});await act('Apply to viewer');await l(q).waitFor({state:'detached'});
  await open();await qty('elevation','component:elevation');await act('Use quantity');await choose('destination','map');
  await act('Create spatial map');await l('#st-plot .st-grid-body .st-map').first().waitFor({timeout:30000});
  console.log('Saved distribution, export, scatter, inputs, links, study, interval, marker and map passed.');
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors,await page?.locator('.sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'explore-error.jpg')});throw error;
}finally{await browser?.close();await server.close();}
