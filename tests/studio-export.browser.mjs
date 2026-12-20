// Exercise the shared modal without the calculation workers or the live feeds.
// The fixture mimics a chart already displayed inside a properties dialog.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const server=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch({executablePath});
  page=await browser.newPage({viewport:{width:1320,height:845},acceptDownloads:true});
  await page.addInitScript(()=>{
    // Keep the user's clipboard untouched during automated tests.
    let value;
    Object.defineProperty(navigator,'clipboard',{value:{async writeText(s){value=s;},async readText(){return value;}}});
  });
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(7500);
  await page.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())){errors.push(req.method());return r.abort();}
    if(req.url().endsWith('/export-fixture'))return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+
      '<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/studio-export.css">'+
      '<style>svg text{font:15px sans-serif;fill:#ffffee}path{stroke:#90ecea}</style>'+
      '<dialog id="outside"><svg viewBox="0 0 320 220" width="320" height="220"><text x="20" y="42">Test data</text>'+
      '<path d="M2 10L220 130"/></svg><canvas width="270" height="100"></canvas>'+
      '<button id="open">Export data</button><button id="canvas">Export image</button><button id="units">Example</button></dialog>'+
      '<script type="module">import {openExport} from "/studio-export.mjs";'+
      'document.querySelector("#outside").showModal();const source=[["UTC","Name","Loss","Margin"],'+
      '...Array.from({length:18},(_,i)=>[new Date(1774008000000+1000*i).toISOString(),i?"Site "+i:"=2+3",i/10,i===0?null:40-i/64])];'+
      'document.querySelector("#open").onclick=()=>openExport({filename:"Angles.csv",title:"Calibration sample",rows:()=>source,'+
      'metadata:{source:"Synthetic"},units:["","","dB","dB"],visual:document.querySelector("svg")});'+
      'document.querySelector("#canvas").onclick=()=>openExport({filename:"Time",title:"Canvas",visual:document.querySelector("canvas")});'+
      'document.querySelector("#units").onclick=()=>openExport({filename:"Range",title:"Units",rows:[["UTC","Distance (km)"],["2026-01-01T00:00:00Z",1.1245678]]});'+
      '</script>'});
    return r.continue();
  });
  await page.goto(server.url+'/export-fixture');
  const l=s=>page.locator(s),f=name=>l('#studio-export [name="'+name+'"]');
  const b=name=>l('#studio-export').getByRole('button',{name,exact:true});
  const get=async suffix=>{
    const [file]=await Promise.all([page.waitForEvent('download'),l('#se-download').click()]);
    assert.ok(file.suggestedFilename().endsWith(suffix),file.suggestedFilename());
    return readFile(await file.path());
  };
  const shot=async file=>{if(process.env.SE_SHOTS)await page.screenshot({path:'.orbital-cache/'+file+'.jpg',quality:90});};
  await l('#open').click();
  await l('#studio-export .se-preview tr').first().waitFor();
  await shot('studio-export');
  assert.equal(await f('filename').inputValue(),'Angles');
  const csv=(await get('Angles.csv')).toString();
  assert.ok(csv.startsWith('UTC,Name,Loss (dB),Margin (dB)\r\n'));
  assert.ok(csv.includes(",'=2+3,0,"));
  await l('#se-copy').click();
  await l('.se-feedback').filter({hasText:/Copied/}).waitFor();
  const copied=await page.evaluate(()=>navigator.clipboard.readText());
  assert.equal(copied.replaceAll('\r',''),csv.replaceAll('\r',''));
  await f('format').selectOption('json');
  await f('precision').fill('2');
  await f('time').selectOption('ms');
  await f('includeMeta').check();
  await f('column-1').uncheck();
  await f('heading-3').fill('Headroom');
  await b('Move Margin up').click();
  await l('#studio-export summary').filter({hasText:'Range'}).click();
  await f('first').fill('2');
  await f('last').fill('12');
  await f('stride').fill('2');
  await f('field').selectOption('2');
  await f('low').fill('0.5');
  await f('high').fill('0.9');
  await f('sort').selectOption('desc');
  const obj=JSON.parse(await get('.json'));
  assert.deepEqual(obj.columns,['UTC','Headroom (dB)','Loss (dB)']);
  assert.equal(obj.metadata.source,'Synthetic');
  assert.equal(obj.rows.length,3);
  assert.deepEqual(obj.rows[0],{UTC:1774008009000,'Headroom (dB)':39.86,'Loss (dB)':.9});
  await b('Save…').click();
  const [downloaded]=await Promise.all([page.waitForEvent('download'),l('#se-save-settings').click()]);
  const preset=JSON.parse(await readFile(await downloaded.path(),'utf8'));
  assert.deepEqual(preset.columns,[0,3,2]);assert.equal(preset.sort,'desc');assert.equal(preset.metadata,undefined);
  const {definition,checkArguments}=await import('../public/automation-tools.mjs');
  checkArguments(definition('of_export'),{kind:'table',job:'abc',preset});
  await f('presetName').fill('Tidy');
  await b('Save preset').click();
  await f('format').selectOption('svg');
  await shot('studio-export-visual');
  const vector=(await get('.svg')).toString();
  assert.match(vector,/Test data/);assert.match(vector,/rgb\(144, 236, 234\)/);
  await f('format').selectOption('png');
  await f('scale').selectOption('2');
  const png=await get('.png');
  assert.equal(png.readUInt32BE(16),640);
  assert.equal(png.readUInt32BE(20),440);
  await page.keyboard.press('Escape');
  await l('#studio-export').waitFor({state:'detached'});
  assert.ok(await l('#outside').isVisible());
  await l('#canvas').click();
  const canvas=await get('.png');
  assert.equal(canvas.readUInt32BE(16),270);
  await b('Close').click();
  await page.setViewportSize({width:390,height:844});
  await l('#open').click();
  await f('preset').selectOption({label:'Tidy'});
  assert.equal(await f('format').inputValue(),'json');
  assert.equal(await f('heading-3').inputValue(),'Headroom');
  assert.equal(await f('first').inputValue(),'');
  assert.equal(await f('includeMeta').isChecked(),false);
  assert.equal(await f('column-1').isChecked(),false);
  const mob=JSON.parse(await get('.json'));
  assert.equal(mob.length,18);
  assert.deepEqual(Object.keys(mob[0]),['UTC','Headroom (dB)','Loss (dB)']);
  await shot('studio-export-mobile');
  await b('Delete').click();
  assert.ok(await l('#studio-export').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  await f('format').selectOption('html');
  assert.match((await get('.html')).toString(),/<table>/);
  await b('None').click();
  assert.ok(await l('#se-download').isDisabled());
  await b('All').click();
  assert.ok(await l('#se-download').isEnabled());
  await b('Close').click();
  await l('#units').click();
  await b('Format Distance (km)').click();
  await f('unit-1').selectOption('m');
  await f('precision-1').fill('1');
  await f('time').selectOption('custom');
  await f('pattern').fill('YYYY-DOY');
  await f('decimal').selectOption(',');
  await f('grouping').selectOption('auto');
  await b('Save…').click();
  await f('presetName').fill('Metric');
  await b('Save preset').click();
  await b('Close').click();
  await l('#units').click();
  await f('preset').selectOption({label:'Metric'});
  const saved=(await get('.csv')).toString();
  assert.equal(saved,'UTC,Distance (m)\r\n2026-001,"1.124,6"\r\n');
  await b('Format Distance (km)').click();
  assert.equal(await f('unit-1').inputValue(),'m');
  await shot('studio-export-metric');
  assert.ok(await l('#studio-export').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  assert.deepEqual(errors,[]);
  console.log('Modal, custom CSV, clipboard, filters, typed JSON, SVG, PNG, HTML, presets and 390 px layout passed.');
}catch(error){
  console.error(errors,await page?.locator('#studio-export').innerText({timeout:1000}).catch(()=>null));
  throw error;
}finally{await browser?.close();await server.close();}
