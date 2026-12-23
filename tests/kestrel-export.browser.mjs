// Verify a re-opened GUI package and its configurable exports in a second clean session.
// No injected objects or application state. For direct disk writes replace only
// the native picker with an origin-private file in the isolated test profile.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
await mkdir('output/Mission-matrix',{recursive:true});
const out=process.env.ORBITAL_TEST_OUTPUT??(process.env.SAVE_KESTREL?'output/Kestrel':
  await mkdtemp(join('output/Mission-matrix','RF-history-')));
console.log('Kestrel evidence',out);
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));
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
  await page.goto(server.url+'/?studio=kestrel',{waitUntil:'domcontentloaded'});
  await l(ops).waitFor({timeout:60000});
  await l('#rf-op-trade').click();
  await f(ops,'inspectCase').waitFor({timeout:120000});
  const bar='.rf-output[data-export-scope="Paired study"]';
  await l(bar+' button').click();
  await save('joint-success.svg');
  await f(ops,'caseQuantity').selectOption('shortest');
  await l(bar+' button').click();
  await save('lock-percentiles.png');
  await button(ops,'Channel timeline');
  await l('.rf-output[data-export-scope="Receiver timeline"] select').selectOption('allocation');
  await l('.rf-output[data-export-scope="Receiver timeline"] button').click();
  const allocation=await save('allocation.json');
  assert.equal(allocation.rows.length,3);
  assert.equal(allocation.metadata.run.domain,'rf-operations');
  await shot('timeline');
  await close(ops);
  await l('.sd-lane .sd-event').nth(2).waitFor({timeout:90000});
  await l('#dt-timeline').click();await l('#dt-export').click();
  const times=await save('events.tsv',async()=>{
    await f(x,'time').selectOption('utc');await f(x,'precision').fill('3');
  });
  console.log(times.slice(0,207));
  const [comment,...events]=times.replace(/^\uFEFF/,'').trim().split('\n');
  const eventRun=JSON.parse(comment.replace(/^# Nebula Space Systems /,'')).run;
  assert.equal(eventRun.domain,'timeline');
  assert.ok(JSON.parse(eventRun.inputs).lanes.every(l=>l.sig&&l.eventStep));
  assert.equal(events.length,4);
  await close(tools);
  await tree('Kestrel · Front end').click();
  await l('#st-inspect .dt-property').click();await l('#dt-export').click();
  const front=await save('front-end.json');
  assert.equal(front.find(r=>r.Parameter==='noiseFigureDb').Value,2.2);
  await close(tools);
  await analysis();
  await button(tools,'Object directory');
  await f(tools,'scope').selectOption('hardware');
  await l('#dt-export').click();
  const inventory=await save('equipment.html');
  assert.ok(inventory.includes('Kestrel')&&inventory.includes('Front end'));
  await button(tools,'RF link settings');await l('#dt-export').click();
  const profiles=await save('path-properties.tsv');
  assert.ok(profiles.includes('butterworth')&&profiles.includes('Spinifex'));
  await button(tools,'RF time histories');
  await fill(tools,{start:'2026-09-15T03:08',end:'2026-09-15T03:12',step:.5});
  await shot('history-setup');
  await l('#dt-export').click();
  const {rows:history,metadata}=await save('link-history.json',async()=>{await shot('history-export');});
  assert.equal(metadata.run.domain,'rf-history');
  assert.equal(JSON.parse(metadata.run.inputs).step,500);
  assert.equal(history.length,1443);
  const example=history.find(r=>r.UTC==='2026-09-15T03:10:00.000Z'&&r.Link.includes('Spinifex'));
  const key=Object.keys(example).find(k=>k.includes('C/(N+I)'));
  assert.ok(key);console.log('Midpoint',key,example[key]);
  const report=table(await readFile('output/Kestrel/quality.csv','utf8'));
  const index=new Map(report.map(r=>[r.UTC,r]));
  for(const row of history){
    const ref=index.get(row.UTC)[row.Link.split(' ')[0]+' — In-band C/(N+I) dB'];
    assert.ok(ref&&Math.abs(row[key]-Number(ref))<1e-9,row.UTC+' '+row.Link);
  }
  console.log('All',history.length,'signal-quality values reproduced');
  // The OS picker itself isn't available with a headless testing profile.
  // This supplies a real FileSystemFileHandle and exercises createWritable,
  // write, close and abort on a private file, including worker backpressure.
  const disk=await l('#dt-disk').isVisible();
  let diskRows=0;
  if(disk){
    await page.evaluate(()=>{
      window.showSaveFilePicker=async({suggestedName})=>{
        const root=await navigator.storage.getDirectory();
        return root.getFileHandle(suggestedName,{create:true});
      };
    });
    const diskText=rev=>page.evaluate(async rev=>{
      const handle=await (await navigator.storage.getDirectory()).getFileHandle('radio-history-'+rev+'.csv');
      return (await handle.getFile()).text();
    },rev);
    await l('#dt-disk').click();
    await l(tools+' .sd-notice').filter({hasText:'Exported 1,443 rows'}).waitFor({timeout:45000});
    const saved=await diskText(metadata.run.revision),split=saved.indexOf('\r\n');
    assert.equal(JSON.parse(saved.slice(0,split).replace(/^# Nebula Space Systems /,'')).run.revision,metadata.run.revision);
    const rows=table(saved.slice(split+2));
    assert.equal(rows.length,history.length);
    diskRows=rows.length;
    const metric=Object.keys(rows[0]).find(k=>k.includes('In-band C/(N+I)'));
    for(const [i,row] of rows.entries()){
      assert.equal(row.UTC,history[i].UTC);
      assert.ok(Math.abs(Number(row[metric])-history[i][key])<1e-9);
    }
    console.log('Direct disk stream verified',diskRows,'rows in the private test profile');
  }
  await fill(tools,{step:.014});
  await l('#dt-stream').click();await button(tools,'Stop');
  await l(tools+' .sd-notice').filter({hasText:'Sampling stopped'}).waitFor();
  const [stream]=await Promise.all([page.waitForEvent('download',{timeout:180000}),l('#dt-stream').click()]);
  const csv=await readFile(await stream.path(),'utf8');
  const first=csv.indexOf('\r\n');
  const source=JSON.parse(csv.slice(0,first).replace(/^# Nebula Space Systems /,'')).run;
  assert.equal(source.domain,'rf-history');
  assert.equal(JSON.parse(source.inputs).step,14);
  assert.notEqual(source.revision,metadata.run.revision);
  assert.equal(stream.suggestedFilename(),'radio-history-'+source.revision+'.csv');
  const lines=csv.slice(first+2).trimEnd().split('\r\n');
  assert.equal(lines.length-1,(Math.floor(240000/14)+1)*3);
  assert.match(lines[1],/^2026-09-15T03:08:00\.000Z,/);
  assert.match(lines.at(-1),/^2026-09-15T03:11:59\.988Z,/);
  console.log('Streamed',lines.length-1,'rows after cancellation and retry',stream.suggestedFilename());
  if(disk){
    await l('#dt-disk').click();
    await l(tools+' .sd-notice').filter({hasText:/Sampling RF paths/}).waitFor();
    await button(tools,'Stop');
    await l(tools+' .sd-notice').filter({hasText:'Sampling stopped'}).waitFor();
    const partial=await page.evaluate(async rev=>{
      const handle=await (await navigator.storage.getDirectory()).getFileHandle('radio-history-'+rev+'.csv');
      return (await handle.getFile()).size;
    },source.revision);
    assert.equal(partial,0);
  }
  await page.setViewportSize({width:390,height:844});
  await l('#studio.hide-tree.hide-inspect').waitFor();
  assert.ok(await l(tools).evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await shot('data-mobile');
  await page.setViewportSize({width:1620,height:1020});
  await close(tools);
  await menu('Analysis',/Parameter study/);
  await l('#lt-status').filter({hasText:'Archived values'}).waitFor({timeout:40000});
  await l('#lt-results summary').filter({hasText:'Table, plot'}).click();
  const trade=l('#lt-results');
  await trade.getByLabel('Visible cases',{exact:true}).selectOption('ok');
  await trade.getByLabel('Sort by',{exact:true}).selectOption('m0');
  await trade.getByLabel('Order',{exact:true}).selectOption('desc');
  await trade.getByLabel('Table decimals',{exact:true}).selectOption('2');
  await l('#lt-export-view').click();
  const {rows:feasible,metadata:tradeMeta}=await save('feasible.json');
  assert.equal(tradeMeta.run.state,'frozen');
  assert.ok(tradeMeta.run.settings.archivedMeasurements);
  assert.ok(JSON.parse(tradeMeta.run.inputs).records.length);
  const cases=table(await readFile('output/Kestrel/array-designs.csv','utf8'));
  assert.equal(feasible.length,cases.filter(row=>row.Feasible==='true').length);
  const field=Object.keys(feasible[0]).find(k=>k.startsWith('Spinifex'));
  assert.ok(feasible.every((r,i)=>r.Feasible&&(!i||r[field]<=feasible[i-1][field])));
  await trade.getByLabel('Export source',{exact:true}).selectOption('delta');
  await l('#lt-export-selected').click();await save('comparison.html');
  await trade.getByLabel('Export source',{exact:true}).selectOption('sensitivity');
  await l('#lt-export-selected').click();await save('sensitivity.tsv');
  await trade.getByLabel('Export source',{exact:true}).selectOption('plot');
  await l('#lt-export-selected').click();const plot=await save('array-plot.svg');
  assert.match(plot,/Elements X/);assert.match(plot,/Duration \(s\)/);assert.match(plot,/Pareto/);
  await l('#lt-run').click();await l('#lt-open').waitFor({timeout:120000});
  const replay=await download('replayed.csv',()=>l('#lt-csv').click());
  // The current unit service labels dimensionless inputs explicitly.
  const labeled=cases.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>
    [/^Nadir patch array · Elements [XY]$/.test(k)?k+' · 1':k,v])));
  assert.deepEqual(table(replay),labeled);
  console.log('All 12 archived cases reproduced on a fresh client');
  for(const [result,target] of [['channels',f(ops,'inspectCase')],['array',l('#lt-status').filter({hasText:'Archived values'})],
      ['quality',l('#st-plot .sd-chart .sd-legend').first()],['coverage',l('#st-plot .st-grid-body .st-map')]]){
    await page.goto(server.url+'/?studio=kestrel&result='+result,{waitUntil:'domcontentloaded'});
    await target.waitFor({timeout:90000});
    console.log('Opened',result);
  }
  assert.deepEqual(errors,[]);
  await writeFile(join(out,'summary.json'),JSON.stringify({
    rows:history.length,revision:metadata.run.revision,matchedWithinDb:1e-9,diskRows,
    streamed:lines.length-1,streamRevision:source.revision,cancelledBeforeRetry:true,
    abortedDiskWrite:disk,archivedCases:cases.length,errors
  },null,2));
}catch(e){
  console.error(errors,await page?.locator('.sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'kestrel-export-error.jpg')});
  throw e;
}finally{await browser?.close();await server.close();}
