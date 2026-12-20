// Local smoke tests for the standalone report and the real browser build of Studio.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {start} from '../server.mjs';
import {cases,reference,vehicle} from './advanced-studio.mjs';
import {normalizeForces} from '../public/forces.mjs';

const executablePath = [process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path && existsSync(path));
const browser=await chromium.launch({executablePath});
const app=await start({port:0,offline:true,host:'127.0.0.1'});
try {
  const page=await browser.newPage({viewport:{width:1300,height:940}});
  const dir=new URL('../output/Advanced-validation/',import.meta.url);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(new URL('Validation.html',dir).href);
  assert.equal(await page.locator('tbody tr').count(),cases.runs.length);
  await page.screenshot({path:'.orbital-cache/advanced-report.jpg'});
  await page.selectOption('#channel','5');
  await page.locator('canvas').hover({position:{x:115,y:95}});
  assert.match(await page.textContent('#value'),/UTC.*mm/);
  await page.getByRole('button',{name:'Drag at 975 km'}).click();
  assert.equal(await page.inputValue('#case'),'drag-upper');
  await page.setViewportSize({width:375,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.route(app.url+'/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Advanced</title>'}));
  await page.goto(app.url+'/');
  for(const run of cases.runs.filter(c=>c.id.startsWith('all-')||c.id==='heo-bounded')){
    const file=JSON.parse(readFileSync(new URL('Scenarios/'+run.id+'.json',dir)));
    assert.deepEqual(normalizeForces(file.project.records[0][16].forces),vehicle(run)[16].forces);
    const states=await page.evaluate(async file=>{
      const {importScenario}=await import('/scenarios.mjs');
      const {satelliteRecord,stateAt}=await import('/astro.mjs');
      const p=importScenario(JSON.stringify(file)),sat=satelliteRecord(p.records[0]);
      const list=[];
      for(let t=p.start;t<=p.end;t+=900000){
        const {position:r,velocity:v}=stateAt(sat,t);
        list.push([r.x,r.y,r.z,v.x,v.y,v.z].map(x=>x*1000));
      }
      return list;
    },file);
    assert.equal(states.length,reference.runs[run.id].length);
    const max = i => Math.max(...states.map((s,j)=>Math.hypot(...s.slice(i,i+3)
      .map((v,k)=>v-reference.runs[run.id][j][k+i+1]))));
    console.log(run.id,states.length,max(0),'m',max(3)*1000,'mm/s');
    assert.ok(max(0)<.025 && max(3)*1000<.03);
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  await app.close();
}
