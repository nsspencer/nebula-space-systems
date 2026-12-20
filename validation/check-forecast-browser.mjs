// Verify the interactive report and replay exported Studio files in Chromium.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {start} from '../server.mjs';
import {score} from './forecast.mjs';

const executablePath = [process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path && existsSync(path));
const dir=new URL('../output/Orbit-forecast/',import.meta.url);
const runs=['forecast-results','forecast-june'].flatMap(name=>JSON.parse(readFileSync(new URL('inputs/'+name+'.json',import.meta.url))).runs);
const browser=await chromium.launch({executablePath});
const app=await start({port:0,offline:true,host:'127.0.0.1'});
try {
  const page=await browser.newPage({viewport:{width:1300,height:1030}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(new URL('Validation.html',dir).href);
  assert.deepEqual(errors,[]);
  assert.equal(await page.locator('tbody tr').count(),9);
  assert.equal(await page.locator('#run option').count(),66);
  assert.match(await page.inputValue('#mode'),/currentMedian/);
  await page.screenshot({path:'.orbital-cache/forecast-report.jpg',fullPage:true,quality:92});
  await page.selectOption('#mode','fitMedian');
  assert.match(await page.locator('tbody').textContent(),/24.5 m/);
  await page.selectOption('#period','June');
  assert.equal(await page.locator('#run option').count(),15);
  assert.match(await page.locator('tbody').textContent(),/23.3 m/);
  await page.selectOption('#period','March');
  assert.equal(await page.locator('#run option').count(),51);
  await page.selectOption('#period','All');
  await page.getByRole('button',{name:'Swarm A'}).click();
  assert.equal(await page.locator('#legend input:checked').count(),4);
  await page.locator('#legend input[value=hindsight]').uncheck();
  await page.selectOption('#channel','Along track');
  await page.locator('#slider').press('ArrowLeft');
  assert.match(await page.textContent('#readout'),/167 h.*Updated/);
  assert.doesNotMatch(await page.textContent('#readout'),/Realized/);
  await page.setViewportSize({width:375,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const paths=new Set();
  for(let i=0;i<runs.length;i++){
    await page.selectOption('#run',String(i));
    for(const file of await page.locator('#files a').evaluateAll(links=>links.map(a=>a.href))){
      assert.ok(existsSync(new URL(file)));
      paths.add(file);
    }
  }
  assert.equal(paths.size,113);
  await page.route(app.url+'/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Forecasts</title>'}));
  await page.goto(app.url+'/');
  for(const [id,key,june] of [['SWA','current'],['S1A19','current'],['LAGEOS1','current'],['G03','current'],['E02','fit'],['C38','fit'],['E04','fit',true],['SWB','current',true]]){
    const run=runs.find(r=>r.id===id&&(!june||r.day==='june'));
    const label=id+'-'+new Date(run.start).toISOString().slice(0,10)+(key==='fit'?'-fit':'');
    const file=readFileSync(new URL('Scenarios/'+label+'.json',dir),'utf8');
    const positions=await page.evaluate(async file=>{
      const {importScenario}=await import('/scenarios.mjs');
      const {satelliteRecord,stateAt}=await import('/astro.mjs');
      const {temeToEarthFixed}=await import('/forces.mjs');
      const p=importScenario(file),record=p.records[0],sat=satelliteRecord(record),series=[];
      for(let t=p.start;t<=p.end;t+=3600000){
        const {x,y,z}=temeToEarthFixed(stateAt(sat,t),t,record[16].forces).position;
        series.push([t,x*1000,y*1000,z*1000]);
      }
      return series;
    },file);
    assert.equal(positions.length,169);
    const replay=score(id,positions).series;
    const max=Math.max(...replay.map((row,h)=>Math.hypot(...row.slice(1).map((v,j)=>v-run[key][h][j+1]))));
    console.log(label,'maximum replay difference',max,'m');
    assert.ok(max<.05);
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  await app.close();
}
