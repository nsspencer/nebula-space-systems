// Sequential civil station observations. Cartesian state in SI and GCRF.
// All data and estimates remain in the caller's process or browser worker.
import {satelliteRecord,stateAt} from './astro.mjs';
import {EARTH_MU} from './zonal.mjs';
import {inertialPV} from './studio-frames.mjs';
import {temeToItrf,normalizeForces} from './forces.mjs';
import {frameProvenance,stationFile} from './frame-metadata.mjs';
import {csvTable} from './figures.mjs';
import {taiMinusUtc} from './iau.mjs';
import {localSha256} from './local-sha256.mjs';

const mu=EARTH_MU*1e9,deg=Math.PI/180,iso=t=>new Date(t).toISOString();
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0),xyz=({x,y,z})=>[x,y,z],vec=([x,y,z])=>({x,y,z});
const list=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const matrix=(n,f)=>list(n,i=>list(n,j=>f(i,j)));
const wrap=x=>x-360*Math.floor((x+180)/360);
const units={range:'m',rangeRate:'m/s',azimuth:'deg',elevation:'deg'};
export const trackingHeader='utc,station,kind,unit,value,sigma,bias,biasSigma';
export const trackingDefaults=Object.freeze({positionM:150,velocityMps:.05,noise:1e-6,step:20,
  mask:0,soft:2.5,reject:6,bounds:1.96,biasScale:1,model:'kepler'});
function utc(value){
  if(Number.isSafeInteger(value))return value;
  const t=Date.parse(value);
  check(typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(value)&&Number.isFinite(t)
    &&iso(t).slice(0,19)===value.slice(0,19),'Use UTC timestamps including seconds, ending in Z.');
  return t;
}
export function readTracking(input){
  if(typeof input==='string'){
    const raw=input.trim();
    if(raw.startsWith('{')||raw.startsWith('['))input=JSON.parse(raw);
    else{
      const [header,...lines]=raw.split(/\r?\n/);
      const names=header.split(',').map(x=>x.trim());
      check(names.length>=6&&names.length<=8&&names.join(',')===trackingHeader.split(',').slice(0,names.length).join(','),
        'Use the CSV header '+trackingHeader+'. Calibration and bias prior are optional.');
      input=lines.filter(l=>l.trim()).map((line,index)=>{
        const data=line.split(',').map(x=>x.trim());
        check(data.length===names.length,'Wrong column count on line '+(index+2));
        return Object.fromEntries(names.map((k,i)=>[k,i<4?data[i]:data[i]?Number(data[i]):undefined]));
      });
    }
  }
  const raw=Array.isArray(input)?input:input?.measurements;
  check(Array.isArray(raw)&&raw.length,'Load a non-empty tracking product.');
  const measurements=raw.map((m,i)=>{
    const {kind,station,unit,value,sigma,bias=0,biasSigma=0}=m;
    const at=' at observation '+(i+1)+'.';
    check(typeof station==='string'&&/^point:[\w-]+$/.test(station),'Use a station ID such as point:observatory'+at);
    check(Object.hasOwn(units,kind)&&units[kind]===unit,'Check observation kind and units'+at);
    check([value,sigma,bias,biasSigma].every(Number.isFinite)&&sigma>0&&biasSigma>=0,'Invalid value, calibration or standard deviation'+at);
    const t=utc(m.utc);
    return {utc:iso(t),station,kind,unit,value,sigma,bias,biasSigma,t,index:i};
  });
  for(let i=1;i<measurements.length;i++)check(measurements[i].t>=measurements[i-1].t,'Sort measurements by increasing UTC. Ties are processed in file order.');
  const eop=input.eop?normalizeForces({eop:input.eop}).eop:undefined;
  return {measurements,...(eop?{eop}:{})};
}
function axes(t,forces){
  return list(3,i=>{
    const [r,v]=inertialPV('GCRF',t,list(3,j=>Number(i===j)),[0,0,0]);
    const fixed=temeToItrf({position:vec(r),velocity:vec(v)},t,forces);
    return {r:xyz(fixed.position),v:xyz(fixed.velocity)};
  });
}
function fixedStation(s,t){
  const a=s.latitude*deg,b=s.longitude*deg,c=Math.cos(b),d=Math.sin(b),u=Math.cos(a),v=Math.sin(a);
  const pos=stationFile(s,t).position.map(x=>x*1000);
  return {pos,enu:[[-d,c,0],[-v*c,-v*d,u],[u*c,u*d,v]]};
}
function geometry(state,site,R,kind){
  const r=list(3,i=>R.reduce((s,k,j)=>s+state[j]*k.r[i],-site.pos[i]));
  const v=list(3,i=>R.reduce((s,k,j)=>s+state[j]*k.v[i]+state[j+3]*k.r[i],0));
  const [e,n,u]=site.enu.map(k=>dot(k,r)),h=Math.hypot(e,n),rho=Math.hypot(...r);
  const elevation=Math.atan2(u,h)/deg;
  if(rho<1e-6||h<1e-6&&['elevation','azimuth'].includes(kind))return {elevation,reason:'singular station geometry'};
  let dr=r.map(x=>x/rho),dv=[0,0,0],value=rho;
  if(kind==='rangeRate'){
    value=dot(dr,v);dv=dr;dr=v.map((x,i)=>(x-value*dv[i])/rho);
  }else if(kind==='azimuth'||kind==='elevation'){
    value=kind==='azimuth'?(Math.atan2(e,n)/deg+360)%360:elevation;
    const enu=kind==='azimuth'?[n/(h*h),-e/(h*h),0]:[-u*e/(h*rho*rho),-u*n/(h*rho*rho),h/(rho*rho)];
    dr=list(3,j=>site.enu.reduce((s,d,i)=>s+enu[i]*d[j],0)/deg);
  }
  const gradient=[...R.map(k=>dot(dr,k.r)+dot(dv,k.v)),...R.map(k=>dot(dv,k.r))];
  return {value,elevation,gradient};
}
// Unperturbed motion with dΦ/dt = AΦ integrated in the same RK stages.
// Φ is stored by rows after six state components.
function rate(x){
  const u=x.slice(0,3),r=Math.hypot(...u),g=mu/r**3;
  const y=[x[3],x[4],x[5],-g*u[0],-g*u[1],-g*u[2]];
  if(x.length===6)return y;
  for(let i=0;i<18;i++)y.push(x[24+i]);
  for(let i=0;i<3;i++)for(let j=0;j<6;j++){
    const radial=u[0]*x[6+j]+u[1]*x[12+j]+u[2]*x[18+j];
    y.push(g*(3*u[i]*radial/(r*r)-x[6+6*i+j]));
  }
  return y;
}
function rk4(x,h){
  const shift=(k,u)=>x.map((v,i)=>v+h*u*k[i]);
  const a=rate(x),b=rate(shift(a,.5)),c=rate(shift(b,.5)),d=rate(shift(c,1));
  return x.map((v,i)=>v+h*(a[i]+2*b[i]+2*c[i]+d[i])/6);
}
function propagate(x,P,dt,noise,base,next){
  const z=rk4([...x.slice(0,6),...list(36,i=>Number(i%7===0))],dt);
  const ref=base?rk4(base,dt):null;
  for(let i=0;i<6;i++)x[i]=z[i]+(ref?next[i]-ref[i]:0);
  const phi=list(6,i=>z.slice(6+6*i,12+6*i)),n=x.length;
  const left=list(6,i=>list(n,j=>phi[i].reduce((s,k,m)=>s+k*P[m][j],0)));
  for(let i=0;i<6;i++)for(let j=i;j<n;j++){
    let p=j<6?dot(phi[j],left[i]):left[i][j];
    if(j<6&&i%3===j%3)p+=noise**2*(i<3?j<3?dt**3/3:dt**2/2:dt);
    P[i][j]=P[j][i]=p;
  }
}
function summary(rows){
  const n=rows.length;
  return {count:n,rmsZ:n?Math.sqrt(rows.reduce((s,r)=>s+r.z**2,0)/n):null,
    contained:n?rows.filter(r=>r.inside).length/n:null};
}
function channelSummary(rows){
  const result=summary(rows);
  if(rows.length){
    const rms=key=>Math.sqrt(rows.reduce((s,r)=>s+r[key]**2,0)/rows.length);
    result.rms=rms('innovation');
    result.unit=rows[0].unit;
    if(rows.every(r=>Number.isFinite(r.seedInnovation)))result.seedRms=rms('seedInnovation');
  }
  return result;
}
function settings(input){
  const cfg={...trackingDefaults,...input};
  for(const k of Object.keys(cfg))check(Object.hasOwn(trackingDefaults,k)||k==='channels','Unknown tracking setting '+k+'.');
  for(const [k,v] of Object.entries(cfg.channels??{})){
    check(Object.hasOwn(units,k),'Unknown measurement type '+k+'.');
    for(const [name,x] of Object.entries(v)){
      check(['bias','sigma','biasSigma'].includes(name)&&Number.isFinite(x)&&(name==='bias'||(name==='sigma'?x>0:x>=0)),
        'Invalid '+name+' override for '+k+'.');
    }
  }
  check(['kepler','nominal'].includes(cfg.model),'Choose Kepler or nominal motion.');
  for(const k of ['positionM','velocityMps','step','bounds'])check(Number.isFinite(cfg[k])&&cfg[k]>0,'Choose positive '+k+'.');
  for(const k of ['soft','reject','biasScale','noise'])check(Number.isFinite(cfg[k])&&cfg[k]>=0,'Choose nonnegative '+k+'.');
  check(!cfg.reject||cfg.soft<=cfg.reject,'Use a hard gate above the soft gate or zero to disable.');
  check(Number.isFinite(cfg.mask)&&cfg.mask>=-90&&cfg.mask<90,'Choose a valid elevation mask.');
  cfg.step=Math.round(cfg.step*1000)/1000;
  check(cfg.step>=.001,'Integration step must be at least 1 ms.');
  return cfg;
}
export function estimateTracking({trial,stations,product,cutoff,options,mapping={}},library,progress=()=>{}){
  const cfg=settings(options),{measurements,eop}=readTracking(product),start=measurements[0].t,end=measurements.at(-1).t;
  const digest=localSha256(new TextEncoder().encode(JSON.stringify({measurements,eop})));
  cutoff=utc(cutoff);
  check(start<=cutoff&&cutoff<end,'Keep training epochs and later held-out observations.');
  const source=new Map(stations.map(s=>['point:'+s.id,s])),sites=new Map(),priors=new Map(),indices=new Map();
  for(const m of measurements){
    if(Object.hasOwn(mapping,m.station))m.station=mapping[m.station];
    Object.assign(m,cfg.channels?.[m.kind]);
    const {station,kind,t}=m,s=source.get(station);
    check(s,'Missing fixed station '+station+'. Check station IDs.');
    if(!sites.has(station))sites.set(station,fixedStation(s,start));
    if(t>cutoff)continue;
    const key=station+'/'+kind;
    check(!priors.has(key)||priors.get(key)===m.biasSigma,'Use one bias prior per station and observable for '+key+'.');
    priors.set(key,m.biasSigma);
    if(m.biasSigma&&cfg.biasScale&&!indices.has(key))indices.set(key,6+indices.size);
  }
  const orbit=satelliteRecord(trial,library);
  const forces=eop?{...trial[16]?.forces,eop}:trial[16]?.forces;
  const frames=frameProvenance({start,end,frame:'ITRF'},forces,true);
  frames.chain.unshift('GCRF','IAU rotation and basis rate in TT');frames.chain.push('Station ENU');
  frames.units='SI state, angles in degrees';frames.type='Tracking';
  frames.eopSource=eop?'Observation product':'Orbit settings';
  function nominal(t){
    const state=stateAt(orbit,t,library);
    check(state?.position&&state?.velocity,'Seed unavailable at '+iso(t)+'.');
    return inertialPV('GCRF',t,xyz(state.position),xyz(state.velocity),false).flat().map(x=>x*1000);
  }
  let base=nominal(start),t=start,R=axes(t,forces),fitted;
  const x=[...base,...list(indices.size,()=>0)],std=[cfg.positionM,cfg.velocityMps];
  const prior=[...list(6,i=>std[i<3?0:1]),...Array.from(indices.keys(),key=>priors.get(key)*cfg.biasScale)];
  const P=matrix(x.length,(i,j)=>i===j?prior[i]**2:0),rows=[],predictionArc=[];
  function savePrediction(){
    const [p,v]=inertialPV('GCRF',t,x.slice(0,3),x.slice(3,6));
    predictionArc.push([t,...p.map(y=>y/1000),...v.map(y=>y/1000)]);
  }
  function advance(until){
    while(t<until){
      const next=Math.min(until,t+Math.round(cfg.step*1000));
      const dt=(next-t)/1000+taiMinusUtc(next)-taiMinusUtc(t);
      const ref=cfg.model==='nominal'?nominal(next):null;
      propagate(x,P,dt,cfg.noise,ref?base:null,ref);
      base=ref;t=next;
    }
    R=axes(t,forces);
  }
  function snapshot(){
    return {epoch:iso(t),state:x.slice(0,6),sigma:list(6,i=>Math.sqrt(P[i][i])),covariance:P.map(r=>r.slice()),
      biases:Array.from(indices,([key,j])=>({key,index:j,prior:prior[j],value:x[j],sigma:Math.sqrt(P[j][j])}))};
  }
  let updates=0;
  for(const m of measurements){
    const {station,kind,bias,sigma,unit,value,index}=m,key=station+'/'+kind;
    const holdout=m.t>cutoff;
    if(holdout&&!fitted){
      check(updates>0,'Every training observation was rejected. Check the seed, times, station mapping, masks and gates.');
      if(t<cutoff)advance(cutoff);
      fitted=snapshot();savePrediction();
    }
    if(m.t!==t){advance(m.t);if(holdout)savePrediction()}
    if(index%128===0)progress('Tracking '+(index+1)+' / '+measurements.length+' · '+m.utc);
    const g=geometry(x,sites.get(station),R,kind);
    const row={index,utc:m.utc,station,kind,unit,value,sigma,bias,elevation:g.elevation,holdout};
    rows.push(row);
    if(g.reason||g.elevation<cfg.mask){
      Object.assign(row,{status:'excluded',reason:g.reason??'below elevation mask'});continue;
    }
    const j=indices.get(key),raw=g.value+bias+(j===undefined?0:x[j]);
    const innovation=kind==='azimuth'?wrap(value-raw):value-raw;
    const prediction=kind==='azimuth'?value-innovation:raw;
    const H=[...g.gradient,...list(indices.size,i=>Number(i+6===j))];
    const ph=P.map(r=>dot(r,H)),variance=dot(H,ph),s=Math.sqrt(variance+sigma*sigma);
    const z=innovation/s,bound=s*cfg.bounds;
    check(Number.isFinite(z)&&P.every((r,i)=>r[i]>=0),'Filter covariance failed at '+m.utc+'. Reduce integration step or check the prior.');
    Object.assign(row,{prediction,innovation,z,predictionSigma:s,lower:prediction-bound,upper:prediction+bound,inside:Math.abs(z)<=cfg.bounds});
    if(cfg.model==='nominal'){
      // Compare with the untouched seed at the same epoch and station. The
      // known calibration belongs to both predictions. Estimated station
      // biases belong only to the filtered prediction.
      const seed=geometry(base,sites.get(station),R,kind);
      if(!seed.reason&&Number.isFinite(seed.value)){
        row.seedPrediction=seed.value+bias;
        const residual=value-row.seedPrediction;
        row.seedInnovation=kind==='azimuth'?wrap(residual):residual;
      }
    }
    if(holdout){row.status='holdout';continue}
    if(cfg.reject&&Math.abs(z)>cfg.reject){row.status='rejected';row.reason='innovation gate';continue}
    const weight=cfg.soft&&Math.abs(z)>cfg.soft?cfg.soft/Math.abs(z):1;
    row.status=weight<1?'downweighted':'accepted';row.weight=weight;
    const S=variance+sigma*sigma/weight,K=ph.map(y=>y/S);
    for(let i=0;i<x.length;i++){
      x[i]+=K[i]*innovation;
      for(let k=i;k<x.length;k++)P[i][k]=P[k][i]=P[i][k]-K[i]*ph[k]-ph[i]*K[k]+K[i]*K[k]*S;
    }
    updates++;
  }
  const held=rows.filter(r=>r.status==='holdout');
  check(held.length,'No eligible held-out observations. Check visibility and the prediction interval.');
  return {schema:'orbital-field.tracking.v1',source:{id:trial[0],name:trial[1],start:iso(start),cutoff:iso(cutoff),end:iso(end),
      stations:Array.from(sites.keys(),id=>({id,...stationFile(source.get(id),start)})),mapping,observationSha256:digest},
    predictionArc,arcUnits:'UTC ms · TEME km and km/s',stateUnits:'GCRF m and m/s, then bias priors in channel units',
    options:cfg,frames,rows,fitted,final:snapshot(),training:summary(rows.filter(r=>r.weight)),
    rejected:rows.filter(r=>r.status==='rejected').length,excluded:rows.filter(r=>r.status==='excluded').length,
    downweighted:rows.filter(r=>r.status==='downweighted').length,
    prediction:summary(held),byKind:Object.fromEntries(Object.keys(units).map(k=>[k,channelSummary(held.filter(r=>r.kind===k))]))};
}
export function trackingCsv(result){
  const columns=['index','utc','station','kind','unit','value','sigma','bias','elevation','holdout','status','reason',
    'prediction','innovation','z','weight','predictionSigma','lower','upper','inside','seedPrediction','seedInnovation'];
  return csvTable([columns,...result.rows.map(r=>columns.map(k=>r[k]))]);
}
