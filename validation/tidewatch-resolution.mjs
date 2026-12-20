// Recompute the six GUI designs on a shared finer grid. Do not reoptimize:
// that would confound case selection with the effect of resolution.
import {readFileSync,writeFileSync} from 'node:fs';
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {importScenario} from '../public/scenarios.mjs';
import {labTradeProject} from '../public/lab-trade.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';
const output=new URL('tidewatch-resolution.json',import.meta.url);
let study;
const project=importScenario(readFileSync(new URL('../output/Tidewatch-fleet-study.json',import.meta.url),'utf8'),{onStudy:s=>study=s});
const results=[];
function check(p,index,spacing,mode='refined',stepSeconds=60){
  const inputs=coverageInputs(p);
  const r=computeCoverage({...inputs,grid:{...inputs.grid,spacing,mode},stepSeconds},satellite);
  const ledger=r.delivery.observations;
  const row={case:index+1,spacing,mode,stepSeconds:mode==='sampled'?stepSeconds:null,cells:r.cells.length,frames:ledger.length,
    ...r.delivery.stats,latencyS:Math.max(...r.cells.map(c=>c.delivery.latencyS??-1))};
  results.push(row);
  console.log(row.case,spacing,mode,stepSeconds,row.deliveredPct,row.latencyS);
}
check(project,-1,1);
check(project,-1,.5);
check(project,-1,.5,'sampled',10);
check(project,-1,.5,'sampled',60);
for(const r of study.result.rows){
  const p=labTradeProject(project,study.recipe,r.index,satellite,r.parameters,astronomy);
  check(p,r.index,.5);
}
if(process.argv.includes('--save'))writeFileSync(output,JSON.stringify(results,null,2)+'\n');
