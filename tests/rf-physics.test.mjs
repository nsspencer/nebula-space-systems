import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {bandFraction,linkCalculator,normalizeLink} from '../public/studio-link-budget.mjs';
import {downlinkReader,inspectPass,linkSegments} from '../public/studio-link-pass.mjs';

const mid=Date.UTC(2026,2,20,12),start=mid-600000,end=mid+600000;
const earth=6378.137,radius=earth+600,speed=Math.sqrt(398600.4418/radius**3),spin=7.2921158553e-5;
const rad=Math.PI/180,node=lib.gstime(mid/86400000+2440587.5)/rad-speed*600/rad;
function orbit(i,angle=0,inclination=0){
  return createVehicle({id:String(3000000000+i),name:'Synthetic '+i,kind:'ideal',epoch:start,perigeeKm:600,inclination,raan:(node+angle+720)%360},lib);
}
const record=orbit(1),station={id:'test',label:'Test',latitude:0,longitude:0};
const link={record,station,start,end,lib};
const profile={frequencyMHz:8000,rxMHz:8000,clock:'simultaneous',txPowerW:4,txGainDbi:18,rxGainDbi:7,txLossDb:3,rxLossDb:2,
  bandwidthMHz:5,noiseK:60,noiseFigureDb:3,noiseModel:'figure',feederK:270,service:'passive',signalWidthMHz:2,zenithDb:0,
  lossesDb:1,minElevation:5,minSnrDb:-20};
const state={time:mid,rangeKm:600,elevation:90,radialKmS:0};
const close=(x,y,eps=1e-9)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<eps,x+' vs '+y);
const db=w=>10*Math.log10(w),gain=d=>10**(d/10);
const budget=(p={},s={})=>linkCalculator({...profile,...p})({...state,...s});
const boltzmann=1.380649e-23;

test('one-way Doppler follows receive-clock light time for either event clock and either link direction',()=>{
  const c=299792.458;
  for(const uplink of [true,false])for(const clock of ['receive','transmit']){
    const testTime=mid+85000,ctx={...link,uplink};
    const settings={...profile,clock,dopplerModel:'lightTime'};
    const r=downlinkReader(settings,ctx)(testTime);
    // On the equator range is the chord between two rotating radii.
    // Differentiate the law of cosines at the two different epochs.
    const sat=uplink?r.receiveTime:r.transmitTime;
    const ground=uplink?r.transmitTime:r.receiveTime;
    const angle=(speed*(sat-mid)-spin*(ground-mid))/1000;
    const scale=earth*radius*Math.sin(angle)/r.rangeKm;
    const ratio=(1-scale*(uplink?speed:-spin)/c)/(1-scale*(uplink?spin:-speed)/c);
    close(r.dopplerHz,profile.frequencyMHz*1e6*(ratio-1),.002);
    const other=downlinkReader(settings,ctx,clock==='receive'?'transmit':'receive');
    close(r.dopplerHz,other(clock==='receive'?r.transmitTime:r.receiveTime).dopplerHz,.002);
  }
  const s={sourceProjectionKmS:4,radialKmS:-3};
  close(budget({dopplerModel:'lightTime'},s).dopplerHz,budget({},s).dopplerHz);
  assert.throws(()=>normalizeLink({dopplerModel:'unknown'}),/Doppler/);
});

test('independent flux density and effective collecting area close the uplink, thermal and saturation budgets',()=>{
  const tx=4*gain(18-3);
  const irradiance=tx/(4*Math.PI*600000**2);
  const area=gain(7)*(299792458/8e9)**2/(4*Math.PI);
  const before=irradiance*area/gain(1),received=before/gain(2);
  // Refer all temperatures to the antenna terminals independently of the
  // program, which uses the receiver input after the lossy feeder.
  const t=60+(gain(2)-1)*270+gain(2)*(gain(3)-1)*290;
  const noise=boltzmann*t*5e6/gain(2);
  const measured=downlinkReader({...profile,gainDb:52},{...link,uplink:true})(mid);
  close(measured.eirpDbw,db(tx));
  close(measured.powerDbw,db(before));
  close(measured.passbandDbw,db(received));
  close(measured.noiseDbw,db(noise));
  close(measured.outputDbw,db(received)+52);
  close(measured.snrDb,db(received/noise));
  close(measured.gainToTempDbK,7-db(t));
  close(measured.sensitivityDbw,db(noise)-20);
  const boosted=budget({transmitter:'amplifier',txGainDb:10,txSatDbw:20});
  close(boosted.txDbw,db(40));
  close(boosted.backoffDb,20-db(40));
  const limited=budget({transmitter:'amplifier',txGainDb:10,txSatDbw:10});
  close(limited.eirpDbw,10+18-3);
  close(limited.backoffDb,0);
  assert.equal(measured.qualified,1);
  assert.equal(measured.rateMbps,0);
  const weak=budget({sensitivityDbw:db(received)+.01});
  assert.equal(weak.reason,'Below minimum input');
  const clipped=budget({overloadDbw:db(received+noise)-.01});
  assert.equal(clipped.reason,'Receiver saturation');
  assert.equal(clipped.outputDbw,null);
  const test=linkCalculator(profile)(state,1.7,-.8);
  close(test.passbandDbw,measured.passbandDbw+1.7);
  close(test.noiseDbw,measured.noiseDbw-.8);
  close(test.snrDb,measured.snrDb+2.5);
});

test('reciprocity, ground and orbit antenna angles, propagation clocks and reach of a passive uplink',()=>{
  const forward=downlinkReader(profile,{...link,uplink:true}),back=downlinkReader(profile,link);
  for(const dt of [-180000,-120000,0,120000,180000]){
    const a=forward(mid+dt),b=back(mid+dt);
    close(a.powerDbw,b.powerDbw);
    close(a.txOff,b.rxOff);close(a.rxOff,b.txOff);
    close(a.txAz,b.rxAz);close(a.rxAz,b.txAz);
    close(a.dopplerHz,b.dopplerHz);
    assert.equal(a.qualified,1);
    const angle=(speed-spin)*dt/1000;
    const range=Math.sqrt(earth**2+radius**2-2*radius*earth*Math.cos(angle));
    const radial=earth*radius*Math.sin(angle)*(speed-spin)/range;
    close(a.rangeKm,range,1e-5);
    close(a.dopplerHz,-8e9*radial/299792.458,.003);
    if(dt!==0){
      close(a.txAz,dt>0?90:270);
      close(Math.abs(a.rxAz),dt>0?180:0);
    }
  }
  const context={...link,uplink:true},p={...profile,clock:'transmit',start:mid};
  const sent=downlinkReader(p,context)(mid+2000);
  const received=downlinkReader(p,context,'receive')(sent.receiveTime);
  close(sent.transmitTime,received.transmitTime,.001);
  close(sent.rangeKm,received.rangeKm,1e-5);
  const on=downlinkReader(p,context,'receive');
  assert.equal(on(mid+1).active,false);
  assert.equal(on(mid+3).active,true);
  const first=inspectPass(profile,context);
  const halfAngle=Math.acos(earth/radius*Math.cos(5*rad))-5*rad;
  close(first.usableS,2*halfAngle/(speed-spin),.002);
  assert.equal(first.volumeMB,0);
  assert.equal(linkSegments(profile,context).length,0);
});

test('spacecraft crosslinks follow both endpoint epochs, clear the limb and omit ground attenuation',()=>{
  const p={...profile,rainRate:40,zenithDb:2,atmosphere:[[8000,2,80]]};
  const peer=orbit(2,20),context={...link,station:null,peer};
  const row=downlinkReader(p,context)(mid);
  close(row.rangeKm,2*radius*Math.sin(10*rad),1e-6);
  close(row.clearanceKm,radius*Math.cos(10*rad)-earth,1e-6);
  close(row.dopplerHz,0,1e-6);
  close(row.txOff,80);close(row.rxOff,80);
  close(row.rainDb,0);close(row.clearDb,0);
  close(row.noiseK,budget().noiseK);
  const delayed=downlinkReader({...p,clock:'transmit'},context)(mid);
  close(delayed.rangeKm,2*radius*Math.sin(10*rad+.5*speed*delayed.delayS),3e-6);
  const blocked={...context,peer:orbit(3,70)};
  const behind=downlinkReader(p,blocked)(mid);
  assert.equal(behind.reason,'Earth occultation');
  assert.equal(behind.qualified,0);assert.equal(behind.active,false);
  assert.equal(behind.passbandDbw,null);
  assert.equal(inspectPass(p,blocked).access.length,0);
  assert.equal(inspectPass(p,context).access.length,1);
});

test('every manual signal contributes after the 64th, including independent UTC edges',()=>{
  const signals=Array.from({length:1025},(_,i)=>({name:'Calibration '+i,frequencyMHz:8000,widthMHz:2,powerDbw:-130,end:i===1024?mid+1:null}));
  const input={signals,interferenceDbw:-135};
  const left=budget(input),right=budget(input,{time:mid+1});
  assert.equal(left.carriers.length,1025);
  assert.equal(right.carriers.length,1024);
  close(left.totalInterferenceDbw,db(gain(-135)+1025*gain(-132)));
  close(right.totalInterferenceDbw,db(gain(-135)+1024*gain(-132)));
});
test('narrow and offset carriers combine only in-band power, with exact UTC interval edges',()=>{
  assert.equal(bandFraction(8000,2,8000,1),.5);
  assert.equal(bandFraction(8001.5,2,8000,2),.25);
  const neighbors=[
    {name:'A',frequencyMHz:8002.5,widthMHz:2,powerDbw:-120,start:mid+200,end:mid+235},
    {name:'B',frequencyMHz:8000,widthMHz:2,powerDbw:-125},
    {name:'C',frequencyMHz:8010,widthMHz:2,powerDbw:-40}
  ];
  const q={signals:neighbors,interferenceDbw:-135};
  const seen=budget(q,{time:mid+201}),left=budget(q);
  const baseline=gain(-135)+gain(-125)/gain(2),both=baseline+.5*gain(-120)/gain(2);
  close(seen.totalInterferenceDbw,db(both));
  close(left.totalInterferenceDbw,db(baseline));
  close(seen.sinrDb,seen.passbandDbw-db(gain(seen.noiseDbw)+both));
  const edge=budget({rxMHz:8002.5});
  close(edge.passbandDbw,budget().passbandDbw-db(2));
  const inactive=budget({rxMHz:8004});
  assert.equal(inactive.overlap,0);assert.equal(inactive.passbandDbw,null);
  assert.equal(inactive.reason,'Outside receiver band');
  const outage=inspectPass({...profile,signals:[{...neighbors[0],powerDbw:-60}]},{...link,uplink:true,start:mid-1000,end:mid+1000});
  assert.deepEqual(outage.rows.map(r=>[r.start,r.end,r.reason]),[
    [mid-1000,mid+200,null],[mid+200,mid+235,'Interference'],[mid+235,mid+1000,null]]);
  close(outage.usableS,1.965);
  const clear=inspectPass({...profile,signals:[{...neighbors[0],powerDbw:-155}]},{...link,uplink:true,start:mid-1000,end:mid+1000});
  assert.equal(clear.rows.length,3);
  assert.ok(clear.rows.every(r=>r.qualified===1));
  assert.ok(clear.rows[1].totalInterferenceDbw>clear.rows[0].totalInterferenceDbw);
  const received=linkSegments({clock:'receive',signals:[{name:'B',frequencyMHz:8200,widthMHz:2,powerDbw:-55,start:mid,end:mid+1}]},
    {...link,start:mid-100,end:mid+100});
  // At 600 km the propagation delay is 2.0014 ms. On the UTC millisecond
  // grid the interrupted transmit interval is [-2,-1) relative to mid-pass.
  assert.deepEqual(received.map(r=>[r.start-mid,r.end-mid]),[[-100,-2],[-1,100]]);
});

test('mounted patterns, finite cross-polar response and measured atmospheric inputs replace inline assumptions',()=>{
  const measured={model:'measured',polarization:'lhcp',samples:[[7000,0,0,3],[7000,0,180,-50],[9000,0,0,7],[9000,0,180,-30]]};
  const antenna={model:'isotropic',polarization:'rhcp'};
  const q={txAntenna:antenna,rxAntenna:measured,txAntennaId:'a',rxAntennaId:'b',atmosphere:[[7000,1,10],[9000,3,30]]};
  assert.equal(budget(q).reason,'Orthogonal polarization');
  const r=budget({...q,xpdDb:25},{elevation:30});
  close(r.txGainDbi,0);close(r.rxGainDbi,5);
  close(r.clearDb,4);close(r.polarizationDb,25);
  close(r.noiseK-budget().noiseK,20/gain(2));
  assert.throws(()=>budget({rxAntennaId:'b'}),/Resolve/);
  assert.throws(()=>normalizeLink({atmosphere:[[128,1,3],[128,3,1]]}),/increasing/);
  assert.throws(()=>normalizeLink({signals:[{name:'x',frequencyMHz:20,powerDbw:0,widthMHz:0}]}),/signal 1/);
  assert.throws(()=>normalizeLink({sensitivityDbw:-55,overloadDbw:-65}),/saturation/);
});
