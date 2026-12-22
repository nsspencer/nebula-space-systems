// Optional read-only check of real browser CORS responses. Excluded from CI.
import {chromium} from 'playwright-core';
import {launchOptions} from './live-navigation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {preview} from '../hosting/preview.mjs';
guardGraphics(import.meta.url);
const app=await preview();
const browser=await chromium.launch(launchOptions);
try {
  const page=await browser.newPage();
  await page.route('**/favicon.ico',r=>r.fulfill({status:204}));
  page.on('console',m=>console.log(m.text().slice(0,220)));
  await page.goto(app.url+'/404.html');
  await page.evaluate(async()=>{
    const {get,sectors,candidates,iso,exactScan,validCoverage,EUMET,meteosatTime}=await import('/cloud-sources.mjs');
    const {decodePNG}=await import('/static-weather.mjs');
    const {tileSource}=await import('/orbit-imagery.mjs');
    const {decodeFlashes}=await import('/lightning.mjs');
    const failures=[];
    async function probe(name,callback){
      try {console.log(name+' '+await callback());}
      catch(e){failures.push(name);console.log(name+' '+e.message);}
    }
    for(const layer of ['surface','day','night']){
      await probe(layer,async()=>{
        const {url}=tileSource(layer,...(layer==='surface'?[8,72,137]:[4,4,6]));
        const image=await createImageBitmap(await (await get(url,15000)).blob());
        const size=image.width+'x'+image.height;
        image.close();
        return size;
      });
    }
    await probe('GOES infrared',async()=>{
      const s=sectors[1],times=await candidates(s,null,Date.now());
      const t=times[1]??times[0];
      const url='https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/'+s.id+'_Band13_Clean_Infrared/default/'+iso(t)+'/2km/3/2/2.png';
      const response=await get(url,15000);
      if(!exactScan(response.headers.get('layer-time-actual'),t) || !validCoverage(await decodePNG(response,512,512),512,512))throw Error('Bad infrared scan');
      return iso(t);
    });
    await probe('Meteosat',async()=>iso(meteosatTime(await (await get(EUMET+'?service=WMS&version=1.3.0&request=GetCapabilities',15000)).text(),'msg_fes')));
    await probe('Above Us',async()=>(await (await get('https://aboveus.space/api/v1/catalog/manifest.json',15000)).json()).generatedAt);
    // Never spend a CelesTrak directory check outside the shared publisher.
    await probe('Active snapshot',async()=>(await (await get('/feeds/catalog.json',15000)).json()).active.publishedAt);
    await probe('NOAA GLM',async()=>{
      const bucket='https://noaa-goes19.s3.amazonaws.com/';
      const xml=await (await get(bucket+'?list-type=2&prefix=GLM-L2-LCFA/&max-keys=1',15000)).text();
      const key=xml.match(/<Key>([^<]+)<\/Key>/)[1];
      const [,year,day,h,m,s]=key.match(/_s(\d{4})(\d{3})(\d\d)(\d\d)(\d\d)/);
      const start=Date.UTC(+year,0,+day,+h,+m,+s);
      const scan=await decodeFlashes(new Uint8Array(await (await get(bucket+key,15000)).arrayBuffer()),19,start);
      return iso(start)+' '+scan.lat.length+' flash records';
    });
    if(failures.length)throw Error('Failed providers '+failures.join(', '));
  });
}finally{await browser.close();await app.close();}
