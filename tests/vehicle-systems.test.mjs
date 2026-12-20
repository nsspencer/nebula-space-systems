import {test} from 'node:test';
import {systemsCost} from '../public/systems-schema.mjs';
import {sampleWriter,sampleReader,graphEnvelope} from '../public/vehicle-systems-model.mjs';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {axesQuaternion,quaternionAxes} from '../public/attitude-history.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {createEvaluator} from '../public/components.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {labTradeOptions,solveLabTrade} from '../public/lab-trade.mjs';
import {earthView,thermalStep,normalizeVehicleSystems,normalizeSystemsWorkspace,systemsParameters,runVehicleSystems,systemsAt,systemsAxis,systemsOutputs} from '../public/vehicle-systems-model.mjs';

const epoch=Date.UTC(2026,11,15),id='3000000035',satellite='sat:'+id;
const design=options=>createVehicle({name:'Aurora test',epoch,id,kind:'ideal',perigeeKm:600,inclination:50,raan:30,...options},lib);
const controls={solarFlux:0,baseW:60,payloadW:0,heaterW:0,wheelIdleW:0,wheelPower:0,capacityWh:100,initialPct:80,
  dischargeEff:100,calendarFade:0,cycleFade:0,propulsion:'off',stepS:.5,sampleS:5};
const inert={gradient:'off',density:0,cpX:0,cpY:0,cpZ:0,errorX:0,errorY:0,errorZ:0};
const run=(override={},span=60,record=design())=>runVehicleSystems(record,normalizeVehicleSystems({start:epoch,end:epoch+span*1000},override),lib);
const near=(a,b,e=1e-8)=>assert.ok(Math.abs(a-b)<=e,a+' vs '+b+' ± '+e);
const vector=(a,b,e)=>a.forEach((x,i)=>near(x,b[i],e));
const norm=v=>Math.hypot(...v);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);

test('bounded settings, deleted spacecraft, catalog ID and bad model inputs',()=>{
  assert.deepEqual(Object.keys(normalizeSystemsWorkspace({records:[['25544']]},{25544:{primary:'panelT'},dead:{}})),['25544']);
  assert.throws(()=>systemsParameters({heatOn:300,heatOff:299}),/heater/);
  assert.throws(()=>systemsParameters({wheelLimit:.1,spinZ:.2}),/momentum/);
  assert.throws(()=>systemsParameters({inertiaX:42}),/triangle/);
  assert.throws(()=>systemsParameters({cellEff:80,panelA:.1}),/absorptance/);
  assert.throws(()=>run({propulsion:'mission'}),/sequence/);
  const cost=(settings,duration)=>systemsCost(normalizeVehicleSystems({start:epoch,end:epoch+1000*duration},settings));
  assert.equal(cost({sampleS:.01},300).rows,30001);
  assert.equal(cost({sampleS:.0104},245).rows,24501);
  assert.equal(cost({spanS:0,stepS:.01},7000).steps,700000);
  assert.throws(()=>run({offsetS:70}),/inside the scenario/);
});

test('partial final recording interval preserves terminal flow meters and interpolated states',()=>{
  const r=run({...controls,sampleS:10,propulsion:'command',startBurnS:7,burnS:3,thrustN:1},9.5);
  assert.equal(r.rows.length,2);
  assert.equal(systemsAt(r,r.settings.end,'thrustN'),1);
  assert.equal(systemsAt(r,r.settings.start,'thrustN'),0);
  assert.equal(systemsAt(r,r.settings.end,'massKg'),r.summary.finalMass);
  assert.equal(systemsAt(r,r.settings.end+1,'massKg'),null);
  assert.equal(systemsAt(r,NaN,'massKg'),null);
});

test('Earth irradiance agrees with independent angular quadrature across full, partial and hidden disks',()=>{
  // Uniform solid-angle ring quadrature on the spherical cap, over all azimuths.
  for(const [c,s] of [[1,.8],[-.7,.5],[.62,.94],[-.32,.9],[0,.97],[.12,.2]]){
    let answer=0;
    const lo=Math.sqrt(1-s*s),N=180,M=360;
    for(let i=0;i<N;i++){
      const z=lo+(i+.5)*(1-lo)/N,r=Math.sqrt((1-z*z)*(1-c*c));
      for(let j=0;j<M;j++)answer+=Math.max(0,z*c+r*Math.cos((j+.5)*2*Math.PI/M));
    }
    near(earthView(c,s),answer*2*(1-lo)/N/M,.00007);
    near(earthView(1,s),s*s);near(earthView(-1,s),0);
  }
});

test('nonlinear longwave radiation and thermal links obey isolated conduction and equilibrium solutions',()=>{
  const one=[1,1,1,1],zero=[0,0,0,0];
  const cold=thermalStep([400,200,100,250],one,[0,.5,0,0],zero,0,zero,1);
  vector(cold.T,[350,250,100,250],1e-10);
  near(cold.storage.reduce((a,b)=>a+b),0);
  const equilibrium=thermalStep(one.map(()=>300),one,zero,one,0,one.map(()=>5.670374419e-8*300**4),2);
  vector(equilibrium.T,[300,300,300,300],1e-10);
  const drift=thermalStep([200,210,220,230],[10,20,30,40],zero,zero,0,[10,-20,30,40],3);
  vector(drift.T,[203,207,223,233],1e-10);
});

test('zero solar charge deficit, power clipping and battery heater hysteresis',()=>{
  const r=run(controls);
  near(r.rows.at(-1).energyWh,79);
  near(r.rows.at(-1).cycles,.005);
  near(r.summary.integratedWh.terminalW,-1);
  const heater=run({...controls,heaterW:10,heatOn:280,heatOff:282,batteryT:270,batteryG:0,batteryC:50},120);
  near(heater.summary.integratedWh.heater,600/3600,.0015);
  near(heater.rows.at(-1).batteryT,282,.11);
  const flat=run({...controls,initialPct:.5,payloadW:20,duty:100,dischargeW:60});
  near(flat.rows.at(-1).energyWh,0);
  near(flat.summary.unservedWh,80/60-.5);
  near(flat.summary.unservedS,60);near(flat.rows[0].payload,0);
  const cool=run({...controls,calendarFade:4,batteryT:285,batteryG:0});
  const warm=run({...controls,calendarFade:4,batteryT:295,batteryG:0});
  near(100-warm.rows.at(-1).health,2*(100-cool.rows.at(-1).health),1e-9);
});

test('a powered maneuver consumes actual propellant, stops at exhaustion and scales with supplied power',()=>{
  const c={...controls,...inert,propulsion:'command',startBurnS:0,burnS:60,thrustN:2,ispS:300,dryKg:90,fuelKg:10,burnW:0};
  const r=run(c),v=9.80665*300;
  near(r.summary.fuelUsed,120/v,1e-10);near(r.summary.deltaV,v*Math.log(100/(100-120/v)),1e-10);
  near(r.rows.at(-1).impulse,120);
  const cutoff=run({...c,fuelKg:.001});
  near(cutoff.rows.at(-1).fuelKg,0);
  near(cutoff.summary.deltaV,v*Math.log(90.001/90));
  const power=run({...c,dischargeW:65,burnW:10});
  near(power.summary.fuelUsed,60/v);
  near(power.summary.unservedWh,5*60/3600);
  const offset=run({...c,mountZ:.02,burnS:2,law:'drift'});
  near(offset.rows.at(-1).rateY,.08/9*180/Math.PI);
});

test('mission mass, impulses and finite burn loads are synchronized to sequence events',()=>{
  const sequence={massKg:120,propellantKg:25,ispSeconds:290,segments:[
    {type:'coast',seconds:12},{type:'impulse',ricMps:[0,2,0]},{type:'coast',seconds:3},
    {type:'finite',direction:[0,1,0],seconds:13.25,thrustN:2}]};
  const record=design({sequence}),r=run({...controls,law:'mission',propulsion:'mission',burnW:20,sampleS:1},60,record);
  const mission=satelliteRecord(record,lib).mission;
  near(r.summary.finiteBurnS,13.25);
  near(r.summary.integratedWh.thrustW,20*13.25/3600);
  for(const x of r.rows){
    const m=mission.at(x.time);
    near(x.deltaV,m.deltaVMps);near(x.massKg,m.massKg);near(x.fuelKg,m.propellantKg);
  }
});

test('inertial angular momentum conservation, constant spin and externally applied torque',()=>{
  const c={...inert,...controls,law:'drift',rateY:2,stepS:.1};
  const r=run(c),first=r.rows[0],last=r.rows.at(-1);
  const q=row=>[row.qX,row.qY,row.qZ,row.qW];
  near(Math.abs(dot(q(first),q(last))),Math.cos(Math.PI/3),1e-11);
  near(norm(r.summary.angularMomentum),9*2*Math.PI/180);
  near(last.rateY,2);
  const torque=run({...c,biasY:1000});
  near(torque.rows.at(-1).rateY,2+.001*60/9*180/Math.PI);
  const internal=run({...c,law:'inertial',rateY:0,errorX:25,wheelLimit:.035});
  near(norm(internal.summary.angularMomentum),0,1e-10);
  assert.ok(internal.summary.maxMomentum<=100.00001&&internal.summary.wheelLimitedS>0);
  for(const row of internal.rows)near(norm(q(row)),1);
});

test('body vectors and panel axes retain units and orientation in TEME and between epochs',()=>{
  const r=run({...inert,drive:'ideal',sampleS:7});
  const state=stateAt(satelliteRecord(design(),lib),epoch,lib);
  const down=Object.values(state.position).map(n=>-n/norm(Object.values(state.position)));
  vector(systemsAxis(r,epoch,'Z'),down,1e-11);
  for(const dt of [0,3,23,60]){
    const when=epoch+dt*1000;
    const axes=['X','Y','Z'].map(k=>systemsAxis(r,when,k));
    const q=axesQuaternion(axes);
    near(norm(q),1);near(dot(axes[0],axes[2]),0);
    quaternionAxes(q).forEach((v,i)=>vector(v,axes[i],1e-10));
    near(norm(systemsAxis(r,when,'panel')),1);
  }
  assert.equal(systemsAt(r,epoch-1,'charge'),null);assert.equal(systemsAxis(r,epoch+60001,'Z'),null);
  assert.ok(Object.keys(systemsOutputs).every(k=>Number.isFinite(r.rows[0][k])));
});

test('one orbit resolves eclipse and coupling and the combined electrical and thermal budget closes',()=>{
  const test={...inert,stepS:1,sampleS:30,drive:'ideal',capacityWh:240};
  const c=run(test,6000),f=run({...test,stepS:.5,orbitS:5},6000);
  const a=c.summary,b=f.summary;
  assert.ok(a.eclipseS>1000&&a.penumbraS>1&&a.eclipseS<2600);
  assert.ok(c.rows.some(r=>r.generation===0&&r.sun===0));
  assert.ok(c.rows.some(r=>r.generation>250&&r.sun>99));
  near(a.minCharge,b.minCharge,.1);near(a.generatedWh,b.generatedWh,.5);near(a.maxBatteryK,b.maxBatteryK,.05);
  near(a.integratedWh.balanceW,0,.00005);assert.ok(a.maxBalanceW<.0001);
  near(a.generatedWh-a.curtailedWh-a.integratedWh.availableLoad-a.integratedWh.chargeLoss,a.finalWh-a.initialWh,1e-6);
  const s=a.integratedWh;
  near(s.storedHeat,s.solarIn+s.reflectedIn+s.infraredIn+s.internal-s.radiated-a.generatedWh+a.curtailedWh,.00005);
  const smaller=run({...test,panelArea:.35},6000);
  assert.ok(smaller.summary.generatedWh<a.generatedWh*.55);
});

test('linked power schedule, graph quantities, unit-checked formula, archive, caching and sweep',()=>{
  const bus=makeNode('platform','vehicleBus',{name:'Engineering',refs:{satellite,payloadGate:'duty',payloadSource:'load'},params:controls});
  const nodes=[bus,makeNode('duty','window',{params:{startSeconds:10,endSeconds:40}}),
    makeNode('load','constant',{params:{value:120,unit:'W'}}),
    makeNode('energy','vehicleValue',{refs:{bus:'platform'},params:{quantity:'energyWh'}}),
    makeNode('nadir','vehicleAxis',{refs:{bus:'platform'},params:{bodyAxis:'Z'}}),
    makeNode('joules','convertUnit',{refs:{value:'energy'},params:{unit:'J'}})];
  const p=createScenario({records:[design()],start:epoch,end:epoch+60000,workspace:{vehicleSystems:{[id]:{primary:'batteryT'}}},lab:{nodes}});
  const q=importScenario(exportScenario(p,{includePrivate:true})),g=buildGraph(q);
  assert.equal(q.workspace.vehicleSystems[id].primary,'batteryT');assert.equal(g.unit('energy'),'Wh');
  assert.ok(g.walk('energy').has('duty')&&g.walk('energy').has('load')&&g.walk('energy').has(satellite));
  const e=createEvaluator({project:q,objects:g.objects,library:lib});
  near(e.at('energy',q.end),78);near(e.at('joules',q.end),78*3600,1e-6);near(norm(e.at('nadir',q.end)),1);
  const engine=newEngine(lib),before=g.signature('energy');
  const {inputs}=labTradeOptions(g);
  assert.ok(inputs.some(f=>f.node==='platform'&&f.key==='capacityWh'&&f.unit==='Wh'));
  const trade=solveLabTrade(q,{dimensions:[{node:'platform',key:'capacityWh',values:[100,150]}],metrics:[{node:'energy',stat:'min',direction:'max'}],stepSeconds:5},lib);
  near(trade.rows[0].m0,118);near(trade.rows[1].m0,78);
  const request={id:'energy',stepSeconds:5},original=engine.run(q,request);
  q.lab.nodes.find(n=>n.id==='load').params.value=0;
  assert.notEqual(buildGraph(q).signature('energy'),before);
  const changed=engine.run(q,request);
  assert.notDeepEqual(changed.series,original.series);
  q.lab.nodes.find(n=>n.id==='load').params.unit='kg';
  assert.throws(()=>buildGraph(q),/watts/);
});

test('mission bus reference uses realized telemetry independently of the propulsion plan',()=>{
  const actualCsv='0,0,0,0,1\n60,0,0,0,1';
  const record=design({attitudeProgram:{version:1,rules:[{kind:'solar'}],actualCsv}});
  const r=run({...controls,...inert,law:'mission'},60,record);
  vector(systemsAxis(r,epoch,'Z'),[0,0,1],1e-9);
  vector(systemsAxis(r,epoch,'X'),[1,0,0],1e-9);
  assert.throws(()=>run({...controls,law:'mission',propulsion:'mission'},60,record),/mission sequence/);
  assert.doesNotThrow(()=>run({...controls,law:'mission'},60,design({attitude:'solar'})));
});

test('transferred systems pages preserve precision, output order and single-sample spikes beyond legacy limits',()=>{
  const receiver=sampleReader(),writer=sampleWriter(batch=>receiver.accept(structuredClone(batch,{transfer:[batch.page.buffer]})));
  for(let i=0;i<140003;i++)writer.write({time:i,s:i===92111?1e8:i===92112?-1e8:Math.sqrt(i)});
  writer.flush();
  const {rows}=receiver,thin=graphEnvelope(rows,'s');
  assert.equal(rows.length,140003);assert.ok(thin.length<=1272*4);
  assert.equal(rows[65041].s,Math.sqrt(65041));
  assert.deepEqual(JSON.parse(JSON.stringify(rows[31])),{time:31,s:Math.sqrt(31)});
  assert.equal(thin[0].time,0);assert.equal(thin.at(-1).time,140002);
  assert.equal(Math.min(...thin.map(r=>r.s)),-1e8);assert.equal(Math.max(...thin.map(r=>r.s)),1e8);
  assert.ok(thin.every((r,i)=>!i||r.time>thin[i-1].time));
});
