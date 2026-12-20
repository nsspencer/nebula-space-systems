import test from 'node:test';
import assert from 'node:assert/strict';
import {clockStats} from '../public/pnt-clock.mjs';
import {defaultSignals,validateSignals,createSignalState,stepSignals,runSignalLab,estimateFixture,
  navigationAntennas,signalArchive,signalChoices,exampleCalibrationCsv,validateCalibrationCsv} from '../public/engineering-signals.mjs';
import {defaultVehicle,panelGeometry} from '../public/engineering-vehicle.mjs';

const C=299792458,near=(a,b,eps=1e-8)=>assert.ok(Math.abs(a-b)<eps,'expected '+a+' near '+b);
function epoch(t,edits={}){
  return {t,dt:10,epochMs:Date.UTC(2026,11,15),axes:[[0,1,0],[0,0,1],[1,0,0]],
    position:[6928137,0,0],velocity:[0,7200,0],temperatureK:290,beaconVisible:true,
    beaconRangeKm:550,beaconRateMps:0,beaconDirection:[-1,0,0],...edits};
}
function deterministic(){
  const c=defaultSignals();
  Object.assign(c.clock,{discipline:'free',phaseSigmaNs:0,frequencySigmaPpb:0,
    agingPpbDay:0,offsetPpb:0,whitePpb:0,walkPpb:0,temperaturePpbPerK:0});
  Object.assign(c.receiver,{delaySigmaNs:0,frequencySigmaHz:0});
  return c;
}

test('One oscillator drives mounted GNSS, code timestamps, rate and an injected phase step',()=>{
  const c=deterministic(),a=createSignalState(c),b=createSignalState(c);
  const z=stepSignals(c,a,epoch(0)),u=stepSignals(c,b,epoch(0,{clockStepNs:125}));
  assert.ok(u.detected&&u.fix&&u.tracked>=4);
  near(u.gnssClockNs-z.gnssClockNs,125,1e-6);
  near(u.rawClockNs-z.rawClockNs,125);
  near(u.measuredDelayNs-z.measuredDelayNs,125);
  near(u.receiveTagS*1e9,125);
  near(stepSignals(c,b,epoch(90)).clockNs,125);
  c.clock.offsetPpb=2.5;
  const r=stepSignals(c,createSignalState(c),epoch(30));
  near(r.frequencyPpb,2.5);
  near(r.measuredFrequencyHz,-5.5);
  near(r.clockNs,75);
});
test('Thermal holdover and packet-gated correction respect clock and receiver power',()=>{
  const c=deterministic();
  c.clock.temperaturePpbPerK=.2;
  c.clock.discipline='transfer';c.clock.phaseSigmaNs=100;
  c.clock.transferSigmaNs=.00001;
  const s=createSignalState(c);
  const z=stepSignals(c,s,epoch(0));
  const a=stepSignals(c,s,epoch(50,{temperatureK:300,downlinkOn:true}));
  near(a.clockNs-z.clockNs,50);
  assert.equal(a.ageS,null);
  const b=stepSignals(c,s,epoch(60,{temperatureK:300,timingUpdate:true}));
  assert.equal(b.ageS,0);near(b.clockNs,0,.001);
  const d=stepSignals(c,s,epoch(70,{timingUpdate:true,clockPowered:false}));
  assert.equal(d.clockNs,null);
  assert.ok(!d.detected&&!d.fix&&!d.transferAccepted);
  assert.equal(d.measuredDelayNs,null);
});
test('Irregular boundaries preserve the same physical clock path and a JSON checkpoint restores the whole receiver',()=>{
  const c=defaultSignals(),s=createSignalState(c),u=createSignalState(c);
  for(const t of [0,1.1,10,45,65.535,65.536,108.09,600.001])stepSignals(c,s,epoch(t));
  const p=stepSignals(c,s,epoch(605.134));
  near(p.rawClockNs,stepSignals(c,u,epoch(605.134)).rawClockNs,1e-12);
  const copy=JSON.parse(JSON.stringify(s));
  for(const t of [610,620,810,847.231]){
    const x=epoch(t,{gnssPowered:t!==810,timingUpdate:t===620});
    assert.deepEqual(stepSignals(c,s,x),stepSignals(c,copy,x));
  }
});
test('Clock diffusion agrees with closed-form PNT moments within and across noise blocks',()=>{
  const c=deterministic();
  Object.assign(c.clock,{whitePpb:.1,walkPpb:.01});
  let mean=0,mean2=0,inside=0,total=0;
  for(let i=0;i<1500;i++){
    c.clock.seed=i;
    const s=createSignalState(c);
    for(const t of [15.123,145.1]){
      const q=stepSignals(c,s,epoch(t,{gnssPowered:false,rfPowered:false}));
      const stat=clockStats(c.clock,t),z=(q.rawClockNs*1e-9-stat.meanS)/stat.sigmaS;
      mean+=z;mean2+=z*z;inside+=+(Math.abs(z)<1.96);total++;
      near(q.timingSigmaNs,stat.sigmaS*1e9);
    }
  }
  near(mean/total,0,.06);near(mean2/total,1,.08);near(inside/total,.95,.02);
});
test('Moving panel and bus dimensions are used by the mounted GNSS receiver',()=>{
  const c=defaultSignals(),vehicle=defaultVehicle();
  const panel=panelGeometry(vehicle,0);
  const clear=stepSignals(c,createSignalState(c),epoch(0));
  panel.hingeM=[-5,0,.18];panel.widthM=10;panel.lengthM=10;
  const blocked=stepSignals(c,createSignalState(c),epoch(0,{panel}));
  assert.ok(blocked.blocked>0&&blocked.tracked<clear.tracked);
  const inside=stepSignals(c,createSignalState(c),epoch(0,{geometry:{...vehicle.geometry,heightM:.5}}));
  assert.equal(inside.tracked,0);
  c.navigation.layout='dual';c.navigation.shiftXM=-.095;
  const ant=navigationAntennas(c.navigation);
  assert.deepEqual(ant.map(a=>a.mountM),[[-.095,0,.16],[-.095,0,-.16]]);
});
test('RF power and thermal noise match independent linear-watt Friis calculation',()=>{
  const c=deterministic(),r=c.receiver;
  const p=stepSignals(c,createSignalState(c),epoch(0));
  const power=10**((r.gainDbi+r.beaconEirpDbw-r.lossDb)/10)*(C/2.2e9/(4*Math.PI*550000))**2;
  const thermal=1.380649e-23*r.noiseTempK;
  near(p.cn0DbHz,10*Math.log10(power/thermal));
  near(p.snrDb,10*Math.log10(power/(thermal*r.bandwidthHz+1e-20)));
  near(p.measuredDelayNs,550000/C*1e9);
  const q=stepSignals(c,createSignalState(c),epoch(0,{rfPowered:false}));
  assert.equal(q.qualityPct,0);assert.equal(q.observations,0);assert.equal(q.cn0DbHz,null);
  c.receiver.activityPct=0;
  assert.ok(!stepSignals(c,createSignalState(c),epoch(0)).active);
});
test('Closed-form square reference gives isotropic position covariance and correct 95% contour',()=>{
  const sig=10,d=100000,h=400000;
  const rows=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>({
    eastKm:x*d/1000,northKm:y*d/1000,heightKm:h/1000,eastMps:5000,northMps:0,
    toaNs:2630000,foaHz:0,bearingDeg:0,timeSigmaNs:sig,frequencySigmaHz:1,
    timeFrequencyCovNsHz:0,bearingSigmaDeg:.01
  }));
  const q=estimateFixture(rows,{signalMHz:2200,estimator:'TDOA'});
  assert.ok(q.resolved);
  const axisSigma=sig*1e-9*C*Math.hypot(d,d,h)/(2*d);
  near(q.positionSigmaM,Math.SQRT2*axisSigma);
  near(q.major95M,Math.sqrt(5.991464547107982)*axisSigma);
  near(q.major95M,q.minor95M);
  near(q.eastM,0);near(q.northM,0);
});
test('Time, frequency and angle fits need no known source position and reject common transmitter errors',()=>{
  const c=defaultSignals(),a=785,b=-1217,hz=2.2e9;
  const rows=c.lab.receivers.map(m=>{
    const east=a-1000*m.eastKm,north=b-1000*m.northKm;
    const dist=Math.sqrt(east**2+north**2+(1000*m.heightKm)**2);
    return {...m,toaNs:1e9*(.001+dist/C),foaHz:5000+hz/C*(east*m.eastMps+north*m.northMps)/dist,
      bearingDeg:Math.atan2(east,north)*180/Math.PI,timeSigmaNs:20,frequencySigmaHz:.2,
      timeFrequencyCovNsHz:-.5,bearingSigmaDeg:.1};
  });
  for(const estimator of signalChoices.estimator){
    const fit=estimateFixture(rows,{estimator,signalMHz:2200});
    assert.ok(fit.resolved,estimator);
    near(fit.eastM,a,.001);near(fit.northM,b,.001);
  }
});
test('Mirrored, singular and insufficient fixtures return no estimate',()=>{
  const c=defaultSignals();
  c.lab.estimator='TDOA';c.lab.sourceNorthM=60000;
  c.lab.receivers=[-100,-50,50,100].map(eastKm=>({eastKm,northKm:0,heightKm:400,eastMps:6100,northMps:0}));
  const result=runSignalLab(c);
  assert.equal(result.summary.availabilityPct,0);
  assert.equal(result.summary.p95M,null);
  assert.match(result.estimate.reason,/Multiple/);
  c.lab.receivers.forEach(o=>o.eastKm=1);
  assert.equal(runSignalLab(c).estimate.resolved,false);
  c.lab.receivers.length=1;
  assert.match(runSignalLab(c).estimate.reason,/Insufficient/);
});
test('Calibration trials check ellipse containment and preserve all scores in compact runs',()=>{
  const c=defaultSignals();c.lab.trials=1000;
  const lab=runSignalLab(c),compact=runSignalLab(c,null,{compact:true});
  near(lab.summary.coveragePct,95,2.5);
  assert.equal(lab.summary.resolved,c.lab.trials);
  near(lab.summary.rmsM/lab.summary.positionSigmaM,1,.07);
  for(const key of ['p95M','rmsM','coveragePct','availabilityPct','positionErrorM'])assert.equal(compact.summary[key],lab.summary[key]);
});
test('SigMF archive has valid block checksums, UTF-8 metadata and interleaved float32 samples',()=>{
  const c=defaultSignals(),lab=runSignalLab(c);
  const archive=signalArchive(lab),files=new Map();
  for(let i=0;i<archive.length&&archive[i];){
    const row=archive.slice(i,i+512);
    const read=(s,n)=>new TextDecoder().decode(row.subarray(s,s+n)).split('\0')[0];
    const name=read(0,100),size=parseInt(read(124,12),8),check=parseInt(read(148,8),8);
    row.fill(32,148,156);
    assert.equal(row.reduce((a,b)=>a+b,0),check);
    files.set(name,archive.slice(i+512,i+512+size));i+=512+512*Math.ceil(size/512);
  }
  const meta=JSON.parse(new TextDecoder().decode(files.get('meridian.sigmf-meta')));
  assert.equal(meta.global['core:datatype'],'cf32_le');
  const data=files.get('meridian.sigmf-data');assert.equal(data.length,8*c.lab.iqSamples);
  const view=new DataView(data.buffer);
  lab.samples.forEach((v,i)=>{
    assert.equal(view.getFloat32(8*i,true),Math.fround(v.i));
    assert.equal(view.getFloat32(8*i+4,true),Math.fround(v.q));
  });
  c.lab.waveform='off';
  assert.throws(()=>signalArchive(runSignalLab(c)),/sample/);
});
test('Invalid PNT and laboratory settings are rejected before a run',()=>{
  const c=defaultSignals();
  c.lab.pilotHz=c.lab.sampleRateHz;
  assert.throws(()=>validateSignals(c),/pilot/);
  c.lab.pilotHz=1;c.navigation.layout='bad';
  assert.throws(()=>validateSignals(c),/layout/);
  c.navigation.layout='dual';c.clock.transferSigmaNs=-2;
  assert.throws(()=>validateSignals(c),/positive/);
});
test('Blind pulse scorecard counts overlap, misses, unknowns and false reports with finite-sample bounds',()=>{
  const c=defaultSignals();
  const run=runSignalLab(c);
  assert.equal(run.classSummary.trainingWindows,64);
  assert.equal(run.classEvents.length,160);
  let correct=0;
  for(const row of run.classMatrix){
    const labelled=run.classEvents.filter(w=>w.actual===row.actual);
    const hits=labelled.filter(w=>w.correct).length;
    correct+=hits;
    assert.equal(row.total,labelled.length);
    assert.equal(row[row.actual],hits);
    assert.ok(row.low95Pct<=row.correctPct&&row.high95Pct>=row.correctPct);
  }
  assert.equal(run.classSummary.accuracyPct,100*correct/160);
  assert.ok(run.classSummary.unknownRecallPct>90&&run.classSummary.overlapRecallPct>90);
  assert.ok(run.classSummary.falseAlarmUpper95PerHour>run.classSummary.falseAlarmsPerHour);
  assert.deepEqual(run.classSummary,runSignalLab(c,null,{compact:true}).classSummary);
  c.classifier.processingMs=1500;
  const slow=runSignalLab(c);
  assert.equal(slow.classSummary.processingLoadPct,150);
  assert.equal(slow.classSummary.maxProcessingDelayMs,81000);
  assert.equal(slow.classSummary.accuracyPct,run.classSummary.accuracyPct);
});
test('Laboratory calibration accepts controlled CSV windows and reserves test labels for scoring',()=>{
  const c=defaultSignals(),k=c.classifier;
  k.trainingPerClass=k.holdoutPerClass=0;
  k.calibrationCsv=exampleCalibrationCsv(c);
  const data=validateCalibrationCsv(k.calibrationCsv,k.windowSamples);
  assert.equal(data.length,9);
  const base=runSignalLab(c);
  assert.equal(base.classSummary.importedTestWindows,5);
  assert.equal(base.classSummary.trainingWindows,4);
  k.calibrationCsv=k.calibrationCsv.replaceAll(',test,pilot,',',test,quiet,');
  const altered=runSignalLab(c);
  assert.deepEqual(altered.classEvents.map(x=>[x.predicted,x.matchPct]),base.classEvents.map(x=>[x.predicted,x.matchPct]));
  assert.equal(altered.classSummary.falseAlarmsPerHour,1800);
  assert.ok(altered.classSummary.accuracyPct<base.classSummary.accuracyPct);
  k.enabled=false;
  const off=runSignalLab(c);
  assert.equal(off.classEvents.length,0);
  assert.equal(off.summary.positionErrorM,base.summary.positionErrorM);
});
test('Calibration CSV rejects truth leakage, duplicate windows and invalid samples',()=>{
  const c=defaultSignals(),text=exampleCalibrationCsv(c),n=c.classifier.windowSamples;
  const read=csv=>validateCalibrationCsv(csv,n);
  assert.throws(()=>read(text.replace(',train,quiet,',',train,unknown,')),/Unknown/);
  assert.throws(()=>read(text.replace(',train,quiet,',',test,quiet,')),/span splits/);
  assert.throws(()=>read(text.replace(/train-quiet-1.*\r?\n/,'')),/needs/);
  assert.throws(()=>read(text.replace(',test,overlap,',',test,overlap,nan')),/finite/);
  const dup=text.split('\r\n').slice(1,n+1).join('\r\n').replaceAll('train-quiet-1,train','another,test');
  assert.throws(()=>read(text+dup),/Identical/);
});
