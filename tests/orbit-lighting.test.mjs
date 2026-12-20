import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { atmosphereColumns, emissionColumns, glowGrid, glowProfiles, airglowPhase, auroraLattice, auroraPhase, auroraSize } from '../public/orbit-imagery.mjs';
import { exposureMeter } from '../public/orbit-camera.mjs';

test('atmospheric columns resolve vertical scale heights, tangent paths and the upper boundary', () => {
  const { width, height, data } = atmosphereColumns();
  assert.ok(data.every(v => Number.isFinite(v) && v >= 0 && v < 65504));
  const zenith = 4 * (width - 1);
  assert.ok(Math.abs(data[zenith] - 8) < 0.01);
  assert.ok(Math.abs(data[zenith + 1] - 1.2) < 0.01);
  assert.ok(Math.abs(data[zenith + 2] - 15) < 0.05);
  const tangent = 4 * width * (height - 1);
  for (let i = 0; i < 3; i++) {
    assert.ok(data[i] > 10 * data[zenith + i]);
    // An observer at the top of the air sees both halves of a tangent ray.
    assert.ok(Math.abs(data[tangent + i] / data[i] - 2) < 0.025);
    assert.ok(data[tangent + zenith + i] < 1e-4);
  }
});

const day = new Vector3(1,0,0), night = day.clone().negate();
function view(x = 1.066, target = 0) {
  const camera = new PerspectiveCamera(48, 1.6, 1e-6, 360);
  camera.position.x = x;
  camera.lookAt(target, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

test('meter sees a bright cloud deck, occulted Sun, backlit spacecraft and open space', () => {
  const camera = view();
  const sea = exposureMeter(() => 0.04).update(camera,day,0);
  const cloud = exposureMeter(() => 0.85).update(camera,day,0);
  const eclipse = exposureMeter().update(camera,night,0);
  const vehicle = exposureMeter().update(camera,night,0,1);
  const sun = exposureMeter().update(view(1.066,2),day,0);
  assert.ok(cloud < sea && sea < vehicle && vehicle < eclipse);
  assert.ok(sun < 1 && eclipse > 2);
  assert.ok(exposureMeter().update(view(125),day,0) < 1.2);
});

test('adaptation is smooth in stops, quicker toward daylight, independent of frame rate and reset on cuts', () => {
  const meter = exposureMeter();
  const camera = view();
  const bright = meter.update(camera,day,0);
  const dusk = meter.update(camera,night,100);
  const late = meter.update(camera,night,500);
  assert.ok(bright < dusk && dusk < late);
  meter.reset();
  assert.equal(meter.update(camera,day,0), bright);
  for (let t = 100; t < 500; t += 20) meter.update(camera,night,t);
  assert.ok(Math.abs(meter.update(camera,night,500) - late) < 1e-6);
  const dark = meter.update(camera,night,2500);
  const dawn = meter.update(camera,day,2600);
  assert.ok(dark > late && dawn > bright && dark - dawn > dusk - bright);
  assert.equal(meter.update(camera,day,0), bright);
});

test('airglow columns agree with fine ray integration and preserve the thin limb at distance', () => {
  const {width,height,data} = emissionColumns();
  const {steps,step} = glowGrid;
  const column = (h,k,row=steps) => data[4*(row*width+h)+k];
  assert.ok(data.every(v=>Number.isFinite(v) && v>=0 && v<65504));
  for(const [k,[peak,sigma]] of glowProfiles.entries()){
    let brightest=0;
    for(let h=0;h<width;h++){
      if(column(h,k)>column(brightest,k)) brightest=h;
      for(let y=1;y<=steps;y++) assert.ok(column(h,k,y)>=column(h,k,y-1));
    }
    assert.ok(brightest<peak && brightest>peak-1.2*sigma);
    assert.ok(column(brightest,k,height-1)<column(brightest,k));
    for(const h of [0,65,87,96,113,250,400]){
      let exact=0;
      for(let d=.125;d<steps*step;d+=.25){
        const z=(Math.hypot(6378.137+h,d)-6378.137-peak)/sigma;
        exact+=.25*Math.exp(-.5*z*z)/(sigma*Math.sqrt(2*Math.PI));
      }
      assert.ok(Math.abs(column(h,k)-exact)<.002, `channel ${k}, height ${h} km`);
    }
  }
});

test('nightglow replays at the scenario epoch and stays continuous across phase wraps', () => {
  const wave=t=>airglowPhase(t,{set:(...phase)=>phase.map(Math.sin)});
  const t=Date.UTC(2026,2,20,4);
  const start=wave(t);
  assert.notDeepEqual(start,wave(t+600000));
  assert.deepEqual(start,wave(t));
  for(const boundary of [0,1440,2820,11880,43200]){
    const prev=wave(boundary*1000-1),next=wave(boundary*1000+1);
    assert.ok(prev.every((x,i)=>Math.abs(x-next[i])<1e-5));
  }
});

test('auroral structure replays on seek and all drift channels wrap continuously', () => {
  const bytes=auroraLattice();
  assert.equal(bytes.length,4*auroraSize**2);
  assert.deepEqual(auroraLattice(),bytes);
  const clock=t=>auroraPhase(t,{set:(...p)=>p});
  const time=Date.UTC(2026,2,20,4);
  const start=clock(time);
  assert.notDeepEqual(start,clock(time+60000));
  assert.deepEqual(start,clock(time));
  for(const period of [0,1171,413,139,37]){
    const t=period*1000*auroraSize;
    const before=clock(t-1),after=clock(t+1);
    before.forEach((x,i)=>{
      const delta=Math.abs(x-after[i]);
      assert.ok(Math.min(delta,auroraSize-delta)<.0001);
    });
  }
});
