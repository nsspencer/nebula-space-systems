// Open the two saved demonstrations in Studio. Compare recomputed events and a fresh study with the exported results.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out=process.env.SAVE_SABLE?'output/Sable':'.orbital-cache/sable';
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(10000);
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
  const l=s=>page.locator(s),f=(host,name)=>l(host+' [name="'+name+'"]');
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  const menu=async (key,name)=>{
    await l('[data-menu="'+key+'"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const shot=async name=>{await page.mouse.move(8,8);await page.screenshot({path:join(out,name+'.jpg'),quality:94});};
  for(const [mode,durations] of [['sable',[45.954,51.542,41.526]],['sable-selected',[51.791,60.102,45.003]]]){
    await page.goto(server.url+'/?studio='+mode,{waitUntil:'domcontentloaded'});
    await l('#sd-spectrum .rf-foot').filter({hasText:/600 bins.*3 signals/}).waitFor({timeout:60000});
    await l('.sd-lane .sd-event').nth(2).waitFor({timeout:40000});
    const titles=await l('.sd-lane .sd-event').evaluateAll(list=>list.map(n=>n.title));
    console.log(mode,titles);
    assert.equal(titles.length,3);
    for(const [i,t] of titles.entries()){
      const [start,end]=t.split(' · ').at(-1).split(' – ').map(v=>Date.parse(v));
      assert.ok(Math.abs((end-start)/1000-durations[i])<.005);
    }
    await shot('open-'+mode);
    await button('#sd-spectrum','Close Spectrum analyzer');
    console.log(await l('#st-plot [role=tab]').allInnerTexts());
    if(mode==='sable'){
      await l('#st-plot [role=tab]').filter({hasText:'All beacons'}).click();
      await l('#st-plot .sd-chart .sd-legend').first().waitFor();
      await menu('Analysis',/Parameter study/);
      await l('#lt-status').filter({hasText:'Archived values'}).waitFor();
      await l('#lt-run').click();
      await l('#lt-open').waitFor({timeout:60000});
      const [d]=await Promise.all([page.waitForEvent('download'),l('#lt-csv').click()]);
      assert.equal(await readFile(await d.path(),'utf8'),await readFile('output/Sable/designs.csv','utf8'));
      await l('#lt-close').click();
    }else{
      await l('#st-list').getByRole('button',{name:'Survey array',exact:true}).dblclick();
      assert.equal(await f('#sd-antenna','columns').inputValue(),'3');
      assert.equal(await f('#sd-antenna','rows').inputValue(),'4');
    }
  }
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors,await page?.locator('body').innerText().then(s=>s.slice(-650)));
  await page?.screenshot({path:'.orbital-cache/sable-error.jpg',quality:91});
  throw error;
}finally{await browser?.close();await server.close();}
