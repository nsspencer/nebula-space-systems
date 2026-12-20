// Development replay. Run with node validation/meridian-failure-analysis.mjs.
// The simulation itself is the browser engine. The packet ledger is checked
// separately from event labels before comparing one-factor interventions.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import * as lib from 'satellite.js';
import {importScenario} from '../public/scenarios.mjs';
import {runMission} from '../public/engineering-mission.mjs';
import {designCases,tradeDraw} from '../public/engineering-trades.mjs';

const src=new URL('../output/Engineering/',import.meta.url);
const out=new URL('../output/Meridian-Robustness/',import.meta.url);
const project=importScenario(await readFile(new URL('meridian-uncertainty.json',src),'utf8'));
const reference=designCases(project.workspace.engineering).find(d=>d.name==='Reserved CPU').config;
const text=await readFile(new URL('paired-trials.csv',src),'utf8');
const [header,...rows]=text.trim().split(/\r?\n/).map(line=>line.match(/"(?:[^"]|"")*"|[^,]+/g).map(cell=>cell.startsWith('"')?JSON.parse(cell):cell));
const stored=rows.map(row=>Object.fromEntries(header.map((k,i)=>[k,row[i]]))).filter(r=>r.design==='Reserved CPU');
assert.equal(stored.length,32);
const failed=stored.filter(row=>row.pass==='false');
assert.deepEqual(failed.map(row=>Number(row.trial)),[2,3,18,22,23]);
const changes=[
  ['Original draw',null],
  ['Ground processing only at nominal','operations.network.groundProcessingS'],
  ['Weather loss only at nominal','operations.network.weatherLossPct'],
  ['Initial charge only at nominal','vehicle.battery.initialPct'],
  ['Clock offset only at nominal','signals.clock.offsetPpb']
];
const interventions=[],products=[],contacts=[],diagnosis=[];
for(const saved of failed){
  const trial=+saved.trial,draw=tradeDraw(reference,trial-1);
  for(const [name,value] of Object.entries(draw.vars))assert.equal(+saved[name],value);
  const recovered=[];
  for(const [intervention,key] of changes){
    const c=structuredClone(draw.config);
    if(key){
      const path=key.split('.'),name=path.pop(),at=o=>path.reduce((v,k)=>v[k],o);
      at(c)[name]=at(reference)[name];
    }
    const r=runMission(project,c,lib,{compact:true}),m=r.metrics;
    const {groundProcessingS,weatherLossPct}=c.operations.network;
    const count=status=>r.products.filter(p=>p.status===status).length;
    const late=r.products.filter(p=>p.status==='late');
    assert.equal(count('delivered'),m.delivered);
    assert.equal(m.requested,52);
    assert.equal(count('delivered')+late.length+count('missed'),m.requested);
    const onTimeLimit=c.study.criteria.find(x=>x.metric==='onTimePct').limit;
    const required=Math.ceil(onTimeLimit*m.requested/100);
    const pass=r.review.decision.feasible&&c.study.criteria.every(({metric,operator,limit})=>
      Number.isFinite(m[metric])&&(operator==='atLeast'?m[metric]>=limit:m[metric]<=limit));
    const row={trial,intervention,initialChargePct:c.vehicle.battery.initialPct,clockOffsetPpb:c.signals.clock.offsetPpb,
      weatherLossPct,groundProcessingS,requested:m.requested,captured:m.captured,missed:count('missed'),late:late.length,
      delivered:m.delivered,required,deliveryMargin:m.delivered-required,onTimePct:m.onTimePct,pass,batteryFloorPct:m.minBatteryPct,
      clockP95Ns:m.clockP95Ns,processorPeakPct:m.peakCpuPct,decision:r.review.decision.status,reason:r.review.decision.reason};
    interventions.push(row);
    recovered.push(m.delivered);
    if(key)continue;
    assert.equal(m.delivered,+saved.delivered);assert.equal(m.captured,+saved.captured);
    assert.equal(m.minBatteryPct,+saved.minBatteryPct);assert.equal(m.clockP95Ns,+saved.clockP95Ns);
    assert.equal(pass,false);
    assert.deepEqual(r.review.requirements.filter(x=>x.status!=='pass').map(x=>x.id),['SYS-01']);
    assert.ok([...r.review.budgets,...r.review.gates].every(x=>x.status==='pass'));
    const links=r.events.filter(x=>x.event==='Contact');
    const contact=site=>links.find(x=>x.detail==='Arc '+site).tS;
    for(const x of links)contacts.push({trial,tS:x.tS,state:x.detail});
    for(const x of r.products){
      let waitS=null,arrivalS=null,slackS=null,contactAtS=null;
      if(x.captureS!=null){
        const frames=r.transfers.filter(t=>t.id===x.id);
        assert.ok(frames.length>0);
        arrivalS=Math.max(...frames.map(t=>t.arrivalS));
        assert.equal(arrivalS,x.lastArrivalS);
        assert.equal(arrivalS+groundProcessingS,x.receiptS);
        slackS=x.deadlineS-x.receiptS;
        assert.equal(slackS>=0?'delivered':'late',x.status);
        contactAtS=links.filter(l=>l.detail===x.route&&l.tS<=arrivalS).at(-1).tS;
        waitS=arrivalS-x.processedS;
      }
      products.push({trial,id:x.id,source:x.source,status:x.status,reason:x.reason,route:x.route,requestedS:x.requestedS,
        captureS:x.captureS,processedS:x.processedS,contactAtS,arrivalS,processedToArrivalS:waitS,groundProcessingS,
        receiptS:x.receiptS,deadlineS:x.deadlineS,deadlineSlackS:slackS});
    }
    const arc=n=>late.filter(x=>x.route==='Arc '+n).length;
    assert.equal(arc(2)+arc(4),late.length);
    const lateBy=late.map(x=>x.receiptS-x.deadlineS);
    diagnosis.push({trial,weatherLossPct,groundProcessingS,required,delivered:m.delivered,
      shortBy:required-m.delivered,missed:count('missed'),late:late.length,arc2StartS:contact(2),arc2Late:arc(2),
      arc4StartS:contact(4),arc4Late:arc(4),minLateByS:Math.min(...lateBy),maxLateByS:Math.max(...lateBy),
      lateProductIds:late.map(x=>x.id).join(' ')});
  }
  const [,nominalProcessing,nominalWeather,nominalCharge,nominalClock]=recovered;
  Object.assign(diagnosis.at(-1),{nominalProcessing,nominalWeather,nominalCharge,nominalClock});
  console.log('Trial',trial,'delivery counts',recovered);
}
await mkdir(out,{recursive:true});
for(const [name,data] of Object.entries({diagnosis,'diagnosis-counterfactuals':interventions,'diagnosis-products':products,'diagnosis-contacts':contacts})){
  const columns=Object.keys(data[0]);
  const cell=x=>x==null?'':typeof x==='string'?'"'+x.replaceAll('"','""')+'"':String(x);
  await writeFile(new URL(name+'.csv',out),[columns,...data.map(row=>columns.map(k=>row[k]))].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n');
}
