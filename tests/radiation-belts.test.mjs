import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadBelts,beltSampler,electronMeV,protonMeV} from '../public/radiation-belts.mjs';
import {measure} from '../validation/radiation-belts.mjs';

test('integral peaks use native map nodes before differentiation and clear on missing fields',async()=>{
  // SpacePy 0.8.0 IRBEM fly_in_nasa_aeap1, sysaxes=0, whatf=3.
  // AE8 MAX (model 2) at 1 MeV. AP8 MIN (model 3) at 50 MeV.
  const sample=await loadBelts(),out={};
  sample(-30,-40,670,'worst',out);
  assert.ok(Math.abs(out.eAbove1-9375.270334692063)<1e-7);
  assert.ok(Math.abs(out.pAbove50-2542.128150384558)<1e-7);
  sample(0,0,35786,'worst',out);
  assert.ok(Math.abs(out.eAbove1-414440.9675734812)<1e-7);
  assert.equal(out.pAbove50,0);
  sample(85,-80,400,'worst',out);
  assert.equal(out.eAbove1,0);assert.equal(out.pAbove50,0);
  const bytes=await readFile(new URL('../public/radiation-maps.bin',import.meta.url));
  const sparse=beltSampler(bytes,{peakFlux:true,electronAxis:[.04,.5,7],protonAxis:[.1,100,200,400]});
  const q=sparse(-30,-40,670,'worst');
  assert.equal(q.electron.length,3);assert.equal(q.proton.length,4);
  assert.ok(Math.abs(q.eAbove1-9375.270334692063)<1e-7);
  assert.ok(Math.abs(q.pAbove50-2542.128150384558)<1e-7);
  assert.throws(()=>beltSampler(bytes,{electronAxis:[.04,.2,.1]}),/Invalid NASA/);
  assert.throws(()=>beltSampler(bytes,{protonAxis:[1,2,401]}),/Invalid NASA/);
});

test('64-channel trapped spectra match the native AP8/AE8 domains and a direct SAA reference point',async()=>{
  const sample=await loadBelts();
  assert.equal(await loadBelts(),sample);
  assert.equal(electronMeV.length,64);
  assert.equal(protonMeV.length,64);
  assert.deepEqual([electronMeV[0],electronMeV.at(-1),protonMeV[0],protonMeV.at(-1)],[.05,7,.1,300]);
  // Reference from IRBEM fly_in_nasa_aeap1 at the same geodetic coordinates.
  const atSAA=sample(-30,-40,400,'min');
  assert.ok(Math.abs(atSAA.eL-1.27641070)<.0001);
  assert.ok(Math.abs(atSAA.electron[0]-414542.73953448)<1e-6);
  assert.ok(Math.abs(atSAA.proton.at(-1)-.42628421)<1e-7);
  const high=sample(-30,-40,400,'max'),mixed=sample(-30,-40,400,'worst');
  assert.notEqual(high.pL,atSAA.pL);
  assert.deepEqual(mixed.electron,high.electron);
  assert.deepEqual(mixed.proton,atSAA.proton);
  assert.notDeepEqual(high.proton,atSAA.proton);
  assert.notDeepEqual(high.electron,atSAA.electron);
});

test('polar and off-grid states, date-line continuity, reused buffers and corrupt revisions',async()=>{
  const sample=await loadBelts(),state=sample(0,-180,20200);
  assert.deepEqual(state,sample(0,180,20200));
  assert.deepEqual(state,sample(0,540,20200));
  const {electron,proton}=state;
  assert.ok(electron.some(v=>v>0)&&proton.some(v=>v>0));
  assert.equal(sample(85,-80,400,'max',state),state);
  assert.equal(state.electron,electron);assert.equal(state.proton,proton);
  assert.equal(state.eL,null);assert.equal(state.pL,null);
  assert.ok(!electron.some(Boolean)&&!proton.some(Boolean));
  for(const h of [100,70000])for(const lat of [-90,90]){
    const point=sample(lat,-180,h,'min');
    assert.ok([...point.electron,...point.proton].every(n=>n>=0&&Number.isFinite(n)));
  }
  for(const args of [[95,0,500],[NaN,0,500],[0,0,0],[0,0,70001],[0,0,500,'bad']])
    assert.throws(()=>sample(...args));
  assert.throws(()=>sample(0,0,500,'min',{electron,proton:electron}),/separate/);
  const bytes=await readFile(new URL('../public/radiation-maps.bin',import.meta.url));
  bytes[1200]^=1;
  assert.throws(()=>beltSampler(bytes),/incomplete/);
});

test('seven held-out 24-hour geodetic tracks agree with native IRBEM trajectory fluxes in all four populations',async()=>{
  const results=measure(await loadBelts());
  assert.equal(results.length,28);
  for(const row of results){
    const label=row.description+' '+row.model;
    if(row.flux===0){
      assert.equal(row.errorPct,0,label);
      assert.equal(row.shapePct,0,label);
      continue;
    }
    // Two distinct quantities: energy-integrated relative bias and integrated
    // absolute error of the time-mean spectrum to avoid hiding cancellations.
    assert.ok(Math.abs(row.errorPct)<.35,label+' integrated bias '+row.errorPct+'%');
    assert.ok(row.shapePct<1.2,label+' spectral difference '+row.shapePct+'%');
  }
});
