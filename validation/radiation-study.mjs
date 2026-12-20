// Rerun the example with the browser's own analysis code. Output tables
// contain all cases and depths. See radiation-mission.py for the native test.
import {readFile,writeFile} from 'node:fs/promises';
import * as library from 'satellite.js';
import {importScenario} from '../public/scenarios.mjs';
import {runCases,runRadiation} from '../public/radiation-model.mjs';
import {rowsFor} from '../public/radiation-plots.mjs';
const dir='output/Radiation/';
const p=importScenario(await readFile(dir+'Seven-orbits.json','utf8'));
const c=p.workspace.radiation[p.selectedId];
const records=[p.selectedId,...c.compare].map(id=>p.records.find(r=>r[0]===id));
const {runs}=await runCases(p,records,c,library,undefined,true);
async function save(name,rows){
  const csv=rows.map(row=>row.map(v=>{
    const s=String(v??'');
    return /[,"\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
  }).join(',')).join('\n')+'\n';
  await writeFile(dir+name+'.csv',csv);
}
for(const k of ['trades','matrix','rate','spectrum'])await save(k,rowsFor(runs[0],k,runs,c));
const cadence=[['Orbit','60 s krad(Si)','30 s krad(Si)','15 s krad(Si)','5 s krad(Si)','60 vs 5 s %','30 vs 5 s %','15 vs 5 s %']];
for(const [i,q] of runs.entries()){
  const evaluate=async step=>(await runRadiation(p,records[i],{...c,step,depths:''},library)).focus.total/1000;
  const a=q.focus.total/1000,b=q.refined.total/1000,d=await evaluate(15),f=await evaluate(5);
  const row=[q.name,a,b,d,f,...[a,b,d].map(t=>100*(t/f-1))];
  cadence.push(row);
  console.log(q.name,a.toFixed(3),'krad(Si), 60 vs 5 s',row[5].toFixed(3)+'%');
}
await save('cadence',cadence);
