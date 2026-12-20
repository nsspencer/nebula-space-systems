import assert from 'node:assert/strict';
import test from 'node:test';
import {earthOccluded,gnssLocalFrame,nominalGnssSatellites,solveGnssEpoch} from '../public/pnt-gnss.mjs';

const C=299792458,omega=7.2921151467e-5,A=6378137;
const zero=[0,0,0], ground={position:[A,0,0],velocity:zero};
const orbiter={position:[A+500000,0,0],velocity:[0,7200,1500]};
const clock={biasS:123.4e-6,fractional:-1.8e-7,sigmaS:1e-3,sigmaY:1e-6};
const exact={codeSigmaM:0,rateSigmaMps:0,txClockSigmaNs:0,txDriftSigmaPpt:0,
  atmosphereSigmaM:0,multipathSigmaM:0,orbitSigmaM:0};
const close=(a,b,tolerance)=>assert.ok(Math.abs(a-b)<=tolerance,a+' vs '+b+' ± '+tolerance);
const staticTx=(id,position)=>({id,stateAt:()=>({position,velocity:zero})});

// Choose a known receiver-frame direction at reception. Undo the rotation
// through the known propagation interval to construct a stationary emitter.
function atElevation(id,elDeg,azDeg,receiver=ground) {
  const r=20000000,el=elDeg*Math.PI/180,az=azDeg*Math.PI/180;
  const x=receiver.position[0]+r*Math.sin(el),y=r*Math.cos(el)*Math.sin(az),z=r*Math.cos(el)*Math.cos(az);
  const c=Math.cos(omega*r/C),s=Math.sin(omega*r/C);
  return staticTx(id,[c*x-s*y,s*x+c*y,z]);
}

test('SPS baseline slots advance continuously and provide ECEF derivatives',()=>{
  const sats=nominalGnssSatellites(),offset=nominalGnssSatellites(123456);
  assert.equal(sats.length,24);
  assert.equal(new Set(sats.map(s=>s.id)).size,24);
  assert.equal(sats[0].id,'A1');
  const z=26559800*Math.sin(55*Math.PI/180)*Math.sin(239.54*Math.PI/180);
  close(sats[0].stateAt(0).position[2],z,1e-7);
  for(const [i,sat] of sats.entries()) {
    const {position,velocity}=sat.stateAt(123456);
    close(Math.hypot(...position),26559800,1e-7);
    const before=sat.stateAt(123455.9),after=sat.stateAt(123456.1);
    for(let j=0;j<3;j++) {
      close(position[j],offset[i].stateAt(0).position[j],2e-7);
      close(velocity[j],(after.position[j]-before.position[j])/0.2,3e-6);
    }
  }
});

test('code and Doppler solve all eight unknowns from a distant initial estimate',()=>{
  for(const receiver of [ground,orbiter]) {
    const x=solveGnssEpoch({receiver,clock,initialPosition:[0,0,0],elapsedSeconds:131.5,
      includeObservations:true,options:{noise:false}});
    assert.ok(x.available&&x.iterations>1);
    assert.equal(x.used,x.observations.length);
    assert.ok(x.positionErrorM<1e-5&&x.velocityErrorMps<1e-8);
    close(x.biasS,clock.biasS,1e-13);
    close(x.fractional,clock.fractional,1e-17);
    assert.ok(x.clockSigmaS>0&&x.driftSigma>0);
    for(const o of x.observations) {
      close(o.pseudorangeM,o.rangeM+C*clock.biasS,1e-8);
      close(o.dopplerHz,-(o.rangeRateMps+C*clock.fractional)*1575.42e6/C,1e-9);
      close(o.codeResidualM,0,1e-5);
      close(o.rateResidualMps,0,1e-8);
    }
  }
});

test('iterated transit time rotates the signal into the reception frame with the correct sign',()=>{
  const times=[],position=[2e7,1.5e7,0],elapsedSeconds=42;
  const sat={id:'east',stateAt(t){times.push(t);return {position,velocity:zero};}};
  const x=solveGnssEpoch({receiver:ground,clock,elapsedSeconds,satellites:[sat],includeObservations:true});
  const [o]=x.observations;
  assert.ok(times.length>=3);
  close(times.at(-1),elapsedSeconds-o.lightTimeS,1e-12);
  close(o.rangeM,C*o.lightTimeS,1e-8);
  const simultaneous=Math.hypot(position[0]-A,position[1]);
  close(o.rangeM-simultaneous,-omega*A*position[1]/C,0.001);
  close(o.rangeRateMps,0,1e-12);
  assert.equal(x.available,false);
  assert.equal(o.codeResidualM,null);
});

test('retarded range rate matches a centered difference for a moving orbiter',()=>{
  const at=dt=>solveGnssEpoch({receiver:{velocity:orbiter.velocity,
    position:orbiter.position.map((x,j)=>x+dt*orbiter.velocity[j])},elapsedSeconds:1600+dt,
    includeObservations:true,options:{noise:false,maskDeg:-10}}).observations;
  const dt=0.02,before=at(-dt),after=at(dt);
  assert.ok(before.length>=4);
  for(const o of at(0)) {
    const first=before.find(q=>q.id===o.id),last=after.find(q=>q.id===o.id);
    close(o.rangeRateMps,(last.rangeM-first.rangeM)/(2*dt),3e-6);
  }
});

test('WGS 84 limb and local mask are separate constraints even below the orbital horizon',()=>{
  const pole=[0,0,6356752.314245];
  close(gnssLocalFrame(pole).heightM,0,1e-5);
  close(gnssLocalFrame(orbiter.position).heightM,500000,1e-7);
  assert.equal(earthOccluded(pole,pole),false);
  assert.equal(earthOccluded(pole,[1e7,0,pole[2]]),false);
  assert.equal(earthOccluded([A,0,0],[-A,0,0]),true);
  const satellites=[atElevation('clear',-10,90,orbiter),atElevation('hidden',-35,90,orbiter)];
  const look=(receiver,maskDeg)=>solveGnssEpoch({satellites,receiver,options:{maskDeg},includeObservations:true});
  const x=look(orbiter,-90);
  assert.equal(x.visible,1);
  close(x.observations[0].elDeg,-10,1e-8);
  close(x.observations[0].azDeg,90,1e-8);
  assert.equal(look(orbiter,0).visible,0);
  assert.equal(look(ground,-90).visible,0);
});

test('DOP and code covariance agree with closed-form zenith and four equally spaced 30° rays',()=>{
  const satellites=[0,90,180,270].map(az=>atElevation(az,30,az));
  satellites.push(atElevation('zenith',90,0));
  const solve=options=>solveGnssEpoch({satellites,receiver:ground,options});
  const x=solve({...exact,codeSigmaM:3,noise:false});
  assert.equal(x.available,true);
  close(x.vdop,Math.sqrt(5),1e-10);
  close(x.hdop,Math.sqrt(4/3),1e-10);
  close(x.pdop,Math.sqrt(19/3),1e-10);
  close(x.tdop,Math.sqrt(2),1e-10);
  close(x.gdop,Math.sqrt(25/3),1e-10);
  close(x.positionSigmaM,3*x.pdop,1e-9);
  close(x.clockSigmaS,3*x.tdop/C,1e-18);
  close(x.positionCovariance[0][3],27/C,1e-16);
  const y=solve(exact);
  assert.ok(y.available);
  for(const key of ['positionSigmaM','clockSigmaS','velocitySigmaMps','driftSigma'])assert.equal(y[key],0);
});

test('singular and nearly singular four-ray solutions are outages with measurements retained',()=>{
  for(const epsilon of [0,1e-7]) {
    const satellites=[0,90,180,270].map(az=>atElevation(az,30+(az?0:epsilon),az));
    const x=solveGnssEpoch({satellites,receiver:ground,includeObservations:true});
    assert.equal(x.visible,4);
    assert.equal(x.used,0);
    assert.equal(x.available,false);
    assert.match(x.reason,/geometry/);
    assert.equal(x.position,null);
    assert.equal(x.pdop,null);
    assert.equal(x.observations.length,4);
    assert.ok(x.observations.every(o=>o.rateResidualMps===null));
  }
  const missing={id:'absent',stateAt:t=>t<0?null:{position:[2e7,0,0],velocity:zero}};
  assert.equal(solveGnssEpoch({receiver:ground,satellites:[missing]}).visible,0);
  assert.equal(solveGnssEpoch({receiver:ground,satellites:[]}).total,0);
  assert.equal(solveGnssEpoch({receiver:ground,options:{maskDeg:90}}).available,false);
});

test('transmitter clock corrections have opposite sign and keyed noise replays independently of order',()=>{
  const satellites=nominalGnssSatellites();
  const input={receiver:ground,clock,satellites,includeObservations:true,seed:57,
    options:{...exact,txClockSigmaNs:2,txDriftSigmaPpt:25}};
  const a=solveGnssEpoch(input),b=solveGnssEpoch({...input,satellites:satellites.toReversed()});
  assert.deepEqual(a,solveGnssEpoch(input));
  assert.notEqual(a.observations[0].pseudorangeM,solveGnssEpoch({...input,seed:58}).observations[0].pseudorangeM);
  for(const o of a.observations) {
    const other=b.observations.find(q=>q.id===o.id);
    assert.equal(o.pseudorangeM,other.pseudorangeM);
    assert.equal(o.dopplerHz,other.dopplerHz);
    close(o.pseudorangeM-o.rangeM,C*(clock.biasS-o.txClockErrorS),1e-8);
    close(o.measuredRateMps-o.rangeRateMps,C*(clock.fractional-o.txDriftError),1e-10);
  }
});

test('weighted fit residuals are orthogonal to the clock column',()=>{
  const x=solveGnssEpoch({receiver:ground,clock,includeObservations:true});
  assert.ok(x.codeRmsM>0&&x.rateRmsMps>0);
  assert.ok(new Set(x.observations.map(o=>o.codeSigmaM)).size>2);
  close(x.observations.reduce((s,o)=>s+o.codeResidualM/o.codeSigmaM**2,0),0,1e-7);
  close(x.observations.reduce((s,o)=>s+o.rateResidualMps/o.rateSigmaMps**2,0),0,1e-7);
});

test('sample RMS tracks formal covariance, including code error propagated into Doppler',()=>{
  for(const options of [{},{rateSigmaMps:0,txDriftSigmaPpt:0}]) {
    const sums=[0,0,0,0];
    for(let seed=0;seed<512;seed++) {
      const x=solveGnssEpoch({receiver:orbiter,seed,options});
      assert.ok(x.available);
      const residuals=[x.positionErrorM/x.positionSigmaM,x.velocityErrorMps/x.velocitySigmaMps,
        x.clockErrorS/x.clockSigmaS,x.driftError/x.driftSigma];
      residuals.forEach((v,i)=>sums[i]+=v*v);
    }
    for(const sum of sums)close(Math.sqrt(sum/512),1,0.12);
  }
});

test('reject invalid settings and repeated signal identifiers',()=>{
  for(const options of [{codeSigmaM:-1},{txDriftSigmaPpt:NaN},{carrierMHz:0},{maskDeg:91},{noise:1}])
    assert.throws(()=>solveGnssEpoch({receiver:ground,options}),RangeError);
  const sat=nominalGnssSatellites()[0];
  assert.throws(()=>solveGnssEpoch({receiver:ground,satellites:[sat,sat]}),/unique/);
  assert.equal(solveGnssEpoch({receiver:{position:zero,velocity:zero}}).available,false);
});
