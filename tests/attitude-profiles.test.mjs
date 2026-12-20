import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {frameBasis} from '../public/studio-frames.mjs';
import {angle,resolve,cross,dot,norm,scale,sub,unit} from '../public/component-math.mjs';
import {profileAt,earthTrack,bodyProfiles,eclipticNorth} from '../public/mission-sequence.mjs';
import {profileOffsets} from '../public/attitude-history.mjs';
import {programmedAxes,validateProgram} from '../public/attitude-program.mjs';
import {applyActions,commandCatalog,validateCommands} from '../analysis.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createEvaluator} from '../public/components.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {satelliteRecord,busSolution} from '../public/astro.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
const {eop,cases}=JSON.parse(readFileSync(new URL('../validation/inputs/attitude-profiles.json',import.meta.url)));
const forces={iau:true,inertialAxes:true,eop};
const obj=([x,y,z])=>({x,y,z});
const state=r=>({position:obj(r.p),velocity:obj(r.velocity),inertialVelocity:obj(r.v)});
const maxAngle=(a,b)=>Math.max(...a.map((v,i)=>angle(v,b[i])??Infinity));
const parallel=(v,w,tol=1e-9)=>assert.ok((angle(v,w)??Infinity)<tol,JSON.stringify({v,w,error:angle(v,w)}));
const sample=(r,row=cases[2],s=0)=>programmedAxes(r,row.t+s*1000,row.t,state(row),()=>obj(row.sun),forces,lib);
test('13 named laws vs independently constructed Orekit frames and WGS84 tangencies',t=>{
  const peaks={},speed={},byRegime={};
  assert.equal(cases.length,48);
  for(const r of cases){
    const delta=norm(sub(earthTrack(r.t,state(r),forces),r.track))*1000;
    speed[r.regime]=Math.max(speed[r.regime]??0,delta);
    assert.equal(Object.keys(r.refs).length,13);
    for(const [kind,axes] of Object.entries(r.refs)){
      const got=sample({kind},r);
      const error=maxAngle(axes,got);
      peaks[kind]=Math.max(peaks[kind]??0,error);
      byRegime[r.regime]=Math.max(byRegime[r.regime]??0,error);
      parallel(cross(got[0],got[1]),got[2]);
    }
  }
  t.diagnostic(JSON.stringify({peaks,speed,byRegime}));
  for(const [k,v] of Object.entries(peaks))assert.ok(v<(['groundRadial','groundNadir','ecf'].includes(k)?0.001:1e-6),k+' '+v);
  assert.ok(Math.max(...Object.values(speed))<1e-5);
});

test('signed STK offsets move the body Y axis onto the named direction',()=>{
  for(const kind of Object.keys(profileOffsets)){
    const xAxis=['velocity','groundNadir','groundRadial'].includes(kind);
    const offset=xAxis&&kind!=='groundRadial'?270:90;
    const ref=sample({kind}),turned=sample({kind,profileOffset:offset});
    parallel(turned[1],ref[xAxis?2:0]);parallel(turned[xAxis?0:2],ref[xAxis?0:2]);
  }
  const g=sample({kind:'velocity',profileOffset:270});
  const a=sample({kind:'velocity',profileOffset:270,roll:90});
  parallel(a[0],g[1]);parallel(a[2],g[2]);
  const remapped=sample({kind:'velocity',profileOffset:270,body:[1,0,0],secondary:[0,1,0]});
  parallel(remapped[0],g[2]);parallel(remapped[1],g[0]);
});

test('arbitrary spin pole, zero phase, offsets and repetition use the same clock',()=>{
  const s={kind:'spin',direction:[0,1,0],reference:[1,0,0],frame:'TEME',
    precessionPhase:90,precession:3,cone:90,spin:9,start:50,repeat:20};
  const at=t=>sample(s,cases[2],t);
  parallel(at(50)[2],[0,0,-1]);
  parallel(at(50)[0],[0,-1,0]);
  parallel(at(60)[2],[-.5,0,-Math.sqrt(3)/2]);
  parallel(at(60)[0],[-Math.sqrt(3)/2,0,.5]);
  assert.deepEqual(at(50),at(70));
  const n=sample({kind:'spinNadir',spin:3},cases[2],30);
  parallel(n[0],cases[2].refs.lvlh[1]);parallel(n[2],cases[2].refs.lvlh[2]);
  const z=unit(sub(cases[2].sun,cases[2].p));
  const sun=sample({kind:'spinSun',spin:3},cases[2],30);
  parallel(sun[2],z);parallel(sun[0],cross(z,eclipticNorth(cases[2].t+30000)));
});

test('Euler 321 and scalar-last quaternion agree, invalid combinations fail before propagation',()=>{
  const axes=sample({kind:'fixed',frame:'TEME',yawDeg:90,pitchDeg:90,bankDeg:0});
  assert.ok(maxAngle(axes,sample({kind:'fixed',frame:'TEME',quaternion:[-.5,.5,.5,.5]}))<1e-10);
  parallel(axes[0],[0,0,-1]);parallel(axes[1],[-1,0,0]);parallel(axes[2],[0,1,0]);
  for(const rule of [{kind:'fixed',quaternion:[0,0,0,0]},{kind:'fixed',quaternion:[0,0,0,1],yawDeg:4},
    {kind:'inertialNadir',frame:'LVLH'},{kind:'spin',direction:[1,0,0]},{kind:'fixed',profileOffset:1}]){
    assert.throws(()=>validateProgram({version:1,rules:[rule]}),/Attitude program/);
  }
  const r=cases[0],nadir=sample({kind:'inertialNadir',dec:90},r);
  parallel(nadir[2],frameBasis('GCRF',r.t)[2]);
  assert.ok(dot(nadir[0],r.p)<0);parallel(nadir[1],cross(nadir[2],scale(r.p,-1)));
});

test('singular tracking is deterministic and flagged, with no NaN frame',()=>{
  const t=cases[0].t;
  for(const y of [0,7000*7.292115e-5]){
    const s={position:obj([7000,0,0]),velocity:obj([0,y,0])};
    for(const key of Object.keys(bodyProfiles)){
      const g=profileAt(key,t,s,()=>obj([1e8,0,0]));
      assert.ok(Math.abs(norm(g.primary)-1)<1e-10,key);
      assert.ok(Math.abs(norm(g.reference)-1)<1e-10,key);
      assert.ok(Math.abs(dot(g.primary,g.reference))<1e-10,key);
      if(['yaw','sunNadir','sunLimb'].includes(key)||y&&['ecf','groundRadial'].includes(key))assert.ok(g.reason,key);
    }
  }
});
test('QZSS switches at both beta signs and XPOP Z points down at noon',()=>{
  for(const beta of [-70,-20.01,-19.99,0,19.99,20.01,70]){
    const a=beta*Math.PI/180,s={position:obj([7000,0,0]),velocity:obj([0,7,0])};
    const sun=()=>obj([7000+1e8*Math.cos(a),0,1e8*Math.sin(a)]);
    const at=k=>profileAt(k,0,s,sun);
    const xpop=at('xpop');
    parallel(xpop.reference,[0,0,beta>0?-1:1]);
    parallel(xpop.primary,[-1,0,0]);
    const reference=k=>profileAt(k,0,s,()=>obj([7000,1e8*Math.cos(a),1e8*Math.sin(a)])).reference;
    parallel(reference('qzss'),Math.abs(beta)<20?[0,1,0]:reference('reverseYaw'));
    parallel(reference('gpsNominal'),scale(reference('reverseYaw'),-1));
  }
});
const epoch=cases[0].t,vehicle=opts=>createVehicle({name:'Test',id:'3000000018',kind:'ideal',epoch,
  sourceType:'elliptical',perigeeKm:700,apogeeKm:37000,inclination:63.4,...opts},lib);
const solve=(orbit,t)=>busSolution(orbit,epoch+t*1000,lib).realized.axes;
test('spacecraft, mission and program profiles share the same axes on an eccentric orbit',()=>{
  for(const kind of Object.keys(bodyProfiles).filter(k=>k!=='inertial')){
    const records=[{attitude:kind},{sequence:{massKg:50,propellantKg:5,ispSeconds:300,segments:[{type:'coast',seconds:9000,attitude:kind}]}},
      {attitudeProgram:{version:1,rules:[{kind}]}}].map(vehicle);
    const [base,sequence,rule]=records.map(rec=>satelliteRecord(rec,lib));
    for(const t of [30,7150,720]){
      const axes=solve(base,t);
      for(const other of [sequence,rule])assert.ok(maxAngle(axes,solve(other,t))<1e-8,kind);
    }
  }
});
test('XPOP hold resolves from requested start, survives interrupted and repeated windows and reverse seeks',()=>{
  const rule={kind:'xpopHold',start:10,stop:1500,repeat:1800,count:2,profileOffset:15};
  const program={version:1,schedule:{start:epoch,end:epoch+3600000},rules:[rule,{kind:'fixed',start:40,stop:100,priority:1}]};
  const record=vehicle({attitudeProgram:program}),orb=satelliteRecord(record,lib);
  const ref=satelliteRecord(vehicle({attitudeProgram:{version:1,rules:[{kind:'xpop',profileOffset:15}]}}),lib);
  for(const s of [1810,10]){
    const actual=solve(orb,s+1000),expected=solve(ref,s);
    const inertial=(t,a)=>a.map(e=>resolve(frameBasis('GCRF',epoch+t*1000),e));
    assert.ok(maxAngle(inertial(s+1000,actual),inertial(s,expected))<1e-9);
    assert.ok(maxAngle(solve(orb,s),expected)<1e-9);
  }
  assert.ok(maxAngle(solve(orb,50),solve(ref,50))>20);
});

test('new profiles and offsets survive the versioned command API, save, reload and reverse evaluation',()=>{
  const doc=JSON.parse(readFileSync(new URL('../validation/inputs/attitude-profiles.commands.json',import.meta.url)));
  assert.deepEqual(validateCommands(doc),[]);
  const {project}=applyActions(createScenario(commandCatalog().exampleScenario),doc,lib);
  const p=importScenario(exportScenario(project,{includePrivate:true}));
  const [r]=p.records,orbit=satelliteRecord(r,lib);
  const rules=doc.commands[0].spec.attitudeProgram.rules;
  assert.deepEqual(r[16].attitudeProgram.rules,rules);
  for(const [i,rule] of rules.entries()){
    const s=busSolution(orbit,p.start+rule.start*1000+250,lib);
    assert.equal(s.segment,i);assert.ok(s.realized.valid);
  }
});

test('Workbench signed rates resolve histories in their own body axes and avoid spin aliasing and step jumps',()=>{
  const record=vehicle({attitudeProgram:{version:1,bias:[90,0,0],rules:[
    {kind:'spin',spin:-1800,frame:'GCRF',stop:5},
    {kind:'fixed',frame:'GCRF',yawDeg:109,start:5,stop:10},
    {kind:'spin',spin:1e-6,frame:'GCRF',start:10}
  ]}});
  const refs={satellite:'sat:'+record[0]};
  const nodes=['commanded','realized','estimated'].flatMap(history=>['total','x','y','z'].map(component=>
    makeNode(history+component,'busAngularVelocity',{refs,params:{history,component}})));
  nodes.push(makeNode('overall','busRate',{refs}));
  const project=createScenario({records:[record],start:epoch,end:epoch+60000,lab:{nodes}});
  const ev=createEvaluator({project,objects:buildGraph(project).objects,library:lib});
  const check=(key,s,expected,tol=1e-7)=>{
    const value=ev.at(key,epoch+s*1000);
    assert.ok(Number.isFinite(value)&&Math.abs(value-expected)<tol,JSON.stringify({key,s,value,expected}));
  };
  for(const s of [0,4.999,2.1]){
    check('commandedz',s,-1800);check('realizedtotal',s,1800);
    check('overall',s,1800);check('estimatedy',s,-1800);check('estimatedz',s,0);
  }
  check('realizedtotal',5,0,1e-9);check('commandedz',10,1e-6,1e-10);check('overall',60,1e-6,1e-10);
});

test('aligned spin with a moving zero-phase direction agrees with independent nadir and Sun laws',()=>{
  const rule={kind:'spin',spin:2,roll:19,align:'nadir',constrain:'along'};
  for(const row of cases){
    assert.ok(maxAngle(sample(rule,row,2),sample({kind:'spinNadir',roll:23},row,2))<1e-9);
    assert.ok(maxAngle(sample({...rule,align:'sun',constrain:'ecliptic'},row,2),
      sample({kind:'spinSun',roll:23},row,2))<1e-9);
    const linked={...rule,align:'workbench:a',constrain:'workbench:b'};
    const solve=at=>programmedAxes(linked,row.t+2000,row.t,state(row),undefined,forces,lib,{at});
    assert.ok(maxAngle(solve(id=>row.refs.lvlh[id==='a'?2:0]),sample(rule,row,2))<1e-9);
    assert.equal(solve(()=>[1,0,0]),null);
    assert.equal(solve(()=>null),null);
  }
  assert.throws(()=>validateProgram({version:1,rules:[{...rule,align:'along'}]}),/parallel/);
});
