import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));

// An opt-in desktop check. --virtual uses two Chrome headless screens.
// Moves only our temporary Chrome windows.
// No persistent profile, desktop capture, display changes or live catalog.
import {execFileSync} from 'node:child_process';
const displayCommand='Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { [pscustomobject]@{ name=$_.DeviceName; primary=$_.Primary; x=$_.WorkingArea.X;y=$_.WorkingArea.Y;w=$_.WorkingArea.Width;h=$_.WorkingArea.Height } }| ConvertTo-Json -Compress';
const virtual=process.argv.includes('--virtual');
if(!virtual&&process.platform!=='win32')throw Error('Desktop checks require Windows. Use --virtual for Chrome headless.');
const inventory=virtual?[
  {name:'Chrome virtual landscape',primary:true,x:0,y:0,w:3840,h:1600},
  {name:'Chrome virtual portrait',primary:false,x:3840,y:0,w:1440,h:2560}
]:[JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',displayCommand],
  {encoding:'utf8',windowsHide:true}))].flat();
if(!inventory.length)throw Error('A Windows desktop is required.');
const screens=inventory.sort((a,b)=>+b.primary-+a.primary).slice(0,2);
const dual=screens.length===2;
if(!dual)console.warn('Only one active display. This checks portrait resizing and relocation on that display only.');
console.log('Active screens',screens);
import {writeFile} from 'node:fs/promises';
await mkdir('output/Physical-displays',{recursive:true});
const out=await mkdtemp(join('output/Physical-displays',virtual?'virtual-':'desktop-'));
console.log(out);
const evidence={screens,frames:[],dual,virtual};
const server=await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page,context;
try{
  browser=await chromium.launch({executablePath,headless:virtual,args:[
    ...(process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]),
    '--window-size=1460,940','--window-position=60,50',
    ...(virtual?['--screen-info={3840x1600 label=Landscape}{1440x2560 label=Portrait}']:[])
  ]});
  context=await browser.newContext({viewport:null,reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  context.setDefaultTimeout(16000);
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await context.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await context.route('**/api/updates',r=>r.fulfill({status:204}));
  await context.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await context.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  page=await context.newPage();
  page.on('response',r=>{if(r.status()>=400&&r.url().includes('.mjs')) console.error('Download failed',r.url(),r.status());});
  const btn=(host,name)=>host.getByRole('button',{name,exact:true});
  const l=s=>page.locator(s);
  const panel=l('#sd-monitors');
  const capture=async(p,name)=>p.screenshot({path:join(out,name+'.jpg'),quality:94});
  async function popup(action,expected){
    const [p]=await Promise.all([context.waitForEvent('page'),action()]);
    await p.locator('.sm-monitor .sm-bar').waitFor();
    await p.waitForFunction(()=>getComputedStyle(document.querySelector('.sm-monitor')).display==='flex');
    await p.locator(expected).first().waitFor();
    assert.equal(await p.evaluate(()=>window.opener===null),true);
    return p;
  }
  const manager=async()=>{
    await l('[data-menu="Window"]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/Separate windows/}).click();
    await panel.waitFor();
  };
  const screen='.sd-scene>canvas';
  const canvas=p=>p.locator(screen).first();
  const ready=async p=>{
    await p.locator('.sd-scene>small').filter({hasText:' UTC '}).waitFor({timeout:40000});
    const metrics=await canvas(p).evaluate(c=>{
      const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let hi=0;for(let i=2;i<a.length;i+=404)hi=Math.max(hi,a[i]);return [hi,c.width,c.height];
    });
    assert.ok(metrics[0]>50&&metrics[1]>280&&metrics[2]>120,metrics.join());
    console.log('Render',await p.title(),metrics);
  };

  await page.goto(server.url+'/?studio=systems',{waitUntil:'domcontentloaded'});
  await l('#sd-vehicle-systems[role="dialog"]').waitFor({timeout:65000});
  await l('#sd-vehicle-systems .sd-head button').last().click();
  const tools=l('#st-plot .sd-tools');
  await btn(tools,'Separate').waitFor({timeout:40000});
  await manager();
  await capture(page,'manager');
  await btn(tools,'Fold').click();
  const open=()=>btn(panel,'Open Earth window').click();
  const globe=await popup(open,screen);
  await ready(globe);
  await btn(globe,'ECEF').click();await btn(globe,'ECI').waitFor();
  const plot=await popup(()=>btn(panel,'Open plot').click(),'.st-plot-body canvas');
  const table=await popup(()=>btn(panel,'Open table').click(),'.st-plot-body table');
  const source=l('#st-plot .sd-tablist [aria-selected=true]');
  const selected=()=>l('#st-list [data-key][aria-pressed=true]').evaluateAll(list=>list.map(el=>el.dataset.key));
  const initial=await selected();
  assert.ok(initial.length);
  const title=await source.innerText();
  const revision=await plot.locator('.sd-docstatus').innerText();
  assert.match(revision,/Current/);
  async function relocate(p,key,index,tag){
    const s=screens[index]??screens[0],cdp=await context.newCDPSession(p);
    const {windowId}=await cdp.send('Browser.getWindowForTarget');
    const bounds={left:s.x+54,top:s.y+82,width:Math.min(s.w-100,index?902:1128),height:Math.min(s.h-120,index?1072:760)};
    if(!dual&&index)bounds.left=s.x+s.w-bounds.width-54;
    await cdp.send('Browser.setWindowBounds',{windowId,bounds});
    await p.bringToFront();
    await p.waitForFunction(w=>screenX>=w.x-12&&screenX+outerWidth<=w.x+w.w+12&&
      screenY>=w.y-12&&screenY+outerHeight<=w.y+w.h+12&&Math.abs(outerWidth-w.target.width)<20&&
      Math.abs(outerHeight-w.target.height)<20,{...s,target:bounds});
    const query=key==='globe'?screen:'.st-plot-body canvas';
    await p.waitForFunction(selector=>{
      const c=document.querySelector(selector);
      const rect=c?.getBoundingClientRect();
      return c&&c.width>200&&c.height>50&&rect.width>200&&Math.abs(c.width/c.height-rect.width/rect.height)<.08;
    },query);
    if(key==='globe')await ready(p);
    const actual=await cdp.send('Browser.getWindowBounds',{windowId});
    const frame=await p.evaluate(selector=>{
      const c=document.querySelector(selector),r=c.getBoundingClientRect();
      const rgba=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let hi=0;for(let i=2;i<rgba.length;i+=188)hi=Math.max(hi,rgba[i]);
      return {screenX,screenY,outerWidth,outerHeight,devicePixelRatio,displayWidth:screen.width,displayHeight:screen.height,
        availLeft:screen.availLeft,availTop:screen.availTop,cssWidth:r.width,cssHeight:r.height,canvas:[c.width,c.height],hi,
        time:document.querySelector('.sm-bar time').innerText,opener:window.opener===null};
    },query);
    console.log(tag,key,frame);
    assert.ok(frame.opener&&frame.hi>50);
    assert.ok(frame.screenX+frame.outerWidth/2>=s.x&&frame.screenX+frame.outerWidth/2<s.x+s.w);
    assert.equal(frame.availLeft,s.x);
    if(virtual){
      assert.equal(frame.displayWidth,s.w);
      assert.equal(frame.displayHeight,s.h);
    }
    assert.deepEqual(await selected(),initial);
    assert.equal(await source.innerText(),title);
    assert.equal(await plot.locator('.sd-docstatus').innerText(),revision);
    await btn(globe,'ECI').waitFor();
    evidence.frames.push({tag,key,monitor:s.name,bounds:actual.bounds,...frame});
    await capture(p,key+'-'+tag);
    await cdp.detach();
  }
  async function seek(row,stamp){
    await table.locator('.st-plot-body td button').nth(row).click();
    await page.waitForFunction(t=>+document.querySelector('#st-time').value===t,Date.parse('2026-12-15T'+stamp+'Z'));
    for(const p of [globe,plot,table])await p.locator('.sm-bar time').filter({hasText:stamp}).waitFor();
    await globe.locator('.sd-scene>small').filter({hasText:stamp}).waitFor();
  }
  await seek(20,'00:03:20');
  await relocate(globe,'globe',0,'primary');
  await relocate(plot,'plot',0,'primary');
  await seek(30,'00:05:00');
  await relocate(globe,'globe',1,'portrait');
  await relocate(plot,'plot',1,'portrait');
  await seek(40,'00:06:40');
  await relocate(globe,'globe',0,'returned');
  await relocate(plot,'plot',0,'returned');
  for(const key of ['globe','plot']){
    const [before,moved,after]=evidence.frames.filter(f=>f.key===key);
    assert.notDeepEqual(before.canvas,moved.canvas);
    assert.deepEqual(after.canvas,before.canvas);
  }
  assert.deepEqual(errors,[]);
  Object.assign(evidence,{selected:initial,revision,title,errors});
  await writeFile(join(out,'evidence.json'),JSON.stringify(evidence,null,2));
  console.log(virtual?'Moved both analysis documents between Chrome virtual displays and back.':
    dual?'Moved both analysis documents between real Windows displays and back.':
    'Real-window relocation and resizing passed. Dual-display verification remains pending.');
}catch(error){
  await writeFile(join(out,'diagnostics.json'),JSON.stringify({...evidence,errors,error:error.message},null,2));
  throw error;
}finally{
  await browser?.close();await server.close();
}

