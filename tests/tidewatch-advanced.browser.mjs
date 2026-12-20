// Compare browser exports directly with the independent Orekit benchmark.
import {readFile} from 'node:fs/promises';
import {parse} from 'csv-parse/sync';
import {importScenario} from '../public/scenarios.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const path='output/Tidewatch-advanced.json';
const orekit=JSON.parse(await readFile('validation/tidewatch-reference.json','utf8'));
const project=importScenario(await readFile(path,'utf8'));
// Preserve fractional-millisecond maneuver epochs from the GUI export.
const seconds=stamp=>{
  const [whole,fraction]=stamp.slice(0,-1).split('.');
  return (Date.parse(whole+'Z')-project.start)/1000+Number('0.'+(fraction??'0'));
};
const vehicle=project.records[0];
const {forces,sequence,propagator}=vehicle[16];
assert.equal(propagator,'advanced');
assert.equal(sequence.massKg,145);
assert.equal(forces.massKg,sequence.massKg);
const access=project.lab.nodes.find(n=>n.relationship);
const app=process.env.TIDEWATCH_HOST?{url:process.env.TIDEWATCH_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1536,height:928},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{
    if(msg.type()==='error'&&/shader|webglprogram/i.test(msg.text()))errors.push(msg.text());
  });
  const l=s=>page.locator(s);
  await page.route('**/*',route=>{
    const request=route.request();
    if(!['GET','HEAD'].includes(request.method())||request.url().includes('/api/studio-study')){
      errors.push(request.method()+' '+new URL(request.url()).pathname);
      return route.abort();
    }
    return route.continue();
  });
  if(!process.env.TIDEWATCH_HOST){
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37.93,longitude:-75.47}}}));
  }
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  async function download(host,name,file){
    const [data]=await Promise.all([page.waitForEvent('download'),button(host,name)]);
    const local='.orbital-cache/tidewatch-advanced-'+file;
    await data.saveAs(local);
    return readFile(local,'utf8');
  }
  const fromCsv=text=>parse(text,{columns:true,skip_empty_lines:true});
  const map=l('#st-plot .st-map');
  const checkData=async()=>{
    const csv=await download('#st-plot','CSV','coverage.csv');
    const grid=orekit.grids.find(g=>g.spacing===.5);
    const cells=fromCsv(csv).filter(r=>r.type==='cell');
    assert.equal(cells.length,120);
    assert.deepEqual(cells.map(r=>[+r.latitude_deg,+r.longitude_deg,+r['Contact count (count)']]),
      grid.cells.map(r=>[r.latitude,r.longitude,r.intervals.length]));
    const reached=cells.filter(c=>+c['Contact count (count)']>0);
    const sum=rows=>rows.reduce((s,c)=>s+Number(c.area_km2),0);
    const pct=100*sum(reached)/sum(cells);
    console.log('Map',reached.length,cells.length,pct);
    assert.ok(Math.abs(pct-grid.areaPct)<1e-7);
    assert.ok((await l('#st-plot').innerText()).includes(reached.length+' of 120 locations reached'));
  };
  page.setDefaultTimeout(20000);
  try{
    await page.goto(app.url+'/?studio=tidewatch-advanced',{waitUntil:'domcontentloaded'});
    await map.waitFor({timeout:120000});
    await checkData();
    await button('#st-plot','Expand');
    await l('.st-diagnostics summary').click();
    await page.screenshot({path:'output/Tidewatch-advanced-map.jpg',quality:96});
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await l('#st-create').waitFor({timeout:50000});
    const [choose]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
    await choose.setFiles(path);
    const sat=l('#st-list [data-key="sat:'+vehicle[0]+'"]');
    await sat.waitFor({timeout:90000});
    const sensor=project.lab.nodes.find(n=>n.device?.kind==='sensor');
    await l('#st-list [data-key="'+sensor.id+'"]').click();
    await l('#sd-sensor-coverage').waitFor();
    await page.screenshot({path:'.orbital-cache/tidewatch-advanced-sensor.jpg',quality:94});
    await l('#st-list [data-key^="output:"]').filter({hasText:'Contact count'}).first().click();
    await button('#st-inspect','Open result');
    await map.waitFor({timeout:120000});
    await checkData();
    await l('[data-menu="Analysis"]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/^Access/}).click();
    await l('#sd-access [name=existing]').selectOption(access.id);
    await l('#sd-access .sd-summary strong').first().waitFor({timeout:90000});
    assert.equal(await l('#sd-access input[name=mask]').inputValue(),'10');
    assert.equal(await l('#sd-access input[name=seconds]').inputValue(),'60');
    const contacts=fromCsv(await download('#sd-access','CSV','access.csv'));
    assert.equal(contacts.length,orekit.access.length);
    const worst=Math.max(...contacts.flatMap((r,i)=>['Entry UTC','Exit UTC'].map((key,j)=>
      Math.abs(seconds(r[key])-orekit.access[i][j]))));
    console.log('Wallops',contacts.length,'max edge error in seconds',worst);
    assert.ok(worst<.005);
    await button('#sd-access','Close Access');
    await sat.click();
    await l('#st-edit-vehicle').click();
    assert.equal(await l('#mission [name=propagator]').inputValue(),propagator);
    assert.equal(await l('#vehicle-sequence [data-kg]').inputValue(),'145');
    assert.equal(await l('#vehicle-forces [name=force-gravity]').inputValue(),String(forces.gravity));
    for(const key of ['iau','inertialAxes','drag','srp','sun','moon','solidTides','relativity']){
      assert.equal(await l('#vehicle-forces [name=force-'+key+']').isChecked(),forces[key]);
    }
    await button('#vehicle-sequence','Run sequence');
    assert.match(await l('.sequence-summary').innerText(),/Total Δv/);
    const rows=fromCsv(await download('#vehicle-sequence','Export states','burns.csv'));
    assert.equal(rows.length,3);
    for(const [i,r] of rows.entries()){
      const s=orekit.burns[i];
      assert.equal(r.type,sequence.segments[i].type);
      assert.ok(Math.abs(seconds(r.end)-s.t)<.002);
      assert.ok(Math.abs(+r.deltaVMps-s.dv)<.0001);
      assert.ok(Math.abs(+r.propellantKg-s.fuel)<.00001);
    }
    console.log('Burns',rows[0].deltaVMps,rows[2].deltaVMps,rows[2].end,rows[2].propellantKg);
    await l('#vehicle-add').click();
    await l('#mission').waitFor({state:'hidden',timeout:60000});
    await l('#st-files').click();
    await l('#st-inspect input[type=checkbox]').check();
    const file=await download('#st-inspect','Export scenario JSON ↓','saved.json');
    assert.match(JSON.parse(file).project.provenance.earthFixed,/IAU 2006\/2000A/);
    const saved=importScenario(file);
    assert.match(saved.provenance.earthFixed,/IAU 2006\/2000A/);
    assert.deepEqual(saved.records[0][16].forces,forces);
    assert.deepEqual(saved.records[0][16].sequence,sequence);
    assert.deepEqual(errors,[]);
    console.log('Advanced design, cell counts, access, burns and force round trip passed in Chrome without uploads.');
  }catch(error){
    console.error(errors,(await l('body').innerText()).slice(-1200));
    await page.screenshot({path:'.orbital-cache/tidewatch-advanced-error.jpg'});throw error;
  }
}finally{await browser?.close();await app.close();}
