// Compare the same local worker's script, visible table, and downloaded CSV.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {parse} from 'csv-parse/sync';
import {start as serve} from '../server.mjs';
import {startTrace} from './release-support.mjs';

const start=Date.UTC(2026,11,15);
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const geo='sat:3000000701',leo='sat:3000000702',to='point:honolulu';
const link=(id,from=geo,settings={})=>insert('access',id,{name:id,from,to,mask:10,...settings});
const commands=[
  insert('vehicle',geo,{name:'Pacific relay',kind:'ideal',epoch:start,perigeeKm:35786,inclination:0,raan:0,anomaly:300}),
  insert('vehicle',leo,{name:'Survey',kind:'ideal',epoch:start,perigeeKm:530,inclination:50,raan:18,anomaly:30}),
  insert('point',to,{label:'Honolulu',latitude:21.31,longitude:-157.86,heightKm:0}),
  insert('provider','observation',{name:'Readiness',kind:'series',source:'Synthetic',revision:'1',unit:'m',frame:'Scalar',
    from:start,until:start+60000,gapSeconds:15,samples:[0,10000,40000,50000,60000].map(t=>[start+t,1])}),
  insert('component','valid',{name:'Valid readiness',op:'threshold',refs:{value:'observation'},params:{relation:'gte',threshold:0}}),
  link('continuous'),link('clipped',geo,{period:{start:start+1234,end:start+56789}}),link('gaps',geo,{extra:'valid'}),
  link('horizon',leo,{mask:0}),link('rangecheck',leo,{maxRangeKm:1200}),link('empty',geo,{mask:89})
];
const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const app=await serve({port:0,offline:true,host:'127.0.0.1'});
let browser,page,finishTrace;
const errors=[];
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1450,height:935},reducedMotion:'reduce',serviceWorkers:'block'});
  finishTrace=await startTrace(page);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37,longitude:-75}}}));
  const loc=s=>page.locator(s);
  const menu=async(group,name)=>{
    await loc('[data-menu="'+group+'"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const accessButton=name=>loc('#sd-access').getByRole('button',{name,exact:true}).click();
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await loc('#st-create').waitFor({timeout:60000});
  for(const [key,val] of Object.entries({name:'Access cuts',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'}))
    await loc('#st-create [name='+key+']').fill(val);
  await loc('#st-create [type=submit]').click();
  for(const id of ['continuous','clipped','gaps','horizon','rangecheck','empty']){
    await menu('Utilities',/Script console/);
    const document={version:1,commands:id==='continuous'?commands:[],request:{mode:'intervals',id}};
    await loc('#st-source').fill(JSON.stringify(document));
    await loc('#st-execute').click();
    await page.waitForFunction(id=>{
      try{return JSON.parse(document.querySelector('#st-log').textContent).at(-1).id===id;}
      catch{return false;}
    },id);
    const run=JSON.parse(await loc('#st-log').textContent()).at(-1);
    await menu('Analysis',/Access/);
    const existing=loc('#sd-access [name=existing]');
    if(await existing.inputValue()!==id)await existing.selectOption(id);
    await loc('#sd-access .sd-summary strong').first().waitFor();
    const [download]=await Promise.all([page.waitForEvent('download'),accessButton('CSV')]);
    const csv=await readFile(await download.path(),'utf8');
    const [meta,...lines]=csv.trim().split(/\r?\n/);
    const {run:manifest}=JSON.parse(meta.replace(/^\uFEFF?# Nebula Space Systems /,''));
    assert.equal(manifest.revision,run.run.revision);
    assert.equal(manifest.source,id);
    const rows=parse(lines.join('\n'),{columns:true});
    assert.equal(rows.length,run.yes.length);
    assert.equal(rows.length===0,id==='empty');
    for(const [i,row] of rows.entries()){
      const cells=loc('#sd-access .sd-access-list tr').nth(i+1).locator('td');
      const {start,end}=run.boundaries[i];
      const limits=start.label===end.label?start.label:start.label+' / '+end.label;
      assert.equal(await cells.nth(4).textContent(),limits);
      for(const [k,edge,title] of [[1,'start','Entry'],[2,'end','Exit']]){
        const iso=new Date(run.yes[i][edge]).toISOString();
        assert.equal(row[title+' UTC'],iso);
        assert.equal(row[title+' limit'],run.boundaries[i][edge].label);
        const button=cells.nth(k).locator('button');
        assert.ok((await button.getAttribute('title')).startsWith(iso.slice(0,-1)+' UTC'));
        assert.ok((await button.textContent()).endsWith(iso.slice(11,-1)));
      }
      assert.equal(parseFloat(await cells.nth(3).textContent()),Number(row['Duration s']));
    }
    console.log(id,rows.length,rows[0]?.['Entry limit'],rows[0]?.['Exit limit']);
    await accessButton('Close Access');
  }
  assert.deepEqual(errors,[]);
}catch(error){
  await finishTrace?.(error);
  console.error(errors,await page?.locator('body').innerText().then(t=>t.slice(-1300)).catch(()=>undefined));
  throw error;
}finally{await finishTrace?.();await browser?.close();await app.close();}
