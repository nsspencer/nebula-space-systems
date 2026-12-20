import {spawn} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
const dir='output/Product-audit/runs';
await mkdir(dir,{recursive:true});
const tasks=['coastal-mission','mission-targeting','downlink','pnt','radiation','estimation','coverage-journey','derived-journey','rf-study','studio-navigation','live-navigation','coverage-stream','fleet-render','wide-reports','portable-study'];
const extra=['analysis-api','architecture','studio-monitor','model-inputs','studio-recovery','client-compute'];
for(const name of (process.argv.includes('--extra')?extra:tasks)){
 const t=Date.now();
 const p=spawn(process.execPath,['tests/'+name+'.browser.mjs',...(name==='derived-journey'?['--shots']:[])],{windowsHide:true});
 let out=''; for(const stream of [p.stdout,p.stderr])stream.on('data',v=>out+=v);
 const status=await new Promise(r=>p.on('close',r));
 const record={name,status,elapsedMs:Date.now()-t,log:out};
 await writeFile(dir+'/'+name+'.json',JSON.stringify(record,null,2));
 console.log(name,status,record.elapsedMs);
}
