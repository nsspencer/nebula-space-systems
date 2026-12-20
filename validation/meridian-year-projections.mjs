// Prepare the GUI replays only when their detailed flight file is ready.
// This process never computes metrics, modifies the flight, or starts a solver server.
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {spawn} from 'node:child_process';
const root='output/Meridian-Year/';
const work=[['annual','validation'],['reserved','validate-reserved'],['array-year','validate-array'],['array-design','validate-design'],
  ['array-design','outlook'],['array-design','review'],['array-small','validate-small']];
const deadline=Date.now()+7200000;
function run(args){
  return new Promise((resolve,reject)=>{
    const job=spawn(process.execPath,['validation/meridian-year.browser.mjs',...args],{stdio:'inherit',windowsHide:true});
    job.on('exit',n=>resolve(n));job.on('error',reject);
  });
}
while(work.length&&Date.now()<deadline){
  const i=work.findIndex(([source])=>existsSync(root+source+'/transfers.json')&&existsSync(root+source+'/flight.json'));
  if(i===-1){await pause(10000);continue;}
  const [source,key]=work.splice(i,1)[0];
  if(key==='review'&&!existsSync(root+'annual/flight.json')){work.push([source,key]);await pause(10000);continue;}
  const mode=key==='review'?'review':'project';
  const args=[key,'365','10',mode,'validation/meridian-year-'+key+'.json'];
  let code=await run(args);
  if(code!==0){await pause(4000);code=await run(args);}
  if(code!==0){console.error('Failed',key);process.exitCode=1;continue;}
  if(mode==='project'){
    const r=JSON.parse(await readFile(root+key+'/life.json','utf8'));
    const f=JSON.parse(await readFile(root+source+'/flight.json','utf8'));
    if(f.flight.review.manifest.metricSha256!==r.source.metricSha256)throw Error('Different source flight');
    console.log('Verified source',source,'for',key,r.source.metricSha256);
  }
}
if(work.length)throw Error('Annual inputs still unavailable');
