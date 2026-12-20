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
const out='.orbital-cache/engineering';
await mkdir(out,{recursive:true});
const server=process.env.COVERAGE_HOST?{url:process.env.COVERAGE_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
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
  const l=s=>page.locator(s);
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();

  await page.goto(server.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  for(const [name,reached] of [['two-or-more',29274],['one-or-more',49680]]){
    const [chooser]=await Promise.all([page.waitForEvent('filechooser',{timeout:45000}),l('#st-import').click({timeout:45000})]);
    const file='output/Meridian/'+name+'-refined';
    await chooser.setFiles(file+'.json');
    await l('.coverage-cost').waitFor({timeout:30000});
    await button('.coverage-cost','Run anyway');
    const t=Date.now();
    await l('#st-plot .st-diagnostics summary').filter({hasText:reached+' of 64800'}).waitFor({timeout:180000});
    const time=(Date.now()-t)/1000;
    const csv=page.waitForEvent('download',{timeout:60000});
    await button('#st-plot','CSV');
    const data=await readFile(await (await csv).path(),'utf8');
    const expected=await readFile(file+'.csv','utf8');
    const actual=data.trim().split(/\r?\n/),baseline=expected.trim().split(/\r?\n/);
    assert.equal(actual.length,64801);
    assert.equal(actual[0],baseline[0]);
    let differences=0;
    for(let i=1;i<actual.length;i++){
      if(actual[i]===baseline[i])continue;
      // The final columns are all numeric or blank. Do not split labels
      // containing commas, or interpret an undefined revisit as zero.
      const a=actual[i].split(','),b=baseline[i].split(',');
      assert.deepEqual(a.slice(0,-7),b.slice(0,-7));
      const limits=[.000003,.002,.002,.002,0,0,.002];
      for(const [j,x] of a.slice(-7).entries()){
        const y=b.at(j-7);
        if(x===''||y==='')assert.equal(x,y);
        else assert.ok(Math.abs(+x - +y)<=limits[j],'Report cell '+i+', metric '+j);
      }
      differences++;
    }
    console.log(name,time+' s',differences+' rows differing within millisecond tolerance');
    await (await csv).saveAs('.orbital-cache/meridian/'+name+'-browser.csv');
    await page.reload({waitUntil:'domcontentloaded'});
  }
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors,await page?.locator('#st-status').allInnerTexts());
  await page?.screenshot({path:join(out,'meridian-refined-error.jpg')});throw error;
}finally{await browser?.close();await server.close();}
