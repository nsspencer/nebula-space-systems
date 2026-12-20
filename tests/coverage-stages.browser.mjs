import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {stageFile} from './coverage-stage-fixture.mjs';
import {startTrace} from './release-support.mjs';

const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const planning=process.argv.includes('--planning');
const dir=process.env.ORBITAL_TEST_OUTPUT??(planning?'output/Dispatch':'output/Coverage-stages');
await mkdir(dir,{recursive:true});
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  for(const name of planning?['competition','fleet']:['fleet','dateline','polar']){
    if(process.argv.includes('--grids')&&name==='fleet')continue;
    const page=await browser.newPage({viewport:{width:1536,height:928},reducedMotion:'reduce',serviceWorkers:'block'});
    const finish=await startTrace(page),errors=[];
    const loc=s=>page.locator(s),button=(host,label)=>loc(host).getByRole('button',{name:label,exact:true}).click();
    const download=async(host,label)=>{
      const [d]=await Promise.all([page.waitForEvent('download'),button(host,label)]);
      return readFile(await d.path(),'utf8');
    };
    const rows=text=>parse(text,{columns:true,skip_empty_lines:true});
    const exported=async(host,part)=>{
      await button(host,'Export…');
      await loc('#studio-export [name=format]').selectOption('json');
      const [d]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
      const text=await readFile(await d.path(),'utf8');
      await writeFile(join(dir,name+'-'+part+'.json'),text);
      await loc('#se-close').click();
      const data=JSON.parse(text);
      assert.equal(data.metadata.run.state,'current');
      assert.ok(data.metadata.run.revision);
      return data;
    };
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400&&r.url().endsWith('.mjs'))errors.push(r.status()+' '+r.url());});
    page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))errors.push(r.method()+' '+r.url());});
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:0,longitude:0}}}));
    if(name!=='fleet'){
      const body=stageFile(name==='polar',name==='competition');
      await page.route('**/tidewatch-fleet.json',r=>r.fulfill({body,contentType:'application/json'}));
    }
    try{
      await page.goto(app.url+'/?studio=tidewatch-fleet',{waitUntil:'domcontentloaded'});
      await loc('#st-plot .st-map').waitFor({timeout:name==='fleet'?150000:20000});
      await button('#st-plot','Expand');
      if(planning){
        const view='.st-planning';
        await button('#st-plot','Compare policies');
        await loc(view+' tr[data-policy=priority]').waitFor();
        if(name==='competition'){
          await loc(view+' select[aria-label="Spacecraft priority"]').selectOption({index:1});
          await loc(view+' input').fill('9');
          await button(view,'Compare');
          await button(view,'Run exact reference');
          await loc(view+' .st-policy-reference').filter({hasText:'Exact optimum 9'}).waitFor();
          await button(view,'Priority');
          assert.match(await loc(view).innerText(),/Ground station busy/);
        }
        const data=JSON.parse(await download(view,'Save comparison'));
        const ledger=await exported(view,'policies');
        assert.equal(ledger.metadata.run.revision,data.run.revision);
        assert.equal(ledger.metadata.parentRun.revision,data.parentRun.revision);
        assert.equal(ledger.rows.length,data.requests.length*4);
        const csv=rows(await download(view,'Ledger CSV'));
        assert.equal(csv.length,data.requests.length*4);
        assert.ok(data.runs.every(r=>r.value<=data.bounds.upperValue+1e-7));
        assert.deepEqual(data.runs.map(r=>r.policy),['deadline','priority','smallest','density']);
        if(name==='competition'){
          assert.deepEqual(data.runs.map(r=>r.value),[1,9,1,9]);
          assert.equal(data.reference.optimum.value,9);
          assert.equal(data.reference.cases,'4');
        }else{
          assert.equal(data.runs[0].deliveredPct.toFixed(2),'54.07');
          assert.match(data.reference.reason,/single receiving station/);
        }
        await writeFile(join(dir,name+'.json'),JSON.stringify(data,null,2));
        await page.screenshot({path:join(dir,name+'.jpg')});
        await button(view,'Close');
        if(name==='competition'){
          await loc('#st-list [data-key^="coverage:"]').filter({hasText:'Shared receiver'}).first().click();
          await loc('#st-edit-coverage').click();
          await loc('#study-delivery summary').click();
          await loc('#delivery-policy').selectOption('priority');
          await loc('#delivery-owner').selectOption({index:1});
          await loc('#delivery-priority').fill('9');
          await loc('#mission-apply').click();
          await loc('#st-edit-coverage').click();
          if(!await loc('#delivery-owner').isVisible())await loc('#study-delivery summary').click();
          await loc('#delivery-owner').selectOption({index:1});
          assert.equal(await loc('#delivery-policy').inputValue(),'priority');
          assert.equal(await loc('#delivery-priority').inputValue(),'9');
        }
        assert.deepEqual(errors,[]);
        console.log(name,data.runs.map(r=>r.value),data.reference);
        continue;
      }
      const csv=rows(await download('.st-coverage-head','CSV'));
      assert.match(csv[0].coverage_basis,/simultaneous.*threshold/);
      await button('#st-plot','Compare stages');
      const view='.st-chain';
      const maps=loc(view+' canvas');
      await maps.nth(4).waitFor();
      const data=JSON.parse(await download(view,'Cell JSON'));
      const stages=await exported(view,'stages');
      assert.equal(stages.metadata.run.revision,data.run.revision);
      assert.deepEqual(stages.metadata.basis,data.basis);
      assert.deepEqual(stages.metadata.stages,data.stages);
      assert.equal(stages.rows.length,data.basis.count);
      assert.equal(data.basis.count,name==='fleet'?30:120);
      const [any,voted,qualified,collected,received]=data.stages.map(s=>s.pct);
      if(name==='fleet'){
        assert.equal(received.toFixed(2),'54.07');
        assert.equal(collected.toFixed(2),'86.71');
      }else{
        assert.ok(any>voted);
        assert.equal(data.basis.required,2);
        assert.equal(qualified,voted);
      }
      const image=data.cell.images.find(r=>r.arrival!=null);
      assert.equal(image.transferredBytes,image.bytes);
      assert.ok(image.transfers.every(t=>t.contact&&t.contact.start<=t.start&&t.contact.end>=t.end));
      assert.ok(data.cell.opportunities[image.opportunity-1].contributors.length>=data.basis.required);
      await writeFile(join(dir,name+'.json'),JSON.stringify(data,null,2));
      const table=rows(await download(view,'Stages CSV'));
      assert.equal(table.length,data.basis.count);
      assert.equal(table.filter(r=>r.delivered==='true').length,data.stages[4].count);
      await page.screenshot({path:join(dir,name+'.jpg')});
      await button(view,'Next');
      const second=JSON.parse(await download(view,'Cell JSON'));
      assert.notEqual(second.cell.location,data.cell.location);
      await loc(view+' input').fill(data.cell.location);
      await button(view,'Find');
      await maps.first().focus();
      await page.keyboard.press('Home');
      await button(view,'Fit maps');
      assert.equal(JSON.parse(await download(view,'Cell JSON')).cell.location,data.cell.location);
      if(name==='polar'){
        await page.setViewportSize({width:390,height:844});
        await page.screenshot({path:join(dir,'mobile.jpg')});
        assert.ok(await loc(view+' .st-plot-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      }
      await button(view,'Close');
      if(name==='fleet'){
        await loc('#st-plot .st-delivery button').first().click();
        const images='dialog[aria-label="Image ledger"]';
        await loc(images+' select').selectOption('Incomplete');
        const ledger=await exported(images,'images');
        assert.equal(ledger.metadata.run.revision,data.run.revision);
        assert.equal(ledger.metadata.selection.status,'Incomplete');
        assert.equal(ledger.metadata.selection.images,3);
        await button(images,'Close');
      }
      assert.deepEqual(errors,[]);
      console.log(name,any,voted,qualified,collected,received,data.cell.location,image.bytes);
    }catch(e){
      console.error(name,errors,await loc('#studio').innerText({timeout:1000}).catch(()=>null));
      await page.screenshot({path:join(dir,name+'-error.jpg')});
      await finish(e);throw e;
    }finally{await finish();await page.close();}
  }
}finally{await browser?.close();await app.close();}
