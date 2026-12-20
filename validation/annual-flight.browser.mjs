// Blind browser propagation. No Orekit endpoint or state is available during
// these runs. Use the frozen initial design and ideal commands only.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';
const dir=process.argv.includes('--resolution')?'output/Annual-resolution/':'output/Annual-controls/';
await mkdir(dir,{recursive:true});
const hashes={};
async function read(path){
  const text=await readFile(path,'utf8');
  hashes[path]=createHash('sha256').update(text).digest('hex');
  return path.endsWith('.json')?JSON.parse(text):text;
}
for(const name of ['forces','force-data','force-solver','iau','engineering-orbit','nrlmsise'])
  await read('public/'+name+'.mjs');
const {epoch,orbit,record,massKg,commands,thrustN,ispS}=await read('output/Meridian-Orbit/trim.json');
const modes=['central','central-without-srp','plan','trim','without-srp','plan-tight','trim-tight','trim-exact','trim-exact-tight'];
const app=await start({port:0,host:'127.0.0.1',offline:true});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  for(const mode of modes){
    if(process.argv.length>2&&!process.argv.slice(2).includes(mode))continue;
    const page=await browser.newPage();
    await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
    await page.route(app.url+'/check',r=>r.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
    await page.goto(app.url+'/check');
    page.on('console',m=>console.log(mode,m.text()));
    const data=await page.evaluate(async ({mode,...design})=>{
      const {propagateControl}=await import('/annual-checks.mjs');
      const lib=await import('/assets/satellite.mjs');
      const started=performance.now();
      return propagateControl(design,lib,{mode,exactIgnition:mode.startsWith('trim-exact'),onProgress:({day})=>
        console.log(day+' days in '+((performance.now()-started)/1000).toFixed(2)+' s')});
    },{mode,epoch,orbit,record,massKg,commands,thrustN,ispS});
    await writeFile(dir+'browser-'+mode+'.json',JSON.stringify({...data,hashes},null,2));
    await page.close();
  }
}finally{await browser?.close();await app.close();}
