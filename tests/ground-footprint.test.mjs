import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { coverageFootprint, footprintFrame, footprintSettings, footprintUniforms } from '../public/ground-footprint.mjs';
import { RAD, OMEGA, signalMetrics } from '../public/component-math.mjs';
import { inFootprint, linkGeometry, receivingSite } from '../public/link-geometry.mjs';

function near(a,b,tolerance=1e-9) {
  assert(Math.abs(a-b)<tolerance, a+' vs '+b);
}

test('a narrow nadir cone clips coverage until the horizon or elevation mask takes over',()=>{
  for(const altitude of [410,550,20000,35786]) {
    const orbitRadius=6371+altitude;
    const horizon=Math.asin(6371/orbitRadius)/RAD;
    for(const halfCone of [.001,horizon/3,horizon*.8]) {
      const {angle}=coverageFootprint(altitude,0,halfCone);
      const actual=Math.atan2(6371*Math.sin(angle),orbitRadius-6371*Math.cos(angle));
      near(actual/RAD,halfCone);
    }
    const limb=coverageFootprint(altitude,0);
    near(coverageFootprint(altitude,0,horizon+.001).radiusKm,limb.radiusKm);
    near(coverageFootprint(altitude,30,horizon*.99).radiusKm,coverageFootprint(altitude,30).radiusKm);
    assert.equal(coverageFootprint(altitude,0,0).areaKm2,0);
  }
});

test('the Doppler ramp includes terrestrial rotation and retains tiny fractional shifts',()=>{
  const radius=42164;
  const focus={position:{x:radius,y:0,z:0},altitude:radius-6378.137,track:{x:0,y:radius*OMEGA,z:0}};
  const field=footprintUniforms();
  const options=footprintSettings({metric:'doppler',frequencyMHz:2200});
  const stationary=field.update(focus,options);
  near(stationary.vy,0);
  assert(stationary.max<.01&&stationary.max>0);
  // A 2 mm/s drift barely perturbs the ratio, but should still reach
  // the blue end of a properly normalized map at the eastern limb.
  focus.track.y+=.000002;
  const drift=field.update(focus,options);
  assert(drift.scale<0);
  const signal=linkGeometry(focus,receivingSite({latitude:0,longitude:80},satellite));
  const normalized=.5+signal.rate*drift.scale;
  assert(normalized>.99&&normalized<=1);
  const double=field.update(focus,{...options,frequencyMHz:4400});
  near(double.max,drift.max*2);
  const ratio=field.update(focus,{...options,metric:'dopplerFactor'});
  near(ratio.max,1+drift.max/2.2e9,1e-15);
  near(ratio.min,1-drift.max/2.2e9,1e-15);
  assert.equal(field.update(null,options),null);
  assert.equal(field.uniforms.signalMode.value,0);
});

test('GPU colors correspond to station geometry across polar, dateline and high-altitude passes',()=>{
  const field=footprintUniforms();
  let samples=0;
  for(const latitude of [-88,0,45,89])for(const altitude of [450,20500,35786]) {
    const longitude=179.85;
    const position=satellite.geodeticToEcf({latitude:latitude*RAD,longitude:longitude*RAD,height:altitude});
    const track={x:1.1,y:-3.6,z:2.2};
    const focus={position,track,altitude};
    for(const mask of [0,10,50])for(const halfCone of [4,28,90]) {
      const settings=footprintSettings({mask,halfCone,metric:'doppler',frequencyMHz:850});
      const doppler=field.update(focus,settings);
      const delay=footprintFrame(focus,{...settings,metric:'delay'});
      const [vx,vz,negVy]=field.uniforms.signalVelocity.value;
      for(let i=-80;i<=80;i+=.5) {
        const site=receivingSite({latitude:Math.max(-90,Math.min(90,latitude+i)),longitude:longitude+i},satellite);
        const g=linkGeometry(focus,site);
        if(!inFootprint(g,settings))continue;
        samples++;
        const {x,y,z}=position;
        const projected=((x-site.x)*vx+(y-site.y)*(-negVy)+(z-site.z)*vz)/g.range;
        near(projected,g.rate,5e-7);
        const value=signalMetrics(g.range,g.rate,settings.frequencyMHz);
        assert(value.delay>=delay.min-1e-8 && value.delay<=delay.max+1e-8);
        assert(value.doppler>=doppler.min-1e-8 && value.doppler<=doppler.max+1e-8);
        near((g.range-delay.offset)*delay.scale,(value.delay-delay.min)/(delay.max-delay.min));
        near(.5+g.rate*doppler.scale,(value.doppler-doppler.min)/(doppler.max-doppler.min));
      }
    }
  }
  assert(samples>1000);
});

test('footprint settings reject invalid masks, cones, channel names and carrier frequencies',()=>{
  for(const invalid of [{mask:-1},{mask:90},{halfCone:0},{halfCone:91},{metric:'constructor'},
    {metric:'unknown'},{frequencyMHz:0},{frequencyMHz:NaN}])assert.throws(()=>footprintSettings(invalid));
  const field=footprintUniforms();
  assert.equal(field.update({altitude:0},footprintSettings()),null);
  assert.equal(field.update(null,null),null);
});
