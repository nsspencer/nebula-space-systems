import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {createScenario,exportScenario} from '../public/scenarios.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';
import {start} from '../server.mjs';
const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
 '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(f=>f&&existsSync(f));
const dir=process.env.ORBITAL_TEST_OUTPUT??'output/Portable';
await mkdir(dir,{recursive:true});
const app=await start({port:0,offline:true,host:'127.0.0.1'});
import {startTrace} from './release-support.mjs';
let browser,page,trace;
const errors=[];
async function clean(){
  await trace?.();
  page=await browser.newPage({viewport:{width:1366,height:800},reducedMotion:'reduce',serviceWorkers:'block'});
  trace=await startTrace(page);
  page.setDefaultTimeout(45000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await page.locator('#st-create').waitFor();
}
const l=s=>page.locator(s);
async function choose(selector,file){
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),l(selector).click()]);
  await picker.setFiles(file);
}
async function download(scope){
  await l('#st-portable').click();
  const button=l('#st-portable-dialog').getByRole('button',{name:'Download .ofp'});
  await button.waitFor();
  await page.screenshot({path:join(dir,scope+'.jpg')});
  const [download]=await Promise.all([page.waitForEvent('download'),button.click()]);
  return download.path();
}
try{
  const payload=randomBytes(26*1024*1024).toString('base64');
  const source=createScenario({name:'Swath archive',targets:[{label:'Private station',latitude:10.124,longitude:-9.06,heightKm:0}],
    reports:[{id:'test',image:payload}]});
  const hash=createHash('sha256').update(payload).digest('hex');
  browser=await chromium.launch({executablePath});
  await clean();
  await choose('#st-import',{name:'swath.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(source,{includePrivate:true}))});
  await l('#st-files').click();
  const pub=await unpackProject(new Blob([await readFile(await download('public'))]));
  assert.equal(pub.project.targets.length,0);assert.equal(pub.project.reports,undefined);
  await l('#st-inspect input[type=checkbox]').check();
  const path=await download('full');
  const bytes=await readFile(path);
  assert.ok(bytes.length>32*1024*1024);
  await clean();
  await choose('#st-open-portable',{name:'bad.ofp',mimeType:'application/octet-stream',buffer:bytes.subarray(0,-1)});
  await l('#st-portable-dialog .error').waitFor();
  assert.match(await l('#st-portable-dialog').innerText(),/Missing/);
  await l('#st-portable-dialog button').first().click();
  bytes[bytes.length-1]^=1;
  await choose('#st-open-portable',{name:'altered.ofp',mimeType:'application/octet-stream',buffer:bytes});
  await l('#st-portable-dialog .primary').click();
  await l('#st-portable-dialog .error').waitFor();
  assert.match(await l('#st-portable-dialog').innerText(),/Changed binary/);
  assert.equal(await l('#st-portable-dialog .primary').isEnabled(),false);
  await l('#st-portable-dialog button').first().click();
  await choose('#st-open-portable',path);
  await l('#st-portable-dialog .primary:enabled').waitFor();
  await page.screenshot({path:join(dir,'verify.jpg')});
  await l('#st-portable-dialog .primary').click();
  await l('#st-portable-dialog').waitFor({state:'detached'});
  await l('#st-save').click();
  await l('#st-status').filter({hasText:'Saved Swath archive'}).waitFor();
  const result=await page.evaluate(async()=>{
    const {listScenarios,openScenario,saveScenario,createScenario}=await import('/scenarios.mjs');
    const items=await listScenarios();
    const project=await openScenario(items[0].id);
    const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(project.reports[0].image));
    const hash=Array.from(new Uint8Array(data),n=>n.toString(16).padStart(2,'0')).join('');
    const good=await saveScenario(createScenario({name:'Last good'})),failures=[];
    for(const mode of ['quota','interrupt']){
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args){
        if(this.name==='directory'){
          if(mode==='quota')throw new DOMException('Quota simulation','QuotaExceededError');
          this.transaction.abort();
          return;
        }
        return put.apply(this,args);
      };
      try{await saveScenario({...good,name:'Failed overwrite'});}
      catch(e){failures.push(e.name+' '+e.message);}
      finally{IDBObjectStore.prototype.put=put;}
      const compare=await openScenario(good.id);
      if(compare.name!==good.name||(await listScenarios()).find(i=>i.id===good.id)?.name!==good.name)throw Error('Prior revision lost');
    }
    return {hash,initialItems:items.length,sites:project.targets.length,failures};
  });
  assert.equal(result.initialItems,1);assert.equal(result.sites,1);
  assert.equal(result.hash,hash);assert.equal(result.failures.length,2);
  await clean();
  const recovery=createScenario({name:'Recovered scenario',targets:source.targets});
  const archive=await packProject(recovery,{includePrivate:true,checkpoint:{signature:'old study format',rows:[]}});
  await choose('#st-open-portable',{name:'older-study.ofp',mimeType:'application/octet-stream',
    buffer:Buffer.from(await archive.blob.arrayBuffer())});
  await l('#st-portable-dialog input').check();
  await l('#st-portable-dialog .primary').click();
  await l('#st-portable-dialog .error').filter({hasText:/stale scenario or unsupported schema/}).waitFor();
  assert.equal(await l('#st-create').isVisible(),true);
  await page.screenshot({path:join(dir,'checkpoint-recovery.jpg')});
  await l('#st-portable-dialog').getByRole('button',{name:'Open without checkpoint'}).click();
  await l('#st-portable-dialog').waitFor({state:'detached'});
  await l('#st-save').click();
  await l('#st-status').filter({hasText:'Saved Recovered scenario'}).waitFor();
  const recovered=await page.evaluate(async()=>{
    const {listScenarios,openScenario}=await import('/scenarios.mjs');
    const {checkpoint}=await import('/studio-jobs.mjs');
    const project=await openScenario((await listScenarios())[0].id);
    return {name:project.name,site:project.targets[0].label,checkpoint:!!(await checkpoint(project))};
  });
  assert.deepEqual(recovered,{name:recovery.name,site:source.targets[0].label,checkpoint:false});
  assert.deepEqual(errors,[]);
  const evidence={...result,chrome:browser.version(),fileBytes:bytes.length,missingRejected:true,alteredRejected:true,orbitOnlySites:0,
    incompatibleCheckpointRecovery:recovered};
  await writeFile(join(dir,'result.json'),JSON.stringify(evidence,null,2));
  console.log(evidence);
}catch(error){
  console.error(errors,await page?.locator('#st-status,#st-portable-dialog').allTextContents());
  await page?.screenshot({path:join(dir,'failed.jpg')});
  await trace?.(error);throw error;
}finally{await trace?.();await browser?.close();await app.close();}
