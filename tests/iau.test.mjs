import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as satellite from 'satellite.js';
import {temeToItrf,temeToEarthFixed,PRECISE_FORCES,normalizeForces} from '../public/forces.mjs';
import {inertialPV,frameBasis} from '../public/studio-frames.mjs';
import {parseEnvironment} from '../public/force-editor.mjs';
import {convertOrbitDefinition} from '../public/orbit-inputs.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
const ref=JSON.parse(readFileSync(new URL('../validation/inputs/iau-frames.json',import.meta.url)));
const p=ref.state.slice(0,3),v=ref.state.slice(3);
const toPV=([x,y,z],[u,v,w])=>({position:{x,y,z},velocity:{x:u,y:v,z:w}});
const flat=q=>[...Object.values(q.position),...Object.values(q.velocity)];
const norm=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
test('browser frame rotations and velocity rates agree with compiled ERFA 2.0.1',t=>{
  assert.equal(ref.source,'ERFA 2.0.1');
  let worst=0,rate=0;
  for(const {time,eop,states} of ref.cases){
    const forces=normalizeForces({...PRECISE_FORCES,eop});
    const gcrf=inertialPV('GCRF',time,p,v),eme=inertialPV('EME2000',time,p,v);
    const itrf=flat(temeToItrf(toPV(p,v),time,forces));
    const combined=flat(temeToItrf(toPV(...gcrf),time,forces));
    const nominal=flat(temeToItrf(toPV(p,v),time));
    assert.deepEqual(flat(temeToEarthFixed(toPV(p,v),time,forces,satellite)),itrf);
    for(const [name,a] of Object.entries({gcrf:gcrf.flat(),eme:eme.flat(),itrf,combined,nominal})){
      const b=states[name],position=1000*norm(a.slice(0,3),b.slice(0,3)),velocity=1000*norm(a.slice(3),b.slice(3));
      worst=Math.max(worst,position);rate=Math.max(rate,velocity);
      assert.ok(position<.00001&&velocity<.000001,name+' at '+time+' · '+position+' m · '+velocity+' m/s');
    }
    const input={sourceType:'cartesian',frame:'GCRF',positionKm:p,velocityKmS:v};
    const fixed=convertOrbitDefinition(input,time,satellite,{sourceType:'cartesian',frame:'ITRF',forces});
    assert.ok(norm(fixed.positionKm,states.combined.slice(0,3))<1e-8);
    assert.ok(norm(fixed.velocityKmS,states.combined.slice(3))<1e-9);
  }
  t.diagnostic('30 transformed states · largest position error '+worst+' m · velocity '+rate+' m/s');
});
test('EME2000 and GCRF to TEME agree with Orekit 13.1.9 at March equinox',()=>{
  // FramesFactory.getGCRF()/getEME2000().getStaticTransformTo(getTEME(), t)
  // independent of ERFA and of the two-way application round trip.
  const t=Date.UTC(2024,2,20);
  const cases={GCRF:[.999982589105,.005415201051,.002344586129],
    EME2000:[.999982589300,.005415130265,.002344666688]};
  for(const [name,axis] of Object.entries(cases))assert.ok(norm(frameBasis(name,t)[0],axis)<5e-11);
});
test('daily dX/dY survive import, export and ephemeris boundaries',()=>{
  const {time,eop}=ref.cases.at(-1);
  const csv='DATE,X,Y,UT1-UTC,DPSI,DEPS,DX,DY,DATA_TYPE\n'+eop.map(([ms,u,x,y,flag,p,e,a,b])=>
    [new Date(ms).toISOString().slice(0,10),x,y,u,p,e,a,b,flag].join(',')).join('\n');
  assert.deepEqual(parseEnvironment(csv,'eop',time),eop);
  const r=createVehicle({kind:'ideal',name:'Survey',perigeeKm:620,inclination:98,epoch:time,propagator:'advanced',
    forces:{...PRECISE_FORCES,eop}},satellite);
  const scenario=createScenario({start:time,end:time+60000,records:[r]});
  const forces=importScenario(exportScenario(scenario,{includePrivate:true})).records[0][16].forces;
  assert.deepEqual(forces.eop,eop);assert.ok(forces.iau);
  assert.throws(()=>temeToItrf(toPV(p,v),time-86400000,forces),/outside/i);
  assert.throws(()=>normalizeForces({eop:[eop[0],eop[1].slice(0,7)]}),/daily/);
  assert.throws(()=>normalizeForces({iau:'false'}),/on or off/);
});
