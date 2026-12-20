import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomInt} from 'node:crypto';
import {importScenario} from '../public/scenarios.mjs';
import assert from 'node:assert/strict';
const root='output/Meridian-Robustness/';
const trade=await readFile(root+'meridian-site-trade.json','utf8');
const c=importScenario(trade).workspace.engineering;
const trials=JSON.parse(await readFile(root+'trade-trials.json','utf8'));
const choices=[];
for(const design of new Set(trials.map(t=>t.design))){
  const rows=trials.filter(t=>t.design===design);
  assert.equal(rows.length,32);
  if(rows.every(t=>t.requested===52&&t.pass&&t.feasible&&t.status==='pass'))choices.push({design,
    worst:Math.min(...rows.map(t=>t.delivered)),latency:rows.reduce((s,t)=>s+t.meanLatencyS,0)/rows.length});
}
choices.sort((a,b)=>b.worst-a.worst||a.latency-b.latency);
const winner=choices[0].design;
assert.equal(winner,'North site');
const station={...c.operations.stations[1],latDeg:-37,lonDeg:175};
const control=['latDeg','lonDeg'].map(k=>({name:'Previous site',path:'operations.stations.1.'+k,value:String(c.operations.stations[1][k]),enabled:true}));
const plan={winner,selectionRule:'Require 32 passes. Maximize minimum on-time count. Break ties by lower average latency of delivered products.',choices,
  station,control,tradeSha256:createHash('sha256').update(trade).digest('hex'),selectionTimeUTC:new Date().toISOString(),
  draws:2048,sampler:'SHA-256',seed:randomInt(1e8,2e9),clockSeed:randomInt(1e8,2e9),scope:'No redesign after observing holdout. Compare the frozen choice with previous station on the same independent draws. Each draw must pass every criterion, requirement, budget and gate. Count invalid draws as failed.'};
await writeFile(root+'freeze.json',JSON.stringify(plan,null,2)+'\n',{flag:'wx'});
console.log(plan);
