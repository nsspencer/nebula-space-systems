import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {preview} from '../hosting/preview.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';

// Each invocation owns one guard, one fresh profile and one browser. Hand
// off only small, GUI-exported synthetic projects between process trees.
const dir=process.env.SCIENCE_BUNDLE??'.orbital-cache/disconnected';
const project=stage=>join('.orbital-cache','science-disconnected-'+stage+'.ofp');
export async function disconnected(label,body){
  const app=await preview(0,join(dir,'www'),JSON.parse(await readFile(join(dir,'headers.json'))));
  let browser,page;
  const start=Date.now();
  const stage=async name=>{
    const heap=await page?.evaluate(()=>performance.memory?.usedJSHeapSize).catch(()=>undefined);
    const mb=n=>Math.round(n/1048576);
    console.log('Disconnected',label,'·',name,'·',Date.now()-start,'ms · Node RSS',mb(process.memoryUsage().rss),
      'MiB · page JS heap',heap?mb(heap)+' MiB':'n/a');
  };
  try{
    await stage('launch');
    browser=await chromium.launch({...launchOptions,args:[...launchOptions.args,'--js-flags=--optimize-for-size']});
    const desktop={width:960,height:690};
    page=await browser.newPage({viewport:desktop,reducedMotion:'reduce',serviceWorkers:'block'});
    const external=[],errors=[],assets=new Set();
    let files=0;
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',event=>{
      if(event.type()==='error'&&/Content Security Policy|violat\w+ .*CSP/i.test(event.text()))errors.push(event.text());
    });
    const scientific=path=>/^\/(?:science-|vendor\/h5\/)/.test(path);
    page.context().on('response',response=>{
      const u=new URL(response.url());
      if(u.origin===app.url&&scientific(u.pathname)){
        if(response.status()>=400)errors.push(u.pathname+' HTTP '+response.status());
        if(response.ok())assets.add(u.pathname);
      }
    });
    page.context().on('requestfailed',req=>{
      const u=new URL(req.url());
      if(u.origin===app.url&&scientific(u.pathname))errors.push(u.pathname+' '+req.failure()?.errorText);
    });
    page.context().on('request',req=>{
      const u=new URL(req.url());
      if(u.pathname.startsWith('/science-python/'))files++;
    });
    await page.context().route('**/*',route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.protocol.startsWith('http')&&(u.origin!==app.url||!['GET','HEAD'].includes(req.method()))){
        external.push(req.method()+' '+u.pathname);
        return route.abort();
      }
      return route.continue();
    });
    page.setDefaultTimeout(16000);
    // The built-in agent entry opens Studio without first allocating the
    // live globe. Dismiss the pairing UI. No agent is connected.
    const ready=async()=>{
      await page.locator('#of-pair [data-hide]').click();
      await page.locator('#st-create').waitFor();
      await stage('Studio ready');
    };
    await page.goto(app.url+'/?mode=analysis&tool=agent&earthMemory=compact',{waitUntil:'domcontentloaded'});
    await ready();
    const editor=page.locator('#sd-science');
    const click=name=>editor.getByRole('button',{name,exact:true}).click();
    const status=message=>editor.locator('.sd-notice').filter({hasText:message}).waitFor();
    const dropdown=name=>editor.locator('select[name="'+name+'"]');
    const input=name=>editor.locator('input[name="'+name+'"]');
    const consent=page.locator('.science-consent');
    const approve=()=>consent.getByRole('button',{name:'Allow this run'}).click();
    const rows=async count=>{
      const table=editor.locator('.sci-run .sci-scroll table').first();
      await table.locator('tr').nth(count).waitFor({timeout:30000});
      const values=await table.locator('tr').evaluateAll(all=>all.slice(1).map(r=>[...r.cells].map(c=>c.textContent)));
      assert.equal(values.length,count);
      return values;
    };
    const download=async name=>{
      const ready=page.waitForEvent('download');
      await click(name);
      const file=await ready;
      const chunks=[];
      for await(const chunk of await file.createReadStream())chunks.push(chunk);
      await file.delete();
      return {name:file.suggestedFilename(),mimeType:'application/octet-stream',buffer:Buffer.concat(chunks)};
    };
    const saveInput=async(file,format,id,replace=false)=>{
      await editor.locator('summary').filter({hasText:'Import a scientific file'}).click();
      await editor.getByLabel('Scientific file',{exact:true}).setInputFiles(file);
      await dropdown('Import format').selectOption(format);
      await input('New dataset ID').fill(id);
      await click('Preview file');
      await status('File preview ready. No changes saved yet.');
      const review=editor.locator('details').filter({hasText:'Import a scientific file'}).last();
      assert.match(await review.innerText(),/7 rows/);
      let prompt;
      if(replace)page.once('dialog',async dialog=>{
        prompt=dialog.message();
        if(prompt.startsWith('Replace the dataset '+id+'?'))await dialog.accept();
        else await dialog.dismiss();
      });
      await click('Import dataset');
      await status('Imported '+id);
      if(replace)assert.ok(prompt?.startsWith('Replace the dataset '+id+'?'));
      assert.equal(await dropdown('Run or dataset').inputValue(),'data:'+id);
      return rows(7);
    };
    const archive=async id=>{
      await click('Close Custom Analysis');
      await page.locator('#st-scenario').click();
      await page.locator('#st-inspect').getByLabel('Include locations, study data and views').check();
      await stage('pack '+id);
      await page.locator('#st-portable').click();
      const dialog=page.locator('#st-portable-dialog');
      const [file]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'Download .ofp'}).click()]);
      assert.match(file.suggestedFilename(),/-full\.ofp$/);
      await mkdir('.orbital-cache',{recursive:true});
      await file.saveAs(project(id));await file.delete();
      await stage('saved '+id+'.ofp');
    };
    const open=async (id,definition='trend',path=project(id))=>{
      await stage('verify '+id+'.ofp');
      const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-open-portable').click()]);
      await picker.setFiles(path);
      const dialog=page.locator('#st-portable-dialog');
      await dialog.getByRole('button',{name:'Verify & open copy'}).click();
      await dialog.waitFor({state:'detached'});
      await page.locator('[data-science="'+definition+'"]').click();
      await click('Results');
      await stage('opened '+id+'.ofp');
      assert.equal(files,0);
      assert.equal(await consent.count(),0);
    };
    const persist=async()=>{
      await page.locator('#st-save').click();
      await page.waitForFunction(()=>!document.getElementById('st-save').textContent.includes('•'));
      await stage('saved in profile');
    };
    await body({page,desktop,stage,ready,archive,open,persist,assets,files:()=>files,editor,click,status,
      dropdown,input,consent,approve,rows,download,saveInput});
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    await stage('passed · '+assets.size+' local science assets');
  }catch(error){
    if(page){
      await stage('failed');
      console.log((await page.locator('#sd-science .sd-notice,#st-status,#startup,#st-portable-dialog').allTextContents()).join(' ').slice(-450));
      await page.screenshot({path:'.orbital-cache/science-disconnected-'+label+'.jpg',quality:76,timeout:5000}).catch(()=>{});
    }
    throw error;
  }finally{await browser?.close();await app.close()}
}
