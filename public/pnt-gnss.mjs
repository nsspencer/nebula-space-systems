// Civil GNSS design experiments. All states are ECEF, in m and m/s. See PNT-GNSS.md.
const C=299792458, OMEGA=7.2921151467e-5, RAD=Math.PI/180;
const A=6378137, F=1/298.257223563, B=A*(1-F), E2=F*(2-F);
const MIN_RADIUS=B-1000; // Catch missing states and kilometre inputs, allow below-sea-level sites.
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const norm=a=>Math.hypot(a[0],a[1],a[2]);
const finite3=a=>a?.length===3&&Number.isFinite(a[0])&&Number.isFinite(a[1])&&Number.isFinite(a[2]);

export const GNSS_DEFAULTS=Object.freeze({
  maskDeg:5, codeSigmaM:1, rateSigmaMps:0.05, orbitSigmaM:0.8,
  txClockSigmaNs:2, txDriftSigmaPpt:5, atmosphereSigmaM:1, multipathSigmaM:0.5,
  carrierMHz:1575.42, noise:true, minSignals:4, maxPdop:0
});

// Local tangent on the WGS 84 ellipsoid. Use the normal even at orbital heights.
export function gnssLocalFrame([x,y,z]) {
  const p=Math.hypot(x,y), lon=Math.atan2(y,x);
  let lat=Math.atan2(z,p*(1-E2));
  for(let i=0;i<6;i++) {
    const s=Math.sin(lat);
    lat=Math.atan2(z+E2*A*s/Math.sqrt(1-E2*s*s),p);
  }
  const c=Math.cos(lat),s=Math.sin(lat),cl=Math.cos(lon),sl=Math.sin(lon);
  return {east:[-sl,cl,0], north:[-s*cl,-s*sl,c], up:[c*cl,c*sl,s],
    heightM:p*c+z*s-A*Math.sqrt(1-E2*s*s)};
}

// Scale the ellipsoid into a sphere. Allow the lower endpoint to lie slightly
// below the reference surface and tolerate about a centimetre at tangency.
export function earthOccluded(a,b) {
  const r=[a[0]/A,a[1]/A,a[2]/B], q=[b[0]/A,b[1]/A,b[2]/B];
  const d=sub(q,r), d2=dot(d,d);
  if(d2===0)return false;
  const t=-dot(r,d)/d2;
  if(t<=0||t>=1)return false;
  return dot(r,r)-t*t*d2 < Math.min(1,dot(r,r),dot(q,q))-0.02/A;
}

// GPS SPS PS (2020), Tables 3.2-1, 3.2-3 and Appendix A.2.4.
// Arguments of latitude (degrees) at the start of GPS week 1930.
const SLOTS=[
  [239.54,133.20,343.09,13.22], [52.37,144.75,281.39,175.79],
  [83.29,343.21,311.08,212.97], [106.64,236.86,6.57,138.77],
  [168.46,274.01,37.48,305.10], [210.30,316.64,76.62,106.76]
];
const RADIUS=26559800, CI=Math.cos(55*RAD), SI=Math.sin(55*RAD);
const NODE_RATE=-OMEGA-0.0402*RAD/86400, LAT_RATE=-2*NODE_RATE;

export function nominalGnssSatellites(offsetSeconds=0) {
  if(!Number.isFinite(offsetSeconds))throw new RangeError('Invalid constellation epoch');
  return SLOTS.flatMap((plane,i)=>plane.map((phase,j)=>{
    const node0=((288.85+60*i-100.765)*RAD+NODE_RATE*offsetSeconds)%(2*Math.PI);
    const u0=(phase*RAD+LAT_RATE*offsetSeconds)%(2*Math.PI);
    return {id:'ABCDEF'[i]+(j+1), stateAt(t) {
      const node=node0+NODE_RATE*t,u=u0+LAT_RATE*t;
      const cn=Math.cos(node),sn=Math.sin(node),cu=Math.cos(u),su=Math.sin(u);
      const x=RADIUS*(cn*cu-sn*su*CI),y=RADIUS*(sn*cu+cn*su*CI);
      return {
        position:[x,y,RADIUS*su*SI],
        velocity:[-RADIUS*LAT_RATE*(cn*su+sn*cu*CI)-NODE_RATE*y,
          RADIUS*LAT_RATE*(cn*cu*CI-sn*su)+NODE_RATE*x,RADIUS*LAT_RATE*cu*SI]
      };
    }};
  }));
}
const NOMINAL=nominalGnssSatellites();

function rotateToReception([x,y,z],c,s) {
  return [c*x+s*y,c*y-s*x,z];
}

function signalAt(satellite,t,receiver) {
  let tau=0;
  for(let iteration=0;iteration<8;iteration++) {
    const state=satellite.stateAt(t-tau);
    if(!finite3(state?.position)||!finite3(state?.velocity)||norm(state.position)<MIN_RADIUS)return null;
    const angle=OMEGA*tau,c=Math.cos(angle),s=Math.sin(angle);
    const position=rotateToReception(state.position,c,s);
    const rangeM=norm(sub(position,receiver));
    if(!(rangeM>0)||!Number.isFinite(rangeM))return null;
    if(Math.abs(rangeM-C*tau)<1e-5) {
      return {position,velocity:rotateToReception(state.velocity,c,s),lightTimeS:rangeM/C};
    }
    tau=rangeM/C;
  }
  return null;
}

// The emitted navigation time tag fixes the transmitter position for a code
// fit. In a rate fit it moves with t - rho/c. Differentiating the light-time
// equation also differentiates the rotation from emission to reception axes.
function geometry({position,velocity},receiver) {
  const d=sub(position,receiver),range=norm(d);
  const los=[d[0]/range,d[1]/range,d[2]/range];
  const projected=dot(los,velocity);
  const factor=1/(1+(projected+OMEGA*(los[1]*position[0]-los[0]*position[1]))/C);
  return {range,los,projected,factor};
}

// Independent stream per transmitter and epoch so visibility changes and
// reordering a scenario do not change the noise on the remaining links.
function gaussianStream(seed,t,id) {
  let key=2166136261;
  for(const ch of [seed,t,id].join('|'))key=Math.imul(key^ch.charCodeAt(0),16777619);
  function uniform() {
    key=(key+0x9e3779b9)|0;
    let x=Math.imul(key^(key>>>16),0x85ebca6b);
    x=Math.imul(x^(x>>>13),0xc2b2ae35);
    return (((x^(x>>>16))>>>0)+0.5)/4294967296;
  }
  return ()=>Math.sqrt(-2*Math.log(uniform()))*Math.cos(2*Math.PI*uniform());
}

const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
// Measurements refer to the physical reception point. A calibrated solution
// estimates the platform origin, even when different links use different
// antennas. Do not remove the true range deltas from the observations.
function fittedGeometry(o,position){
  const g=geometry(o,o.appliedOffset?add(position,o.appliedOffset):position);
  if(o.appliedVelocity)g.projected-=dot(g.los,o.appliedVelocity);
  return g;
}
function observe(satellite,t,receiver,frame,clock,options,seed,mount) {
  let signal=signalAt(satellite,t,receiver.position);
  if(!signal||earthOccluded(receiver.position,signal.position))return null;
  const center=geometry(signal,receiver.position);
  const {los}=center;
  const sine=Math.min(1,Math.max(-1,dot(los,frame.up)));
  const elDeg=Math.asin(sine)/RAD;
  if(elDeg<options.maskDeg-1e-9)return null;
  const azDeg=(Math.atan2(dot(los,frame.east),dot(los,frame.north))/RAD+360)%360;
  const id=String(satellite.id),draw=options.noise?gaussianStream(seed,t,id):()=>0;
  let ray=center,velocity=receiver.velocity,h,extra,codeDelay=0,carrierRate=0;
  if(mount){
    const rangeRateMps=center.factor*(center.projected-dot(los,velocity));
    h=mount.hardware.evaluate({t,id,receiver,pose:mount.pose,signal,los,rangeM:center.range,rangeRateMps,carrierMHz:options.carrierMHz});
    const link={id,azDeg,elDeg,hardware:h};
    mount.links.push(link);
    if(!h.accepted)return null;
    const position=add(receiver.position,h.offsetM);
    velocity=add(receiver.velocity,h.offsetRateMps);
    // Reiterate the flight time at the actual antenna phase center. Keep
    // antenna selection based on a single common far-field direction.
    signal=signalAt(satellite,t,position);
    if(!signal){link.hardware={...h,accepted:false,status:'rejected',reason:'ephemeris'};return null;}
    ray=geometry(signal,position);
    const full=mount.calibration==='full',bare=mount.calibration==='none';
    codeDelay=h.codeBiasM;carrierRate=h.pcvRateMps;
    extra={hardware:h,appliedOffset:bare?null:full?h.offsetM:h.mountM,
      appliedVelocity:bare?null:full?h.offsetRateMps:h.mountRateMps,
      appliedCodeM:full?codeDelay:0,appliedRateMps:full?carrierRate:0,
      leverRangeM:ray.range-center.range,
      leverRateMps:ray.factor*(ray.projected-dot(ray.los,velocity))-rangeRateMps};
  }
  const {range,projected,factor}=ray;
  const txSigmaS=options.txClockSigmaNs*1e-9,txSigmaY=options.txDriftSigmaPpt*1e-12;
  const txClockErrorS=txSigmaS*draw(),txDriftError=txSigmaY*draw();
  const map=1/Math.max(0.2,Math.abs(sine));
  const air=map*options.atmosphereSigmaM, reflected=Math.sqrt(map)*options.multipathSigmaM;
  const codeNoise=options.codeSigmaM*(h?.noiseScale??1),rateNoise=options.rateSigmaMps*(h?.noiseScale??1);
  const codeSigmaM=Math.hypot(codeNoise,options.orbitSigmaM,air,reflected,C*txSigmaS);
  const rateSigmaMps=Math.hypot(rateNoise,C*txSigmaY);
  const pseudorangeM=range+codeDelay+C*(clock.biasS-txClockErrorS)+codeNoise*draw()
    +options.orbitSigmaM*draw()+air*draw()+reflected*draw();
  const rangeRateMps=factor*(projected-dot(ray.los,velocity));
  const measuredRateMps=rangeRateMps+carrierRate+C*(clock.fractional-txDriftError)+rateNoise*draw();
  const dopplerHz=-measuredRateMps*options.carrierMHz*1e6/C;
  return {id,...signal,...extra,azDeg,elDeg,rangeM:range,rangeRateMps,pseudorangeM,measuredRateMps,
    dopplerHz,codeSigmaM,rateSigmaMps,txClockErrorS,txDriftError,
    codeResidualM:null,rateResidualMps:null};
}

const matrix=()=>Array.from({length:4},()=>[0,0,0,0]);

// Tall, whitened [G | residual] reduced by Givens rotations. Reject weak
// geometry by the condition of R itself, without forming normal equations.
function fit(rows) {
  const r=matrix(),rhs=[0,0,0,0];
  for(const row of rows) {
    for(let i=0;i<4;i++) {
      if(row[i]===0)continue;
      const length=Math.hypot(r[i][i],row[i]),c=r[i][i]/length,s=row[i]/length;
      r[i][i]=length;
      for(let j=i+1;j<4;j++) {
        const a=r[i][j],b=row[j];
        r[i][j]=c*a+s*b;
        row[j]=c*b-s*a;
      }
      const a=rhs[i],b=row[4];
      rhs[i]=c*a+s*b;
      row[4]=c*b-s*a;
    }
  }
  const inverse=matrix();
  for(let i=3;i>=0;i--) {
    if(!(r[i][i]>0))return null;
    for(let j=i;j<4;j++) {
      let a=+(i===j);
      for(let k=i+1;k<=j;k++)a-=r[i][k]*inverse[k][j];
      inverse[i][j]=a/r[i][i];
    }
  }
  const condition=Math.hypot(...r.flat())*Math.hypot(...inverse.flat());
  if(!(condition<1e7))return null;
  const product=(a,b)=>dot(a,b)+a[3]*b[3];
  const solution=inverse.map(a=>product(a,rhs));
  const covariance=inverse.map(a=>inverse.map(b=>product(a,b)));
  if(!solution.every(Number.isFinite)||!covariance.flat().every(Number.isFinite))return null;
  return {solution,covariance,condition};
}

function row({los},residual,sigma=1,factor=1) {
  // All-zero noise budgets have exact observations. Fit with equal weights,
  // and return zero measurement covariance for that block.
  const w=sigma===0?1:1/sigma;
  return [-w*factor*los[0],-w*factor*los[1],-w*factor*los[2],w,w*residual];
}

const sigma3=q=>Math.sqrt(q[0][0]+q[1][1]+q[2][2]);
function dilution(observations,position,frame) {
  const fitDop=fit(observations.map(o=>row(fittedGeometry(o,position),0)));
  if(!fitDop)return null;
  const q=fitDop.covariance;
  const project=v=>dot(v,q.map(r=>dot(r,v)));
  const pdop=sigma3(q),tdop=Math.sqrt(q[3][3]);
  return {gdop:Math.hypot(pdop,tdop),pdop,tdop,
    hdop:Math.sqrt(Math.max(0,project(frame.east)+project(frame.north))),
    vdop:Math.sqrt(Math.max(0,project(frame.up))),condition:fitDop.condition};
}

function fitCode(observations,initialPosition) {
  const position=Array.from(initialPosition);
  let biasM=0;
  for(let iteration=1;iteration<=12;iteration++) {
    const estimate=fit(observations.map(o=>{
      const g=fittedGeometry(o,position);
      return row(g,o.pseudorangeM-(o.appliedCodeM??0)-g.range-biasM,o.codeSigmaM);
    }));
    if(!estimate)return null;
    const dx=estimate.solution;
    for(let i=0;i<3;i++)position[i]+=dx[i];
    biasM+=dx[3];
    if(Math.hypot(...dx)<1e-5) {
      const covariance=observations[0].codeSigmaM===0?matrix():estimate.covariance;
      return {position,biasM,covariance,iteration};
    }
  }
  return null;
}

function fitRate(observations,geometryRows,positionCovariance) {
  const rows=geometryRows.map((g,i)=>{
    const o=observations[i];
    return row(g,o.measuredRateMps-(o.appliedRateMps??0)-g.factor*g.projected,o.rateSigmaMps,g.factor);
  });
  const estimate=fit(rows);
  if(!estimate)return null;
  const velocity=estimate.solution.slice(0,3),driftMps=estimate.solution[3];
  const covariance=observations[0].rateSigmaMps===0?matrix():estimate.covariance;

  // Linearize the effect of receiver position error on the second fit.
  // An error in LOS changes predicted Doppler even with a noiseless carrier.
  const sensitivity=matrix();
  for(let k=0;k<observations.length;k++) {
    const o=observations[k],g=geometryRows[k],{los,factor,range}=g;
    const relative=sub(o.velocity,o.appliedVelocity?add(velocity,o.appliedVelocity):velocity),rate=factor*dot(los,relative);
    const inertial=[o.velocity[0]-OMEGA*o.position[1],o.velocity[1]+OMEGA*o.position[0],o.velocity[2]];
    const h=row(g,0,1,factor),weight=o.rateSigmaMps===0?1:1/o.rateSigmaMps**2;
    for(let i=0;i<4;i++) {
      const q=estimate.covariance[i],gain=(dot(q,h)+q[3])*weight;
      for(let j=0;j<3;j++) {
        const derivative=-factor/range*(relative[j]-rate*(los[j]+inertial[j]/C));
        sensitivity[i][j]+=gain*derivative;
      }
    }
  }
  for(let i=0;i<4;i++) {
    const projected=positionCovariance.map(r=>dot(r,sensitivity[i]));
    for(let j=0;j<4;j++)covariance[i][j]+=dot(projected,sensitivity[j]);
  }
  return {velocity,driftMps,covariance};
}

// Convert the clock coordinate from range or range rate to s or s/s.
function siCovariance(q) {
  return q.map((r,i)=>r.map((v,j)=>v/(i===3?C:1)/(j===3?C:1)));
}

const NO_FIX={
  available:false,used:0,position:null,velocity:null,biasS:null,fractional:null,
  gdop:null,pdop:null,tdop:null,hdop:null,vdop:null,condition:null,
  positionErrorM:null,velocityErrorMps:null,clockErrorS:null,driftError:null,
  positionSigmaM:null,velocitySigmaMps:null,clockSigmaS:null,driftSigma:null,
  positionCovariance:null,velocityCovariance:null,codeRmsM:null,rateRmsMps:null,iterations:0
};

/** Simulate and independently solve one epoch. No receiver clock prior is used. */
export function solveGnssEpoch({elapsedSeconds=0,receiver,clock={},satellites=NOMINAL,
  options={},seed=1,includeObservations=false,initialPosition,hardware,pose,calibration='full'}={}) {
  const config={...GNSS_DEFAULTS,...options};
  for(const key of Object.keys(GNSS_DEFAULTS)) {
    const v=config[key];
    const ok=key==='noise'?typeof v==='boolean':Number.isFinite(v)
      &&(key==='maskDeg'?Math.abs(v)<=90:key==='carrierMHz'?v>0:v>=0);
    if(!ok)throw new RangeError('Invalid GNSS option '+key);
  }
  if(!Number.isInteger(config.minSignals)||config.minSignals<4)throw Error('Choose at least four signals per GNSS fix.');
  const truth={biasS:0,fractional:0,...clock};
  if(!Number.isFinite(elapsedSeconds)||!Number.isFinite(truth.biasS)||!Number.isFinite(truth.fractional))
    throw new RangeError('Invalid GNSS epoch or clock state');
  if(initialPosition!==undefined&&!finite3(initialPosition))throw new RangeError('Invalid initial ECEF position');
  const observations=[];
  const result={...NO_FIX,total:satellites.length,visible:0,observations:includeObservations?observations:[]};
  if(!finite3(receiver?.position)||!finite3(receiver?.velocity)||norm(receiver.position)<MIN_RADIUS){
    hardware?.finish(elapsedSeconds);
    return {...result,reason:'Receiver state unavailable'};
  }
  const frame=gnssLocalFrame(receiver.position);
  const mount=hardware?{hardware,pose,calibration,links:[]}:null;
  const ids=new Set();
  for(const satellite of satellites) {
    if(satellite?.id==null||typeof satellite.stateAt!=='function'||ids.has(String(satellite.id)))
      throw new TypeError('Each GNSS transmitter needs a unique id and stateAt function');
    ids.add(String(satellite.id));
    const measurement=observe(satellite,elapsedSeconds,receiver,frame,truth,config,seed,mount);
    if(measurement)observations.push(measurement);
  }
  result.visible=observations.length;
  result.geometric=mount?mount.links.length:result.visible;
  if(mount){
    hardware.finish(elapsedSeconds);
    const links=mount.links.map(x=>x.hardware);
    const tracked=links.filter(h=>h.accepted),strength=tracked.map(h=>h.cn0DbHz);
    result.reception={blocked:0,weak:0,acquiring:0,other:0,switches:0,
      minCn0:strength.length?Math.min(...strength):null,meanCn0:strength.length?strength.reduce((a,x)=>a+x,0)/strength.length:null,
      selected:tracked.map(h=>h.antennaIndex)};
    for(const h of links){
      if(h.accepted){if(h.switched)result.reception.switches++;continue;}
      const reason=h.reason;
      result.reception[['blocked','mask'].includes(reason)?'blocked':['weak','acquiring'].includes(reason)?reason:'other']++;
    }
    if(includeObservations){result.links=mount.links;result.pose=pose;}
  }
  if(result.visible<4)return {...result,reason:mount&&result.geometric>=4?'Fewer than four tracked signals':'Fewer than four transmitters visible'};
  if(result.visible<config.minSignals)return {...result,reason:'Below the required signal count'};
  let dop=dilution(observations,receiver.position,frame);
  if(!dop)return {...result,reason:'Singular or ill-conditioned geometry'};
  // Coarse acquisition seed keeps high-altitude receivers on their local branch.
  const initial=initialPosition??Array.from(receiver.position,v=>Math.round(v/10000)*10000);
  const code=fitCode(observations,initial);
  if(!code)return {...result,reason:'Position fit did not converge'};
  const {position,biasM}=code;
  if(config.maxPdop){
    const estimated=dilution(observations,position,gnssLocalFrame(position));
    if(!estimated||estimated.pdop>config.maxPdop)return {...result,...estimated,reason:'PDOP exceeds the receiver limit'};
    dop=estimated;
  }
  const rays=observations.map(o=>fittedGeometry(o,position));
  const rate=fitRate(observations,rays,code.covariance);
  if(!rate)return {...result,reason:'Singular or ill-conditioned rate fit'};
  const {velocity,driftMps}=rate;
  const biasS=biasM/C,fractional=driftMps/C;
  const positionCovariance=siCovariance(code.covariance),velocityCovariance=siCovariance(rate.covariance);
  let sumCode=0,sumRate=0;
  for(let i=0;i<observations.length;i++) {
    const o=observations[i],g=rays[i];
    o.codeResidualM=o.pseudorangeM-(o.appliedCodeM??0)-g.range-biasM;
    o.rateResidualMps=o.measuredRateMps-(o.appliedRateMps??0)-g.factor*(g.projected-dot(g.los,velocity))-driftMps;
    sumCode+=o.codeResidualM**2;
    sumRate+=o.rateResidualMps**2;
  }
  return {...result,...dop,available:true,reason:'',used:result.visible,iterations:code.iteration,
    position,velocity,biasS,fractional,positionCovariance,velocityCovariance,
    positionErrorM:norm(sub(position,receiver.position)),velocityErrorMps:norm(sub(velocity,receiver.velocity)),
    clockErrorS:biasS-truth.biasS,driftError:fractional-truth.fractional,
    positionSigmaM:sigma3(positionCovariance),velocitySigmaMps:sigma3(velocityCovariance),
    clockSigmaS:Math.sqrt(positionCovariance[3][3]),driftSigma:Math.sqrt(velocityCovariance[3][3]),
    codeRmsM:Math.sqrt(sumCode/result.visible),rateRmsMps:Math.sqrt(sumRate/result.visible)};
}
