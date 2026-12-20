// Deterministic evidence secondary to the GUI campaign. Keep these separate from the holdout.
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {readFile,writeFile} from 'node:fs/promises';
import {importScenario} from '../public/scenarios.mjs';
import {designCases,tradeDraw} from '../public/engineering-trades.mjs';
import {runMission} from '../public/engineering-mission.mjs';
const path='output/Meridian-Robustness/';
const get=async file=>importScenario(await readFile(file,'utf8'));
const p=await get(path+'meridian-selected.json'),c=p.workspace.engineering;
const orig=await get('output/Engineering/meridian-uncertainty.json');
const reference=designCases(orig.workspace.engineering)[1].config;
const expected=structuredClone(reference);
expected.study.alternatives=[];expected.study.parallelism=c.study.parallelism;
Object.assign(expected.operations.stations[1],{latDeg:-37,lonDeg:175});
assert.deepEqual(c,expected);
assert.deepEqual(p.records,orig.records);
function csv(file,rows){
 const cols=Object.keys(rows[0]),s=x=>x==null?'':typeof x==='number'?String(x):'"'+String(x).replaceAll('"','""')+'"';
 return writeFile(path+file,[cols,...rows.map(r=>cols.map(k=>r[k]))].map(r=>r.map(s).join(',')).join('\r\n')+'\r\n');
}
const ledger=[],summary=[];
function check(design,config,trial,kind){
 const r=runMission(p,config,lib,{compact:true}),m=r.metrics;
 const deliveries=r.products.filter(x=>x.captureS!=null);
 const slack=deliveries.map(x=>x.deadlineS-(x.lastArrivalS+config.operations.network.groundProcessingS));
 const onTime=slack.filter(x=>x>=0).length;
 assert.equal(onTime,m.delivered);
 assert.ok(deliveries.every(x=>Number.isFinite(x.receiptS)));
 const arc2=r.samples.filter((x,i,a)=>x.station==='Arc 2'&&x.station!==a[i-1]?.station).map(x=>x.tS);
 const row={design,kind,trial,stepS:config.operations.timing.stepS,requested:m.requested,captured:m.captured,delivered:m.delivered,
  late:m.captured-m.delivered,firstArc2S:arc2[0],secondArc2S:arc2[1],worstSlackS:Math.min(...slack),
  minBatteryPct:m.minBatteryPct,peakCpuPct:m.peakCpuPct,clockP95Ns:m.clockP95Ns,
  budgetFailures:m.budgetFailures,verdict:r.review.decision.status,reason:r.review.decision.reason};
 summary.push(row);
 if(kind==='original failures'){
  for(const x of r.products)ledger.push({trial,id:x.id,source:x.source,route:x.route,requestedS:x.requestedS,arrivalS:x.lastArrivalS,receiptS:x.receiptS,deadlineS:x.deadlineS,slackS:x.receiptS!=null?x.deadlineS-x.receiptS:null,status:x.status,reason:x.reason});
 }
 console.log(design,kind,trial,row.stepS,m.delivered,m.requested,row.worstSlackS.toFixed(1),row.verdict);
 return row;
}
for(const i of [2,3,18,22,23])check('North site',tradeDraw(c,i-1).config,i,'original failures');
for(const stepS of [10,5,2,1]){
 for(const [name,definition] of [['Previous site',reference],['North site',c]]){
  const cfg=structuredClone(definition);
  cfg.operations.timing.stepS=stepS;cfg.vehicle.battery.initialPct=65;
  Object.assign(cfg.operations.network,{weatherLossPct:35,groundProcessingS:900});
  cfg.signals.clock.offsetPpb=.045;
  check(name,cfg,'','joint stress');
 }
}
await csv('selected-products.csv',ledger);
await csv('stress-and-replay.csv',summary);
