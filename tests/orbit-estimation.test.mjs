import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {readOrbitFile,attitudeAt,asTeme} from '../public/orbit-exchange.mjs';
import {estimateOrbit,comparisonCsv,forecastCsv,replayForecasts} from '../public/orbit-estimation.mjs';
import {temeToEarthFixed} from '../public/forces.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {inertialPV} from '../public/studio-frames.mjs';

const start=Date.UTC(2024,2,10),utc=t=>new Date(t).toISOString();
const design=(altitude,forces)=>createVehicle({name:'Example',epoch:start,kind:'ideal',perigeeKm:altitude,
  inclination:51.6,raan:15,...(forces?{propagator:'advanced',forces}:{})},library);
const vector=([x,y,z])=>({x,y,z});
const arr=({x,y,z})=>[x,y,z];
const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const load=k=>JSON.parse(readFileSync(new URL('../validation/inputs/'+k+'.json',import.meta.url)));
const kvn=(format,meta,samples)=>['CCSDS_'+format+'_VERS = 2.0','META_START','OBJECT_NAME = Explorer',
  'TIME_SYSTEM = UTC','START_TIME = '+utc(start),'STOP_TIME = '+utc(start+3600000),...meta,'META_STOP',
  ...samples.map(([t,...v])=>[utc(t),...v].join(' '))].join('\n');

test('SP3-c/d clocks, negative fixed-width velocity, prediction flags and discontinuities',()=>{
  const lines=['#cV2024  3 10  0  0  0.00000000       5 SLR   ITR20 EST ESA',
    '## 2305      0.00000000   900.00000000 60379 0.0000000000000','%c M  cc GPS ccc cccc cccc'];
  for(let i=0;i<5;i++){
    lines.push('*  2024  3 10 '+Math.floor(i/4)+' '+15*(i%4)+'  0.00000000',
      'PL53 -17455.217244  18385.284186 -13764.588761 999999.999999'.padEnd(79)+(i===2?'P':' '),
      'VL53-123456.848878 -14461.121554 -28634.078346 999999.999999');
  }
  const text=[...lines,'EOF'].join('\n');
  const arcs=readOrbitFile(text);
  assert.equal(arcs.length,2);
  assert.equal(arcs[0].start,start-18000);
  assert.equal(arcs[1].start,start+2700000-18000);
  assert.equal(arcs[1].excluded,1);
  assert.ok(Math.abs(arcs[0].rows[0][4]+12.3456848878)<1e-12);
  assert.throws(()=>readOrbitFile(text.replace('GPS','BDS')),/UTC/);
  assert.throws(()=>readOrbitFile(text.replace('EOF','')),/Incomplete/);
});

test('OEM frame conversion includes polar motion and the velocity derivative',()=>{
  const r=[7000,100,20],v=[-.2,7,1],forces={iau:true,eop:[[start,.1,.2,-.1,'OBS',.01,.01],[start+86400000,.11,.3,.1,'OBS',.02,-.01]]};
  const earth=temeToEarthFixed({position:vector(r),velocity:vector(v)},start,forces,library);
  const data=[...arr(earth.position),...arr(earth.velocity)];
  const msg=kvn('OEM',['CENTER_NAME = EARTH','REF_FRAME = ITRF2020'],[[start,...data],[start+3600000,...data]]);
  const [arc]=readOrbitFile(msg);
  assert.equal(arc.basis,'ITRF');
  assert.ok(dist(asTeme(arc.rows[0],arc.basis,forces,library).slice(1),[...r,...v])<1e-8);
  for(const frame of ['GCRF','EME2000']){
    const initial=inertialPV(frame,start,r,v,false).flat();
    assert.ok(dist(asTeme([start,...initial],frame,forces,library).slice(1),[...r,...v])<1e-8);
  }
  assert.throws(()=>readOrbitFile(msg.replace('EARTH','MARS')),/Earth-centered/);
  assert.throws(()=>readOrbitFile(msg.replace('ITRF2020','TOD')),/frame/);
});

test('AEM passive convention, quaternion order and SLERP produce the TEME body axis',()=>{
  const msg=kvn('AEM',['REF_FRAME_A = TEME','REF_FRAME_B = SC_BODY_1','ATTITUDE_TYPE = QUATERNION','QUATERNION_TYPE = FIRST',
    'ATTITUDE_DIR = A2B'],[[start,1,0,0,0],[start+3600000,-Math.SQRT1_2,0,0,-Math.SQRT1_2]]);
  const [arc]=readOrbitFile(msg);
  assert.ok(dist(attitudeAt(arc,start+1800000,0,null,library).slice(5),[Math.SQRT1_2,Math.SQRT1_2,0])<1e-12);
  const [reverse]=readOrbitFile(msg.replace('A2B','B2A'));
  assert.ok(dist(attitudeAt(reverse,start+3600000,0,null,library).slice(5),[0,-1,0])<1e-12);
  assert.equal(attitudeAt(arc,start-1,0,null,library),null);
});

test('six-state estimate persists and ignores all withheld observations',()=>{
  const trial=design(550.05),truth=design(550),sat=satelliteRecord(truth,library);
  const rows=Array.from({length:121},(_,i)=>{
    const t=start+i*60000,s=stateAt(sat,t,library);
    return [t,...arr(s.position),...arr(s.velocity)];
  });
  const end=rows.at(-1)[0],cutoff=start+3600000;
  const arc={name:'Reference',type:'OEM',basis:'TEME',start,end,rows};
  const request={trial,arc,start,end,cutoff,fit:['state'],sigmaM:.2};
  const result=estimateOrbit(request,library);
  assert.ok(result.prediction.initial>100&&result.prediction.solution<1e-4);
  assert.equal(result.fit.parameters.length,6);
  assert.ok(result.fit.parameters.every(p=>p.sigma>0));
  const project=createScenario({start,end,records:[result.estimated]});
  const saved=importScenario(exportScenario(project,{includePrivate:true})).records[0];
  assert.deepEqual(saved,result.estimated);
  assert.equal(comparisonCsv(result).trim().split('\n').length,122);
  for(const row of rows)if(row[0]>cutoff)row[1]+=1;
  const changed=estimateOrbit(request,library);
  assert.deepEqual(changed.fit,result.fit);
  assert.ok(Math.abs(changed.prediction.solution-1000)<1e-4);
  assert.throws(()=>estimateOrbit({...request,cutoff:end},library),/cutoff/);
});

test('advanced model recovers two independent effective areas and propagates formal uncertainty',()=>{
  const baseline={gravity:8,inertialAxes:true,massKg:120,drag:true,srp:true};
  const trial=design(450,{...baseline,dragAreaM2:1.1,srpAreaM2:2}),reference=design(450,{...baseline,dragAreaM2:1.2,srpAreaM2:3});
  const request={trial,reference,start,end:start+43200000,cutoff:start+28800000,fit:['drag','srp'],stepSeconds:300};
  const out=estimateOrbit(request,library);
  assert.ok(dist(out.fit.parameters.map(p=>p.value),[1.2,3])<.0002);
  assert.ok(out.prediction.solution<.005);
  assert.ok(out.samples.at(-1).sigma.every(s=>s>0&&Number.isFinite(s)));
  assert.throws(()=>estimateOrbit({...request,fit:['srp','ecom']},library),/solar area/);
});

test('ESA G03 positions reproduce independently scored reference endpoints and expose fit regression',()=>{
  const run=load('forecast-results').runs.find(r=>r.id==='G03');
  const arc=readOrbitFile(JSON.stringify(load('truth-gnss'))).find(s=>s.name==='G03');
  arc.rows=arc.rows.filter(([t])=>t>=run.start&&t<=run.start+7*86400000&&(t-run.start)%3600000===0);
  const trial=createVehicle(run.spec,library);
  const r=estimateOrbit({trial,arc,start:run.start,end:run.start+7*86400000,cutoff:run.start+86400000,fit:['ecom'],sigmaM:.2},library);
  for(const i of [24,72,168])assert.ok(Math.abs(r.samples[i].initial[0]-run.current[i][0])<.01);
  assert.ok(r.training.solution<r.training.initial);
  assert.ok(r.prediction.solution>r.prediction.initial);
});

test('local forecast replay matches exact epochs by alias and rejects ambiguous products, missing times and scored files',async()=>{
  const file=(name,data)=>({size:data.length,name,text:async()=>data});
  const trial=design(600),sat=satelliteRecord(trial,library);
  const day=86400000,end=start+7*day;
  const p=createScenario({start,end,records:[trial]});
  const scenarios=[file('test.json',exportScenario(p))];
  const rows=Array.from({length:8},(_,i)=>{
    const t=start+i*day+(i===3?1:0);
    const state=temeToEarthFixed(stateAt(sat,t,library),t,null,library);
    const xyz=arr(state.position).map(x=>x*1000);
    xyz[0]+=i;
    return [t,...xyz];
  });
  const product=file('truth.json',JSON.stringify({frame:'ITRF',files:[],objects:{Demo:rows},
    maneuverWindowsMs:[[start+2*day,start+2*day+1000]]}));
  const aliases='Example=Demo';
  const result=await replayForecasts({scenarios,references:[product,file('scores.json','{"runs":[]}')],aliases},library);
  const [a,b,c]=result.rows[0].checks;
  assert.ok(Math.abs(a.metres-1)<1e-6&&Math.abs(c.metres-7)<1e-6);
  assert.equal(a.flags,0);assert.equal(c.flags,1);
  assert.match(b.error,/exact reference/);
  assert.equal(result.issues[0].file,'scores.json');
  assert.match(forecastCsv(result),/No exact reference epoch/);
  const ambiguous=await replayForecasts({scenarios,references:[product,product],aliases},library);
  assert.match(ambiguous.rows[0].checks[0].error,/Ambiguous/);
  const noAlias=await replayForecasts({scenarios,references:[product]},library);
  assert.match(noAlias.issues[0].error,/No reference named/);
});
