// Exercise generic reports and frame-driven maps without live catalog feeds.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1366,height:850}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route(app.url+'/',r=>r.fulfill({contentType:'text/html',body:`
    <meta charset="utf-8"><link rel="icon" href="data:,">
    <script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>
    <link rel="stylesheet" href="/studio.css">
    <style>body{background:#04101c;--mono:monospace}</style>
    <div id="studio"><section id="st-plot"></section></div>`}));
  await page.goto(app.url+'/');
  page.setDefaultTimeout(8000);
  await page.evaluate(async()=>{
    const {displayResult}=await import('/studio-plot.mjs');
    const {buildGraph,newEngine}=await import('/lab-engine.mjs');
    const {studioExample,compileRecipe}=await import('/studio-script.mjs');
    const library=await import('/assets/satellite.mjs'),astronomy=await import('/assets/astronomy.mjs');
    const scene=await studioExample();
    const {project}=compileRecipe(scene,[
      'add dist range {"refs":{"from":"point:atlantic","to":"sat:3000000010"}}',
      'add score calculate {"refs":{"height":"elevation","distance":"dist","light":"sunlight"},"params":{"formula":"height / 90 - distance / 8000 + light"}}',
      'grid region {"name":"My formula","component":"score","pointId":"point:atlantic","south":-80,"north":80,"west":-180,"east":180,"spacing":5,"heights":[0,10],"stat":"instant","stepSeconds":60}',
      'grid state {"name":"Visibility","component":"contact","pointId":"point:atlantic","south":-80,"north":80,"west":-180,"east":180,"spacing":10,"heights":[0],"stat":"instant","stepSeconds":60}',
    ].join('\n'));
    const engine=newEngine(library,astronomy);
    const graph=buildGraph(project),host=document.getElementById('st-plot');
    window.render=(id,view)=>{
      window.panel?.dispose();
      window.output=engine.run(project,{id,time:project.start});
      window.panel=displayResult(host,{project,graph,result:output,view,
        seek:t=>{window.last=t-project.start;panel.sync(t);},
        layer:l=>{window.overlay?.dispose();window.overlay=l;},
        close:()=>panel.dispose()});
      window.move=ms=>panel.sync(project.start+ms);
      window.at=ms=>output.time===project.start+ms;
      window.correct=ms=>{
        const expected=engine.run(project,{id,time:project.start+ms}).sites;
        return output.sites.every((p,i)=>p.value===expected[i].value);
      };
      move(0);
    };
    render('region');
    window.first=overlay.group.children[0].geometry;
  });
  const button=name=>page.getByRole('button',{name,exact:true}).click();
  const arrived=async ms=>{
    await page.waitForFunction(ms=>window.at(ms),ms);
    assert(await page.evaluate(ms=>window.correct(ms),ms));
  };
  await page.evaluate(()=>{for(let i=1;i<=64;i++)move(i*10000);});
  await arrived(640000);
  assert(await page.evaluate(()=>first===overlay.group.children[0].geometry&&first.attributes.color.version>=2));
  await button('Lock scale');
  await button('Stack heights');
  assert.equal(await page.evaluate(()=>overlay.group.children[0].geometry.drawRange.count),4752);
  await page.getByLabel('Grid height').selectOption('10');
  await button('Follow time');
  await page.evaluate(()=>move(700000));await page.waitForTimeout(250);
  assert(await page.evaluate(()=>at(640000)));
  await button('Frozen');await arrived(700000);
  await page.evaluate(()=>{move(1000000);move(45000);});await arrived(45000);
  await button('3D layer');
  assert(await page.evaluate(()=>!overlay));
  await page.evaluate(()=>move(80000));await arrived(80000);
  await button('3D layer');
  const [file]=await Promise.all([page.waitForEvent('download'),button('CSV')]);
  const csv=await readFile(await file.path(),'utf8');
  assert.equal(+csv.split('\n')[1].split(',').at(-1).trim(),await page.evaluate(()=>output.sites[0].value));
  await page.evaluate(()=>{move(12345678);render('state');move(120000);});await arrived(120000);
  assert(await page.evaluate(()=>output.sites.every(p=>p.value===0||p.value===1)));
  if(process.env.MISSION_SHOTS)await page.locator('#st-plot').screenshot({path:'.orbital-cache/map-frame.png'});
  await page.evaluate(()=>render('survey','table'));
  assert.equal(await page.evaluate(()=>panel.view),'table');
  await page.evaluate(()=>move(4500000));await button('At cursor');
  assert.equal(await page.locator('tr[aria-current=true]').count(),1);
  await page.evaluate(()=>render('survey','events'));
  assert.equal(await page.evaluate(()=>panel.view),'events');
  await button('Plot');
  const row=page.locator('.st-traces canvas').first();
  await row.press('End');assert.equal(await page.evaluate(()=>last),86400000);
  await row.press('ArrowLeft');assert.equal(await page.evaluate(()=>last),86370000);
  const b=await row.boundingBox();
  await page.mouse.move(b.x+10,b.y+10);await page.mouse.down();
  await page.mouse.move(b.x+b.width/2,b.y+10,{steps:5});await page.mouse.up();
  assert(Math.abs(await page.evaluate(()=>last)-43200000)<200000);
  await page.evaluate(()=>render('dist','events'));
  assert.equal(await page.evaluate(()=>panel.view),'plot');
  assert.deepEqual(errors,[]);
  console.log('Cursor maps, custom formulas, sampled conditions, transfer, freeze, CSV and report navigation passed.');
} finally {await browser?.close();await app.close();}
