// Meridian integration. The oscillator has one physical realization per device.
// All timing, RF, estimation and laboratory calculations are local and synchronous.
import {clockDiffusion,normalStream} from './pnt-clock.mjs';
import {nominalGnssSatellites,solveGnssEpoch} from './pnt-gnss.mjs';
import {makeHardware} from './pnt-hardware.mjs';
import {installedTiming} from './rf-installation.mjs';
import {panelBlocks} from './engineering-vehicle.mjs';
import {calibrationDefaults,calibrationChoices,validateCalibration,compileResponse,
  interpolateResponse,distribute,calibrationEvidence,screenFix} from './engineering-calibration.mjs';

const C=299792458,K=1.380649e-23,RAD=Math.PI/180,TAU=2*Math.PI;
const SLOT_EPOCH=Date.parse('2016-12-31T23:59:43Z');
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const db=x=>10*Math.log10(x),power=x=>10**(x/10);
const check=(ok,message)=>{if(!ok)throw RangeError(message);};
const finite3=x=>x?.length===3&&x.every(Number.isFinite);
const stream=(seed,index)=>{
  const ms=Math.round(index*1000);
  return normalStream(seed^Math.imul(Math.floor(ms/4294967296),0x6018716d),ms);
};
const choose=(v,a,b)=>v!=null&&Number.isFinite(v)&&v>=a&&v<=b;
export const signalChoices={
  ...calibrationChoices,
  layout:['zenith','dual','six','side','nadir'],
  discipline:['both','gnss','transfer','free'],
  estimator:['Joint','TDOA','FDOA','AOA','TDOA + FDOA'],
  waveform:['pilot','alternating','off']
};
export function defaultSignals(){
  return {
    clock:{discipline:'both',seed:171,biasNs:0,offsetPpb:.015,agingPpbDay:.01,
      phaseSigmaNs:1,frequencySigmaPpb:.02,whitePpb:.05,walkPpb:.0002,
      temperaturePpbPerK:.002,referenceK:290,transferSigmaNs:2,transferBiasNs:0},
    navigation:{layout:'zenith',maskDeg:-10,maxPdop:8,fixIntervalS:10,
      acquireDbHz:32,trackDbHz:26,acquireS:0,switchDb:2,lossDb:2,
      mountHeightM:.16,shiftXM:0,phaseCenterMm:0,codeSigmaM:1,rateSigmaMps:.05},
    receiver:{gainDbi:5,lossDb:2,noiseTempK:290,signalMHz:2200,beaconEirpDbw:18,
      beamHalfDeg:67,bandwidthHz:80000,thresholdDb:4,detectorSamples:16,
      activityPct:100,cycleS:120,cochannelDbw:-200,delaySigmaNs:10,frequencySigmaHz:.15,
      groupDelayNs:12,calibratedDelayNs:12,noiseTempPerK:.4,qualityLimitNs:50},
    ...calibrationDefaults(),
    classifier:{enabled:true,windowSamples:128,trainingPerClass:16,holdoutPerClass:32,
      snrDb:8,spreadDb:4,overlapDb:-2,matchLimit:.48,eventPeriodS:1,processingMs:25,seed:914,
      calibrationCsv:''},
    lab:{estimator:'Joint',trials:64,seed:772,sourceEastM:1250,sourceNorthM:-850,
      referenceClockNs:3,referenceRatePpb:.04,commonTimeNs:30,commonFrequencyHz:4,
      bearingSigmaDeg:.03,orbitSigmaM:2,velocitySigmaMps:.08,
      waveform:'pilot',iqSamples:128,sampleRateHz:250000,pilotHz:15625,
      adcBits:12,headroomDb:6,phaseNoiseDeg:1,benchSnrDb:12,
      receivers:[
        {eastKm:-120,northKm:-75,heightKm:550,eastMps:6600,northMps:3400},
        {eastKm:90,northKm:-150,heightKm:548,eastMps:6250,northMps:3900},
        {eastKm:125,northKm:85,heightKm:552,eastMps:6900,northMps:2700},
        {eastKm:-80,northKm:110,heightKm:546,eastMps:6300,northMps:4000}
      ]}
  };
}
export function validateSignals(config){
  const defaults=defaultSignals();
  for(const [name,values] of Object.entries(defaults)){
    const g=config?.[name]??(['classifier','distribution','integrity','response'].includes(name)?values:null);
    check(g,'Missing '+name+' settings.');
    for(const [k,def] of Object.entries(values)){
      if(typeof def==='number')check(Number.isFinite(g[k]),'Enter a finite number for '+name+' '+k+'.');
      if(signalChoices[k])check(signalChoices[k].includes(g[k]),'Choose a valid '+k+'.');
    }
  }
  const {clock:c,navigation:n,receiver:r,lab:l}=config;
  clockDiffusion(c);
  for(const [g,keys] of [[c,['transferSigmaNs','referenceK']],
    [n,['mountHeightM']],
    [r,['signalMHz','noiseTempK','beamHalfDeg','bandwidthHz','cycleS','qualityLimitNs']],
    [l,['sampleRateHz','bearingSigmaDeg']]]){
    for(const k of keys)check(g[k]>0,k+' must be positive.');
  }
  for(const [g,keys] of [[n,['maxPdop','fixIntervalS','codeSigmaM','rateSigmaMps']],
    [r,['delaySigmaNs','frequencySigmaHz','lossDb']],
    [l,['referenceClockNs','referenceRatePpb','commonTimeNs','commonFrequencyHz','orbitSigmaM','velocitySigmaMps','phaseNoiseDeg']]]){
    for(const k of keys)check(g[k]>=0,k+' cannot be negative.');
  }
  for(const [g,k,min,max] of [[l,'seed',0,4294967295],[r,'detectorSamples',1,65536],[l,'trials',1,1000000],
    [l,'adcBits',2,24],[l,'iqSamples',4,1048576]]){
    check(Number.isInteger(g[k])&&choose(g[k],min,max),k+' must be a whole number in '+min+'–'+max+'.');
  }
  check(choose(n.maskDeg,-90,90),'Use a navigation elevation mask in ±90°.');
  check(choose(r.activityPct,0,100)&&r.beamHalfDeg<=180,'Check beacon activity and beam half-angle.');
  check(choose(r.signalMHz,.001,1e6)&&choose(r.bandwidthHz,.001,1e12),'Check RF carrier and receiver bandwidth.');
  for(const k of ['thresholdDb','beaconEirpDbw','gainDbi','cochannelDbw','lossDb'])
    check(choose(r[k],-500,500),k+' is outside the supported range.');
  check(l.sampleRateHz<=1e12&&Math.abs(l.pilotHz)<l.sampleRateHz/2,'Use a sample rate up to 1 THz and a pilot within half the complex sample rate.');
  check(choose(l.headroomDb,-60,100)&&choose(l.benchSnrDb,-150,150),'Check sample headroom and bench SNR.');
  check(Array.isArray(l.receivers)&&l.receivers.length>0,'Add a virtual receiver to the lab.');
  for(const row of l.receivers)check(Object.keys(defaults.lab.receivers[0]).every(k=>Number.isFinite(row?.[k]))&&row.heightKm>0,
    'Supply bench receiver coordinates, positive height and finite velocities.');
  checkClassifier(config.classifier??defaults.classifier);
  validateCalibration(config);
  mountReceiver(n); // validates lock limits, mounting offsets and RF calibration
  return config;
}

export function navigationAntennas(n){
  if(n.installedAntenna)return [n.installedAntenna];
  const variants={zenith:[0],dual:[0,1],six:[0,1,2,3,4,5],side:[2],nadir:[1]};
  const faces=[[0,0,1,0,0],[0,0,-1,0,180],[1,0,0,0,90],[-1,0,0,180,90],[0,1,0,90,90],[0,-1,0,270,90]];
  return variants[n.layout].map(i=>{
    const [x,y,z,mountAzDeg,mountOffDeg]=faces[i];
    return {name:['Zenith','Nadir','Forward','Aft','Port','Starboard'][i],
      mountM:[x*n.mountHeightM+(z?n.shiftXM:0),y*n.mountHeightM,z*n.mountHeightM],
      pcoM:[0,0,.001*n.phaseCenterMm],pattern:{mountAzDeg,mountOffDeg}};
  });
}
function mountReceiver(n,g={}){
  const antennas=navigationAntennas(n);
  const a=(g.widthM??.2)/2,b=(g.depthM??.1)/2,d=(g.heightM??.3)/2;
  return makeHardware({antennas,boxes:[[-a,-b,-d,a,b,d]],acquireDbHz:n.acquireDbHz,
    trackDbHz:n.trackDbHz,acquireS:n.acquireS,switchDb:n.switchDb,lossDb:n.lossDb});
}

// Receiver field of view intersects the actual articulated panel in body axes.
// The panel extends along its hinge tangent from along=0 to along=lengthM.
const shadow=(panel,origin,ray)=>!!(panel&&ray&&panelBlocks(panel,origin,ray));
const cache=new WeakMap();
function compiled(s,x,config){
  let a=cache.get(s);
  if(a?.epoch===x.epochMs)return a;
  const hw=mountReceiver(config.navigation,x.geometry);
  hw.restore(s.hardware);
  a={epoch:x.epochMs,hw,grid:compileResponse(config),satellites:nominalGnssSatellites((x.epochMs-SLOT_EPOCH)/1000)};
  cache.set(s,a);
  return a;
}
export function createSignalState(config){
  validateSignals(config);
  const c=config.clock,draw=normalStream(c.seed,1),q=clockDiffusion(c);
  // A fully serializable checkpoint. The render worker and estimator never share a random generator.
  return {t:null,k:null,prevAxes:null,phaseNs:0,baseNs:c.biasNs+c.phaseSigmaNs*draw(),phaseStepNs:0,thermalNs:0,
    basePpb:c.offsetPpb+c.frequencySigmaPpb*draw(),q0:q.qPhase*1e18,q1:q.qFreq*1e18,
    noise:{block:0,w:0,b:0,j:0,lastWhite:0},
    correctionNs:0,ratePpb:0,xx:c.phaseSigmaNs**2+c.biasNs**2,
    xy:0,yy:c.frequencySigmaPpb**2+c.offsetPpb**2,lastUpdate:null,lastFix:null,
    nextFix:0,hardware:null,lastRange:null};
}

// Independent dyadic bridges inside 65.536 s blocks. Time is on the same
// millisecond lattice as mission events. Each seed and epoch names one noise
// path regardless of optional contacts, adaptive steps or checkpointing.
// w and b are independent Wiener processes. j is the integral of b.
function clockPath(seed,n,t){
  const step=65536,h=step/1000,ms=Math.round(t*1000),root=Math.sqrt(h);
  for(;;){
    const key=seed^Math.imul(n.block,0x6ac690c5);
    const z=normalStream(key,0),w=root*z(),b=root*z(),j=h*(b/2+root*z()/Math.sqrt(12));
    const offset=ms-n.block*step;
    if(offset>=step){
      n.w+=w;n.j+=h*n.b+j;n.b+=b;n.block++;
      continue;
    }
    let a=0,d=step,wa=0,ba=0,ja=0,wd=w,bd=b,jd=j,node=1;
    while(offset>a){
      const mid=(a+d)/2,dt=(d-a)/1000,sd=Math.sqrt(dt),draw=normalStream(key,node);
      // Conditional moments at the midpoint given both b and j at either end.
      const wm=(wa+wd)/2+sd*draw()/2;
      const bm=1.5*(jd-ja)/dt-(ba+bd)/4+sd*draw()/4;
      const jm=(ja+jd)/2+dt*(ba-bd)/8+dt*sd*draw()/Math.sqrt(192);
      node*=2;
      if(offset<mid){d=mid;wd=wm;bd=bm;jd=jm;}
      else {a=mid;wa=wm;ba=bm;ja=jm;node++;}
    }
    return {white:n.w+wa,walk:n.b+ba,integral:n.j+n.b*offset/1000+ja};
  }
}

// Random-walk frequency and white frequency noise use the exact integrated
// process covariance. The white term in reported rate is averaged over this step.
function advanceClock(c,s,x,dt){
  const path=clockPath(c.seed^0x6f520a,s.noise,x.t);
  const white=Math.sqrt(s.q0)*(path.white-s.noise.lastWhite);
  s.noise.lastWhite=path.white;
  const old=s.k??x.temperatureK;
  const thermal=c.temperaturePpbPerK*((x.temperatureK+old)/2-c.referenceK);
  const age=c.agingPpbDay*dt/86400;
  s.phaseStepNs+=x.clockStepNs??0;
  s.thermalNs+=thermal*dt;
  const aging=c.agingPpbDay*x.t/86400;
  s.phaseNs=s.baseNs+s.phaseStepNs+s.thermalNs+(s.basePpb+aging/2)*x.t+
    Math.sqrt(s.q0)*path.white+Math.sqrt(s.q1)*path.integral;
  s.k=x.temperatureK;
  s.correctionNs+=dt*(s.ratePpb+age/2);
  s.ratePpb+=age;
  s.xx+=dt*(2*s.xy+dt*s.yy+s.q0+s.q1*dt*dt/3);
  s.xy+=dt*(s.yy+s.q1*dt/2);
  s.yy+=s.q1*dt;
  const measuredPpb=s.basePpb+aging+Math.sqrt(s.q1)*path.walk+
    c.temperaturePpbPerK*(x.temperatureK-c.referenceK)+(dt?white/dt:0);
  return {biasS:s.phaseNs*1e-9,fractional:measuredPpb*1e-9};
}
function adjust(s,time,value,sigma,rate=false,path=null,trunkMeasurement=false){
  const x=rate?s.xy:s.xx,y=rate?s.yy:s.xy,variance=Math.max(sigma*sigma,1e-18)+(rate?y:x);
  const innovation=value-(rate?s.ratePpb:s.correctionNs);
  s.correctionNs+=x/variance*innovation;
  s.ratePpb+=y/variance*innovation;
  s.xx=Math.max(0,s.xx-x/variance*x);
  s.xy-=x/variance*y;
  s.yy=Math.max(0,s.yy-y/variance*y);
  if(path){
    // Retain the covariance of the corrected oscillator with the same
    // trunk edge that timestamps the payload and navigation measurements.
    const g=(rate?path.crossRate:path.crossTime)+(trunkMeasurement?path.trunk.variance:0);
    path.crossTime-=x/variance*g;path.crossRate-=y/variance*g;
  }
  s.lastUpdate=time;
}

function navigation(config,s,x,a,clock,dt,path){
  const n=config.navigation,c=config.clock,i=config.integrity;
  // Only newly observed estimates cross into the navigation filter. Truth,
  // simulated residuals and held status from a slower receiver clock stay out.
  s.observedFix=null;
  if(x.gnssPowered===false||x.clockPowered===false){
    a.hw.reset();s.hardware=null;s.lastFix=null;s.nextFix=x.t;
    return null;
  }
  if(s.nextFix>x.t+1e-9)return {...s.lastFix,gnssTest:false,gnssAlert:false,gnssExcluded:''};
  const pose={axes:x.axes,rates:x.axes.map((axis,i)=>axis.map((v,j)=>dt&&s.prevAxes?(v-s.prevAxes[i][j])/dt:0))};
  const receiver={position:x.position,velocity:x.velocity};
  let blocked=0,faulted='';
  const monitor=!!i&&i.monitorMode!=='Off',inject=i?.faultEnabled&&x.t>=i.faultStartS&&x.t<i.faultStartS+i.faultDurationS;
  const replay=monitor&&i.monitorMode==='Exclude'?new Map():null;
  const hardware={finish:a.hw.finish,evaluate(args){
    const direction=x.axes.map(axis=>dot(axis,args.los));
    for(const antenna of a.hw.config.antennas){
      antenna.enabled=!shadow(x.panel,antenna.mountM,direction);
      if(!antenna.enabled)blocked++;
    }
    let h=a.hw.evaluate(args);
    if(inject&&h.accepted){
      // Preserve the calibrated phase centre and lever rate. Only the
      // unmodelled code and rate offsets enter the synthetic observations.
      const affected=!faulted&&(i.faultSlot==='First tracked'||i.faultSlot===args.id);
      if(affected)faulted=args.id;
      h={...h,mountM:h.offsetM,mountRateMps:h.offsetRateMps,codeBiasM:affected?i.codeFaultM:0,
        pcvRateMps:affected?i.rateFaultMps:0};
    }
    replay?.set(args.id,h);
    return h;
  }};
  const cal=config.installed&&installedTiming(config.installed,x.epochMs+x.t*1000);
  const gnssClock=path||cal?{biasS:clock.biasS+((path?path.trunk.error+path.gnss.error:0)+(cal?.residualNs??0))*1e-9,
    fractional:clock.fractional+((path?path.trunk.slope+path.gnss.slope:0)+(cal?.ratePpb??0))*1e-9}:clock;
  const options={elapsedSeconds:x.t,receiver,clock:gnssClock,hardware,pose,satellites:a.satellites,
    calibration:inject?'mount':'full',includeObservations:monitor,
    options:{maskDeg:n.maskDeg,maxPdop:n.maxPdop,codeSigmaM:n.codeSigmaM,rateSigmaMps:n.rateSigmaMps,
      atmosphereSigmaM:0,multipathSigmaM:0},seed:c.seed};
  // Deterministic per-slot noise and immutable hardware decisions allow
  // exclusion re-fits without advancing acquisition timers or switch state.
  const first=solveGnssEpoch(options);
  const {nav,test}=screenFix(i,first,excluded=>solveGnssEpoch({...options,
    satellites:a.satellites.filter(v=>v.id!==excluded),
    hardware:{evaluate:args=>replay.get(args.id),finish(){}}}));
  s.hardware=a.hw.snapshot();
  s.nextFix=x.t+n.fixIntervalS;
  if(nav.available)s.observedFix={t:x.t,position:nav.position,velocity:nav.velocity,
    positionCovariance:nav.positionCovariance.slice(0,3).map(row=>row.slice(0,3)),
    velocityCovariance:nav.velocityCovariance.slice(0,3).map(row=>row.slice(0,3))};
  if(nav.available&&['gnss','both'].includes(c.discipline)){
    const uncertainty=path?Math.sqrt((nav.clockSigmaS*1e9)**2+path.trunk.variance+path.gnss.variance):nav.clockSigmaS*1e9;
    adjust(s,x.t,nav.biasS*1e9,uncertainty,false,path,true);
    adjust(s,x.t,nav.fractional*1e9,Math.hypot(nav.driftSigma*1e9,Math.sqrt(s.q0/Math.max(dt,1))),true,path);
  }
  return s.lastFix={time:x.t,fix:nav.available,tracked:first.visible,pdop:nav.pdop,
    positionErrorM:nav.available?nav.positionErrorM:null,positionSigmaM:nav.available?nav.positionSigmaM:null,
    velocitySigmaMps:nav.available?nav.velocitySigmaMps:null,
    gnssClockNs:nav.available?nav.biasS*1e9:null,blocked,navReason:nav.reason,
    ...test,gnssUsed:nav.available?nav.used:0,gnssFaultSlot:faulted};
}

// Probability of an error inside +/-u for a zero-mean unit normal.
function gaussianCoverage(u){
  if(u>=8)return 1;
  const x=u/Math.SQRT2,t=1/(1+.3275911*x);
  return 1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-x*x);
}
function observe(config,s,x,time,grid){
  const r=config.receiver,k=x.receiverK??x.temperatureK;
  const available=x.rfPowered!==false&&x.clockPowered!==false;
  const direction=finite3(x.beaconDirection)?x.axes.map(axis=>dot(axis,x.beaconDirection)):null;
  const response=config.response,tilt=(response?.tiltDeg??0)*RAD,yaw=(response?.azimuthDeg??0)*RAD;
  const boresight=[Math.sin(tilt)*Math.cos(yaw),Math.sin(tilt)*Math.sin(yaw),-Math.cos(tilt)];
  const angle=direction?Math.acos(clamp(dot(boresight,direction),-1,1))/RAD:Math.abs(x.beaconOffDeg??0);
  const profile=grid?interpolateResponse(grid,r.signalMHz,angle):null;
  const gain=grid?profile?.gainDbi??null:r.gainDbi-Math.min(60,3*(angle/r.beamHalfDeg)**2);
  const residual=grid?(profile?(response.delayCorrection==='Table'?0:profile.delayNs-r.calibratedDelayNs):null):
    r.groupDelayNs-r.calibratedDelayNs;
  const blocked=shadow(x.panel,[0,0,-(x.geometry?.heightM??.3)/2],direction);
  const range=x.beaconRangeKm;
  const free=Number.isFinite(range)&&range>0;
  const previous=s.lastRange;
  s.lastRange=free?{km:range,t:x.t}:null;
  const rateMps=x.beaconRateMps??(previous&&free?1000*(range-previous.km)/(x.t-previous.t):0);
  const visible=free&&x.beaconVisible===true&&!blocked;
  const active=visible&&gain!=null&&x.t%r.cycleS<r.cycleS*r.activityPct/100;
  const noise=K*Math.max(1,r.noiseTempK+r.noiseTempPerK*(k-config.clock.referenceK));
  const denominator=noise*r.bandwidthHz+power(r.cochannelDbw);
  const hz=r.signalMHz*1e6;
  const toneDbw=active?(grid?r.beaconEirpDbw+gain-r.lossDb:
      r.beaconEirpDbw+r.gainDbi-r.lossDb-Math.min(60,3*(angle/r.beamHalfDeg)**2))
    -20*Math.log10(4*Math.PI*range*1000*hz/C):null;
  const snrDb=active&&available?toneDbw-db(denominator):null;
  const cn0DbHz=active&&available?toneDbw-db(noise):null;
  const strength=snrDb==null?0:Math.sqrt(power(snrDb));
  const seed=config.clock.seed,draw=stream(seed^0x7421ad,x.t);
  // A noncoherent energy decision on complex white noise plus a known
  // amplitude. PSD of cochannel occupancy is treated as extra Gaussian noise.
  let energy=0;
  if(available)for(let n=0;n<r.detectorSamples;n++)
    energy+=(strength+Math.SQRT1_2*draw())**2+draw()**2/2;
  const fired=available&&energy/r.detectorSamples>1+power(r.thresholdDb);
  const detected=active&&fired,falseAlarm=!active&&fired;
  const reason=!available?'Receiver off':falseAlarm?'False alarm':blocked?'Panel blocked':!visible?'No contact':
    gain==null?'Outside calibration':!active?'Quiet':!detected?'Below threshold':'Observed';
  const scale=detected?Math.sqrt(10)/strength:0;
  const delaySigmaNs=detected?Math.hypot(time.rfTagSigmaNs,r.delaySigmaNs*scale,profile?.sigmaNs??0):null;
  const frequencySigmaHz=detected?Math.hypot(time.rateSigmaPpb*hz*1e-9,r.frequencySigmaHz*scale):null;
  const z=stream(seed^0x7ab403,x.t);
  const responseNoise=detected&&profile?profile.sigmaNs*stream(seed^0x17aded,x.t)():0;
  const measuredDelayNs=detected?(profile?range*1e12/C+time.rfTagNs+residual+responseNoise:
    range*1e12/C+time.rfTagNs+r.groupDelayNs-r.calibratedDelayNs)+r.delaySigmaNs*scale*z():null;
  const measuredFrequencyHz=detected?-hz*(rateMps/C+time.rfRatePpb*1e-9)+r.frequencySigmaHz*scale*z():null;
  const bias=(residual??0)+time.rfPathBiasNs;
  const probability=x=>Math.sign(x)*gaussianCoverage(Math.abs(x)/Math.max(1e-15,delaySigmaNs));
  const qualityPct=detected?clamp(50*(probability(r.qualityLimitNs-bias)+probability(r.qualityLimitNs+bias)),0,100):0;
  return {cn0DbHz,snrDb,detected,falseAlarm,active,observations:+detected,qualityPct,reason,
    measuredDelayNs,measuredFrequencyHz,delaySigmaNs,frequencySigmaHz,rfBlocked:blocked,
    responseAngleDeg:visible?angle:null,responseGainDbi:visible?gain:null,responseResidualNs:visible?residual:null,
    responseSigmaNs:visible&&profile?profile.sigmaNs:null,responseCovered:visible?gain!=null:null,
    sampleS:detected?x.t:null,receiveTagS:detected?x.t+time.rfTagNs*1e-9:null};
}

export function stepSignals(config,state,input){
  const s=state,c=config.clock,x=input;
  check(Number.isFinite(x.t)&&x.t>=0&&(s.t===null||x.t>s.t)&&Number.isFinite(x.epochMs),'Signal epochs must increase.');
  check(finite3(x.position)&&finite3(x.velocity)&&x.axes?.length===3&&x.axes.every(finite3),
    'Use ECEF metres, metres per second and PNT body axes for signal geometry.');
  check(Number.isFinite(x.temperatureK)&&x.temperatureK>0,'Supply a physical clock temperature in kelvin.');
  const dt=x.t-(s.t??0),a=compiled(s,x,config);
  const clock=advanceClock(c,s,x,dt);
  const path=distribute(config,s,x,dt,stream(c.seed^0xf1165a,x.t));
  const nav=navigation(config,s,x,a,clock,dt,path);
  // The timeline owns the radio and packet queue. No packet means no update.
  const synchronized=!!x.timingUpdate&&x.clockPowered!==false&&['transfer','both'].includes(c.discipline);
  if(synchronized){
    const z=stream(c.seed^0x247d09,x.t);
    adjust(s,x.t,s.phaseNs+c.transferBiasNs+c.transferSigmaNs*z(),c.transferSigmaNs,false,path);
  }
  s.t=x.t;s.prevAxes=x.axes.map(v=>v.slice());
  const timing={clockNs:s.phaseNs-s.correctionNs,rawClockNs:s.phaseNs,frequencyPpb:clock.fractional*1e9-s.ratePpb,
    timingSigmaNs:Math.sqrt(s.xx),rateSigmaPpb:Math.sqrt(s.yy+(dt?s.q0/dt:0)),timingCovNsPpb:s.xy,
    ageS:s.lastUpdate==null?null:x.t-s.lastUpdate,transferAccepted:synchronized};
  if(x.clockPowered===false){
    timing.clockNs=null;
    timing.frequencyPpb=null;
  }
  const powered=x.clockPowered!==false;
  const uncertainty=branch=>path?Math.sqrt(Math.max(0,s.xx+path.trunk.variance+path[branch].variance+
    2*path.crossTime)):timing.timingSigmaNs;
  if(path)for(const k of ['trunk','gnss','navigation','payload']){
    timing[k+'PathNs']=powered?path[k].error:null;
    timing[k+'PathBiasNs']=path[k].bias;
    timing[k+'PathRatePpb']=path[k].slope;
  }
  timing.navigationSigmaNs=uncertainty('navigation');
  timing.navigationTagNs=powered?timing.clockNs+(path?path.trunk.error+path.navigation.error:0):null;
  timing.rfTagNs=powered?timing.clockNs+(path?path.trunk.error+path.payload.error:0):null;
  timing.rfRatePpb=powered?timing.frequencyPpb+(path?path.trunk.slope+path.payload.slope:0):null;
  timing.rfPathBiasNs=path?path.trunk.bias+path.payload.bias:0;
  timing.rfTagSigmaNs=uncertainty('payload');
  timing.rfTimingCovNsPpb=s.xy+(path?.crossRate??0);
  // A positive local tag error places a fix behind the position expected
  // at the nominal tag. Inject the first-order time displacement here,
  // before the estimate-only filter receives the corrupted fix.
  if(path&&s.observedFix){
    const fix=s.observedFix;
    fix.position=fix.position.map((v,j)=>v-fix.velocity[j]*timing.navigationTagNs*1e-9);
  }
  return {...timing,fix:nav?.fix??false,tracked:nav?.tracked??0,pdop:nav?.pdop??null,
    positionErrorM:nav?.positionErrorM??null,positionSigmaM:nav?.positionSigmaM??null,
    velocitySigmaMps:nav?.velocitySigmaMps??null,gnssClockNs:nav?.gnssClockNs??null,blocked:nav?.blocked??0,
    gnssUsed:nav?.gnssUsed??0,gnssFaultSlot:nav?.gnssFaultSlot??'',gnssAlert:nav?.gnssAlert??false,
    gnssBlocked:nav?.gnssBlocked??false,gnssTest:nav?.gnssTest??false,gnssExcluded:nav?.gnssExcluded??'',
    gnssStatus:nav?.gnssStatus??'Receiver off',gnssStatistic:nav?.gnssStatistic??null,gnssDegrees:nav?.gnssDegrees??0,
    gnssTailPct:nav?.gnssTailPct??null,gnssAfterPct:nav?.gnssAfterPct??null,
    fixAgeS:nav?.fix?x.t-nav.time:null,navReason:nav?.navReason??'Receiver off',...observe(config,s,x,timing,a.grid)};
}

// Synthetic calibration fixture in a flat local east/north plane. This is an
// independent test bench. The virtual array does not imply fleet coverage.
const wrapAngle=a=>Math.atan2(Math.sin(a),Math.cos(a));
function fixtureModel(row,x,y,hz){
  const dx=x-row.eastKm*1000,dy=y-row.northKm*1000,h=row.heightKm*1000;
  const length=Math.hypot(dx,dy,h),east=dx/length,north=dy/length;
  const speed=east*row.eastMps+north*row.northMps,den=dx*dx+dy*dy;
  // Each row is modeled reading, derivative per metre east and north.
  return [
    [length*1e9/C,east*1e9/C,north*1e9/C],
    [speed*hz/C,(row.eastMps-speed*east)*hz/C/length,(row.northMps-speed*north)*hz/C/length],
    [Math.atan2(dx,dy),den?dy/den:0,den?-dx/den:0]
  ];
}
function labNoise(config,epoch){
  const r=config.receiver,l=config.lab,hz=r.signalMHz*1e6;
  const snr=epoch?.snrDb??l.benchSnrDb,scale=10**((10-snr)/20);
  return l.receivers.map((_,i)=>{
    const first=!i&&epoch;
    const timing=first?epoch.rfTagSigmaNs??epoch.timingSigmaNs??l.referenceClockNs:l.referenceClockNs;
    const drift=first?epoch.rateSigmaPpb??l.referenceRatePpb:l.referenceRatePpb;
    const orbit=first&&epoch.positionSigmaM!=null?epoch.positionSigmaM/Math.sqrt(3):l.orbitSigmaM;
    const velocity=first&&epoch.velocitySigmaMps!=null?epoch.velocitySigmaMps/Math.sqrt(3):l.velocitySigmaMps;
    const code=Math.hypot(orbit*1e9/C,r.delaySigmaNs*scale,1e-6,first?epoch.responseSigmaNs??0:0);
    const frequency=Math.hypot(velocity*hz/C,r.frequencySigmaHz*scale,1e-9);
    const cov=first?epoch.rfTimingCovNsPpb??epoch.timingCovNsPpb??0:0;
    const rho=timing*drift?clamp(cov/timing/drift,-1,1):0;
    return {timing,drift,code,frequency,rho,
      timeSigmaNs:Math.hypot(code,timing),frequencySigmaHz:Math.hypot(frequency,hz*1e-9*drift),
      timeFrequencyCovNsHz:-rho*timing*drift*hz*1e-9};
  });
}
function syntheticReadings(config,epoch,errors,index){
  const l=config.lab,r=config.receiver,hz=r.signalMHz*1e6;
  const z=normalStream(l.seed,index+1),commonT=l.commonTimeNs*z(),commonF=l.commonFrequencyHz*z();
  const rows=l.receivers.map((station,i)=>{
    const expected=fixtureModel(station,l.sourceEastM,l.sourceNorthM,hz);
    const e=errors[i],a=z(),b=z(),actual=!i&&!index&&epoch;
    const clock=actual?epoch.rfTagNs??epoch.clockNs:e.timing*a+(!i?epoch?.rfPathBiasNs??0:0);
    const drift=actual?epoch.rfRatePpb??epoch.frequencyPpb:e.drift*(a*e.rho+b*Math.sqrt(1-e.rho**2));
    return {id:'Bench '+(i+1),...station,toaNs:expected[0][0]+commonT+clock+e.code*z()+
        (i?0:epoch?.responseResidualNs??(r.groupDelayNs-r.calibratedDelayNs)),
      foaHz:expected[1][0]+commonF-hz*drift*1e-9+e.frequency*z(),
      bearingDeg:wrapAngle(expected[2][0]+l.bearingSigmaDeg*RAD*z())/RAD,
      timeSigmaNs:e.timeSigmaNs,frequencySigmaHz:e.frequencySigmaHz,
      timeFrequencyCovNsHz:e.timeFrequencyCovNsHz,bearingSigmaDeg:l.bearingSigmaDeg};
  });
  return rows.map(row=>({...row,tdoaNs:row.toaNs-rows[0].toaNs,fdoaHz:row.foaHz-rows[0].foaHz}));
}
const unresolved=reason=>({resolved:false,reason,eastM:null,northM:null,positionSigmaM:null,
  major95M:null,minor95M:null,ellipseDeg:null,condition:null,chiSquare:null,degreesOfFreedom:null});
// Apply the inverse covariance of each primitive observation pair. Eliminating
// a free common transmit epoch and carrier offset by a Schur complement gives
// the GLS solution for differences, retaining every common-reference term.
function labSystem(measurements,x,y,hz,useTime,useFrequency,useBearing){
  let aa=0,ab=0,bb=0,ax=0,ay=0,bx=0,by=0,ar=0,br=0,xx=0,xy=0,yy=0,xr=0,yr=0,rr=0;
  for(const m of measurements){
    const [t,f,g]=fixtureModel(m,x,y,hz);
    const dt=m.toaNs-t[0],df=m.foaHz-f[0];
    const a=m.timeSigmaNs**2,b=m.frequencySigmaHz**2,k=m.timeFrequencyCovNsHz;
    const det=a*b-k*k;
    const wa=useTime?(useFrequency?b/det:1/a):0,wb=useFrequency?(useTime?a/det:1/b):0;
    const w=useTime&&useFrequency?-k/det:0;
    let q=0,p=0,r=0;
    if(useBearing&&(g[1]||g[2])){
      q=1/(m.bearingSigmaDeg*RAD)**2;
      p=wrapAngle(m.bearingDeg*RAD-g[0]);
      r=p*q;
    }
    aa+=wa;ab+=w;bb+=wb;
    const u=wa*t[1]+w*f[1],v=wb*f[1]+w*t[1],s=wa*t[2]+w*f[2],h=wb*f[2]+w*t[2];
    const it=wa*dt+w*df,jf=wb*df+w*dt;
    ax+=u;bx+=v;ay+=s;by+=h;ar+=it;br+=jf;
    xx+=u*t[1]+v*f[1]+q*g[1]*g[1];
    xy+=s*t[1]+h*f[1]+q*g[1]*g[2];
    yy+=s*t[2]+h*f[2]+q*g[2]*g[2];
    xr+=it*t[1]+jf*f[1]+r*g[1];
    yr+=it*t[2]+jf*f[2]+r*g[2];
    rr+=it*dt+jf*df+r*p;
  }
  if(useTime||useFrequency){
    const both=useTime&&useFrequency,det=aa*bb-ab*ab;
    const a=useTime?(both?bb/det:1/aa):0,b=useFrequency?(both?aa/det:1/bb):0,k=both?-ab/det:0;
    const product=(u,v,x,y)=>u*(a*x+k*y)+v*(k*x+b*y);
    xx-=product(ax,bx,ax,bx);yy-=product(ay,by,ay,by);xy-=product(ax,bx,ay,by);
    xr-=product(ax,bx,ar,br);yr-=product(ay,by,ar,br);rr-=product(ar,br,ar,br);
  }
  const det=xx*yy-xy*xy,hi=(xx+yy+Math.hypot(xx-yy,2*xy))/2;
  if(!(det>hi*hi*1e-12)||!(hi>0)||!Number.isFinite(rr))return null;
  return {stepX:(yy*xr-xy*yr)/det,stepY:(xx*yr-xy*xr)/det,chiSquare:Math.max(0,rr),
    covEastM2:yy/det,covNorthM2:xx/det,covEastNorthM2:-xy/det,major:hi/det,minor:1/hi};
}
// No truth fields, propagation object or oscillator state are visible to the fit.
export function estimateFixture(measurements,{signalMHz,estimator}){
  check(signalChoices.estimator.includes(estimator)&&signalMHz>0,'Choose an estimator and laboratory carrier.');
  const time=estimator.includes('TDOA')||estimator==='Joint',freq=estimator.includes('FDOA')||estimator==='Joint';
  const bearing=estimator==='AOA'||estimator==='Joint';
  const n=measurements.length,df=(n-1)*(+time + +freq)+n*Number(bearing)-2;
  if(df<0)return unresolved('Insufficient independent observations');
  const system=(x,y)=>labSystem(measurements,x,y,signalMHz*1e6,time,freq,bearing);
  function fit(x,y){
    let q=system(x,y);
    for(let iteration=1;q&&iteration<=24;iteration++){
      if(Math.hypot(q.stepX,q.stepY)<1e-4)return {x,y,q,iteration};
      let moved=false;
      for(let scale=1;scale>=1/128;scale/=2){
        const u=x+scale*q.stepX,v=y+scale*q.stepY,next=system(u,v);
        if(next&&next.chiSquare<=q.chiSquare+1e-7){
          x=u;y=v;q=next;moved=true;break;
        }
      }
      if(!moved)break;
    }
    return null;
  }
  // Probe multiple fixed seeds without giving the solver the actual position.
  const span=Math.max(1000,...measurements.map(m=>Math.max(Math.abs(m.eastKm),Math.abs(m.northKm))*1000));
  const trials=[[0,0],[-span,span],[span,-span],[-span,-span],[span,span]]
    .map(([x,y])=>fit(x,y)).filter(Boolean).sort((a,b)=>a.q.chiSquare-b.q.chiSquare);
  if(!trials.length)return unresolved('Unobservable geometry or no converged estimate');
  const {x,y,q,iteration}=trials[0];
  const contour=-2*Math.log(.05),major95M=Math.sqrt(contour*q.major);
  if(trials.some(a=>a.q.chiSquare-q.chiSquare<contour&&Math.hypot(a.x-x,a.y-y)>Math.max(.01,major95M)))
    return unresolved('Multiple distinct estimates fit the observations');
  return {resolved:true,reason:'',eastM:x,northM:y,positionSigmaM:Math.sqrt(q.major+q.minor),
    major95M,minor95M:Math.sqrt(contour*q.minor),ellipseDeg:Math.atan2(2*q.covEastNorthM2,q.covEastM2-q.covNorthM2)/2/RAD,
    covEastM2:q.covEastM2,covEastNorthM2:q.covEastNorthM2,covNorthM2:q.covNorthM2,
    condition:Math.sqrt(q.major/q.minor),chiSquare:q.chiSquare,degreesOfFreedom:df,iteration};
}
function scoreFixture(estimate,lab,trial){
  if(!estimate.resolved)return {trial,resolved:false,errorM:null,inside95:null,reason:estimate.reason};
  const e=estimate.eastM-lab.sourceEastM,n=estimate.northM-lab.sourceNorthM;
  const angle=estimate.ellipseDeg*RAD,c=Math.cos(angle),s=Math.sin(angle);
  return {trial,resolved:true,errorM:Math.hypot(e,n),eastErrorM:e,northErrorM:n,
    major95M:estimate.major95M,minor95M:estimate.minor95M,
    inside95:((e*c+n*s)/estimate.major95M)**2+((n*c-e*s)/estimate.minor95M)**2<=1,reason:''};
}
function sampleLab(config,epoch){
  const l=config.lab,r=config.receiver;
  if(l.waveform==='off')return {samples:[],sigmf:null,metrics:{clipPct:null,measuredSnrDb:null,evmPct:null}};
  const draw=normalStream(l.seed,0),samples=[],snr=epoch?.snrDb??l.benchSnrDb;
  const sigma=1/Math.sqrt(2*power(snr)),full=10**(l.headroomDb/20),codes=2**(l.adcBits-1)-1;
  const convert=x=>Math.round(clamp(x/full,-1,1)*codes)/codes*full;
  const shift=-r.signalMHz*.001*(epoch?.rfRatePpb??epoch?.frequencyPpb??0);
  let noise=0,clips=0,samplePower=0;
  for(let i=0;i<l.iqSamples;i++){
    const t=i/l.sampleRateHz,phase=TAU*l.pilotHz*t+(l.waveform==='alternating'&&Math.floor(i/8)%2?Math.PI:0);
    const idealI=Math.cos(phase),idealQ=Math.sin(phase);
    const p=phase+TAU*shift*t+l.phaseNoiseDeg*RAD*draw();
    const a=Math.cos(p)+sigma*draw(),b=Math.sin(p)+sigma*draw();
    clips+=+(Math.abs(a)>full||Math.abs(b)>full);
    const u=convert(a),v=convert(b);
    samplePower+=u*u+v*v;
    noise+=(u-idealI)**2+(v-idealQ)**2;
    samples.push({tUs:t*1e6,i:u,q:v});
  }
  const mse=noise/l.iqSamples;
  const sigmf={global:{'core:datatype':'cf32_le','core:sample_rate':l.sampleRateHz,'core:version':'1.2.0',
    'core:description':'Synthetic calibration pilot. Normalized complex ADC samples. Seed '+l.seed},
    captures:[{'core:sample_start':0,'core:frequency':r.signalMHz*1e6}],annotations:[]};
  return {samples,sigmf,metrics:{clipPct:100*clips/l.iqSamples,measuredSnrDb:mse>0?-db(mse):null,
    evmPct:100*Math.sqrt(mse),samplePower:samplePower/l.iqSamples,sampleShiftHz:shift}};
}

export function runSignalLab(config,epoch=null,{compact=false}={}){
  validateSignals(config);
  const l=config.lab;
  if(epoch?.snrDb==null||!Number.isFinite(epoch.clockNs)||!Number.isFinite(epoch.frequencyPpb))epoch=null;
  const errors=labNoise(config,epoch),trials=[],resolved=[];
  let measurements,estimate,first,total2=0,east=0,north=0,covered=0;
  const count=l.trials;
  for(let k=0;k<count;k++){
    const m=syntheticReadings(config,epoch,errors,k);
    const fit=estimateFixture(m,{signalMHz:config.receiver.signalMHz,estimator:l.estimator});
    const result=scoreFixture(fit,l,k+1);
    if(!k){measurements=m;estimate=fit;first=result;}
    if(!compact)trials.push(result);
    if(!result.resolved)continue;
    resolved.push(result.errorM);total2+=result.errorM**2;
    east+=result.eastErrorM;north+=result.northErrorM;covered+=Number(result.inside95);
  }
  resolved.sort((a,b)=>a-b);
  const {samples,sigmf,metrics}=compact?{samples:[],sigmf:null,metrics:{}}:sampleLab(config,epoch);
  const n=resolved.length;
  const summary={source:epoch?'Flight clock on virtual bench':'Standalone virtual bench',estimator:l.estimator,
    positionErrorM:first.errorM,positionSigmaM:estimate.positionSigmaM,major95M:estimate.major95M,
    minor95M:estimate.minor95M,condition:estimate.condition,inside95:first.inside95,
    trials:count,resolved:n,availabilityPct:100*n/count,coveragePct:n?100*covered/n:null,
    p95M:n?resolved[Math.ceil(.95*n)-1]:null,rmsM:n?Math.sqrt(total2/n):null,
    biasEastM:n?east/n:null,biasNorthM:n?north/n:null,...metrics};
  const classification=classifyBench(config,compact);
  const evidence=calibrationEvidence(config,epoch);
  Object.assign(summary,classification.classSummary,evidence.summary);
  return {summary,measurements,estimate,trials,samples,sigmf,...classification,
    responseEvidence:compact?[]:evidence.responseEvidence,timingEvidence:compact?[]:evidence.timingEvidence};
}

// Single local .sigmf archive with UTF-8 JSON and interleaved cf32_le samples.
// No web service, native tar executable, or browser file permission is needed.
export function signalArchive(lab,{run,sampleS}={}){
  check(lab?.samples?.length&&lab.sigmf?.global?.['core:datatype']==='cf32_le','Run the sample window before exporting SigMF.');
  const base=run?'bench-'+run.revision:'meridian';
  const info=structuredClone(lab.sigmf);
  if(run){
    const timed=Number.isFinite(sampleS)&&Number.isSafeInteger(run.settings.epoch);
    if(timed)info.captures[0]['core:datetime']=new Date(run.settings.epoch+Math.round(1000*sampleS)).toISOString();
    info.global['core:recorder']='Nebula Space Systems virtual bench';
    info.global['core:description']+='. Synthetic I/Q, no physical recording. '+
      (timed?'Flight clock and noise at +'+sampleS+' s.':'Standalone bench without an observation epoch.')+
      ' Mission revision '+run.revision+'. Input SHA-256 '+run.settings.inputSha256+
      '. Sample shift '+lab.summary.sampleShiftHz+' Hz.';
  }
  const text=new TextEncoder(),meta=text.encode(JSON.stringify(info,null,2)+'\n');
  const rounded=n=>Math.ceil(n/512)*512;
  const bytes=new Uint8Array(2048+rounded(meta.length)+rounded(lab.samples.length*8));
  const field=(offset,word)=>bytes.set(text.encode(word),offset);
  const octal=(value,size)=>value.toString(8).padStart(size,'0');
  function header(offset,suffix,length){
    field(offset,base+'.sigmf-'+suffix);
    field(offset+100,'0000644');field(offset+108,'0000000');field(offset+116,'0000000');
    field(offset+124,octal(length,11));field(offset+136,'00000000000');
    field(offset+148,'        0');field(offset+257,'ustar');field(offset+263,'00');
    const sum=bytes.subarray(offset,offset+512).reduce((a,b)=>a+b,0);
    field(offset+148,octal(sum,6)+'\0 ');
  }
  header(0,'meta',meta.length);bytes.set(meta,512);
  const offset=512+rounded(meta.length);
  header(offset,'data',lab.samples.length*8);
  const view=new DataView(bytes.buffer,offset+512);
  lab.samples.forEach(({i,q},n)=>{view.setFloat32(n*8,i,true);view.setFloat32(n*8+4,q,true);});
  return bytes;
}

// Controlled calibration pulse families only. The withheld label is never a
// feature or a fitting input. Unknown is an explicit rejection decision.
const trainLabels=['quiet','pilot','alternating','overlap'],labels=[...trainLabels,'unknown'];
const csvHeader='window,split,label,i,q';
const countOK=n=>Number.isSafeInteger(n)&&n>=0;
function checkClassifier(c){
  check(typeof c.enabled==='boolean','Enable or disable the calibration classifier.');
  if(!c.enabled)return;
  check(Number.isInteger(c.windowSamples)&&c.windowSamples>=16&&c.windowSamples%16===0,
    'Use a positive multiple of 16 samples per calibration window.');
  check(countOK(c.trainingPerClass)&&countOK(c.holdoutPerClass)&&countOK(c.seed)&&c.seed<=4294967295,
    'Use whole numbers for training, holdout and the unsigned seed.');
  check(choose(c.snrDb,-150,150)&&choose(c.spreadDb,0,150)&&choose(c.overlapDb,-150,150),
    'Check the calibration noise and overlap settings.');
  check(c.matchLimit>0&&c.processingMs>=0&&c.eventPeriodS>0,'Check class distance, processing and event intervals.');
  check(typeof c.calibrationCsv==='string','Use plain text for the calibration CSV.');
  const rows=validateCalibrationCsv(c.calibrationCsv,c.windowSamples);
  if(!c.trainingPerClass)for(const label of trainLabels)
    check(rows.some(x=>x.split==='train'&&x.label===label),'Add calibration training windows for '+label+'.');
  check(c.holdoutPerClass||rows.some(x=>x.split==='test'),'At least one held-out window is required.');
}
const numericCell=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
export function validateCalibrationCsv(text,windowSamples){
  check(typeof text==='string'&&Number.isInteger(windowSamples)&&windowSamples>=16&&windowSamples%16===0,
    'Enter a calibration window length in multiples of 16.');
  if(!text.trim())return [];
  const lines=text.trim().split(/\r?\n/);
  const cells=line=>line.split(',').map(s=>s.trim().replace(/^"([^"]*)"$/,'$1').trim());
  check(lines.length>1&&cells(lines[0]).join(',').toLowerCase()===csvHeader,
    'Calibration CSV requires '+csvHeader+' and at least one window.');
  const grouped=new Map();
  for(let k=1;k<lines.length;k++){
    const row=cells(lines[k]),[window,split,label,i,q]=row;
    const where='Calibration CSV line '+(k+1)+' · ';
    check(row.length===5&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(window),where+'use five columns and a simple window ID.');
    check(split==='train'||split==='test',where+'choose train or test.');
    check((split==='train'?trainLabels:labels).includes(label),where+'choose a valid label. Unknown belongs to test only.');
    check([i,q].every(v=>numericCell.test(v)&&Math.abs(Number(v))<=1e12),where+'enter finite I and Q samples.');
    if(!grouped.has(window))grouped.set(window,{window,split,label,source:'Imported',samples:[]});
    const g=grouped.get(window);
    check(split===g.split&&label===g.label,where+'a window cannot span splits or labels.');
    check(g.samples.length<windowSamples,where+'too many samples in '+window+'.');
    g.samples.push({i:Number(i),q:Number(q)});
  }
  const fingerprints=new Map();
  for(const g of grouped.values()){
    check(g.samples.length===windowSamples,'Window '+g.window+' needs '+windowSamples+' samples, found '+g.samples.length+'.');
    const signature=g.samples.map(s=>s.i+','+s.q).join('|');
    check(!fingerprints.has(signature)||fingerprints.get(signature)===g.split,
      'Identical samples in training and test. Supply independently measured windows.');
    fingerprints.set(signature,g.split);
  }
  return [...grouped.values()];
}

function benchWindow(config,split,label,index,offset=0){
  const l=config.lab,c=config.classifier;
  // Separate streams prevent changing the number of training examples from
  // changing even a single sample in the held-out set.
  const salt=offset^(split==='train'?0x736a11:0x5035ba)^Math.imul(labels.indexOf(label),0x914ca3c5);
  const draw=normalStream(c.seed^salt,index+1);
  const snr=clamp(c.snrDb+c.spreadDb*draw(),-150,150),sigma=10**(-snr/20)*Math.SQRT1_2;
  const pa=TAU*draw(),pb=TAU*draw(),powerB=10**(c.overlapDb/20);
  const a=+(label==='pilot'||label==='overlap'),b=label==='overlap'?powerB:+(label==='alternating');
  const samples=[];
  for(let k=0;k<c.windowSamples;k++){
    const p=TAU*l.pilotHz*k/l.sampleRateHz+l.phaseNoiseDeg*RAD*draw();
    const flip=Math.floor(k/8)%2?-1:1;
    const u=label==='unknown'?p+pa+Math.PI*k/2:0;
    const i=a*Math.cos(p+pa)+b*flip*Math.cos(p+pb)+(label==='unknown'?Math.cos(u):0)+sigma*draw();
    const q=a*Math.sin(p+pa)+b*flip*Math.sin(p+pb)+(label==='unknown'?Math.sin(u):0)+sigma*draw();
    samples.push({i,q});
  }
  return {window:split+'-'+label+'-'+(index+1),split,label,samples,snrDb:snr,source:'Synthetic'};
}
export function exampleCalibrationCsv(config){
  const rows=[csvHeader];
  for(const split of ['train','test'])for(const label of split==='train'?trainLabels:labels){
    const w=benchWindow(config,split,label,0,0x6413ac87);
    for(const sample of w.samples)rows.push([w.window,split,label,sample.i,sample.q].join(','));
  }
  return rows.join('\r\n')+'\r\n';
}

// Scale-free correlations with the two bench pilots, plus a lag-one complex
// moment. Absolute phase and gain cannot reveal the class label.
function features(samples,l){
  let i0=0,q0=0,i1=0,q1=0,u=0,v=0,lastI=0,lastQ=0,total=0;
  for(let k=0;k<samples.length;k++){
    const {i,q}=samples[k],phase=TAU*l.pilotHz*k/l.sampleRateHz,c=Math.cos(phase),s=Math.sin(phase);
    const x=i*c+q*s,y=q*c-i*s,flip=Math.floor(k/8)%2?-1:1;
    i0+=x;q0+=y;i1+=flip*x;q1+=flip*y;total+=x*x+y*y;
    u+=x*lastI+y*lastQ;v+=y*lastI-x*lastQ;lastI=x;lastQ=y;
  }
  if(!total)return [0,0,0,0];
  const norm=Math.sqrt(total*samples.length);
  return [Math.hypot(i0,q0)/norm,Math.hypot(i1,q1)/norm,u/total,v/total];
}
function predict(samples,lab,prototypes,matchLimit){
  const f=features(samples,lab);
  const distances=prototypes.map(g=>({id:g.label,d:Math.hypot(...g.mean.map((x,j)=>x-f[j]))})).sort((a,b)=>a.d-b.d);
  const best=distances[0],match=best.d<=matchLimit;
  return {predicted:match?best.id:'unknown',nearest:best.id,distance:best.d,
    separation:distances[1].d-best.d,matchPct:100*clamp(1-best.d/matchLimit,0,1)};
}
function interval95(success,n){
  const z=1.959963984540054,p=success/n,d=1+z*z/n,center=(p+z*z/(2*n))/d;
  const width=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;
  return [Math.max(0,center-width),Math.min(1,center+width)];
}
function classifyBench(config,compact){
  const c=config.classifier,l=config.lab;
  const classEvents=[],classMatrix=[],empty={classSummary:{},classMatrix,classEvents};
  if(!c?.enabled)return empty;
  const imported=validateCalibrationCsv(c.calibrationCsv,c.windowSamples);
  const prototypes=trainLabels.map(label=>({label,n:0,mean:[0,0,0,0]}));
  function train(window){
    const m=prototypes.find(g=>g.label===window.label),f=features(window.samples,l);
    m.n++;
    for(let j=0;j<f.length;j++)m.mean[j]+=(f[j]-m.mean[j])/m.n;
  }
  for(let k=0;k<c.trainingPerClass;k++)for(const label of trainLabels)train(benchWindow(config,'train',label,k));
  for(const w of imported)if(w.split==='train')train(w);
  for(const actual of labels)classMatrix.push({actual,quiet:0,pilot:0,alternating:0,overlap:0,unknown:0,total:0,correctPct:null});
  let total=0,correct=0,falseReports=0,availableMs=0,worstDelayMs=0,importedCorrect=0,importedTest=0;
  function score(w){
    const p=predict(w.samples,l,prototypes,c.matchLimit);
    const row=classMatrix[labels.indexOf(w.label)];
    row[p.predicted]++;row.total++;
    const right=w.label===p.predicted;
    correct+=+right;
    if(w.source==='Imported'){importedCorrect+=+right;importedTest++;}
    if(w.label==='quiet'&&['pilot','alternating','overlap'].includes(p.predicted))falseReports++;
    const tS=total*c.eventPeriodS;
    availableMs=Math.max(tS*1000,availableMs)+c.processingMs;
    const latencyMs=availableMs-tS*1000;
    worstDelayMs=Math.max(worstDelayMs,latencyMs);
    if(!compact)classEvents.push({window:w.window,source:w.source,tS,actual:w.label,...p,correct:right,
      snrDb:w.snrDb??null,latencyMs});
    total++;
  }
  for(let k=0;k<c.holdoutPerClass;k++)for(const label of labels)score(benchWindow(config,'test',label,k));
  for(const w of imported)if(w.split==='test')score(w);
  for(const row of classMatrix){
    row.correctPct=row.total?100*row[row.actual]/row.total:null;
    const limits=row.total?interval95(row[row.actual],row.total):null;
    row.low95Pct=limits?limits[0]*100:null;
    row.high95Pct=limits?limits[1]*100:null;
  }
  const quiet=classMatrix[0].total;
  const [minAccuracy,maxAccuracy]=interval95(correct,total);
  return {classMatrix,classEvents,classSummary:{trainingWindows:prototypes.reduce((s,p)=>s+p.n,0),
    calibrationWindows:imported.length,holdoutWindows:total,importedTestWindows:importedTest,
    importedAccuracyPct:importedTest?100*importedCorrect/importedTest:null,
    accuracyPct:100*correct/total,unknownRecallPct:classMatrix[4].correctPct,overlapRecallPct:classMatrix[3].correctPct,
    accuracyLow95Pct:100*minAccuracy,accuracyHigh95Pct:100*maxAccuracy,
    falseAlarmsPerHour:quiet?3600*falseReports/(quiet*c.eventPeriodS):null,
    falseAlarmUpper95PerHour:quiet?3600*interval95(falseReports,quiet)[1]/c.eventPeriodS:null,
    processingLoadPct:c.processingMs/(10*c.eventPeriodS),maxProcessingDelayMs:worstDelayMs}};
}
