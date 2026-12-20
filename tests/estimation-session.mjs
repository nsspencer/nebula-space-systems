import {existsSync} from 'node:fs';
import {readFile,mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';
import assert from 'node:assert/strict';

export async function runSession({name,epoch,end,commands,openEstimation=true,area='Tracking-validation'},body){
  const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
    process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
  const app=await start({port:0,offline:true,host:'127.0.0.1'});
  let browser,page,finishTrace;
  const errors=[];
  const base=process.env.ORBITAL_TEST_OUTPUT??join('output',area);
  await mkdir(base,{recursive:true});
  const folder=process.env.ORBITAL_TEST_OUTPUT??await mkdtemp(join(base,name.replaceAll(' ','-')+'-'));
  console.log(folder);
  try{
    browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
    page=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(18000);
    finishTrace=await startTrace(page,folder);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const r=route.request();
      if(!['GET','HEAD'].includes(r.method())||r.url().includes('/api/studio-study')){
        errors.push(r.method()+' '+new URL(r.url()).pathname);return route.abort();
      }
      return route.continue();
    });
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test site',latitude:36,longitude:-81}}}));
    const loc=s=>page.locator(s);
    const menu=async(group,name)=>{
      await loc('[data-menu="'+group+'"]').click();
      await loc('.sd-popup').getByRole('menuitem',{name}).click();
    };
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await loc('#st-create').waitFor({timeout:60000});
    for(const [k,v] of Object.entries({name,epoch,start:epoch,end}))
      await loc('#st-create [name='+k+']').fill(v);
    await loc('#st-create [type=submit]').click();
    if(commands.length){
      await menu('Utilities',/Script console/);
      await loc('#st-source').fill(JSON.stringify({version:1,commands}));
      await loc('#st-execute').click();
      await loc('[data-key="'+commands[0].id+'"]').first().waitFor();
    }
    if(openEstimation)await menu('Analysis',/Orbit comparison/);
    const w=loc('#sd-estimation'),button=name=>w.getByRole('button',{name,exact:true}),field=k=>w.locator('[name='+k+']');
    const download=async(label,file)=>{
      const [event]=await Promise.all([page.waitForEvent('download'),button(label).click()]);
      const text=(await readFile(await event.path(),'utf8')).replace(/^\uFEFF/,'');
      await writeFile(join(folder,file),text);
      return text;
    };
    const snap=file=>page.screenshot({path:join(folder,file)});
    await body({w,page,button,field,download,snap,folder,menu});
    assert.deepEqual(errors,[]);
    await finishTrace();
  }catch(e){
    console.error('Errors',errors,await page?.locator('#st-log,#sd-estimation,#st-status').allTextContents().catch(()=>[]));
    await finishTrace?.(e);throw e;
  }finally{await browser?.close();await app.close()}
}
