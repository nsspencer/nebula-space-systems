import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import * as lib from 'satellite.js';
import {altimeterChannels,altimeterDefaults,waterAltimeter} from '../public/civil-altimeter.mjs';
import {makeAntenna} from '../public/rf-equipment.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {createEvaluator,componentUnit} from '../public/components.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';

const near=(v,ref,tol=1e-7)=>assert.ok(Number.isFinite(v)&&Math.abs(v-ref)<=tol,v+' vs '+ref);
const calibration={rawNs:12,correctionNs:9,offsetPpb:0,status:'valid'};
const p={...altimeterDefaults,excessM:2.57,dryM:-2.32,wetM:-.16,ionoM:-.11,seaStateM:.02};
test('Common Earth-fixed rays, calibrated range and height agree with Orekit and SciPy',async()=>{
  const data=JSON.parse(await readFile(new URL('../validation/civil-altimeter-orekit.json',import.meta.url),'utf8'));
  const maximum={slantM:0,rawM:0,correctedM:0,retrievedM:0};
  for(const row of data.rows){
    const input={...p,heightM:row.heightM};
    const q=waterAltimeter(row.origin,row.direction,calibration,input);
    for(const k of Object.keys(maximum)){
      maximum[k]=Math.max(maximum[k],Math.abs(q[k]-row[k]));near(q[k],row[k],.0001);
    }
    const replay=waterAltimeter(row.origin,row.direction,calibration,{...input,mode:'observed',observedM:row.rawM});
    near(replay.retrievedM,row.retrievedM,.0001);
    near(q.delayM,.449688687);near(q.correctionM,-2.57);
    near(q.latitudeDeg,row.latitude*180/Math.PI,1e-9);
    near(q.longitudeDeg,row.longitude*180/Math.PI,1e-9);
  }
  console.log('Orekit',data.orekit,'SciPy',data.scipy,data.rows.length,'rays. Maximum absolute errors',JSON.stringify(maximum));
});
test('No return below limb, expired calibration, frequency scale error and independent uncertainties',()=>{
  const q=[6928137,0,0],d=[-1,0,0];
  assert.equal(waterAltimeter(q,[1,0,0],calibration,p),null);
  assert.equal(waterAltimeter(q,[0,1,0],calibration,p),null);
  assert.equal(waterAltimeter(q,d,{...calibration,status:'expired'},{...p,calibration:'require'}),null);
  const r=waterAltimeter(q,d,{...calibration,offsetPpb:15},{...p,heightM:9,frequencyCorrectionPpb:15,
    orbitSigmaM:.06,rangeSigmaM:.03,pathSigmaM:.04,delaySigmaNs:1});
  near(r.retrievedM,9-.449688687);
  near(r.heightSigmaM,Math.hypot(.06,.03,.04,.149896229));
});

function fixture(){
  const start=Date.UTC(2026,11,15);
  const sat=createVehicle({kind:'ideal',id:'3000000567',name:'Water level',perigeeKm:550,inclination:0,epoch:start,
    raan:0,anomaly:0,propagator:'two-body'},lib);
  const mount=makeAntenna('beam',{name:'Nadir antenna',parent:'sat:'+sat[0],antenna:{model:'horn',frequencyMHz:13600,
    installation:{epochMs:start,mountM:[0,0,2],pcoM:[0,0,.3],source:'Synthetic loopback',startMs:start,endMs:start+60000,
      oscillator:{offsetPpb:0,agingPpbDay:0},delay:[[0,12,9],[60,12,9]]}}});
  const nodes=[mount,{id:'lake',type:'scalar',name:'Nadir height',op:'waterAltimeter',refs:{mount:'beam'},
    params:{...p,heightM:200,rangeSigmaM:.04,orbitSigmaM:.03,calibration:'require'}},
    ...Object.keys(altimeterChannels).map(quantity=>({id:'q_'+quantity,type:'scalar',name:quantity,
      op:'altimeterValue',refs:{instrument:'lake'},params:{quantity}}))];
  const project=createScenario({name:'Civil lake measurement',start,end:start+120000,selectedId:sat[0],records:[sat],lab:{nodes}});
  return importScenario(exportScenario(project,{includePrivate:true}));
}
test('Shared installation, body pose, temporal validity, units, project restore and calibration trade',()=>{
  const project=fixture(),graph=buildGraph(project),t=project.start;
  const e=createEvaluator({project,objects:graph.objects,library:lib});
  near(e.at('lake',t),200-.449688687);
  near(e.at('q_slantM',t),550000-2.3-200);
  near(e.at('q_heightSigmaM',t),.05);
  near(e.at('q_calibrated',t),1);
  assert.equal(e.at('lake',t+61000),null);
  for(const [k,[,unit]] of Object.entries(altimeterChannels))assert.equal(componentUnit('q_'+k,graph.objects),unit);
  const recipe={dimensions:[{node:'lake',key:'rangeSigmaM',values:[.04,.08,.12]}],
    metrics:[{node:'q_heightSigmaM',stat:'mean',direction:'min'}],stepSeconds:20,minValid:49};
  const trade=solveLabTrade(project,recipe,lib);
  for(const [i,row] of trade.rows.entries())near(row.m0,Math.hypot(.03,.04*(i+1)));
  project.lab.nodes.find(x=>x.id==='beam').params.mountOffDeg=180;
  const away=createEvaluator({project,objects:buildGraph(project).objects,library:lib});
  assert.equal(away.at('lake',t),null);
});
