import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEnvironment,environmentReader,gasSpecific,cloudCoefficient} from '../public/rf-environment.mjs';
import {normalizeAntenna,parseAntennaCsv,antennaReader,mountedReader,mountAt} from '../public/rf-antenna.mjs';
import {linkCalculator,normalizeLink} from '../public/studio-link-budget.mjs';
import * as lib from 'satellite.js';
import * as hooks from 'node:module';
import {Vector3} from 'three';
import {rfLab} from '../examples/rf-lab.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {shareEquipment} from '../public/rf-equipment.mjs';
import {createEvaluator} from '../public/components.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {downlinkReader} from '../public/studio-link-pass.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';

const near=(a,b,e=1e-10)=>assert.ok(Math.abs(a-b)<e,a+' vs '+b);
const db=w=>10*Math.log10(w);
const base={frequencyMHz:8200,service:'passive',minSnrDb:-100,txPowerW:20,signalWidthMHz:.02};
const ray={time:0,elevation:45,rangeKm:1300,groundAz:75,latitudeDeg:38,heightKm:.25,radialKmS:0,txAz:0,rxAz:0,txOff:0,rxOff:0};

test('ITU-Rpy 0.4.0 gas and liquid water fixtures',()=>{
  // itu676.gamma_exact(f, 1003.25, 7.5, 288.15).value
  const gas=[[1,.005360559560403725],[2.2,.0069395638179130335],[8.2,.011467855490498556],
    [22.23508,.19334899562460917],[45,.19075427587611654],[60,14.65535009970531],[77,.3440937044517324],
    [118.75,1.943567358635912],[150,1.1141509949750141],[183.31,28.260527006798377],[325.12,38.22861258746157]];
  for(const [f,expected] of gas)near(gasSpecific(f,1003.25,7.5,288.15),expected,1e-12);
  // itu840.specific_attenuation_coefficients(f, 0.6) with P.840-9 eq. 12 correction
  for(const [f,k] of [[1,.0008687600507839078],[8.2,.05790840546138946],[20,.33133039597737696],
    [76,3.252913764182012],[150,7.484257805609847]])near(cloudCoefficient(f),k,1e-12);
});

test('P.618 percentiles agree with independent ITU-Rpy rain and tropospheric fades',()=>{
  // itu618.rain_attenuation(38,77,18,el,hs=.25,p=.1,R001=35,tau=45)
  // itu618.scintillation_attenuation(38,77,18,el,.1,.4,.6)
  const read=linkCalculator({...base,frequencyMHz:18000,rainHeightKm:4.812666666666668,txPol:'rhcp',
    rxPol:'rhcp',rfEnvironment:{rain:true,rainPercent:.1,scintillation:true,nWet:27.897666666666712}});
  for(const [elevation,rain,scint] of [[6,17.591549617039206,2.5031833438916524],[35,6.1667468659043045,.3223912294563122],
    [75,5.404664854233145,.17172967056380029]]){
    const sample=read({...ray,elevation});
    near(sample.rainDb,rain);near(sample.scintillationDb,scint);
  }
  assert.equal(read({...ray,heightKm:5}).rainDb,0);
  assert.throws(()=>linkCalculator({...base,rfEnvironment:{rain:true},rainRate:15}),/zero/);
  assert.throws(()=>linkCalculator({...base,rfEnvironment:{rain:true},environment:[[0,1,.1,-180]]}),/zero/);
  assert.throws(()=>linkCalculator({...base,frequencyMHz:2200,rfEnvironment:{scintillation:true}}),/4–55/);
});

test('added losses and physical antenna brightness, validity, and a wrapped azimuth mask',()=>{
  const clean=linkCalculator(base)(ray);
  const rfEnvironment={gas:true,cloud:true,brightness:true,earthFraction:.2,terrain:true,horizon:[[25,5],[325,35]],provenance:'Fixture'};
  const read=linkCalculator({...base,rfEnvironment});
  const r=read(ray);
  assert.equal(r.blocked,false);
  near(r.powerDbw,clean.powerDbw-r.gasDb-r.cloudDb);
  near(r.noiseK-clean.noiseK,.2*280+.8*275*(1-10**(-(r.gasDb+r.cloudDb)/10)));
  const low=read({...ray,elevation:22,groundAz:-5});
  near(low.maskDeg,20);
  assert.ok(low.gasDb>r.gasDb);
  const obstructed=read({...ray,elevation:19,groundAz:-5});
  assert.equal(obstructed.qualified,0);assert.equal(obstructed.active,false);assert.equal(obstructed.marginDb,null);
  assert.equal(read({...ray,elevation:4.9}).limited,true);
  const space=read({...ray,crosslink:true,elevation:null});
  for(const k of ['gasDb','cloudDb','rainDb','scintillationDb','skyNoiseK','faradayDeg','groupDelayNs'])near(space[k],0);
  assert.equal(normalizeEnvironment({}),undefined);
  assert.equal(environmentReader(null,base),null);
  assert.throws(()=>normalizeEnvironment({terrain:true,horizon:[[30,1],[10,2]]}),/ascending/);
  assert.deepEqual(normalizeEnvironment(normalizeEnvironment(rfEnvironment)),normalizeEnvironment(rfEnvironment));
});

test('thin-shell delay and Faraday polarization, linearly interpolated time history and endpoint hold',()=>{
  const rfEnvironment={ionosphere:true,bParallel:50,cloud:true,history:[[0,.2,10],[1000,.4,30]]};
  const read=linkCalculator({...base,frequencyMHz:1000,rfEnvironment});
  const straight={...ray,elevation:90,time:500};
  const r=read(straight);
  near(r.groupDelayNs,40.3*2e17/1e18/299792458*1e9);
  near(r.faradayDeg,2.36e4*50e-6*2e17/1e18*180/Math.PI);
  near(r.polarizationDb,-db(Math.cos(r.faradayDeg*Math.PI/180)**2));
  near(read({...straight,rangeKm:250}).groupDelayNs,0);
  near(r.cloudDb,cloudCoefficient(1)*.3);
  near(read({...straight,time:2000}).cloudDb,cloudCoefficient(1)*.4);
  assert.throws(()=>normalizeEnvironment({cloud:true,history:[[1000,.1,0],[500,.4,10]]}),/increasing UTC/);
});

test('complex fields interpolate voltages, resolve circular and linear coupling, and include installed angular losses',()=>{
  const samples=parseAntennaCsv('MHz,az,off,reX,imX,reY,imY\n8200,0,0,1,0,0,-1\n8200,0,90,-1,0,0,1\n8200,0,180,0,0,0,0');
  const antenna={model:'measured',samples};
  const gain=antennaReader(antenna);
  near(gain(8200,0,0),db(2));
  near(gain(8200,0,45),-300);
  const read=rxPol=>linkCalculator({...base,txAntenna:antenna,rxPol})(ray);
  near(read('rhcp').polarizationDb,0);near(read('linear').polarizationDb,db(2));
  near(read('lhcp').polarizationDb,300);assert.equal(read('lhcp').qualified,0);
  assert.throws(()=>parseAntennaCsv('8200,0,0,1,0,0,-1\n8200,0,180,0'));
  const mask=antennaReader({...antenna,shadows:[[350,10,0,30,8],[0,360,0,5,15]]});
  near(mask(8200,-1,1),gain(8200,-1,1)-23);
  near(mask(8200,90,1),gain(8200,90,1)-15);
  const twoCuts=samples.concat(samples.map(([f,,t])=>[f,180,t,0,0,1,0]));
  const tracked=mountedReader({...antenna,law:'track',samples:twoCuts});
  near(tracked(8200,170,40),db(2));
  assert.deepEqual(tracked.field(8200,170,40),[1,0,0,-1]);
  near(tracked.rainProjection(8200,170,40),0);
  for(const model of [{rainRate:15},{rfEnvironment:{rain:true}}]){
    const fromPattern=linkCalculator({...base,...model,txAntenna:antenna})(ray);
    const fromCircular=linkCalculator({...base,...model,txPol:'rhcp'})(ray);
    const fromLinear=linkCalculator({...base,...model,txPol:'linear'})(ray);
    near(fromPattern.rainDb,fromCircular.rainDb);
    assert.ok(Math.abs(fromPattern.rainDb-fromLinear.rainDb)>1e-4);
  }
});

test('weighted array power normalization and optional adjacent coupling',()=>{
  const config={model:'array',frequencyMHz:1000,columns:2,rows:1,elementDbi:0,efficiency:1,exponent:0};
  const phased=antennaReader({...config,weights:[[1,0,1,90]]});
  near(phased(1000,0,0),0);near(phased(1000,180,30),db(2));
  const coupled=antennaReader({...config,weights:[[1,0,0,0]],coupling:[.5,0]});
  near(coupled(1000,0,0),db(1.5**2/1.25));
  assert.throws(()=>normalizeAntenna({...config,weights:[[0,0,0,0],[0,0,1,0]]}),/one row/);
  assert.throws(()=>normalizeAntenna({...config,weights:[[0,0,0,0],[1,0,0,0]]}),/at least one/);
  assert.throws(()=>normalizeAntenna({...config,columns:128,rows:128,coupling:[.1,0]}),/1,024/);
});

test('mount timeline crosses wrap by the shortest path and ray tracking stops at its physical limit',()=>{
  const cfg={model:'parabolic',mountHistory:[[0,350,20,-10],[1000,10,40,10]]};
  assert.deepEqual(mountAt(cfg,500),[360,30,0]);
  const fixed=mountedReader(cfg),peak=antennaReader(cfg)(2200,0,0);
  near(fixed(2200,0,30,500),peak);
  const follower=mountedReader({model:'parabolic',law:'track',trackLimitDeg:20});
  near(follower(2200,45,17),peak);
  near(follower(2200,45,30),antennaReader(cfg)(2200,45,10));
  const path=linkCalculator({...base,txAntenna:cfg});
  near(path({...ray,txOff:30,time:500}).txGainDbi,antennaReader(cfg)(8200,0,0));
  assert.notEqual(path({...ray,txOff:30,time:500}).txGainDbi,path({...ray,txOff:30,time:0}).txGainDbi);
  assert.throws(()=>normalizeAntenna({mountHistory:[[5,0,0,0],[1,0,0,0]]}),/increasing UTC/);
  assert.deepEqual(normalizeLink({txAntenna:cfg}).txAntenna,normalizeAntenna(cfg));
});

test('shared environment replays at every coverage site with installed antenna and obstruction masks',()=>{
  const p=rfLab(),t=p.time;
  let next=0;
  p.lab=shareEquipment(p,rfPaths(p).slice(0,2),{name:'Orbit test',makeId:()=>'eq-'+(++next)}).lab;
  const env=p.lab.nodes.find(n=>n.op==='rfEnvironment');
  env.hardware.rfEnvironment={cloud:true,gas:true,rain:true,terrain:true,ionosphere:true,brightness:true,
    horizon:[[0,10],[90,88],[180,10],[270,4]],history:[[t-1000,.1,12],[t+1000,.4,16]],provenance:'Synthetic column'};
  const installed=p.lab.nodes.find(n=>n.id==='survey-array').antenna;
  installed.mountHistory=[[t-1000,350,1,4],[t+1000,10,5,9]];
  installed.shadows=[[0,360,12,90,6]];
  const saved=importScenario(exportScenario(p,{includePrivate:true})),[path]=rfPaths(saved);
  assert.equal(path.profile.rfEnvironment.provenance,'Synthetic column');
  assert.deepEqual(path.profile.rxAntenna.mountHistory,installed.mountHistory);
  const ev=createEvaluator({project:saved,library:lib,objects:buildGraph(saved).objects});
  const sites=[{latitude:0,longitude:-2},{latitude:0,longitude:2},{latitude:4,longitude:2,heightKm:.45}];
  const expected=sites.map(station=>downlinkReader(path.profile,{...path,station,lib,
    interferers:path.interferers.map(p=>({...p,station}))})(t));
  assert.deepEqual(expected.map(r=>r.blocked),[true,false,false]);
  for(const key of ['maskDeg','cloudDb','rainDb','gasDb','skyNoiseK','groupDelayNs','powerDbw','qualified','sinrDb']){
    const values=ev.grid('uplink-path1-hop1-'+key,path.from,sites,t);
    values.forEach((v,i)=>expected[i][key]===null?assert.equal(v,null):near(v,expected[i][key],1e-8));
  }
});

test('rendered pointing and the RF link agree through a moving mount and a tracking stop',{
  skip:!hooks.registerHooks&&'Requires browser import aliases on Node 22.15 or newer'
},async()=>{
  const hook=hooks.registerHooks({resolve:(key,ctx,next)=>next(key==='/assets/satellite.mjs'?'satellite.js':key,ctx)});
  const {antennaLayer}=await import('../public/rf-antenna-layer.mjs').finally(()=>hook.deregister());
  const p=rfLab(),t=p.time,record=p.records[0],station={...p.targets[0],latitude:1.2};
  const config={model:'horn',law:'track',trackLimitDeg:20,widthM:.13,heightM:.19,showContours:false,
    mountHistory:[[t-60000,340,5,15],[t+60000,20,15,-55]]};
  const ctx={graph:{items:new Map([['sat',{record}],['site',{point:station}]])},say:msg=>assert.fail(msg)};
  const layers=[['sat','site'],['site','sat']].map(([parent,target])=>antennaLayer(ctx,{antenna:config,refs:{parent,target}}));
  const read=downlinkReader({...base,txAntenna:config,rxAntenna:config,clock:'simultaneous',
    frequencyMHz:2200,rxMHz:2200},{station,record,lib});
  const gain=antennaReader(config),deg=180/Math.PI;
  try{
    for(const time of [t-60000,t,t+60000]){
      const r=read(time);
      const matrix=layers.map(layer=>{layer.update(time);return layer.group.children[0].matrix;});
      for(const i of [0,1]){
        // Read the actual world transform, including the renderer coordinate swap.
        const point=new Vector3().setFromMatrixPosition(matrix[1-i]).applyMatrix4(matrix[i].clone().invert());
        const az=Math.atan2(point.y,point.x)*deg,off=Math.atan2(Math.hypot(point.x,point.y),point.z)*deg;
        near(gain(i?2200+r.dopplerHz/1e6:2200,az,off),i?r.rxGainDbi:r.txGainDbi,1e-5);
      }
    }
  }finally{layers.forEach(layer=>layer.dispose());}
});
