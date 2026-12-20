import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import { createVehicle } from '../public/vehicles.mjs';
import { signalMetrics,linkBudget } from '../public/component-math.mjs';
import { instantiateTemplate } from '../public/component-catalog.mjs';
import { buildGraph,newEngine,reportCSV } from '../public/lab-engine.mjs';
import { createScenario } from '../public/scenarios.mjs';
import { compileRecipe } from '../public/studio-script.mjs';

const start=Date.UTC(2026,2,20,12);
const observer={id:'station',label:'Station',latitude:20,longitude:22,heightKm:.2};
const craft=createVehicle({kind:'ideal',id:'3000000001',name:'Test',epoch:start,
  perigeeKm:420,inclination:51.6,raan:50,anomaly:70},satellite);
const bindings={satellite:'sat:'+craft[0],point:'point:'+observer.id};
const sample=createScenario({start,end:start+600000,records:[craft],targets:[observer]});
const near=(a,b,tolerance=1e-12)=>assert.ok(Math.abs(a-b)<tolerance,a+' vs '+b);

test('one-way vacuum delay, signed frequency shift and received/transmitted ratio use consistent units',()=>{
  const rest=signalMetrics(299.792458,0,1000);
  near(rest.delay,1);
  assert.equal(rest.dopplerFactor,1);
  assert.equal(rest.doppler,0);
  const approaching=signalMetrics(600,-3,1000);
  near(approaching.delay,2.001384571188912);
  near(approaching.dopplerFactor,1.000010006922856);
  near(approaching.doppler,10006.92285594456,1e-9);
  const receding=signalMetrics(600,3,2400);
  near(receding.dopplerFactor,2-approaching.dopplerFactor);
  near(receding.doppler,-2.4*approaching.doppler,1e-9);
  assert.equal(receding.doppler,linkBudget(600,3,{frequencyMHz:2400}).doppler);
  assert.deepEqual(signalMetrics(0,0),{delay:0,dopplerFactor:null,doppler:null});
  assert.equal(signalMetrics(1000,0,0).doppler,null);
});

test('template and console agree with Earth-fixed slant range, range rate and a delay finite difference',()=>{
  const {project}=compileRecipe(sample,[
    'template rf signals '+JSON.stringify({...bindings,frequencyMHz:145.8}),
    ...['eopRange','eopRangeRate'].map(op=>'add '+op+' '+op+' '+JSON.stringify({refs:{from:bindings.point,to:bindings.satellite}})),
    'report path 1 rf-delay rf-factor rf-shift eopRange eopRangeRate',
  ].join('\n'));
  const engine=newEngine(satellite);
  const result=engine.run(project,{id:'path'});
  const [delay,factor,shift,range,rate]=result.series;
  assert.deepEqual(result.series.map(s=>s.unit),['ms','1','Hz','km','km/s']);
  for(let i=1;i<result.times.length-1;i+=47) {
    near(delay.values[i],range.values[i]/299.792458);
    near(factor.values[i],1-rate.values[i]/299792.458);
    near(shift.values[i],-145800000*rate.values[i]/299792.458,1e-8);
    const delayRate=(delay.values[i+1]-delay.values[i-1])/2000;
    near(shift.values[i],-145800000*delayRate,.025);
  }
  const at=engine.run(project,{id:'rf-factor',mode:'at',time:result.times[60]});
  assert.equal(at.value,factor.values[60]);
  const exported=reportCSV(result).split('\r\n')[61].split(',');
  assert.equal(+exported[2],at.value);
  assert.notEqual(+exported[2],1);
  const updated=compileRecipe(project,'set rf-shift {"params":{"frequencyMHz":291.6}}');
  const again=engine.run(updated.project,{id:'path'});
  assert.deepEqual(again.stats,{calculated:1,reused:4});
  near(again.series[2].values[60],2*shift.values[60]);
  assert.throws(()=>compileRecipe(project,'set rf-shift {"params":{"frequencyMHz":0}}'),/Carrier/);
});

test('signal components support crosslinks, missing arcs and independent spatial grid samples',()=>{
  const nodes=instantiateTemplate('signals',bindings,'link',{frequencyMHz:400});
  assert.equal(nodes[2].params.frequencyMHz,400);
  const project={...sample,lab:{nodes}};
  const engine=newEngine(satellite);
  const base=engine.run(project,{mode:'at',time:start,id:'link-factor'});
  const grid={id:'map',name:'Factor',component:'link-factor',pointId:bindings.point,stat:'instant',
    north:20,south:20,west:22,east:32,heights:[.2],spacing:5,stepSeconds:10};
  project.lab.grids=[grid];
  const map=engine.run(project,{id:'map',time:start});
  assert.equal(map.sites.length,3);
  near(map.sites[0].value,base.value);
  assert.notEqual(map.sites[0].value,map.sites[2].value);
  const peer=createVehicle({kind:'ideal',id:'3000000002',name:'Peer',epoch:start+60000,
    perigeeKm:420,inclination:51.6,raan:50,anomaly:72},satellite);
  const x=instantiateTemplate('signals',{...bindings,point:'sat:'+peer[0]});
  const cross={...sample,records:[craft,peer],lab:{nodes:x}};
  assert.equal(buildGraph(cross).unit('signals-factor'),'1');
  for(const item of x)assert.equal(engine.run(cross,{mode:'at',time:start,id:item.id}).value,null);
  near(engine.run(cross,{mode:'at',time:start+60000,id:'signals-factor'}).value,1);
});

test('a three-channel report propagates SGP4 only once per instant and reuses unchanged samples',()=>{
  let calls=0;
  const library={...satellite,sgp4(...args){calls++;return satellite.sgp4(...args);}};
  const record=['25544','Test',start,15.5,.0001,51,5,2,8,0,0,0];
  const nodes=instantiateTemplate('signals',{...bindings,satellite:'sat:25544'});
  const report={id:'signals',name:'Report',channels:nodes.map(n=>n.id),stepSeconds:10};
  const project={...sample,records:[record],lab:{nodes,reports:[report]}};
  const engine=newEngine(library);
  const plots=engine.run(project,report);
  assert.equal(calls,plots.times.length);
  const next=engine.run(project,report);
  assert.equal(calls,plots.times.length);
  assert.deepEqual(next.stats,{calculated:0,reused:3});
  for(const channel of plots.series){
    const single=newEngine(satellite).run(project,{id:channel.id,stepSeconds:10});
    assert.deepEqual(single.series[0],channel);
  }
});
