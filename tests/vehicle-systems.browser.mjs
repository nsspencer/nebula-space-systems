import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {inspectStudy} from './open-study-check.mjs';
import {parse} from 'csv-parse/sync';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out=process.env.SAVE_SYSTEMS==='1'?'output/Spacecraft-systems':'.orbital-cache/systems';
await mkdir(out,{recursive:true});
const server=await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400&&r.url().includes('.mjs')) console.error('Module download failed',r.url(),r.status());});
  page.on('console',m=>{if(m.type()==='error') console.error(m.text().slice(0,200));});
  await page.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  const l=s=>page.locator(s),f=(host,name)=>l(host+' [name="'+name+'"]');
  const fill=async(host,items)=>{for(const [k,v] of Object.entries(items))await f(host,k).fill(String(v));};
  const pick=async(host,name,label)=>f(host,name).selectOption({label});
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  const menu=async (key,name)=>{
    await l('[data-menu="'+key+'"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const shot=async name=>{await page.mouse.move(8,8);await page.screenshot({path:join(out,name+'.jpg'),quality:94});};
  const download=async(file,fn)=>{
    const [data]=await Promise.all([page.waitForEvent('download',{timeout:40000}),fn()]);
    await data.saveAs(join(out,file));return readFile(join(out,file),'utf8');
  };
  const table=txt=>parse(txt,{columns:true,skip_empty_lines:true,bom:true});
  const x='#studio-export',tools='#sd-data-tools',ops='#sd-rf-operations';
  const close=host=>l(host+' .sd-head button').last().click();
  const analysis=async()=>{await menu('File',/Export data/);await l(tools).waitFor();};
  const tree=name=>l('#st-list').getByRole('button',{name,exact:true});
  async function save(filename,modify){
    const format=filename.split('.').at(-1);
    await f(x,'format').selectOption(format);
    if(modify)await modify();
    const [d]=await Promise.all([page.waitForEvent('download',{timeout:40000}),l('#se-download').click()]);
    const file=join(out,filename);await d.saveAs(file);
    const data=await readFile(file);
    assert.ok(data.length>20,filename);
    console.log('Exported',filename,data.length);
    await l('#se-close').click();await l(x).waitFor({state:'detached'});
    if(format==='png'){assert.equal(data.readUInt32BE(0),0x89504e47);return;}
    return format==='json'?JSON.parse(data.toString()):data.toString();
  }
  await page.goto(server.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
  const tool='#sd-vehicle-systems[role="dialog"]';
  const tab=key=>l(tool+' button[data-vs="'+key+'"]').click();
  await l('#st-list [data-key]').first().waitFor({timeout:60000});
  await menu('Analysis',/Spacecraft systems/);
  await f(tool,'modelName').fill('Aurora thermal design');
  await fill(tool,{spanS:5700,stepS:.5,sampleS:10});
  await tab('geometry');await fill(tool,{panelArea:1.5});
  await tab('attitude');await fill(tool,{errorY:12,wheelLimit:.45});
  await tab('power');await fill(tool,{capacityWh:180,baseW:70});
  await tab('heat');await fill(tool,{batteryC:16000,batteryT:284});
  await tab('prop');await f(tool,'propulsion').selectOption('command');
  await fill(tool,{thrustN:.5,ispS:250,startBurnS:100,burnS:24});
  await shot('systems-prop');
  await l('#vs-refine').click();
  await l(tool+' .vs-cards').waitFor({timeout:40000});
  await shot('systems-result');
  let revision;
  const exportData=async(source,file)=>{
    await f(tool,'source').selectOption(source);
    await l('#vs-export').click();
    const data=await save(file,async()=>{
      if(file.endsWith('.csv'))await f(x,'includeMeta').uncheck();
    });
    if(!file.endsWith('.json'))return data;
    const run=data.metadata.run;
    assert.equal(run.domain,'spacecraft-systems');
    assert.equal(JSON.parse(run.inputs).model.params.capacityWh,180);
    revision??=run.revision;
    assert.equal(run.revision,revision);
    return data.rows;
  };
  const summary=await exportData('summary','metrics.json');
  assert.match(await exportData('summary','metrics.html'),/Minimum charge/);
  assert.ok(summary.some(x=>x.Metric==='Fuel consumed'&&x['Original run']>0));
  assert.ok(summary.every(x=>Number.isFinite(x['Refined run'])));
  const flows=await exportData('energy','energy.json');
  assert.match(await exportData('energy','energy.html'),/Absorbed Earth IR/);
  assert.ok(flows.every(x=>Number.isFinite(x['Original run'])));
  const result=await exportData('all','series.json');
  assert.equal(result.length,571);
  assert.match(await exportData('plot','curve.svg'),/Battery temperature/);
  const q=table(await exportData('attitude','attitude.csv'));
  assert.equal(q.length,571);
  assert.ok(Math.abs(Math.hypot(...['qx','qy','qz','qw'].map(k=>+q[0][k]))-1)<1e-6);
  await f(tool,'primary').selectOption('panelT');
  await l('#vs-save').click();
  await l(tool+' .vs-cards').waitFor();
  assert.equal(await f(tool,'primary').inputValue(),'panelT');
  await tab('power');assert.equal(await f(tool,'capacityWh').inputValue(),'180');
  await tab('results');
  await page.setViewportSize({width:390,height:844});
  await shot('systems-mobile');
  assert.ok(await l(tool+' .sd-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await page.setViewportSize({width:1620,height:1020});
  await button(tool,'Create report');
  await l(tool).waitFor({state:'detached'});
  await l('#st-plot .sd-chart .sd-legend').first().waitFor({timeout:60000});
  await shot('systems-report');
  await menu('Analysis',/Spacecraft systems/);
  assert.equal(await f(tool,'modelName').inputValue(),'Aurora thermal design');
  await l('#vs-run').click();await l(tool+' .vs-cards').waitFor({timeout:40000});
  await inspectStudy(l(tool),'state/altitude');
  await f(tool,'group').selectOption('prop');
  await l(tool+' [name="output"][value="axis:Z"]').check();
  await button(tool,'Publish fields');
  await l(tool).waitFor({state:'detached'});
  await l('#st-files').click();
  await l('#st-inspect input[type=checkbox]').check();
  const saved=JSON.parse(await download('Orbit-lab.json',()=>l('#st-export').click())).project;
  assert.ok(saved.lab.nodes.find(o=>o.op==='vehicleBus'&&o.params.capacityWh===180));
  assert.ok(saved.lab.nodes.find(o=>o.op==='vehicleAxis'&&o.params.bodyAxis==='Z'));
  assert.ok(saved.lab.reports.find(o=>o.name.includes('Engineering report')));
  assert.equal(saved.workspace.vehicleSystems[saved.records[0][0]].primary,'panelT');
  assert.deepEqual(errors,[]);
  console.log('Spacecraft subsystems, half-step refinement, linked report, vector publication, responsive layout and eight exports passed.');
}catch(e){
  console.error(errors,await page?.locator('.sd-notice,#status,#notice').allInnerTexts());
  await page?.screenshot({path:join(out,'error.jpg')});
  throw e;
}finally{await browser?.close();await server.close();}
