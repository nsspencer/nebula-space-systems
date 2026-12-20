import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import * as lib from 'satellite.js';
import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-pins';
await mkdir(dir,{recursive:true});
const passes=process.env.ORBITAL_EXPORT_GROUP==='passes';
const groups=process.env.ORBITAL_EXPORT_GROUP==='groups';
const rideStyles=process.env.ORBITAL_EXPORT_GROUP==='ride-styles';
const telemetry=process.env.ORBITAL_EXPORT_GROUP?.startsWith('readouts');
const skyStyles=process.env.ORBITAL_EXPORT_GROUP?.startsWith('sky-styles');
const canvasOnly=process.env.ORBITAL_EXPORT_GROUP==='sky-styles-canvas';
const movingDashes=process.env.ORBITAL_EXPORT_GROUP==='pass-motion';
const boundaries=process.env.ORBITAL_EXPORT_GROUP?.startsWith('bounds');
const sky=skyStyles||passes||movingDashes||['sky','readouts-sky','bounds-sky'].includes(process.env.ORBITAL_EXPORT_GROUP);
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
const epoch=Date.now();
const elements=Array.from({length:8},(_,i)=>[String(81001+i),'Kestrel '+(i+1),epoch,
  14.7,.001,50+2*i,40+i*4,0,20-i*2,0,0,0,'payload','','LEO',['Test']]);
if(groups)for(let i=0;i<36;i++)elements.push([String(82001+i),'Tern '+(i+1),epoch,
  14.7,.001,53,(i%6)*30,0,Math.floor(i/6)*60+5*(i%6),0,0,0,'payload','','LEO',['Test']]);
if(rideStyles)for(let i=0;i<192;i++){
  // Small changes of mean motion, node and phase distribute neighbors
  // radially, across and along track even when the camera turns off-plane.
  const theta=i*2.399963,z=(i+.5)/96-1,r=Math.sqrt(1-z*z),node=1.04*r*Math.cos(theta);
  elements.push([String(82001+i),'Tern '+(i+1),epoch,14.7+.27*z,.001,50,40+node,0,
    20+.75*r*Math.sin(theta)-.643*node,0,0,0,'payload','','LEO',['Test']]);
}
const orbits=elements.map(r=>satelliteRecord(r,lib));
const position=(i,t)=>stateAt(orbits[i],t,lib).position;
const location=lib.eciToGeodetic(position(0,epoch),lib.gstime(epoch/864e5+2440587.5));
const observer={label:'Test site',latitude:location.latitude*180/Math.PI-5,longitude:location.longitude*180/Math.PI+2,heightKm:0};
let browser,page;
const errors=[],l=s=>page.locator(s);
const api=(method,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[method,...args]);
async function image(name){
  const [download,ink]=await Promise.all([page.waitForEvent('download'),page.evaluate(async ([sky,name])=>{
    const blob=await orbitalGraphics.capture({format:'png',width:sky?780:990,height:sky?780:620,fit:sky?'map':'contain'});
    let ink=0;
    if(name==='telemetry-sky'||name==='pass-motion'||name.startsWith('groups-')||name.startsWith('ride-')){
      const pic=await createImageBitmap(blob),c=new OffscreenCanvas(pic.width,pic.height).getContext('2d');
      c.drawImage(pic,0,0);pic.close();
      const data=c.getImageData(0,0,c.canvas.width,c.canvas.height).data;
      if(name==='telemetry-sky'){
        for(let i=0;i<data.length;i+=4)if(data[i]<150&&data[i+1]>200&&data[i+2]<170)ink++;
      }else if(name.startsWith('ride-')||name==='pass-motion'){
        for(let i=0;i<data.length;i+=4)if(data[i]>155&&data[i+2]>155&&data[i+1]<75)ink++;
      }else{
        ink={pink:0,mint:0};
        for(let i=0;i<data.length;i+=4){
          const r=data[i],g=data[i+1],b=data[i+2];
          if(r>(sky?160:210)&&b>(sky?150:180)&&g<120)ink.pink++;
          if(r<140&&g>(sky?155:205)&&b>130&&b<222)ink.mint++;
        }
      }
    }
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'pins.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    return ink;
  },[sky,name])]);
  await download.saveAs(dir+'/pins-'+name+'.png');
  if(name.startsWith('ride-'))console.log(name,'magenta pixels',ink);
  if(name==='telemetry-sky'){console.log('Attached ink pixels',ink);assert.ok(ink>50);}
  if(name.startsWith('groups-')){
    console.log(name,ink);
    assert.ok((name.endsWith('-solo')?ink.pink===0:ink.pink>50)&&ink.mint>30);
  }
  return ink;
}
async function verify(n){
  const status=await api('livePins','ready');
  assert.equal(status.total,n);assert.equal(status.loaded,n);assert.deepEqual(status.missing,[]);
  const a=await api('inspectGeometry',0);
  assert.equal(a.recordId,'81001');
  const p=position(0,a.time),q=position(1,a.time);
  const km=Math.hypot(q.x-p.x,q.y-p.y,q.z-p.z);
  const delta=Math.abs(km-parseFloat(a.primitives[0].text));
  assert.ok(delta<=.0051);
  console.log(a.view,{n,km,delta});
}
function checkPasses(snapshot,mask){
  const rad=Math.PI/180;
  const site={latitude:observer.latitude*rad,longitude:observer.longitude*rad,height:0};
  const events=snapshot.groups.map(g=>g.closest);
  assert.equal(snapshot.partial,false);
  assert.equal(events.length,4);
  let worst=0;
  for(const i of [0,1]){
    const pair=events.filter(e=>e.member==='sat:'+elements[i][0]);
    assert.deepEqual(pair.map(e=>e.label),['Rise','Set']);
    for(const e of pair){
      let lo=epoch+(e.label==='Rise'?-900000:0),hi=lo+900000;
      for(let n=0;n<40;n++){
        const t=(lo+hi)/2;
        const fixed=lib.eciToEcf(position(i,t),lib.gstime(t/864e5+2440587.5));
        if((lib.ecfToLookAngles(site,fixed).elevation>=mask*rad)===(e.label==='Rise'))hi=t;
        else lo=t;
      }
      worst=Math.max(worst,Math.abs(e.time-(lo+hi)/2));
      assert.ok(Math.abs(e.elevation-mask)<.001);
    }
  }
  console.log('Sky crossings',{mask,worstMs:worst});
  assert.ok(worst<2);
  return events;
}
// Decode every independent VP8 frame in the exported WebM by its actual
// cluster timestamp. A seeked event alone does not identify the presented frame.
async function packetCentroids(encoded){
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const size=620,ctx=new OffscreenCanvas(size,size).getContext('2d',{willReadFrequently:true});
  function element(start,id){
    if(bytes[start]!==id)throw Error('Unexpected element at '+start);
    let i=start+1,mask=128,value=bytes[i++];
    while(mask&&!(value&mask))mask>>=1;
    if(!mask)throw Error('Invalid element size');
    value-=mask;
    for(let next=128;next>mask;next>>=1)value=value*256+bytes[i++];
    if(i+value>bytes.length)throw Error('Truncated element');
    return {start:i,end:i+value};
  }
  const frames=[];
  const cluster=[31,67,182,117];
  let i=bytes.findIndex((_,j)=>cluster.every((x,k)=>bytes[j+k]===x));
  while(i>=0&&i<bytes.length){
    if(!cluster.every((x,k)=>bytes[i+k]===x))throw Error('Expected a cluster');
    const box=element(i+3,117),clock=element(box.start,231),block=element(clock.end,163);
    const timestamp=bytes.subarray(clock.start,clock.end).reduce((t,b)=>256*t+b,0);
    if(box.end!==block.end||![129,0,0,128].every((x,k)=>bytes[block.start+k]===x))throw Error('Expected an independent VP8 block');
    const packet=bytes.subarray(block.start+4,block.end);
    const uint=n=>Uint8Array.of(n,n>>>8,n>>>16,n>>>24);
    const pad=new Uint8Array(packet.length%2);
    const frame=await createImageBitmap(new Blob(['RIFF',uint(12+packet.length+pad.length),'WEBPVP8 ',uint(packet.length),packet,pad],{type:'image/webp'}));
    if(frame.width!==size||frame.height!==size)throw Error('Wrong packet dimensions');
    ctx.drawImage(frame,0,0);frame.close();
    const pixels=ctx.getImageData(0,0,size,size).data;
    let x=0,y=0,count=0;
    for(let j=0;j<pixels.length;j+=4){
      if(pixels[j+1]>150&&pixels[j+1]>pixels[j]+75&&pixels[j+1]>pixels[j+2]+75){
        count++;x+=(j/4)%size+.5;y+=Math.floor(j/4/size)+.5;
      }
    }
    frames.push({timestamp,count,x:x/count,y:y/count});
    i=box.end;
  }
  return frames;
}
async function movieCheck(){
  const before=await api('status'),dot={target:'norad:81002',units:'minutes',past:20,future:20,
    head:'dot',headColor:'#55ff44',headRadius:6,maskCrossings:true,opacity:100};
  await api('styleSky',{paths:[dot],geometry:[]});
  await api('livePins','ready');
  const [download,result]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const size=620,fps=5,frames=[],canvas=document.querySelector('#sky');
    const side=Math.min(canvas.clientWidth,canvas.clientHeight);
    const movie=await orbitalGraphics.capture({format:'webm',width:size,height:size,fps,fit:'map',
      step:-24,duration:240,offset:-30},{progress:(i,n,t)=>{if(i<n)frames.push({t});}});
    const url=URL.createObjectURL(movie),video=document.createElement('video');
    video.muted=true;
    Object.assign(document.createElement('a'),{href:url,download:'Kestrel-pass.webm'}).click();
    const c=new OffscreenCanvas(size,size).getContext('2d',{willReadFrequently:true});
    video.style.cssText='position:fixed;left:0;top:0;width:8px;height:8px;pointer-events:none';
    document.body.append(video);
    const present=i=>new Promise((ok,fail)=>{
      const deadline=setTimeout(()=>{
        video.cancelVideoFrameCallback(token);fail(Error('Missing presented frame '+i));
      },3000);
      let token=video.requestVideoFrameCallback(function check(_now,metadata){
        if(metadata.mediaTime<i/fps-.0001){token=video.requestVideoFrameCallback(check);return;}
        clearTimeout(deadline);
        if(Math.abs(metadata.mediaTime-i/fps)>.0001)fail(Error('Expected '+i/fps+', displayed '+metadata.mediaTime));
        else ok(metadata.mediaTime);
      });
    });
    try{
      for(const [i,f] of frames.entries()){
        [f.presented]=await Promise.all([present(i),new Promise((ok,fail)=>{
          video.onerror=fail;
          if(i===0){video.onloadeddata=ok;video.src=url;}
          else{video.onseeked=ok;video.currentTime=(i+.25)/fps;}
        })]);
        c.drawImage(video,0,0);
        const pixels=c.getImageData(0,0,size,size).data;
        let x=0,y=0,count=0,l=size,r=0,b=0,a=size;
        for(let j=0;j<pixels.length;j+=4){
          if(pixels[j+1]>150&&pixels[j+1]>pixels[j]+75&&pixels[j+1]>pixels[j+2]+75){
            count++;x+=(j/4)%size+.5;y+=Math.floor(j/4/size)+.5;
            l=Math.min(l,(j/4)%size);r=Math.max(r,(j/4)%size);
            a=Math.min(a,Math.floor(j/4/size));b=Math.max(b,Math.floor(j/4/size));
          }
        }
        Object.assign(f,{count,x:x/count,y:y/count,l,r,a,b});
        if(count<=30&&!frames.some(frame=>frame.debug)){
          const blob=await c.canvas.convertToBlob();
          f.debug=await new Promise(resolve=>{
            const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.readAsDataURL(blob);
          });
        }
      }
      return {frames,side,size,seconds:video.duration};
    }finally{video.removeAttribute('src');video.load();video.remove();URL.revokeObjectURL(url);}
  })]);
  await download.saveAs(dir+'/Kestrel-pass.webm');
  const packets=await page.evaluate(packetCentroids,(await readFile(dir+'/Kestrel-pass.webm')).toString('base64'));
  assert.equal(packets.length,11);
  const {frames,side,size,seconds}=result;
  for(const f of frames)if(f.debug){
    await writeFile(dir+'/Kestrel-obscured.png',Buffer.from(f.debug,'base64'));delete f.debug;
  }
  assert.equal(frames.length,11);assert.ok(Math.abs(seconds-2.2)<.01);
  const rad=Math.PI/180,site={latitude:observer.latitude*rad,longitude:observer.longitude*rad,height:0};
  const radius=size*(.5-39*Math.max(.85,Math.min(1.25,side/660))/side);
  let worst=0,worstPacket=0;
  for(const [i,f] of frames.entries()){
    assert.equal(packets[i].timestamp,i*200000);
    assert.ok(Math.abs(packets[i].timestamp/1e6-f.presented)<.0001);
    assert.equal(f.t,Math.round(before.time)-30000-i*24000);
    assert.ok(f.count>30,JSON.stringify(f));
    const {elevation,azimuth}=lib.ecfToLookAngles(site,lib.eciToEcf(position(1,f.t),lib.gstime(f.t/864e5+2440587.5)));
    const r=radius*(1-2*elevation/Math.PI);
    const dx=f.x-size/2-r*Math.sin(azimuth),dy=f.y-size/2+r*Math.cos(azimuth);
    const packetError=Math.hypot(packets[i].x-size/2-r*Math.sin(azimuth),packets[i].y-size/2+r*Math.cos(azimuth));
    if(packetError>1||Math.hypot(dx,dy)>1)console.log('Packet comparison',{i,packet:packets[i],packetError});
    assert.ok(packets[i].count>30&&packetError<1.5);
    worstPacket=Math.max(worstPacket,packetError);
    if(Math.hypot(dx,dy)>1)console.log('Frame residual',{...f,dx,dy});
    worst=Math.max(worst,Math.hypot(dx,dy));
  }
  console.log('Decoded pass',{frames:frames.length,seconds,worstPx:worst,worstPacketPx:worstPacket});
  assert.ok(worst<1.5);assert.equal((await api('status')).time,before.time);
  await api('styleSky',before.display);
}
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  if(rideStyles)page.on('console',m=>{if(m.type()==='error'&&/shader|GL_INVALID/.test(m.text()))errors.push(m.text().slice(0,500));});
  if(process.env.ORBITAL_EXPORT_GROUP==='packet-audit'){
    const bytes=await readFile(dir+'/Kestrel-41px.webm');
    const points=await page.evaluate(packetCentroids,bytes.toString('base64'));
    console.log(JSON.stringify(points));assert.equal(points.length,11);
    // Replay the retained failed seek against the expected final location
    // recorded by the independent look-angle calculation in Kestrel-41px.log.
    const error=Math.hypot(points[10].x-218.78284758,points[10].y-325.41159880);
    const prior=Math.hypot(points[9].x-241.61363636,points[9].y-291.15909091);
    console.log('Final packet error (px)',error,'previous packet to stale seek (px)',prior);
    assert.ok(error<1.5&&prior<1.5);
  }else{
  await page.setViewportSize({width:960,height:680});
  if(canvasOnly)await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(kind,...args){
      if(kind==='webgl2'&&this.classList.contains('sky-layer'))return null;
      return get.call(this,kind,...args);
    };
  });
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements,offline:true,objects:{},owners:{},sources:[],version:4}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer}}));
  await page.goto(server.url+'/?sat=81001&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  if(boundaries){
    await l('#orbit-custom-rate').click();await page.getByRole('button',{name:'Pause here',exact:true}).click();
    if(!sky){await l('#world-view').click();await l('#world-map').waitFor();}
  }
  if(sky){
    await l('#view-sky').click();await l('#apply-location').click();
    await l('#sky-dismiss').waitFor();await l('#open-appearance').click();
  }else if(rideStyles){
    await l('#globe-fly').click();await l('#ride-graphics').click();
  }else await l('#map-options').click();
  const ui=l(sky?'#sky-graphics':'#live-graphics');
  const open=async text=>{
    const s=ui.locator('summary').filter({hasText:text}).first();
    if(!await s.evaluate(n=>n.parentNode.open))await s.click();
  };
  const field=key=>ui.locator('[name="'+key+'"]').last();
  const click=name=>ui.getByRole('button',{name,exact:true}).click();
  await open('Pinned spacecraft');
  if(boundaries){
    const t=(await api('status')).time;
    await field('pin-ids').fill('81001 81002');await field('pin-name').fill('Duo');await click('Pin path');
    assert.equal(await field('path-units').locator('option[value=scenario]').count(),0);
    await field('path-units').selectOption('seconds');await field('path-past').fill('95');
    await field('path-futureUnits').selectOption('utc');
    const until=new Date(t+135123).toISOString();
    await field('path-endUTC').fill(until.slice(0,-1));
    await field('path-endpoints').check();await field('path-eventLabels').selectOption('utc');
    await field('path-width').fill('3');await field('path-eventRadius').fill('4');
    await click('Refresh estimate');
    assert.match(await ui.locator('.of-path-estimate').last().innerText(),/2 spacecraft/);
    if(sky)await l('#appearance-form [type=submit]').click();else await l('#layer-close').click();
    await api('livePins','ready');
    const r=await api('pathEvents',{includeStatus:true,waitForRender:true});
    console.log('Pinned endpoints',r.time,r.partial,r.groups.map(g=>[g.closest.label,g.closest.name,g.closest.time]));
    assert.equal(r.partial,false);
    const path=(await api('status')).display.paths.at(-1);
    assert.equal(path.units,'seconds');assert.equal(path.futureUnits,'utc');assert.equal(path.endUTC,until);
    assert.equal(r.groups.reduce((n,g)=>n+g.count,0),4);
    for(const {closest:p} of r.groups){
      assert.equal(p.time,p.label==='Start'?r.time-95000:Date.parse(until));
      const q=position(Number(p.member.slice(4))-81001,p.time);
      const geo=lib.eciToGeodetic(q,lib.gstime(p.time/864e5+2440587.5));
      assert.ok(Math.abs(p.latitude-geo.latitude*180/Math.PI)<.00001);
      if(sky)assert.ok(p.elevation>0);
    }
    const key=sky?'bounds-sky':'bounds-map';
    await writeFile(dir+'/pins-'+key+'.json',JSON.stringify(r,null,2));await image(key);
  }else if(rideStyles){
    await field('pin-search').fill('Tern');
    await click('Add all 192 matches');
    await page.waitForFunction(()=>document.querySelector('#live-graphics [name=pin-ids]').value.includes('82192'));
    await field('pin-name').fill('Escort');await click('Style group');
    await field('fleet-color').fill('#ff00ff');
    await field('fleet-resize').check();await field('fleet-size').fill('18');
    await field('fleet-filter').selectOption('fleet:Escort');
    await open('Catalog styles');
    await field('ride-lighting').uncheck();
    const subject=await api('inspectMarker','81001'),target=await api('inspectMarker','82006');
    assert.equal(subject.rideSubject,true);assert.equal(subject.visible,false);
    assert.equal(target.style.size,18);assert.equal(target.style.color,'#ff00ff');
    assert.equal(target.projection,'ride');
    await l('#layer-close').click();
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Escort',orbitalGraphics.status(),['catalog']));
    await writeFile(dir+'/Escort.display.json',JSON.stringify(preset,null,2));
    assert.equal(preset.display.rideLighting,false);
    const a=await image('ride-visible');
    await l('#ride-graphics').click();await open('Group markers');
    await field('fleet-visible').selectOption('false');
    await l('#layer-close').click();
    const b=await image('ride-hidden');
    assert.ok(a>b+100&&b<10);
    await api('applyDisplayPreset',preset);
    assert.equal((await api('inspectMarker','82006')).visible,true);
    await api('styleLive',{rideLighting:true,fleetStyles:[],fleetFilter:''});
    assert.equal((await api('inspectMarker','82006')).sources.color,'sunlight');
    console.log('Ride group isolation, hide, preset restore and sunlight mode passed.');
  }else{
  await click('Add selection');
  await field('pin-search').fill('81002');
  await page.waitForFunction(()=>document.querySelector('.of-pin-edit:not([hidden]) [name=pin-matches]')?.value==='81002'||
    [...document.querySelectorAll('[name=pin-matches]')].some(n=>n.offsetWidth&&n.value==='81002'));
  await click('Add match');
  assert.match(await field('pin-ids').inputValue(),/81001, 81002/);
  await click('Link pair');
  await field('geo-color').fill('#fd6bbf');await field('geo-width').fill('3');
  await verify(2);
  if(skyStyles){
    const renderer=await l('#sky').getAttribute('data-renderer');
    assert.equal(renderer,canvasOnly?'canvas2d':'webgl2');
    const inspect=(id='81002')=>api('inspectMarker',id);
    const shown=async(id,visible)=>{
      await page.waitForFunction(async([id,visible])=>(await orbitalGraphics.inspectMarker(id)).drawn===visible,[id,visible]);
      return inspect(id);
    };
    await l('#appearance-form [name=color]').selectOption('orbit');
    await open('Catalog styles');
    await field('LEOColor').fill('#05acfa');
    assert.equal((await shown('81002',true)).rendered.color,'#05acfa');
    assert.equal((await inspect()).orbit,'LEO');
    await field('pin-ids').fill('81001, 81002');
    await field('pin-name').fill('Kestrel pair');await click('Style group');
    await field('fleet-color').fill('#ff21de');
    await field('fleet-resize').check();await field('fleet-size').fill('19');
    await field('fleet-filter').selectOption('fleet:Kestrel pair');
    await field('fleet-inspect').fill('81002');
    await ui.getByText(/Color #ff21de from Kestrel pair.*19 px from Kestrel pair/i).waitFor();
    assert.equal((await inspect()).rendered.diameter,19);
    assert.equal((await inspect('81003')).excluded,true);
    await page.waitForFunction(()=>document.querySelector('#count').textContent==='2');
    await field('catalog-id').fill('81001');
    await field('catalogOverride').check();
    await field('catalogColor').fill('#39fbb3');
    await field('catalogSize').fill('17');
    const first=await inspect('81001');
    assert.equal(first.featured,true);assert.equal(first.rendered.color,'#39fbb3');
    assert.equal(first.rendered.diameter,17);
    await field('catalogVisible').uncheck();
    assert.equal((await shown('81001',false)).visible,false);
    await field('catalog-id').fill('81002');
    await field('catalog-saved').selectOption('81001');
    await field('catalogVisible').check();
    await shown('81001',true);
    await field('fleet-inspect').evaluate(n=>n.scrollIntoView({block:'center'}));
    await page.screenshot({path:dir+'/sky-markers-'+renderer+'.png'});
    await l('#appearance-form [type=submit]').click();
    await api('styleSky',{geometry:[]});
    await api('livePins','ready');
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Kestrel sky',orbitalGraphics.status(),['catalog']));
    await writeFile(dir+'/Kestrel-sky.display.json',JSON.stringify(preset,null,2));
    await image('groups-'+renderer);
    await l('#open-appearance').click();await open('Group markers');
    await field('fleet-visible').selectOption('false');
    await l('#appearance-form [type=submit]').click();
    assert.equal((await shown('81002',false)).visible,false);
    await page.waitForFunction(()=>document.querySelector('#count').textContent==='1');
    assert.equal((await inspect('81001')).drawn,true);
    await image('groups-'+renderer+'-solo');
    await l('#open-appearance').click();await open('Catalog styles');await click('Reset catalog styles');
    await l('#appearance-form [type=submit]').click();
    assert.equal((await shown('81002',true)).rendered.color,'#64deff');
    await api('applyDisplayPreset',preset);
    assert.equal((await inspect()).rendered.color,'#ff21de');
    await api('styleSky',{color:'speed',size:'range'});
    assert.equal((await inspect()).rendered.color,'#ff21de');
    assert.deepEqual((await api('status')).appearance,{color:'speed',size:'range'});
    await api('applyDisplayPreset',preset);
    assert.deepEqual((await api('status')).appearance,{color:'orbit',size:'standard'});
    assert.equal(await l('#appearance-form [name=color]').inputValue(),'orbit');
    await assert.rejects(api('styleSky',{color:'bad'}),/color and size/);
    await l('#open-earth').click();await globeReady(page);
    assert.equal((await inspect()).style.size,null);
    await api('applyDisplayPreset',preset);
    assert.equal((await inspect()).style.size,19);
    console.log(renderer,'GUI, visibility, inspection, reset and sky to globe transfer passed.');
  }else if(groups){
    await field('pin-ids').fill('');
    await field('pin-search').fill('tern');
    await field('pin-type').selectOption('payload');await field('pin-orbit').selectOption('LEO');
    await click('Add all 36 matches');
    await page.waitForFunction(()=>document.querySelector('#live-graphics [name=pin-ids]').value.includes('82036'));
    const ids=await api('catalogIds',{query:'tern',type:'payload',orbit:'LEO'});
    assert.equal(ids.length,36);assert.deepEqual((await field('pin-ids').inputValue()).split(', '),ids);
    await field('pin-name').fill('Survey');await click('Style group');
    await field('fleet-color').fill('#ff21de');
    await field('fleet-resize').check();await field('fleet-size').fill('13');
    await field('pin-groups').selectOption('');
    await field('pin-ids').fill(ids.slice(0,12).join(' '));
    await field('pin-name').fill('Priority');await click('Style group');
    await field('fleet-color').fill('#39fbb3');
    await field('fleet-inspect').fill('82002');
    await ui.getByText(/Color #39fbb3 from Priority.*13 px from Survey/i).waitFor();
    const inspect=()=>api('inspectMarker','norad:82002');
    const initial=await inspect();
    assert.equal(initial.style.size,13);assert.equal(initial.style.color,'#39fbb3');
    assert.equal(initial.inCatalog,true);assert.equal(initial.orbit,'LEO');
    assert.equal((await api('livePins')).total,2);
    await field('fleet-visible').selectOption('false');assert.equal((await inspect()).style.visible,false);
    await field('fleet-enabled').uncheck();assert.equal((await inspect()).style.visible,true);
    await field('fleet-enabled').check();await field('fleet-visible').selectOption('');
    await ui.getByRole('button',{name:'Move up',exact:true}).last().click();
    assert.equal((await inspect()).style.color,'#ff21de');
    await ui.getByRole('button',{name:'Move down',exact:true}).first().click();
    assert.equal((await inspect()).style.color,'#39fbb3');
    await ui.getByText(/Color #39fbb3 from Priority.*13 px from Survey/i).evaluate(n=>n.scrollIntoView({block:'end'}));
    await page.screenshot({path:dir+'/pins-group-editor.png'});
    await l('#layer-close').click();
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Survey markers',orbitalGraphics.status(),['catalog']));
    await writeFile(dir+'/Survey-groups.display.json',JSON.stringify(preset,null,2));
    assert.equal(preset.fleets.length,2);
    await api('styleLive',{geometry:[]});await api('livePins','ready');
    assert.equal((await api('livePins')).total,0);
    await image('groups-globe');
    await l('#world-view').click();await l('#world-map').waitFor();
    assert.equal((await inspect()).style.size,null);
    await api('applyDisplayPreset',preset);
    assert.equal((await inspect()).style.color,'#39fbb3');
    await image('groups-map');
    await l('#map-options').click();await open('Group markers');
    await field('fleet-filter').selectOption('fleet:Priority');
    await l('#layer-close').click();
    assert.equal((await api('inspectMarker','82020')).excluded,true);
    assert.equal((await inspect()).visible,true);
    await image('groups-solo');
    await api('styleLive',{objects:{82002:{color:'#f9aa10',size:9,visible:false}}});
    assert.equal((await inspect()).sources.color,'norad:82002');
    await page.reload({waitUntil:'domcontentloaded'});await globeReady(page);
    assert.equal((await inspect()).style.color,'#39fbb3');
    await l('#map-options').click();await open('Catalog styles');await click('Reset catalog styles');
    assert.equal((await inspect()).style.size,null);
    assert.equal((await api('status')).display.fleets.length,2);
    console.log('36 catalog members, 12 overlapping, 2 projections, precedence, hide, reorder, snapshot, preset and reset passed.');
  }else if(telemetry){
    await field('pin-ids').fill('81003');await click('Pin readout');
    assert.equal(await field('blockSubject').inputValue(),'norad:81003');
    await field('blockText').fill('{name} · Light time\n{range|1} km   ·   {elevation|1}°');
    await field('blockAnchor').selectOption('bottom-left');
    await open('Layout & content');
    await field('panel-kind').selectOption('trend');
    assert.equal(await field('panel-sampling').inputValue(),'window');
    await field('panel-source').selectOption('value:@live:delay');
    await field('panel-unit').selectOption('ms');
    await field('panel-seconds').fill('900');await field('panel-ahead').fill('50');
    await field('panel-condition').selectOption('@live:approaching');
    await field('blockSubject').selectOption('norad:81002');
    await field('pin-ids').fill('81003');await click('Pin readout');
    await field('blockText').fill('{name}   /   {altitude|1} km\nIllumination  {value:@live:sunlight|2}');
    await field('blockAnchor').selectOption('top-right');
    await field('blockWhen').selectOption('@live:visible');
    if(sky){
      await field('blockInk').fill('#70ff91');
      await ui.locator('summary').filter({hasText:'Layout & content'}).last().click();
      await field('panel-object').selectOption('norad:81001');
      await field('panel-x').fill('6');await field('panel-y').fill('-7');
    }
    if(sky)await l('#appearance-form [type=submit]').click();
    else await l('#layer-close').click();
    await api('livePins','ready');
    const check=async()=>{
      const s=await page.evaluate(async()=>{
        const before=performance.now();
        do{
          const s=await orbitalGraphics.readouts();
          if(s.blocks.at(-2)?.footer?.includes('ms')&&s.blocks.at(-1)?.visible)return s;
          if(performance.now()-before>4500)throw Error('Missing telemetry '+JSON.stringify(s));
          await new Promise(requestAnimationFrame);
        }while(true);
      });
      const [a,b]=s.blocks.slice(-2);
      assert.equal(a.recordId,'81002');assert.match(a.text,/Kestrel 2/);
      assert.equal(b.recordId,'81003');assert.match(b.text,/Kestrel 3/);
      assert.equal(b.attachment,sky?'norad:81001':'');
      assert.doesNotMatch(a.text+b.text,/—/);
      const t=Math.round(s.time),r=Math.PI/180;
      const km=lib.ecfToLookAngles({latitude:observer.latitude*r,longitude:observer.longitude*r,height:0},
        lib.eciToEcf(position(1,t),lib.gstime(t/864e5+2440587.5))).rangeSat;
      assert.ok(a.text.includes(km.toFixed(1)+' km'),JSON.stringify(s));
      assert.ok(a.footer.includes((km/299.792458).toFixed(2)+' ms'),JSON.stringify(s));
      console.log(s);
    };
    await check();
    if(sky){
      const s=await page.evaluate(async()=>orbitalGraphics.readouts({diagnostics:true,waitForRender:true,signal:AbortSignal.timeout(5000)}));
      assert.equal(s.diagnostics.at(-1).attachment,'norad:81001');
      assert.equal(s.diagnostics.at(-1).state,'visible');
      const sample=await page.evaluate(async()=>{
        let frame;
        await orbitalGraphics.capture({format:'png',width:420,height:420,fit:'map',annotations:true},{onFrame:r=>{frame=r;}});
        return {epoch:frame.time,time:frame.readouts.time,card:frame.readouts.diagnostics.at(-1)};
      });
      assert.equal(sample.epoch,sample.time);
      assert.equal(sample.card.text.includes('Kestrel 3'),true);
      console.log('Readout sky frame',sample);
      await l('#sky-dismiss').click();
      await check();
    }
    await image(sky?'telemetry-sky':'telemetry');
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Status',orbitalGraphics.status(),['annotations']));
    if(!sky){
      await l('#world-view').click();await l('#world-map').waitFor();
      await api('applyDisplayPreset',preset);
      await api('livePins','ready');await check();
      await l('#map-options').click();await open('2D map lines');
      await field('gridSpacing').fill('0');await field('gridLabels').check();
      await field('gridLabelSize').fill('12');await field('gridLabelColor').fill('#ffe3ac');
      await field('statesWidth').fill('1.25');await field('statesColor').fill('#a7eddb');
      await l('#layer-close').click();
      const style=(await api('status')).display;
      assert.equal(style.gridSpacing,0);assert.equal(style.gridLabels,true);
      assert.equal(style.gridLabelColor,'#ffe3ac');assert.equal(style.statesWidth,1.25);
      const saved=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Live lines',orbitalGraphics.status(),['cartography']));
      await l('#map-options').click();await open('2D map lines');await click('Reset map lines');
      await l('#layer-close').click();assert.equal((await api('status')).display.gridSpacing,30);
      await api('applyDisplayPreset',saved);assert.equal((await api('status')).display.gridSpacing,0);
      console.log('Live map style edits, reset and preset passed');
      await image('telemetry-map');
    }
    await api('applyDisplayPreset',preset,{remap:{'norad:81002':'norad:81001'}});
    await api('livePins','ready');
    await page.getByText(/Kestrel 1 · Light time/).first().waitFor();
    const report=await api('readouts');
    assert.equal(report.blocks.at(-2).recordId,'81001');
    assert.equal(report.blocks.at(-1).recordId,'81003');
  }else if(movingDashes){
    await field('pin-ids').fill('81001 81002');
    await field('pin-name').fill('Drift');
    await click('Pin path');
    await field('path-units').selectOption('minutes');
    await field('path-past').fill('12');await field('path-future').fill('12');
    await field('path-dash').selectOption('custom');
    await field('path-dashPattern').fill('12 6 3 6');
    await field('path-dashRate').fill('-6.75');
    await field('path-dashCap').selectOption('butt');
    for(const k of ['pastColor','futureColor'])await field('path-'+k).fill('#ff14e1');
    await field('path-maskCrossings').check();
    await field('path-eventLabels').selectOption('utc');
    await open('Along-track effects');
    for(const [effect,id,low,high,min,max] of [['width','@elevation',0,45,2,7],['opacity','@lightTime',1,10,100,70]]){
      await click('＋ Add path effect');
      await field('path-effect-effect').selectOption(effect);
      await field('path-effect-id').selectOption(id);
      for(const [k,value] of Object.entries({low,high,min,max}))await field('path-effect-'+k).fill(String(value));
    }
    await open('On-screen text');
    await open('Legend position and style');
    await field('legendAnchor').selectOption('bottom-right');
    await field('legendWidth').fill('270');
    await field('legendInk').fill('#ffdc9e');
    await field('legendBackground').fill('77');
    await l('#appearance-form [type=submit]').click();
    await api('livePins','ready');
    await page.waitForFunction(async()=>{
      const e=await orbitalGraphics.pathEvents();
      return !e.partial&&e.groups.length===4;
    });
    checkPasses(await api('pathEvents'),0);
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Pass motion',orbitalGraphics.status(),['paths','catalog','annotations']));
    assert.equal(preset.display.paths[0].dashRate,-6.75);
    assert.equal(preset.display.paths[0].effects.length,2);
    assert.equal(preset.display.legendAnchor,'bottom-right');
    assert.equal(preset.display.legendWidth,270);
    assert.equal(preset.display.legendBackground,77);
    assert.equal(preset.display.legendInk,'#ffdc9e');
    await l('.map .of-readouts .bottom-right>.sd-bindings').waitFor();
    await writeFile(dir+'/Drift.display.json',JSON.stringify(preset,null,2));
    const ink=await image('pass-motion');
    console.log('Drift magenta pixels',ink);assert.ok(ink>200);
  }else if(passes){
    await field('pin-ids').fill('81001 81002');
    await field('pin-name').fill('Overhead');
    await click('Pin path');
    await field('path-units').selectOption('minutes');
    await field('path-past').fill('20');await field('path-future').fill('20');
    await field('path-width').fill('2.5');
    await field('path-quantity').selectOption('@elevation');
    assert.equal(await field('path-high').inputValue(),'90');
    await field('path-pastColor').fill('#68daff');
    await field('path-futureColor').fill('#fa72b5');
    await field('path-maskCrossings').check();
    await field('path-eventLabels').selectOption('utc');
    await field('path-eventRadius').fill('5');
    await l('#appearance-form [type=submit]').click();
    await api('livePins','ready');
    const settled=()=>page.evaluate(async()=>{
      const start=performance.now();
      do{
        const s=await orbitalGraphics.pathRendering();
        if(s.targets===2&&!s.partial&&s.pagesDrawn>0&&s.time!==null)return;
        if(performance.now()-start>8000)throw Error('Unfinished sky paths '+JSON.stringify(s));
        await new Promise(requestAnimationFrame);
      }while(true);
    });
    await settled();
    checkPasses(await api('pathEvents'),0);
    const firstPasses=(await api('status')).display.paths;
    await api('styleSky',{paths:firstPasses.map(p=>({...p,quantity:'@sunlight',low:0,high:100,unit:'%',umbra:true,penumbra:true}))});
    await settled();
    const solar=await api('pathEvents',{waitForRender:true,includeStatus:true});
    assert.ok(!solar.partial&&solar.groups.length>=4);
    for(const {closest:m} of solar.groups){
      assert.ok(m.sunlightPercent>=0&&m.sunlightPercent<=100&&Number.isFinite(m.solarClearanceDeg));
    }
    console.log('Live sky lighting at visible events',solar.groups.map(g=>[g.closest.label,g.closest.sunlightPercent]));
    await image('solar-sky');
    await api('styleSky',{paths:firstPasses});await settled();
    await l('#open-appearance').click();
    await l('#sky-mask-elevation').fill('7.25');await l('#sky-mask-elevation').blur();
    await open('Motion trails');
    await field('maskOpacity').fill('64');
    await field('maskColor').fill('#f1bb79');
    await l('#appearance-form [type=submit]').click();await settled();
    assert.equal((await api('status')).display.maskOpacity,64);
    assert.equal((await api('status')).camera.minElevation,7.25);
    checkPasses(await api('pathEvents'),7.25);
    await assert.rejects(api('styleSky',{minElevation:105}),/sky mask/);
    await l('#open-filters').click();await l('#elevation-filter').fill('15');
    await l('#filters-dialog [type=submit]').click();await settled();
    const events=checkPasses(await api('pathEvents'),15);
    await api('styleSky',{blocks:[{text:'Elevation limit {minElevation|0}°',anchor:'bottom-left'}]});
    await page.getByText('Elevation limit 15°',{exact:true}).waitFor();
    await settled();
    await image('passes');
    const originalPaths=(await api('status')).display.paths;
    await l('#browse-objects').click();await l('#find-object').fill('81001');
    await l('#objects-dialog li button').filter({hasText:'81001'}).first().click();
    await api('styleSky',{paths:[{target:'@selected',units:'minutes',past:20,future:20,
      quantity:'@lightTime',unit:'ms',high:10,maskCrossings:true}]});
    const waitForSubject=member=>page.evaluate(async member=>{
      const start=performance.now();
      do{
        const events=await orbitalGraphics.pathEvents();
        if(!events.partial&&events.groups.length===2&&events.groups.every(g=>g.closest.member===member))return;
        if(performance.now()-start>5000)throw Error('Expected selected passes for '+member+' '+JSON.stringify(events));
        await new Promise(requestAnimationFrame);
      }while(true);
    },member);
    await waitForSubject('sat:81001');
    await l('#browse-objects').click();await l('#find-object').fill('81002');
    await l('#objects-dialog li button').filter({hasText:'81002'}).first().click();
    await waitForSubject('sat:81002');
    await l('#sky-dismiss').click();
    await api('styleSky',{paths:originalPaths});
    await api('livePins','ready');await settled();
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Overhead',orbitalGraphics.status(),['paths']));
    await writeFile(dir+'/Overhead.display.json',JSON.stringify(preset,null,2));
    assert.equal(preset.fleets[0].name,'Overhead');
    assert.equal((await api('pathRendering',{action:'cancel'})).canceled,true);
    assert.equal((await api('pathEvents')).groups.length,0);
    await assert.rejects(api('capture',{format:'png',width:600,height:600}),/Resume sky paths/);
    await api('pathRendering',{action:'resume'});await settled();
    await api('styleSky',{paths:[],fleets:[]});assert.equal((await api('pathRendering')).targets,0);
    await api('applyDisplayPreset',preset);await api('livePins','ready');await settled();
    const target=events.at(-1);
    await l('#sky').click({position:{x:target.x,y:target.y},modifiers:['Shift']});
    const detail=page.getByRole('dialog',{name:'Path event details'});
    await detail.waitFor();await page.screenshot({path:dir+'/pins-crossing.png'});
    await detail.getByRole('button',{name:'Pause at event'}).click();
    await page.waitForFunction(t=>Math.abs(orbitalGraphics.status().time-t)<2,target.time);
    await settled();checkPasses(await api('pathEvents'),15);
    assert.equal((await api('pathEvents')).time,Math.floor(target.time));
    await image('paused-pass');
    await movieCheck();
    const move=async(lat,lon)=>{
      await l('#location').click();
      await l('#location-form [name=latitude]').fill(String(lat));
      await l('#location-form [name=longitude]').fill(String(lon));
      await l('#apply-location').click();
      await l('#location-dialog').waitFor({state:'hidden'});
      await settled();
      assert.equal((await api('pathEvents')).time,Math.floor(target.time));
      console.log('After move',await page.evaluate(async()=>{
        const events=await orbitalGraphics.pathEvents(),status=await orbitalGraphics.pathRendering();
        return {time:events.time,events:events.groups.length,status};
      }));
    };
    await move(-observer.latitude,observer.longitude+(observer.longitude<0?180:-180));
    assert.equal((await api('pathEvents')).groups.length,0);
    await move(observer.latitude,observer.longitude);
    checkPasses(await api('pathEvents'),15);
  }else if(sky){
    await field('pin-ids').fill('81002');await click('Link to observer');
    await field('geo-color').fill('#91efff');
    await l('#appearance-form [type=submit]').click();
    await l('#sky-dismiss').click();
    await verify(2);
    await image('sky');
  }else{
    await field('pin-name').fill('Survey wing');
    await field('pin-ids').fill('81001 81002, 81003, 81002');
    await field('pin-search').evaluate(n=>n.scrollIntoView({block:'start'}));
    await page.screenshot({path:dir+'/pins-editor.png'});
    await click('Pin path');
    assert.equal(await field('path-target').inputValue(),'fleet:Survey wing');
    assert.equal(await field('path-head').inputValue(),'name');
    await field('path-headColor').fill('#fff0a4');
    await field('path-headRadius').fill('4');
    await field('path-past').fill('.12');await field('path-future').fill('.24');
    await field('path-width').fill('2');
    await verify(3);
    await field('pin-ids').fill('81001 81002 81003 81004');
    await click('Save group');await verify(4);
    await click('Remove group');
    await ui.getByText(/remove paths using this group/).waitFor();
    await l('#layer-close').click();
    await l('#globe-find').click();await l('#globe-query').fill('81007');
    await l('#globe-results button').filter({hasText:/81007/}).first().click();
    await l('#orbit-norad').filter({hasText:/81007/}).waitFor({state:'attached'});
    await verify(4);
    const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Kestrel wing',orbitalGraphics.status(),['geometry','paths']));
    assert.equal(preset.fleets[0].members.length,4);
    await writeFile(dir+'/Kestrel.display.json',JSON.stringify(preset,null,2));
    await image('globe');
    await l('#world-view').click();await l('#world-map').waitFor();
    assert.equal((await api('livePins')).total,0);
    await api('applyDisplayPreset',preset);await verify(4);
    await image('map');
    const stats=await api('pathRendering');
    assert.equal(stats.targets,4);console.log('Path stats',stats);
    await l('#map-options').click();await open('Display presets');
    const [file]=await Promise.all([page.waitForEvent('filechooser'),click('Open JSON')]);
    const incoming=JSON.stringify(preset).replaceAll('Survey wing','Foreign wing');
    await file.setFiles({name:'incoming.json',mimeType:'application/json',buffer:Buffer.from(incoming)});
    await field('preset-source-fleet:Foreign wing').selectOption('fleet:Survey wing');
    await click('Apply to view');
    await ui.getByText(/Applied to this view/).waitFor();
    assert.equal(await field('path-target').inputValue(),'fleet:Survey wing');
    await l('#layer-close').click();await verify(4);
    await api('styleLive',{paths:[{target:'norad:99999'}]});
    await assert.rejects(api('livePins','ready'),/99999/);
    await assert.rejects(api('capture',{format:'png',width:640,height:380}),/99999/);
    await api('applyDisplayPreset',preset);await verify(4);
    await page.reload({waitUntil:'domcontentloaded'});await globeReady(page);
    await verify(4);
  }
  }
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors.slice(0,2),await page?.evaluate(()=>[...document.querySelectorAll('.of-pin-edit [role=status]')].map(n=>n.textContent)).catch(()=>{}));
  await page?.screenshot({path:dir+'/pins-error-'+(sky?'sky':'earth')+'.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
