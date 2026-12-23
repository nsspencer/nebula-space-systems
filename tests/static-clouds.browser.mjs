// Optional live test after build:pages. Runs just the real browser weather
// worker, without creating a WebGL scene or depending on a local weather API.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {launchOptions} from './live-navigation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {preview} from '../hosting/preview.mjs';

guardGraphics(import.meta.url);
const app=await preview(0,'.orbital-cache/pages-public');
const browser=await chromium.launch({...launchOptions,args:['--disable-gpu']});
try {
  const page=await browser.newPage();
  await page.route('**/favicon.ico',route=>route.fulfill({status:204}));
  page.on('console',m=>console.log(m.text().slice(0,180)));
  await page.goto(app.url+'/404.html');
  const result=await page.evaluate(async()=>{
    const worker=new Worker('/weather-tracker.mjs',{type:'module'});
    const start=performance.now();
    const receive=msg=>new Promise((resolve,reject)=>{
      worker.onerror=e=>reject(Error(e.message));
      worker.onmessage=e=>resolve(e.data);
      worker.postMessage(msg);
    });
    try{
      await receive({polar:true});
      while(performance.now()-start<126000){
        const {weather}=await receive({acquire:true});
        const {polar}=await receive({polar:true});
        const names=Object.keys(weather.observations??{});
        console.log(Math.round((performance.now()-start)/1000)+'s '+weather.status+' '+names.join(', '));
        if(names.length===5 && polar.north.length && polar.south.length){
          const {raster}=await receive({...weather.tracking,compact:true,textureLimit:2048});
          const {coverage,width,height}=raster;
          const bands=[];
          for(const lon of [-60,0,45,85,89,90,91,95,105,145,-145]){
            let valid=0,cloudy=0;
            for(let j=0;j<height;j++){
              const v=coverage[j*width+Math.floor((lon+180)*width/360)];
              if(v)valid++;
              if(v>15)cloudy++;
            }
            bands.push({lon,valid,cloudy});
          }
          const polarBands=[-85,-75,75,85].map(lat=>{
            const start=Math.floor((lat+90)*width/360)*width;
            return raster.coverage.subarray(start,start+width).filter(x=>x>10).length;
          });
          return {bands,observations:weather.observations,polar,polarBands,footprint:raster.footprint};
        }
        await new Promise(resolve=>setTimeout(resolve,2000));
      }
      throw Error('Did not receive all five live sectors');
    }finally{worker.terminate();}
  });
  console.table(result.bands);
  console.log(result.observations);
  console.log(result.polar,result.polarBands,result.footprint);
  assert.ok(result.polarBands.every(n=>n>0));
  assert.ok(result.footprint.combined>result.footprint.geo);
  assert.ok(result.bands.every(b=>b.valid>550 && b.cloudy>0));
}finally{await browser.close();await app.close();}
