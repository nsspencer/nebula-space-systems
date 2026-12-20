import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {observedSun,dateAxes,solarSight,preciseEarthFixed} from '../public/forces.mjs';
import {unit,scale,sub,resolve,angle,norm,dot} from '../public/component-math.mjs';
import {makePoseReader} from '../public/pnt-pose.mjs';
import {geometricSun,rideState,busSolution,busInspection,satelliteRecord,stateAt} from '../public/astro.mjs';
import {validateProgram,programmedAxes} from '../public/attitude-program.mjs';
import {profileAt} from '../public/mission-sequence.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {applyActions,validateCommands,commandCatalog} from '../analysis.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createEvaluator} from '../public/components.mjs';
const fixture=name=>JSON.parse(readFileSync(new URL('../validation/inputs/'+name+'.json',import.meta.url)));
const xyz=({x,y,z})=>[x,y,z],obj=([x,y,z])=>({x,y,z});
const aligned=(a,b,tol=1e-8)=>assert.ok(angle(a,b)!=null&&angle(a,b)<tol,JSON.stringify({a,b,angle:angle(a,b)}));
const close=(x,y,tol=1e-10)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<tol,x+' vs '+y);
const epoch=Date.UTC(2026,0,1),id='3000000770';
const satellite=(overrides={})=>createVehicle({epoch,id,name:'Solar lab',kind:'ideal',attitude:'solar',perigeeKm:590,inclination:97.6,...overrides},lib);
const orbit=opts=>satelliteRecord(satellite(opts),lib);
const reference=(state,t)=>observedSun(t,xyz(state.position),xyz(state.inertialVelocity??state.velocity));
test('DE440 spacecraft optical direction, light time and GCRF tracking rate vs Orekit and photon boost',t=>{
  const cases=fixture('solar-pointing'),results={};
  assert.equal(cases.length,80);
  for(const {regime,samples} of cases){
    const m=results[regime]??={count:0,geometric:0,apparent:0,delay:0,rate:0,low:90,high:0};
    const rays=samples.map(r=>{
      const obs=observedSun(r.t,r.p,r.v);
      assert.equal(obs.precise,true);
      for(const key of ['geometric','apparent']){
        close(norm(obs[key]),1,1e-13);
        m[key]=Math.max(m[key],angle(obs[key],r[key])*3600);
      }
      const state={position:obj(r.p),velocity:obj([0,0,0]),inertialVelocity:obj(r.v)};
      const axes=programmedAxes({kind:'spinSun',solarReference:'apparent',spin:3.2},r.t,epoch,state,geometricSun);
      aligned(axes[2],obs.apparent);
      close(dot(axes[0],axes[2]),0,1e-13);
      m.count++;m.low=Math.min(m.low,obs.correction);m.high=Math.max(m.high,obs.correction);
      m.delay=Math.max(m.delay,Math.abs(obs.lightTime-r.lightTime));
      return resolve(dateAxes(r.t),axes[2]);
    });
    const derivative=vs=>scale(sub(vs[2],vs[0]),.5);
    const rate=norm(sub(derivative(rays),derivative(samples.map(r=>r.inertial))))*180/Math.PI*3600;
    m.rate=Math.max(m.rate,rate);
  }
  t.diagnostic(JSON.stringify(results));
  for(const m of Object.values(results)){
    assert.equal(m.count,48);assert.ok(m.geometric<.0001&&m.apparent<.0001);
    assert.ok(m.delay<.000001);assert.ok(m.rate<.00001,m.rate);
  }
});
test('one direction convention across mission overrides, default coasts and physical velocity',()=>{
  const settings={solarReference:'apparent',sequence:{massKg:100,propellantKg:4,ispSeconds:300,
    segments:[{type:'coast',seconds:350,attitude:'solar',solarReference:'precision'},
      {type:'finite',seconds:20,thrustN:4,direction:[0,1,0],attitude:'antisolar'},
      {type:'coast',seconds:150,solarReference:'geometric'}]}};
  const a=orbit(settings),b=orbit({...settings,solarReference:'geometric'});
  for(const [s,mode,sign] of [[580,'apparent',1],[352,'apparent',-1],[349.999,'precision',1],[370,'geometric',1],[350,'apparent',-1],[20,'precision',1]]){
    const t=epoch+1000*s,state=stateAt(a,t,lib),r=busSolution(a,t,lib);
    assert.deepEqual(state,stateAt(b,t,lib));
    aligned(r.commanded.axes[2],scale(solarSight(t,state,mode,geometricSun),sign));
  }
  assert.throws(()=>orbit({solarReference:'bad'}),/solar reference/i);
  assert.throws(()=>validateProgram({version:1,rules:[{kind:'gpsIIR',solarReference:'apparent'}]}),/reference geometry/);
});
test('scripted pointing, Sun target and vector fields survive private and redacted round trips',()=>{
  const cmd=fixture('solar-pointing.commands');
  assert.deepEqual(validateCommands(cmd),[]);
  const {project}=applyActions(createScenario(commandCatalog().exampleScenario),cmd,lib);
  const saved=importScenario(exportScenario(project,{includePrivate:true}));
  const copy=importScenario(exportScenario(project));
  assert.equal(copy.records[0][16].solarReference,'apparent');
  const record=saved.records[0],vehicle=satelliteRecord(record,lib);
  const refs={satellite:'sat:'+record[0]};
  const nodes=['geometric','precision','apparent'].map(reference=>makeNode(reference,'solarSight',{refs,params:{reference}}));
  for(const op of ['solarAberration','solarPrecise','solarLightTime'])nodes.push(makeNode(op,op,{refs}));
  const scenario=createScenario({records:[record],start:saved.start,end:saved.start+3600000,lab:{nodes}});
  const ev=createEvaluator({project:scenario,objects:buildGraph(scenario).objects,library:lib});
  for(const [i,mode] of ['apparent','precision','apparent','apparent','geometric','apparent'].entries()){
    const t=saved.start+i*600000+8700,state=stateAt(vehicle,t,lib),obs=reference(state,t);
    const s=busSolution(vehicle,t,lib);
    aligned(s.commanded.axes[i===1?0:2],ev.at(mode,t));
    aligned(ev.at('apparent',t),obs.apparent);
    aligned(ev.at('precision',t),obs.geometric);
    close(ev.at('solarAberration',t),obs.correction);close(ev.at('solarLightTime',t),obs.lightTime);
    assert.equal(ev.at('solarPrecise',t),true);
  }
});
test('apparent Sun exclusion uses observed direction independently of default illumination and eclipse events',()=>{
  const schedule={start:epoch,end:epoch+30000,step:1,mode:'priority',
    slew:{mode:'minimum',rate:10,acceleration:2,step:.5,zones:[
      {source:'apparentSun',angle:2,body:[1,0,0]},{source:'sun',angle:2,body:[0,1,0]}]}};
  const rules=[{kind:'solar',light:'sunlight'},{kind:'antisolar',light:'eclipse'}];
  const point=solarReference=>orbit({solarReference,attitudeProgram:{version:1,rules,schedule}});
  const a=point('apparent'),b=point('geometric'),t=epoch+13000;
  const state=stateAt(a,t,lib),obs=reference(state,t);
  aligned(busInspection(a,t,lib,0).reference.direction,obs.apparent);
  aligned(busInspection(a,t,lib,1).reference.direction,sub(xyz(geometricSun(t)),xyz(state.position)));
  const events=solarReference=>orbit({solarReference,attitudeProgram:{version:1,rules}});
  const c=events('apparent'),d=events('geometric');
  for(let dt=0;dt<7200000;dt+=3000)
    assert.equal(busSolution(c,epoch+dt,lib).segment,busSolution(d,epoch+dt,lib).segment);
  assert.equal(busSolution(a,t,lib).segment,busSolution(b,t,lib).segment);
});
test('cache boundary, fallback, singularity and unmodified legacy solar laws',()=>{
  const a=orbit(),s=stateAt(a,epoch,lib),obs=reference(s,epoch);
  const q=profileAt('solar',epoch,s,geometricSun);
  aligned(q.primary,unit(sub(xyz(geometricSun(epoch)),xyz(s.position))));
  const other=reference(s,Date.UTC(2150,0,1));
  assert.equal(other.precise,false);assert.ok(other.correction>5&&other.correction<35);
  const l=reference(s,epoch-1),r=reference(s,epoch+1);
  assert.ok(angle(l.apparent,r.apparent)*3600<.0001);
  assert.deepEqual(reference(s,epoch),obs);
  const p=scale(obs.geometric,7000),v=unit([p[1],-p[0],0]);
  const parallel=profileAt('yaw',epoch,{position:obj(p),velocity:obj(v)},()=>obj(scale(p,20000)));
  assert.match(parallel.reason,/Undefined constraint/);
  assert.ok(parallel.reference.every(Number.isFinite));
});

test('Studio PNT deck and ride guidance use optical pointing even without an attached orbit on the trajectory reader',()=>{
  const record=satellite({solarReference:'apparent'}),bus=satelliteRecord(record,lib);
  const t=epoch+120000;
  const seen=reference(stateAt(bus,t,lib),t).apparent;
  const pose=makePoseReader({object:{record},start:epoch,lib,pose:{mode:'studio'},read:()=>null});
  const ride=rideState(bus,{latitude:0,longitude:0},t,lib,undefined,()=>[1,0,0]);
  // PNT uses a split Julian day. The ordinary viewer caches satellite.js GMST.
  const deck=scale(pose(120).axes[2],-1);
  aligned(deck,xyz(preciseEarthFixed({position:obj(seen)},t).position),1e-10);
  aligned(deck,xyz(ride.guidance.primary),1e-6);
  aligned(xyz(ride.guidance.primary),xyz(lib.eciToEcf(obj(seen),lib.gstime(t/86400000+2440587.5))));
});
test('adopting optical tracking leaves orbit-based navigation conventions intact',()=>{
  const vehicle=orbit(),s=stateAt(vehicle,epoch,lib);
  for(const kind of ['gpsNominal','reverseYaw','qzss','gpsIIR','gpsIIF','galileoFOC']){
    const at=t=>stateAt(vehicle,t,lib);
    assert.deepEqual(profileAt(kind,epoch,s,geometricSun,null,at,{solarReference:'apparent'}),
      profileAt(kind,epoch,s,geometricSun,null,at));
  }
});
