// End-to-end regression checks use native reference fluences and SHIELDOSE-2
// results. No Python, network or external server is needed to run these tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as satellite from 'satellite.js';
import * as wasm from 'satellite-bulk';
import {radiationExample} from '../examples/radiation-trades.mjs';
import {runRadiation,runCases} from '../public/radiation-model.mjs';
import {radiationTrack} from '../public/radiation-orbit.mjs';
import {normalizeRadiation,radiationInterval,shieldPlan,spectrum,solarFluence} from '../public/radiation-settings.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';

const project=radiationExample(), record=project.records[1], start=project.start;
const close=(x,y,rtol=1e-10,atol=1e-12,label='')=>
  assert.ok(Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<=atol+Math.abs(y)*rtol,
    label+' expected '+y+', got '+x);
const opts={depths:'',model:'worst'};
const run=raw=>runRadiation(project,record,{...opts,...raw},satellite);
const imported={...opts,model:'import',source:'Test protons + electrons · differential fluence',
  proton:'MeV,fluence\n0.1,1e9\n1,1e9\n10,2e8\n100,1e7\n300,1e6',
  electron:'0.05,1e11\n0.4,1e10\n1,2e9\n7,1e8'};

test('all 55 mission depth doses and trapped spectra agree with direct IRBEM and native SHIELDOSE-2',async()=>{
  const refs=JSON.parse(await readFile(new URL('../validation/radiation-mission.json',import.meta.url),'utf8'));
  const scenarios=new Set();
  let count=0;
  for(const ref of refs){
    const spacecraft=project.records.find(r=>r[0]===ref.id);
    assert.ok(spacecraft);
    const label=ref.id+' '+ref.model;
    scenarios.add(label);
    const result=await runRadiation(project,spacecraft,{model:ref.model,depths:ref.depths.join(',')},satellite);
    assert.equal(result.stats.count,1440);
    assert.equal(result.history.length,1440);
    assert.equal(result.history.at(-1).end,project.end);
    assert.equal(result.peak.rate,Math.max(...result.history.map(b=>b.peak)));
    assert.ok(Math.abs(result.foldError)<.001,label+' local rates vs integrated spectrum');
    close(result.history.at(-1).cumulative,result.arcDose*(1+result.foldError));
    assert.deepEqual(result.curve.map(r=>r.depth),ref.depths);
    for(const species of ['electron','proton']){
      const {energy,fluence}=result.spectra[species],expected=ref.fluence[species];
      assert.equal(energy.length,64);assert.equal(energy.length,expected.length);
      let signal=0,difference=0;
      for(let i=0;i<energy.length;i++){
        const w=(energy[Math.min(i+1,63)]-energy[Math.max(i-1,0)])/2;
        signal+=w*expected[i];difference+=w*Math.abs(fluence[i]-expected[i]);
      }
      assert.ok(signal>0&&difference<.005*signal,label+' '+species+' differential fluence');
    }
    for(const [i,r] of result.curve.entries()){
      const truth=ref.dose[i],desc=label+' at '+r.depth+' mm';
      close(r.total,truth.total,.003,1e-10,desc);
      close(r.electron+r.brems+r.proton+r.solar,r.total);
      // Scale small component errors by the reference total. A ratio to
      // a vanishingly small or zero native term would be poorly defined.
      for(const key of ['electron','brems','proton','solar'])
        close(r[key],truth[key],0,.0035*truth.total,desc+' '+key);
      count++;
    }
  }
  assert.equal(project.records.length,7);assert.equal(scenarios.size,11);assert.equal(count,55);
});

test('midpoint weights include fractional last interval, scaled mission life and complete bounded history',async()=>{
  const window={offset:17.125,duration:125.375,step:60};
  const span=radiationInterval(project,normalizeRadiation(window));
  assert.equal(span.start,start+17125);assert.equal(span.end,start+142500);
  const make=(duration,step)=>runRadiation(project,record,{...opts,...window,duration,step},satellite,()=>{},{
    electronMeV:[.05,1,7],protonMeV:[.1,20,300],
    sample(){return {electron:[20,2,.2],proton:[500,5,.05],eL:2,pL:2};}
  });
  const r=await make(125.375,60);
  assert.deepEqual(r.history.map(b=>b.dt),[60,60,5.375]);
  assert.deepEqual(r.history.map(b=>b.time-start),[47125,107125,139812]);
  close(r.spectra.proton.fluence[1],5*125.375);
  close(r.arcDose,r.history.at(-1).cumulative);
  const grouped=await make(20000.5,1);
  assert.equal(grouped.stats.count,20001);assert.ok(grouped.history.length<=20000);
  assert.equal(grouped.history.at(-1).dt,.5);
  close(grouped.history.reduce((s,b)=>s+b.dt,0),20000.5);
  close(grouped.spectra.electron.fluence[0],400010);
  close(grouped.arcDose,grouped.history.at(-1).cumulative);
  close(grouped.arcDose/r.arcDose,20000.5/125.375);
});

test('trapped fluence and DDD scale with mission life, fixed-count King events stay fixed',async()=>{
  const config={solar:'king',events:2,life:1,area:.25,factor:2,limit:30};
  const a=await run(config),b=await run({...config,life:3}),f=b.focus;
  assert.equal(b.interval.scale,3*365.25);
  for(const k of ['proton','electron','brems'])close(f[k],3*a.focus[k]);
  close(b.arcDose,a.arcDose);
  assert.ok(f.solar>0);close(f.solar,a.focus.solar);
  close(f.effects.trappedDdd,3*a.focus.effects.trappedDdd);
  close(f.effects.solarDdd,a.focus.effects.solarDdd);
  close(f.effects.ddd,f.effects.trappedDdd+f.effects.solarDdd);
  close(f.annual,a.focus.annual);close(f.requiredKrad,2*f.total/1000);
  close(f.lifeYears,Math.max(0,(15000-f.solar)/f.annual));
  close(f.areal,.27*f.depth);close(f.mass,2.7*f.depth*.25);
  assert.equal(f.meets,2*f.total<=30000);
  const king=solarFluence(config);
  close(king.fluence[0],2*7.9e9/26.5);assert.equal(king.energy.at(-1),200);
});

test('the importer keeps fluence over mission life, sector weights sum dose and event counts before probability',async()=>{
  const c={...imported,life:2,sectors:'1,30\n5,70',count:3,protonCrossSection:'0.001,1e-11\n300,1e-11'};
  const a=await run(c),b=await run({...c,life:9,reference:'2.54,'+a.focus.total/1000});
  assert.equal(a.history.length,0);assert.equal(a.peak,null);assert.equal(a.arcDose,null);
  assert.equal(a.focus.lifeYears,null);assert.equal(a.source,c.source);
  assert.equal(a.focus.total,b.focus.total);
  close(b.reference[0].percent,0);
  assert.deepEqual(a.curve.map(r=>r.depth),[1,2.54,5]);
  const [lo,,hi]=a.curve,r=a.sector;
  close(r.meanDepth,3.8);close(r.total,.3*lo.total+.7*hi.total);
  close(r.ddd,.3*lo.effects.ddd+.7*hi.effects.ddd);
  close(r.events,.3*lo.effects.events+.7*hi.effects.events);
  close(r.probability,1-Math.exp(-r.events));
  close(lo.effects.events,3e-11*lo.effects.transmittedProtons);
  assert.ok(lo.effects.protonCoverage>.99999);
  const one=await run({...imported,geometry:'half'});
  close(one.focus.total,.5*a.focus.total);assert.equal(one.focus.effects,null);
  const electronOnly=await run({...imported,proton:''});
  assert.equal(electronOnly.focus.proton,0);
  assert.ok(electronOnly.warnings.some(m=>m.includes('supplied species')));
});

test('two vehicles × both solar phases plus half-step reruns are ordered, complete and reproducible',async()=>{
  const records=project.records.slice(0,2),progress=[];
  const settings={...opts,model:'both',step:120,duration:14400};
  const {runs}=await runCases(project,records,settings,satellite,f=>progress.push(f),true);
  assert.deepEqual(runs.map(r=>[r.id,r.model]),records.flatMap(r=>['min','max'].map(k=>[r[0],k])));
  assert.equal(progress[0],0);assert.equal(progress.at(-1),1);
  assert.ok(progress.every((x,i)=>!i||progress[i-1]<=x));
  for(const [i,r] of runs.entries()){
    assert.equal(r.refined.step,60);
    const check=await runRadiation(project,records[i>>1],{...settings,step:60,model:r.model},satellite);
    close(r.refined.total,check.focus.total);
    close(r.refined.delta,r.refined.total-r.focus.total);
    assert.equal(r.stats.count,120);
  }
});

test('stored per-spacecraft inputs survive private scenario round trips and never leak into a public export',()=>{
  const p=radiationExample(),owner=record[0],peer=p.records[0][0];
  p.workspace.radiation={
    [owner]:{...imported,source:'local only spectrum 881',compare:[owner,peer,peer,'9090909']},
    [peer]:{depth:8,step:7.5,life:4.5,model:'max'},
    '9090909':{...opts}
  };
  const restored=importScenario(exportScenario(p,{includePrivate:true})).workspace.radiation;
  assert.deepEqual(Object.keys(restored).sort(),[owner,peer].sort());
  assert.equal(restored[peer].depth,8);assert.equal(restored[peer].step,7.5);
  assert.equal(restored[owner].proton,imported.proton);
  assert.deepEqual(restored[owner].compare,[peer]);
  assert.ok(!exportScenario(p).includes('local only spectrum 881'));
});

test('validation rejects incompatible combinations, malformed spectra and invalid exposure windows',async()=>{
  for(const bad of [{factor:.9},{step:0},{depth:0},{count:1.1},{offset:-1},{life:NaN},{geometry:'box'}])
    assert.throws(()=>normalizeRadiation(bad));
  for(const text of ['.1,1\n1,2','1,4\n2,3\n2,2','1,4\n2,-2\n3,3','1,4\n2,2\n3,NaN','1,4\n2,\n3,2'])
    assert.throws(()=>spectrum(text,'Proton'));
  const plan=shieldPlan(normalizeRadiation({depth:2.54,depths:'10 2.54 5 1 1',sectors:'2,50\n4,50'}));
  assert.deepEqual(plan.depths,[1,2,2.54,4,5,10]);
  await assert.rejects(run({duration:86400,offset:.1}),/window/);
  await assert.rejects(run({model:'both'}),/separate/);
  await assert.rejects(run({sectors:'1,20\n2,79'}),/100/);
  await assert.rejects(run({geometry:'slab',sectors:'1,100'}),/sphere/);
  await assert.rejects(run({...imported,source:''}),/external model/);
  await assert.rejects(run({...imported,proton:'',electron:''}),/mission fluence/);
  await assert.rejects(runCases(project,[],opts,satellite),/at least one/);
  await assert.rejects(runCases(project,project.records,imported,satellite),/one mission/);
  await assert.rejects(runCases(project,[record],{step:.01,duration:.1},satellite,()=>{},true),/half-step/);
});

async function collect(record,durationMs,step,engine='js',runtime){
  const points=[],status={};
  for await (const point of radiationTrack(record,start,start+durationMs,step,satellite,engine,status,runtime))points.push(point);
  return {points,status};
}

test('native WebAssembly and JS SGP4 agree over a batch boundary and a partial last interval',async()=>{
  const gp=['100','GP',start,15.6,.001,51.6,30,10,155,0,0,0];
  const runtime=async()=>({...wasm,runtime:await wasm.createSingleThreadRuntime()});
  const direct=await collect(gp,24597890,12),bulk=await collect(gp,24597890,12,'wasm',runtime);
  assert.equal(direct.status.engine,'JS SGP4');
  assert.equal(bulk.status.engine,'WASM SGP4');assert.equal(bulk.status.fallback,undefined);
  assert.equal(bulk.status.count,2050);assert.equal(bulk.points.length,2050);
  assert.equal(bulk.points.at(-1).dt,9.89);
  for(const [i,q] of bulk.points.entries()){
    const r=direct.points[i];
    assert.equal(q.time,r.time);
    for(const k of ['latitude','longitude','altitude'])close(q[k],r[k],0,1e-7);
  }
  const fallback=await collect(gp,60000,12,'wasm',async()=>{throw Error('unavailable runtime');});
  assert.equal(fallback.status.engine,'JS SGP4');
  assert.match(fallback.status.fallback,/unavailable/);
  assert.deepEqual(fallback.points,direct.points.slice(0,5));
});

test('J2+J3 and sampled TEME ephemerides keep their own propagators and valid intervals',async()=>{
  const vehicle={name:'Zonal',kind:'ideal',epoch:start,perigeeKm:560,inclination:51,raan:20,argument:10,anomaly:0};
  const zonal=createVehicle({...vehicle,propagator:'j3'},satellite);
  const kepler=createVehicle({...vehicle,propagator:'two-body'},satellite);
  let invoked=false;
  const j3=await collect(zonal,3600000,60,'wasm',async()=>{invoked=true;});
  const twoBody=await collect(kepler,3600000,60);
  assert.equal(invoked,false);assert.equal(j3.status.engine,'Studio trajectory');
  assert.ok(Math.abs(j3.points.at(-1).altitude-twoBody.points.at(-1).altitude)>.01);
  const samples=[[start,7000,0,0,0,7,0],[start+1000,7000,7,0,0,7,0]];
  const arc=createVehicle({name:'TEME samples',kind:'ephemeris',epoch:start,
    source:JSON.stringify({frame:'TEME',timeScale:'UTC',samples})},satellite);
  const one=await collect(arc,1000,60);
  assert.equal(one.points[0].dt,1);assert.equal(one.points[0].time,start+500);
  close(one.points[0].altitude,Math.hypot(7000,3.5)-6378.137);
  await assert.rejects(collect(arc,1001,1),/does not cover/);
});

test('legacy 2π reference at 100 mil is independent of the 4π design and checks actual exposure days',async()=>{
  const base=await run({depth:2.54});
  const c={reference:'100,'+base.focus.total/2000,referenceGeometry:'half',referenceUnit:'mil',referenceDays:1};
  const result=await run(c),r=result.reference[0];
  close(r.percent,0);close(r.study,r.estimate*2);close(r.depth,2.54);
  close(result.focus.total,base.focus.total);close(result.days,1);
  assert.ok(result.stats.ePeak>0&&result.stats.pPeak>0);
  const mismatch=await run({...c,referenceDays:150});
  assert.equal(mismatch.reference[0].percent,null);
  assert.equal(mismatch.comparable,false);
  assert.equal((await run({...imported,...c})).comparable,false);
  const scaled=await run({...c,referenceDays:365.25,life:1});
  assert.ok(scaled.comparable);
  const slabs=await run({...c,geometry:'slab',referenceGeometry:'semi'});
  close(slabs.reference[0].estimate,(await run({geometry:'semi'})).focus.total/1000);
  assert.throws(()=>normalizeRadiation({referenceUnit:'in'}));
  assert.throws(()=>normalizeRadiation({referenceDays:-1}));
});
test('mission solar CSV uses the same proton response once, and geometry changes leave absent effects explicit',async()=>{
  const base=await run({...imported,electron:''});
  const config={...imported,electron:'',solar:'csv',solarSpectrum:imported.proton,events:9};
  const csv=await run(config);
  close(csv.focus.solar,base.focus.proton);
  close(csv.focus.total,2*base.focus.total);
  close(csv.focus.effects.ddd,2*base.focus.effects.ddd);
  assert.equal(csv.focus.effects.events,null);
  assert.equal(csv.focus.effects.probability,null);
  for(const geometry of ['slab','semi']){
    const planar=await run({...config,geometry});
    assert.equal(planar.focus.effects,null);
    assert.ok(planar.focus.proton>0);
    close(planar.focus.solar,planar.focus.proton);
  }
  await assert.rejects(run({...config,solarSpectrum:'0.1,100\n1,10'}),/Solar proton/);
});
