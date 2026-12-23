import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {preview} from '../hosting/preview.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,globeReady} from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const local=process.env.ORBIT_TEST_GLOBE==='local';
const pages=process.env.ORBIT_TEST_GLOBE==='pages';
const app=local?await (await import('../server.mjs')).start({host:'127.0.0.1',port:0,
  offline:true,preloadCatalog:false,cache:'.orbital-cache/hosting-test'}):await preview(0,pages?'.orbital-cache/pages-public':undefined);
const browser=await chromium.launch(launchOptions);
const errors=[], requests=[];
try {
  if(!local)for(const path of ['/api/catalog','/observer.json','/server.mjs','/.git/config']) {
    assert.equal((await fetch(app.url+path)).status,404);
  }
  const inspector=await fetch(app.url+'/inspect');
  assert.equal(inspector.status,200);
  assert.match(inspector.headers.get('content-type'),/^text\/html/);
  assert.match(await inspector.text(),/<title>Project inspector · Nebula Space Systems<\/title>/);
  const page=await browser.newPage({viewport:{width:960,height:640},reducedMotion:'reduce'});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.url().startsWith(app.url)&&r.status()>=400)errors.push(r.status()+' '+r.url());});
  page.on('request',r=>{if(r.url().startsWith(app.url))requests.push(new URL(r.url()).pathname);});
  page.on('console',m=>{if(m.type()==='error'&&!/net::ERR|403 \(Forbidden\)/.test(m.text()))console.log(m.text().slice(0,200));});
  await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
  if(local || pages || process.env.ORBIT_TEST_GLOBE==='1') {
    const mode=local?'local':pages?'pages':'static';
    const now=Date.UTC(2026,11,22,15),publishedAt=new Date(now).toISOString();
    await page.clock.setFixedTime(now);
    const seed={publishedAt,fetchedAt:publishedAt,elements:[]};
    const full={...seed,elements:[['25544','ISS',now,15.5,.001,51,40,0,0,0,0,0]]};
    if(local){
      await page.route('**/api/catalog',r=>r.fulfill({json:{elements:full.elements,objects:{},owners:{},sources:[],offline:true,version:now}}));
      await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Greenwich',latitude:51.4779,longitude:-.0015,heightKm:.046},imagery:'direct'}}));
      await page.route('**/api/updates',r=>r.fulfill({status:204}));
    }
    await page.route('**/feeds/catalog.json',r=>r.fulfill({json:{full,active:seed,labels:{objects:{},owners:{}},version:now}}));
    await mkdir('output/static-preview',{recursive:true});
    for(const view of ['globe','map']) {
      await page.goto(app.url+'/?earthMemory=compact&view='+view);
      await globeReady(page);
      if(pages)assert.ok(await page.evaluate(async()=>{
        const {releaseAssets}=await import('/site-mode.mjs');
        const {cloudReadout}=await import('/orbit-imagery.mjs');
        return releaseAssets.referenceClouds||cloudReadout({status:'reference'},Date.now()).label==='Clouds unavailable';
      }));
      if(view==='map')await page.locator('#world-map').waitFor({timeout:15000});
      await page.waitForTimeout(1600);
      await page.screenshot({path:'output/static-preview/'+mode+'-'+view+'.png'});
      assert.deepEqual(errors,[]);
      console.log(mode+' '+view+' ready');
    }
  } else {
    // Exercise the actual header and fonts without starting WebGL at each size.
    await page.route('**/app.mjs',r=>r.fulfill({contentType:'text/javascript',body:''}),{times:1});
    await page.goto(app.url+'/');
    assert.equal(await page.title(),'Nebula Space Systems');
    await page.evaluate(async()=>{
      const {decodePNG,packMeteosat}=await import('/static-weather.mjs');
      const {packChannels}=await import('/cloud-sources.mjs');
      const width=160,height=304;
      for(const scale of [1,4]){
        const w=width/scale,h=height/scale;
        const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d');
        const blank=await canvas.convertToBlob(),blobs=[];
        for(let k=0;k<2;k++){
          const data=ctx.createImageData(w,h);
          for(let i=0;i<w*h;i++)data.data.set([(i*3+k*65)%256,i%178,0,i<(k+1)*w*3?0:255],4*i);
          ctx.putImageData(data,0,0);
          blobs.push(await canvas.convertToBlob());
        }
        const reference=packChannels(...await Promise.all(blobs.map(blob=>decodePNG(new Response(blob),w,h,width,height))));
        const packed=await packMeteosat(blobs,width,height);
        if(reference.length!==packed.length||reference.some((v,i)=>v!==packed[i]))throw Error('Cloud strips differ at scale '+scale);
        await packMeteosat([blobs[0],blank],width,height).then(()=>{throw Error('Accepted empty mask');},e=>{
          if(e.message!=='Incomplete scan')throw e;
        });
      }
    });
    await page.evaluate(()=>{
      document.body.classList.remove('starting');
      const globe=document.querySelector('#orbit-view');
      globe.hidden=false;
      globe.classList.add('globe-mode');
      document.querySelector('#orbit-time').textContent='14 DEC 2026 04:57:20 UTC';
    });
    for(const width of [320,375,390,480,600,821,960,1366]){
      await page.setViewportSize({width,height:720});
      const layout=await page.evaluate(async()=>{
        await document.fonts.ready;
        const name=document.createRange();
        name.selectNodeContents(document.querySelector('#projects span').firstChild);
        const box=name.getBoundingClientRect();
        const overlaps=['.orbit-clock','.orbit-view-controls'].filter(selector=>{
          const rect=document.querySelector(selector).getBoundingClientRect();
          return rect.width && rect.left<box.right && rect.top<box.bottom && rect.bottom>box.top;
        });
        return {name:name.toString(),visible:box.width>0 && box.left>=0 && box.right<=innerWidth,overlaps};
      });
      assert.deepEqual(layout,{name:'Nebula Space Systems',visible:true,overlaps:[]},'Header at '+width+'px');
    }
    await page.setViewportSize({width:960,height:640});
    await page.goto(app.url+'/?view=sky');
    await page.locator('canvas[data-propagator]').first().waitFor({state:'attached',timeout:25000});
    await page.locator('[data-projects]:visible').first().click({timeout:5000});
    await page.locator('#mission[open]').waitFor({timeout:10000});
    assert.ok(requests.includes('/feeds/catalog.json'));
    await page.evaluate(async()=>{
      await import('/studio.mjs');
      await import('/orbit-scene.mjs');
      const {creditLandImage}=await import('/orbit-imagery.mjs');
      const canvas=document.createElement('canvas');
      const hasInk=()=>canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some(x=>x);
      creditLandImage(canvas,canvas);
      if(hasInk())throw Error('Unexpected land credit');
      canvas.dataset.meteosat='2026';
      creditLandImage(canvas,canvas);
      if(!hasInk())throw Error('Missing cloud credit');
      delete canvas.dataset.meteosat;
      canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
      canvas.dataset.eox='2016';
      creditLandImage(canvas,canvas);
      if(!hasInk())throw Error('Missing land credit');
      const {staticSite,reliefGrid}=await import('/site-mode.mjs');
      if(!staticSite || (await reliefGrid('overview')).length<100000)throw Error('Relief grid not ready');
    });
    console.log('Static bundled catalog, sky, editor, scene modules and terrain OK');
    await page.goto(app.url+'/credits.html');
    for(const link of await page.locator('a[href^="/"]').evaluateAll(links=>links.map(a=>a.href))){
      assert.ok((await fetch(link)).ok,link);
    }
    // Exercise the worker's actual parser and cache, including a failed
    // provider and a second tab reopening with no provider access.
    const old=new Date(Date.now()-72*3600000).toISOString();
    const seed={publishedAt:old,fetchedAt:old,elements:[]};
    const full={...seed,elements:[['25544','ISS',Date.parse(old),15.5,.001,51,40,0,0,0,0,0]]};
    const headers={'Access-Control-Allow-Origin':'*'};
    let releases=0;
    const fresh=new Date().toISOString();
    const active={publishedAt:fresh,fetchedAt:fresh,elements:[['25544','ISS',Date.parse(fresh),15.5,.001,51,40,0,0,0,0,0]]};
    const upstream=[];
    page.on('request',r=>{if(r.url().startsWith('https://celestrak.org/NORAD/'))upstream.push(r.url());});
    await page.evaluate(()=>caches.delete('orbital-static-feeds-v1'));
    await page.route('**/feeds/revision.json',r=>r.fulfill({json:Math.min(++releases,2)}));
    await page.route('**/feeds/catalog.json',r=>r.fulfill({json:{full,active:releases===1?seed:active,
      labels:{objects:{},owners:{}},version:Date.parse(releases===1?old:fresh)}}));
    await page.evaluate(async()=>{
      const {staticCatalog}=await import('/static-catalog.mjs');
      const base=await staticCatalog(true);
      const live=await staticCatalog(false,base.version);
      if(!(live.elements[0][2]>base.elements[0][2]) || !live.sources[0].cached || live.sources[1].cached)
        throw Error('Expected updated active catalog and cached full catalog');
      if(await staticCatalog(false,live.version)!==null)throw Error('Unexpected duplicate update');
      const reopened=await (await import('/static-catalog.mjs?tab=2')).staticCatalog(true);
      if(reopened.elements[0][2]!==live.elements[0][2])throw Error('Lost cached update');
    });
    assert.deepEqual(upstream,[]);
    console.log('Active revision, partial outage and second tab without provider GP requests OK');
    const archive=gzipSync('OBJECT_NAME,NORAD_CAT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY\nHST,20580,'+new Date().toISOString()+',15.1,.001,28,40,0,0');
    const url='/api/v1/catalog/snapshots/12345678-0000-0000-0000-123456789abc/spacetrack.csv.gz';
    await page.route('https://aboveus.space/api/v1/catalog/manifest.json',r=>r.fulfill({headers,
      json:{version:'test',generatedAt:new Date().toISOString(),files:[{name:'spacetrack.csv.gz',url,sha256:createHash('sha256').update(archive).digest('hex')}]}}));
    await page.route('https://aboveus.space'+url,r=>r.fulfill({headers,body:archive}));
    await page.route('https://celestrak.org/spacedata/*',r=>r.fulfill({headers,body:'DATE,VALUE\n2025-01-01,123'}));
    await page.evaluate(async()=>{
      await caches.delete('orbital-static-feeds-v1');
      const {staticCatalog,environmentTable}=await import('/static-catalog.mjs?tab=3');
      const live=await staticCatalog(false);
      if(!live.elements.some(r=>r[0]==='20580')||live.sources[1].error)throw Error('Missing updated full catalog');
      for(const key of ['space','eop'])if(!(await (await environmentTable(key)).text()).includes('123'))throw Error('Missing daily values');
    });
    assert.deepEqual(upstream,[]);
    console.log('Compressed catalog integrity and environment tables OK');
    const images=new Map();
    for(const [width,height] of [[345,800],[395,800],[1380,3200]]){
      const pixels=Buffer.alloc(width*height);
      for(let i=0;i<pixels.length;i++)pixels[i]=i%width<width/2?80:220;
      images.set(width,await sharp(pixels,{raw:{width,height,channels:1}}).png().toBuffer());
    }
    const time=new Date(Date.now()-600000).toISOString();
    const xml=['msg_fes','msg_iodc'].flatMap(id=>['ir108','clm'].map(k=>
      '<Layer><Name>'+id+':'+k+'</Name><Dimension name="time" default="'+time+'"/></Layer>')).join('');
    // Force the two valid previews to arrive separately, independent of
    // network and decoder speed. The first must already be usable.
    const ocean=Promise.withResolvers();
    await page.exposeFunction('releaseOcean',()=>ocean.resolve());
    await page.route('https://view.eumetsat.int/**',async r=>{
      const url=new URL(r.request().url());
      const headers={'Access-Control-Allow-Origin':'*'};
      if(url.href.includes('GetCapabilities'))return r.fulfill({headers,body:xml});
      const width=Number(url.searchParams.get('WIDTH'));
      if(width===395)await ocean.promise;
      // A missing full-resolution Indian Ocean pair must retain its preview.
      if(!images.has(width))return r.abort();
      return r.fulfill({headers,body:images.get(width),contentType:'image/png'});
    });
    await page.evaluate(async()=>{
      const worker=new Worker('/weather-tracker.mjs',{type:'module'});
      try {
        const receive=msg=>new Promise((resolve,reject)=>{
          worker.onerror=e=>reject(Error(e.message));
          worker.onmessage=e=>resolve(e.data);
          worker.postMessage(msg);
        });
        const settle=async()=>{
          const until=performance.now()+12000;
          do{
            const {weather}=await receive({acquire:true});
            if(!weather)throw Error('Missing weather manifest');
            if(!weather.acquisitionPending)return weather;
            await new Promise(resolve=>setTimeout(resolve,80));
          }while(performance.now()<until);
          throw Error('Cloud acquisition did not finish');
        };
        // Tracking sends a raster first, followed by a motion result. Drain
        // both messages before sending the worker the next request.
        const assemble=weather=>new Promise((resolve,reject)=>{
          let raster;
          worker.onerror=e=>reject(Error(e.message));
          worker.onmessage=({data})=>{
            if(data.raster)raster=data.raster;
            else if(!raster?.coverage?.some(x=>x))reject(Error('No cloud image'));
            else resolve(raster);
          };
          worker.postMessage({...weather.tracking,compact:true,textureLimit:2048});
        });
        const {weather:first}=await receive({acquire:true});
        if(!first?.acquisitionPending||first.previews?.join()!=='Meteosat')throw Error('No early Meteosat preview');
        await assemble(first);
        await window.releaseOcean();
        const weather=await settle();
        if(!weather?.observations?.Meteosat || !weather.observations['Indian Ocean'])throw Error('Missing MSG region');
        if(weather.previews.length!==2)throw Error('Missing initial reduced resolution flag');
        const raster=await assemble(weather);
        if(!raster.coverage[450*1800+265*5])throw Error('Missing Indian Ocean preview');
        await new Promise(resolve=>setTimeout(resolve,8100));
        const updated=await settle();
        if(updated.previews.join()!=='Indian Ocean')throw Error('Incorrect reduced resolution region');
        const [west,east]=updated.tracking.pairs;
        if(west.current===weather.tracking.pairs[0].current || west.time!==weather.observations.Meteosat ||
           east.current!==weather.tracking.pairs[1].current || west.from===west.time)
          throw Error('Preview upgrade or failed-sector retention error');
        const second=await assemble(updated);
        if(!second.coverage[450*1800+265*5])throw Error('Indian Ocean sector lost on upgrade');
      } finally {await window.releaseOcean();worker.terminate();}
      const {default:h5}=await import('/vendor/h5/hdf5_hl.js');
      const {FS}=await h5.ready;
      const file=new h5.File('/scan.nc','w');
      const start=Date.UTC(2025,0,1);
      file.create_attribute('platform_ID','G19');
      file.create_attribute('time_coverage_start',new Date(start).toISOString());
      file.create_attribute('time_coverage_end',new Date(start+20000).toISOString());
      for(const name of ['lat','lon','quality_flag','time_offset_of_first_event','time_offset_of_last_event','area','energy']){
        file.create_dataset({name:'flash_'+name,data:[12]});
      }
      file.close();
      const {decodeFlashes}=await import('/lightning.mjs');
      const scan=await decodeFlashes(FS.readFile('/scan.nc'),19,start);
      if(scan.lat[0]!==12)throw Error('Missing flash');
    });
    console.log('Browser weather worker, cloud raster and HDF5 lightning decoder OK');
  }
  if(!local)assert.deepEqual(requests.filter(p=>/^\/(api|orbit-tiles|orbit-weather)\//.test(p)),[]);
  assert.deepEqual(errors,[]);
} catch(e) {console.error(errors.slice(0,6),requests.slice(-8));throw e;}
finally {await browser.close();await app.close();}
