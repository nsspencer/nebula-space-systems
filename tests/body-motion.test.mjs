import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {bodyProfiles,profileAt} from '../public/mission-sequence.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {satelliteRecord,stateAt,busPointing,rideState} from '../public/astro.mjs';
import {dot,angle,norm,attitudeAxes,resolve,compose} from '../public/component-math.mjs';
import {slewPath} from '../public/attitude-history.mjs';
import {attachDevice,deviceOptions} from '../public/studio-devices.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {antennaDrive,normalizeAntenna,mountBasis} from '../public/rf-antenna.mjs';
import {downlinkReader} from '../public/studio-link-pass.mjs';

const epoch=Date.UTC(2026,1,1,12),id='3000000123',owner='sat:'+id;
const site={id:'site',label:'Site',latitude:10,longitude:30};
const vehicle=(opts={})=>createVehicle({name:'Bus',epoch,id,kind:'ideal',perigeeKm:600,
  inclination:52,attitude:'lvlh',...opts},library);
const limits={busRateDegS:1.2,busAcceleration:.25,busStepSeconds:.25};
const plan={massKg:100,propellantKg:4,ispSeconds:300,segments:[
  {type:'coast',seconds:10,attitude:'lvlh'},{type:'coast',seconds:400,attitude:'normal'}]};
const normAxes=({primary,reference})=>{
  assert.ok(Math.abs(norm(primary)-1)<1e-10&&Math.abs(norm(reference)-1)<1e-10);
  assert.ok(Math.abs(dot(primary,reference))<1e-10);
};

test('body axis conventions and singular geosynchronous fallback',()=>{
  const state={position:{x:7000,y:0,z:0},velocity:{x:1,y:7,z:0}};
  const at=key=>profileAt(key,epoch,state);
  for(const key of Object.keys(bodyProfiles))normAxes(at(key));
  assert.deepEqual(at('ric').reference,[1,0,0]);
  assert.ok(angle(at('vnc').reference,[1,7,0])<1e-9);
  assert.ok(angle(at('velocity').primary,[-7,1,0])<1e-9);
  assert.ok(angle(at('solar').primary,at('antisolar').primary)>179.99);
  state.velocity.y=7000*7.292115e-5;
  normAxes(at('ecf'));
});

test('segment slew persists, respects speed and acceleration and agrees with the ride',()=>{
  const record=vehicle({...limits,sequence:plan});
  const project=createScenario({records:[record],targets:[site],start:epoch,end:epoch+500000});
  const copy=importScenario(exportScenario(project,{includePrivate:true})).records[0];
  assert.equal(copy[16].busAcceleration,.25);
  const orbit=satelliteRecord(copy,library);
  const get=s=>busPointing(orbit,epoch+s*1000,library);
  const hold=get(23.5);let prior=get(0);
  assert.ok(get(9.99).error<.01&&get(10).error>89);
  assert.ok(get(10).rate<.1);
  for(let i=1;i<=500;i++){
    const pose=get(i/4);
    normAxes(pose);
    assert.ok(pose.rate<=1.2000001);
    assert.ok(Math.abs(prior.rate-pose.rate)<=.0625001);
    assert.ok(angle(prior.primary,pose.primary)<=.300001);
    prior=pose;
  }
  assert.ok(hold.error>45&&get(125).error<.01);
  assert.deepEqual(get(23.5),hold);
  const time=epoch+23500;
  const ride=rideState(orbit,site,time,library,null,()=>({x:1,y:0,z:0}));
  assert.ok(ride.guidance.realized);
  const [x,y,z]=hold.primary;
  assert.deepEqual(ride.guidance.primary,library.eciToEcf({x,y,z},library.gstime(time/86400000+2440587.5)));
});

test('mounted beam, roll and reported rates share one body-relative gimbal across device classes',()=>{
  const record=vehicle({...limits,sequence:plan});
  const project=createScenario({records:[record],targets:[site],start:epoch,end:epoch+180000});
  for(const kind of ['sensor','antenna','transmitter','receiver']){
    const {id,lab}=attachDevice(project,{parent:owner,target:'point:site',name:'Payload',kind,command:'@mission',
      gimbalDeg:80,rateDegS:.35,acceleration:.08,stepSeconds:.5,shape:'rectangle'});
    const p={...project,lab},graph=buildGraph(p),config=deviceOptions(graph,id);
    assert.equal(config.acceleration,.08);assert.equal(config.gimbalDeg,80);
    const e=createEvaluator({project:p,objects:graph.objects,library});
    let prev=0,maxError=0,last;
    for(let i=0;i<=160;i++){
      const t=epoch+i*500;
      const axis=e.at(id+'-axis',t),ref=e.at(id+'-horizontal',t);
      normAxes({primary:axis,reference:ref});
      const frame=attitudeAxes(e.at(config.command,t),e.at(id+'-guide',t));
      const local=resolve(frame,axis);
      if(last)assert.ok(angle(last,local)<=.175001);
      last=local;
      const rate=e.at(id+'-mount-rate',t);
      assert.ok(rate<=.350001&&Math.abs(rate-prev)<.040001);
      maxError=Math.max(maxError,e.at(id+'-mount-error',t));
      prev=rate;
    }
    assert.ok(maxError>1);
  }
});

test('standalone RF drive changes actual gain and repeatable link geometry',()=>{
  const record=vehicle({attitude:'zenith'}),context={lib:library,record,station:site};
  const dish={model:'parabolic',frequencyMHz:2200,law:'track',rateDegS:.001,acceleration:.0001,stepSeconds:.5,mountFrame:'bus'};
  const drive=antennaDrive(normalizeAntenna(dish),epoch,Infinity,t=>[0,(t-epoch)/1000]);
  assert.ok(drive.at(epoch+10000).error>9);
  const read=downlinkReader({txAntenna:dish},context);
  const p=read(epoch+90000);
  assert.ok(p.txMountRate<=.001001&&p.txMountError>1);
  assert.ok(p.txGainDbi<read(epoch).txGainDbi);
  assert.deepEqual(read(epoch+90000).txMount,p.txMount);
  assert.throws(()=>normalizeAntenna({...dish,acceleration:-1}),/motion/);
});

test('rate-only and acceleration-only actuators support long windows and checkpoint replay',()=>{
  for(const setting of [{rateDegS:1},{acceleration:.5}]){
    const path=slewPath(0,Infinity,{...setting,stepSeconds:.25},t=>mountBasis(0,t<2000?0:60));
    const initial=path.at(4500);
    assert.ok(initial.error>50&&initial.rate>0);
    assert.ok(path.at(1400000).error<.01);
    assert.deepEqual(path.at(4500),initial);
  }
});

import {linkCalculator} from '../public/studio-link-budget.mjs';
import {labTradeOptions,solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';
test('mechanical antenna and camera agree, including total rate, pointing and travel, and the link honors occlusion',()=>{
  const record=vehicle({attitude:'lvlh'}),context={lib:library,record,station:site};
  const project=createScenario({records:[record],targets:[site],start:epoch,end:epoch+180000});
  const settings={mountModel:'joints',azMinDeg:-30,azMaxDeg:60,tiltMaxDeg:35,rateDegS:5,acceleration:3,jerk:2,
    tiltRate:2,azJerk:1.3,stepSeconds:.5};
  const antenna=normalizeAntenna({model:'parabolic',mountFrame:'bus',...settings,mountAzDeg:18,mountOffDeg:48,rollDeg:4});
  const {id,lab}=attachDevice(project,{parent:owner,target:'point:site',name:'Payload',kind:'sensor',command:'@mission',
    ...settings,tiltDeg:48,clockDeg:18,rollDeg:4});
  const p={...project,lab},graph=buildGraph(p);
  const e=createEvaluator({project:p,objects:graph.objects,library});
  const rf=downlinkReader({txAntenna:antenna},context);
  for(const seconds of [0,10,90,6,1.2]){
    const t=epoch+seconds*1000,row=rf(t),s=e.mountSample(id+'-axis',t);
    assert.ok(s.unreachable);assert.equal(row.txMountUnreachable,1);
    for(const k of ['Azimuth','Tilt','Roll','Jerk','StopError','Travel']){
      const measured=e.at(id+'-joint-'+k,t);
      assert.ok(Number.isFinite(measured)&&Math.abs(measured-row['txMount'+k])<1e-6,k);
    }
    assert.ok(Math.abs(row.txMountTilt-35)<1e-6);
    assert.ok(Math.abs(row.txMountStopError-13)<1e-6);
    assert.ok(angle(compose(s.frame,row.txMount[2]),s.axes[2])<1e-7);
  }
  const budget=linkCalculator({txAntenna:{...antenna,obstructions:'0,0,2,0.5'}});
  const geometry={time:epoch,rangeKm:800,radialKmS:0,elevation:85,txMount:rf(epoch).txMount};
  const blocked=budget({...geometry,txOff:5}),clear=budget({...geometry,txOff:35});
  assert.equal(blocked.reason,'Transmit structure');assert.equal(blocked.active,false);
  assert.equal(blocked.qualified,0);assert.ok(blocked.txMountClearance<0);
  assert.ok(clear.active&&clear.txMountClearance>0);
  const input=labTradeOptions(graph).inputs.find(i=>i.node===id+'-axis'&&i.key==='tiltMaxDeg');
  assert.ok(input);
  const recipe={dimensions:[{node:id+'-axis',key:'tiltMaxDeg',values:[25,35,55]}],
    metrics:[{node:id+'-joint-StopError',stat:'max',direction:'min'}],stepSeconds:30};
  const cases=solveLabTrade(p,recipe,library);
  for(const r of cases.rows){
    assert.ok(Math.abs(r.m0-Math.max(0,48-r.parameters.p0))<1e-6,JSON.stringify(r));
    const q=labTradeProject(p,recipe,r.index,library);
    assert.equal(deviceOptions(buildGraph(q),id).tiltMaxDeg,r.parameters.p0);
  }
});

import {runRFStudy} from '../public/rf-study.mjs';
import {normalizeLink} from '../public/studio-link-budget.mjs';
test('RF study retains realized gain and endpoint epochs when replaying a gimballed link',()=>{
  const antenna={model:'parabolic',frequencyMHz:2200,law:'track',...limits,mountModel:'joints',
    tiltMaxDeg:12,stepSeconds:.25,rateDegS:1.2,jerk:1.1,mountFrame:'bus'};
  const profile=normalizeLink({clock:'transmit',txAntenna:antenna,txPowerW:10});
  const run=linkCalculator(profile);
  const read=time=>{
    const g={time,transmitTime:time,receiveTime:time+5,rangeKm:850,radialKmS:0,elevation:60,
      txMount:mountBasis(0,12),txAz:0,txOff:30};
    return {...g,...run(g)};
  };
  const r=runRFStudy({id:'drive',profile},{id:'drive',start:epoch,end:epoch+10000,step:1,draws:3,signalSigma:0,noiseSigma:0},read);
  const nominal=read(epoch+500);
  assert.ok(Number.isFinite(nominal.marginDb));
  assert.ok(Math.abs(nominal.marginDb-r.rows[0].nominal.minMargin)<1e-9);
  const context={lib:library,record:vehicle({attitude:'lvlh'}),station:site};
  const history={...antenna,law:'local',mountHistory:[[epoch,0,0,0],[epoch+100000,0,50,0]],tiltMaxDeg:50};
  const raw={...profile,txAntenna:history,rxAntenna:{...history,mountFrame:'local'}};
  const tx=downlinkReader(raw,context,'transmit')(epoch+32333);
  const rx=downlinkReader(raw,context,'receive')(tx.receiveTime);
  assert.ok(tx.receiveTime>tx.transmitTime);
  assert.ok(Math.abs(tx.txMountTilt-rx.txMountTilt)<.000001);
  assert.ok(Math.abs(tx.rxMountTilt-rx.rxMountTilt)<.000001);
  assert.ok(tx.rxMountTilt-tx.txMountTilt>.0005);
});

import {passSlices} from '../public/studio-link-pass.mjs';
test('scheduled antenna loss survives RF pass slicing on both endpoint clocks and replay',()=>{
  const antenna={model:'isotropic',frequencyMHz:2200,law:'local',mountModel:'joints',stepSeconds:1,
    slewEpoch:epoch,driveWindows:'0,60,1,track\n24,24.125,4,park'};
  const base=vehicle({inclination:0,raan:library.gstime(new Date(epoch))*180/Math.PI});
  const context={lib:library,record:base,station:{...site,latitude:0,longitude:0},start:epoch,end:epoch+50000,includeReplay:true};
  for(const side of ['tx','rx'])for(const clock of ['transmit','receive']){
    const profile=normalizeLink({clock,[side+'Antenna']:antenna,stepSeconds:30,txPowerW:10});
    const read=downlinkReader(profile,context,clock);
    const row=read(epoch+24050);
    assert.equal(row.visible,true);
    assert.equal(row.active,false);
    assert.equal(row[side+'MountReady'],0);
    assert.equal(row[side+'MountTask'],2);
    assert.match(row.reason,/drive unavailable/);
    assert.equal(row.replay(40,0).active,false);
    assert.equal(read(epoch+23990).active,true);
    assert.equal(read(epoch+24140).active,true);
    const slices=passSlices(profile,context,read,clock);
    const lost=slices.filter(w=>w.reason?.includes('drive unavailable'));
    assert.equal(lost.length,1);
    const basis=side==='tx'?'transmitTime':'receiveTime';
    for(const [edge,t] of [[lost[0].start,epoch+24000],[lost[0].end,epoch+24125]]){
      assert.ok(read(edge-1)[basis]<t&&read(edge)[basis]>=t);
    }
  }
});

test('RF antenna service follows the bus tracking assessment, preserving the physical endpoint clock',()=>{
  const parent=vehicle();
  parent[16].attitudeProgram={version:1,epoch,schedule:{start:epoch,end:epoch+80000,mode:'priority',
    assess:{step:1,tolerance:.1,settle:1.25}},rules:[{kind:'lvlh',uid:81,start:20,stop:30}]};
  const antenna={model:'isotropic',frequencyMHz:2200,law:'local',mountModel:'joints',driveSource:'tracked',driveRule:81};
  const profile=normalizeLink({txAntenna:antenna,clock:'transmit'});
  const read=downlinkReader(profile,{record:parent,lib:library,station:site,start:epoch});
  for(const [dt,ok] of [[20000,0],[21249,0],[21250,1],[29999,1],[30000,0]]){
    const row=read(epoch+dt);
    assert.equal(row.txMountReady,ok);
    if(ok)assert.equal(row.txMountTask,81);
  }
});
