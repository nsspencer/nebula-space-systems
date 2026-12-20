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
  const sat='#st-list [data-key="sat:3000000010"]';
  await l(sat).waitFor({timeout:45000});
  const close=host=>l(host+' .sd-head button').last().click();
  const command=async(term,key='Enter')=>{
    await page.keyboard.press('Control+k');await f('#sd-palette','term').fill(term);
    await f('#sd-palette','term').press(key);
  };
  await command('quantity explorer');
  const e='#sd-explore',guide='#sd-guide',ws='#sd-workspaces',tp='#sd-templates';
  await f(e,'objects').fill('unknown key 545');
  assert.equal(await l(e+' .qe-sidebar').getByRole('button',{name:'Set Y',exact:true}).isDisabled(),true);
  await f(e,'objects').fill('');
  await l(e+' .sd-context-help').click();
  await l(guide+' article h3').getByText('Plot and reuse quantities').waitFor();
  await f(guide,'guideSearch').fill('wheel limits');
  await l(guide+' article h3').getByText('Power, thermal and attitude').waitFor();
  await shot('guide');await close(guide);
  await l(e+' .sd-placement').selectOption('left');
  await menu('Analysis',/Reports & Graphs/);
  const report='#sd-reports';
  await button(report,'Dock');
  const bounds=async tool=>l(tool).boundingBox();
  const separate=async()=>{
    const a=await bounds(e),b=await bounds(report);
    assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,JSON.stringify([a,b]));
  };
  await separate();await shot('both-tools');
  await menu('Window',/^Tile tools/);await separate();
  assert.equal(await l(e+' .sd-placement').inputValue(),'tile');
  await l(e+' .sd-placement').selectOption('left');
  await l(report+' .sd-placement').selectOption('bottom');
  await separate();
  await menu('View',/^Timeline/);
  const timeline=l('#sd-toggle-time');
  const visible=await timeline.getAttribute('aria-pressed');
  await menu('Window',/Workspace layouts/);
  await f(ws,'name').fill('Review team');
  await button(ws,'Save layout');
  const saved=JSON.parse(await download('review.layout.json',()=>button(ws,'Export JSON')));
  assert.equal(saved.name,'Review team');assert.equal(saved.layout.tools.find(t=>t.id==='explore').side,'left');
  assert.equal(saved.layout.timeline,String(visible)==='true');
  await button(ws,'Reset workspace');
  await menu('View',/^Timeline/);
  await menu('Window',/Workspace layouts/);
  await button(ws,'Apply');
  await l(e+'[data-side=left]').waitFor();await separate();
  assert.equal(await timeline.getAttribute('aria-pressed'),visible);
  await close(e);await close(report);
  await menu('File',/Scenario templates/);
  await f(tp,'name').fill('Aurora model');
  await button(tp,'Save full template');
  await l(tp+' .sw-list article').waitFor();await shot('template');
  const file=JSON.parse(await download('template.json',()=>button(tp,'Export full JSON')));
  assert.ok(file.project.targets.length);assert.equal(file.project.name,'Aurora model');
  await button(tp,'Rename…');await f(tp,'entryName').fill('New template');
  await button(tp,'Rename');
  await l(tp+' article strong').getByText('New template').waitFor();
  await button(tp,'Use template…');
  await f(tp,'entryName').fill('New experiment');
  await button(tp,'Create independent copy');
  await l('#st-scenario span').getByText('New experiment').waitFor();
  await command('quantity explorer');await l(e+'[data-side=left]').waitFor();await close(e);
  await menu('File',/New \/ Open/);
  await l('.sw-recent summary').click();
  await button('.sw-recent','New template');
  await l('#st-scenario span').getByText('New template').waitFor();
  await menu('File',/Scenario templates/);
  await button(tp,'Delete…');await button(tp,'Delete template');
  await l(tp+' article').waitFor({state:'detached'});
  await l(tp+' input[type=file]').setInputFiles(join(out,'template.json'));
  await l(tp+' article strong').getByText('Aurora model').waitFor();
  await close(tp);
  await page.setViewportSize({width:390,height:844});
  await menu('Help',/Studio guide/);
  await shot('guide-mobile');
  assert.ok((await bounds(guide)).width<=390);await close(guide);
  await command('3000000010');
  await l('#sd-palette').waitFor({state:'detached'});
  await menu('Window',/Workspace layouts/);
  await button(ws,'Apply');
  await l(ws).waitFor({state:'detached'});
  await page.setViewportSize({width:1620,height:1020});
  await page.goto(server.url+'/?studio=systems',{waitUntil:'domcontentloaded'});
  await l('#sd-vehicle-systems').waitFor({timeout:40000});await shot('orbit-lab');
  console.log('Search, context guide, no matches, placement, tiling, export, layout restore, templates, independence, reimport, mobile and systems example passed.');
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors,await page?.locator('.sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'workspace-error.jpg')});throw error;
}finally{await browser?.close();await server.close();}
