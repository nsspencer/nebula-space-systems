import {flight} from './engineering-orbit.mjs';
import {advancedTrajectory,temeToItrf,normalizeForces} from './forces.mjs';
import {signedRTN} from './validation-compute.mjs';
import {EARTH_MU} from './trajectory.mjs';
import {annualDigest} from './annual-checksum.mjs';
import {localSha256} from './local-sha256.mjs';
import {studyRun} from './run-manifest.mjs';

export function readAnnual(text){
  const canonical=text.trim();
  if(localSha256(new TextEncoder().encode(canonical))!==annualDigest)
    throw Error('Annual reference checksum mismatch. Reload the application and the matching evidence bundle.');
  return JSON.parse(canonical);
}
export async function loadAnnual(){
  const response=await fetch(new URL('annual-reference.json',import.meta.url),{cache:'no-cache'});
  if(!response.ok)throw Error('Could not load the annual reference states.');
  return readAnnual(await response.text());
}

export function propagateControl(design,lib,{mode='plan',days=mode.startsWith('central')?[0,1,3,7]:[0,1,3,7,30,90,180,365],
    overrides={},postBurn={},sampleOffsetMs=0,exactIgnition=false,signal,onProgress=()=>{}}={}){
  const {epoch,record,massKg,commands,thrustN,ispS}=design;
  const orbit={...design.orbit};
  if(mode.endsWith('-tight'))Object.assign(orbit,{maxStepSeconds:30,rtol:1e-12});
  if(mode.startsWith('central'))Object.assign(orbit,{gravity:0,drag:false,sun:false,moon:false,solidTides:false,relativity:false});
  if(mode.endsWith('without-srp'))orbit.srp=false;
  Object.assign(orbit,overrides);
  const {projectedAreas,forceSource,propagation,...settings}=orbit;
  const forces=normalizeForces({...settings,iau:true,inertialAxes:true,massKg});
  const f=flight(record,lib,null,orbit,{epoch,massKg,exactIgnition});
  const vector=([x,y,z])=>({x,y,z}),meters=({x,y,z})=>[x*1000,y*1000,z*1000];
  // Read the authoritative campaign trajectory directly. Re-seeding it
  // through the date-axis transform adds a round trip at the epoch.
  const nominal=t=>{
    const state=f.plan.at(t);
    return {position:vector(state.p),velocity:vector(state.vel)};
  };
  let mass=massKg,last=0;
  if(mode.startsWith('trim')){
    for(const {t,dt,dv,axis} of commands){
      if(t>last)f.advance(f.at(epoch+last*1000),t-last,0,undefined,0,null,{massKg:mass,endMassKg:mass,thrustN:0});
      const endMass=mass-thrustN/(ispS*9.80665)*dt;
      f.advance(f.at(epoch+t*1000),dt,dv,axis,0,null,{massKg:mass,endMassKg:endMass,thrustN});
      last=t+dt;mass=endMass;
    }
  }
  const {anchor}=f.snapshot();
  const flown=anchor?advancedTrajectory(anchor.state,anchor.ms,{...forces,...postBurn,massKg:anchor.massKg}):nominal;

  const rows=[];
  for(const day of days){
    signal?.throwIfAborted();
    const t=epoch+day*86400000+sampleOffsetMs,at=day?flown:nominal;
    const state=at(t);
    const fixed=temeToItrf(state,t,forces);
    // Bracket the signed plane crossing for later comparison. Three
    // independent dense-output checks bound local interpolation error.
    const bracket=day?[-1,-.5,0,.5,1].map(dt=>{
      const sample=at(t+dt*1000);
      return {dt,p:meters(sample.position),v:meters(sample.velocity)};
    }):null;
    rows.push({day,p:meters(state.position),vel:meters(state.velocity),itrfM:meters(fixed.position),
      massKg:day?mass:massKg,bracket});
    onProgress({day,progress:day/days.at(-1)});
  }
  return {mode,epoch,forces,postBurn,exactIgnition,commands:mode.startsWith('trim')?commands:[],rows};
}

const normDiff=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const vector=([x,y,z])=>({x:x*.001,y:y*.001,z:z*.001});
// Crossing of a plane through the independent TEME position, with normal
// along the reference coordinate velocity. A missing bracket is a data gap.
export function crossing(bracket,reference){
  if(!bracket)return {crossingMs:null,interpolationM:null};
  const a=bracket[0],b=bracket.at(-1),h=b.dt-a.dt;
  const position=t=>{
    const u=(t-a.dt)/h,v=1-u;
    return a.p.map((x,j)=>v*v*((1+2*u)*x+h*u*a.v[j])+u*u*((1+2*v)*b.p[j]-h*v*b.v[j]));
  };
  const interpolationM=Math.max(...bracket.slice(1,-1).map(s=>normDiff(s.p,position(s.dt))));
  const g=t=>position(t).reduce((sum,v,i)=>sum+(v-reference.p[i])*reference.vel[i],0);
  let lo=a.dt,hi=b.dt;
  if(!(g(lo)<=0&&g(hi)>=0))return {crossingMs:null,interpolationM};
  for(let i=0;i<40;i++){
    const mid=(lo+hi)/2;
    if(g(mid)<0)lo=mid;else hi=mid;
  }
  return {crossingMs:500*(hi+lo),interpolationM};
}

export const defaultBudgets=Object.freeze({positionM:25,crossingMs:20});
export function compareControl(arc,oracle,{positionM:positionBudget=25,crossingMs:timeBudget=20,alternate,refined}={}){
  if(![positionBudget,timeBudget].every(v=>Number.isFinite(v)&&v>0))throw Error('Use positive position and crossing budgets.');
  return arc.rows.map(sample=>{
    const day=sample.day,t=arc.epoch+day*86400000;
    const ref=oracle.rows.find(row=>row.day===day);
    if(!ref)return {day,status:'Missing reference'};
    const [radialM,transverseM,normalM]=signedRTN(sample.p,ref.p,ref.vel);
    const positionM=Math.hypot(radialM,transverseM,normalM);
    const velocityMps=normDiff(sample.vel,ref.vel);
    const {crossingMs,interpolationM}=crossing(sample.bracket,ref);
    const fixed=force=>{
      const {x,y,z}=temeToItrf({position:vector(ref.p)},t,force).position;
      return [1000*x,1000*y,1000*z];
    };
    // Isolate axes and UT1 sensitivity on the identical independent state.
    const itr=fixed(arc.forces);
    const frameOnlyM=normDiff(itr,ref.itrfM);
    const ut1SensitivityM=normDiff(itr,fixed({...arc.forces,dut1Seconds:.1}));
    const other=alternate?.rows.find(r=>r.day===day);
    const referenceChangeM=other?normDiff(other.p,ref.p):null;
    const fine=refined?.rows.find(r=>r.day===day);
    const browserChangeM=fine?normDiff(fine.p,sample.p):null;
    const massErrorKg=sample.massKg-ref.massKg;
    const issue=day&&(crossingMs==null||interpolationM>positionBudget/10);
    const within=positionM<=positionBudget&&(!day||Math.abs(crossingMs)<=timeBudget);
    const warnings=[];
    if(referenceChangeM==null)warnings.push('no reference check');
    else if(referenceChangeM>positionBudget/10)warnings.push('reference sensitive');
    if(browserChangeM>positionBudget/10)warnings.push('browser sensitive');
    return {day,radialM,transverseM,normalM,positionM,velocityMps,crossingMs,interpolationM,
      itrfM:normDiff(sample.itrfM,ref.itrfM),frameOnlyM,ut1SensitivityM,massErrorKg,
      referenceChangeM,browserChangeM,status:issue?'Timing gap':!within?'Over budget':['Within',...warnings].join(' · ')};
  });
}

export const comparisonColumns={
  day:'Day',status:'Budget check',radialM:'Radial m',transverseM:'Transverse m',normalM:'Normal m',positionM:'Position m',
  velocityMps:'Velocity m/s',crossingMs:'Plane crossing ms',interpolationM:'Bracket interpolation m',
  itrfM:'ITRF m',frameOnlyM:'Frame only m',ut1SensitivityM:'UT1 +0.1 s sensitivity m',massErrorKg:'Mass error kg',
  referenceChangeM:'Reference step change m',browserChangeM:'Browser step change m'
};

export const archiveColumns={archivePositionM:'Historical error m',archiveCrossingMs:'Historical crossing ms',
  referenceShiftM:'Reference shift m'};

export const sensitivityColumns={sourceM:'Shift m',sourceRadialM:'Shift R m',sourceTransverseM:'Shift T m',
  sourceNormalM:'Shift N m',sourceFixedM:'ITRF shift m',sourceCrossingMs:'Timing shift ms'};
export const sourceChecks={
  semimajorM:['Initial semi-major axis (m)',1],timeMs:['State time tag (ms)',1],
  dut1Seconds:['UT1 − UTC (s)',.1],xpArcsec:['Polar motion X (arcsec)',.1],
  massPct:['Wet mass (%)',1],crPct:['Solar pressure coefficient (%)',1],
  densityPct:['Atmospheric density (%)',10]
};

// The sensitivity run is a paired browser solve. It never replaces the
// baseline used for grading against independent ephemerides.
export function perturbControl(design,mode,key,delta){
  if(!Object.hasOwn(sourceChecks,key)||!Number.isFinite(delta)||delta===0)
    throw Error('Choose a source and enter a nonzero change.');
  if(key==='crPct'&&(mode.endsWith('without-srp')||!design.orbit.srp))
    throw Error('Solar pressure is disabled for this case.');
  if(key==='densityPct'&&(mode.startsWith('central')||!design.orbit.drag))
    throw Error('Atmospheric drag is disabled for this case.');
  const d=structuredClone(design);
  if(key==='semimajorM'){
    const axis=Math.cbrt(EARTH_MU/(2*Math.PI*d.record[3]/86400)**2);
    d.record[3]*=(axis/(axis+delta/1000))**1.5;
    for(const k of ['perigeeKm','apogeeKm'])d.record[16].definition[k]+=delta/1000;
  }else if(key==='timeMs'){
    if(!Number.isSafeInteger(delta))throw Error('Use whole milliseconds for the time-tag offset.');
    const first=d.commands[0]?.t*1000;
    if(mode==='trim'&&(delta>=first||86400000+delta<=(d.commands.at(-1).t+d.commands.at(-1).dt)*1000))
      throw Error('The offset would shift a checkpoint across the maneuver sequence.');
  }else if(key==='massPct')d.massKg*=1+delta/100;
  else if(key==='crPct')d.orbit.cr*=1+delta/100;
  else if(key==='densityPct')d.orbit.densityScale*=1+delta/100;
  else d.orbit[key]=(d.orbit[key]??0)+delta;
  return {design:d,sampleOffsetMs:key==='timeMs'?delta:0};
}

export function sourceDifference(trial,baseline){
  return trial.rows.map(sample=>{
    const ref=baseline.rows.find(s=>s.day===sample.day);
    if(!ref)throw Error('Missing baseline checkpoint for the sensitivity run.');
    const [sourceRadialM,sourceTransverseM,sourceNormalM]=signedRTN(sample.p,ref.p,ref.vel);
    return {sourceM:normDiff(sample.p,ref.p),sourceRadialM,sourceTransverseM,sourceNormalM,
      sourceFixedM:normDiff(sample.itrfM,ref.itrfM),sourceCrossingMs:crossing(sample.bracket,ref).crossingMs};
  });
}

export function annualReplay(bundle,lib,options={}){
  const {id='daily',day=7,refine=false,maxStepSeconds=90,rtol=1e-10,signal,onProgress=()=>{},
    positionM=defaultBudgets.positionM,crossingMs=defaultBudgets.crossingMs}=options;
  const spec=bundle.controls.find(s=>s.id===id);
  if(!spec||!spec.reference.rows.some(r=>r.day===day&&day>0))throw Error('Select an available reference horizon.');
  const exactIgnition=options.exactIgnition??(spec.mode==='trim'&&spec.reference.dailySplit===true);
  if(typeof exactIgnition!=='boolean')throw Error('Set exactIgnition to true or false.');
  if(exactIgnition&&spec.mode!=='trim')throw Error('Exact ignition requires a reference with maneuvers.');
  if(![maxStepSeconds,rtol,positionM,crossingMs].every(v=>Number.isFinite(v)&&v>0))
    throw Error('Use positive steps, tolerances and budgets.');
  if(maxStepSeconds<30||maxStepSeconds>240||rtol<1e-12||rtol>1e-7)
    throw Error('Use a 30 to 240 second step and a relative tolerance between 1e-12 and 1e-7.');
  if(refine&&maxStepSeconds===30&&rtol===1e-12)throw Error('The refinement already uses these solver settings.');
  const days=spec.reference.rows.map(r=>r.day).filter(d=>d<=day);
  const source=options.source;
  const trial=source?perturbControl(bundle.design,spec.mode,source.key,source.delta):null;
  const passes=1+Number(!!refine)+Number(!!source);
  const pass=(settings,i,change)=>propagateControl(change?.design??bundle.design,lib,{mode:spec.mode,days,signal,overrides:settings,exactIgnition,
    sampleOffsetMs:change?.sampleOffsetMs,onProgress:r=>onProgress({...r,refining:i===1&&!change,
      perturbing:!!change,progress:(i+r.progress)/passes})});
  const arc=pass({maxStepSeconds,rtol},0);
  const refined=refine?pass({maxStepSeconds:30,rtol:1e-12},1):null;
  const alternate=bundle.controls.find(r=>r.id===spec.alternate);
  const rows=compareControl(arc,spec.reference,{positionM,crossingMs,refined,alternate:alternate?.reference});
  const history=bundle.controls.find(r=>r.id===spec.archive);
  if(history){
    const prior=compareControl(arc,history.reference,{positionM,crossingMs,alternate:spec.reference});
    rows.forEach((row,i)=>Object.assign(row,{archivePositionM:prior[i].positionM??null,
      archiveCrossingMs:prior[i].crossingMs??null,referenceShiftM:prior[i].referenceChangeM??null}));
  }
  if(trial){
    const perturbed=pass({maxStepSeconds,rtol},passes-1,trial);
    sourceDifference(perturbed,arc).forEach((values,i)=>Object.assign(rows[i],values));
  }
  const run=studyRun({name:spec.name,start:arc.epoch,end:arc.epoch+day*86400000},'validation','@annual:'+id,
    {id,day,positionM,crossingMs,refine,maxStepSeconds,rtol,source:source??null,exactIgnition,reference:spec.sha256,
      design:bundle.design,forces:arc.forces,commands:arc.commands,annualDigest,
      alternate:alternate?.sha256??null,archive:history?.sha256??null},[],
    {model:'Annual Orekit control',day,referenceOrbit:spec.name});
  return {run:{...run,state:'frozen'},id,name:spec.name,scope:spec.scope,day,positionM,crossingMs,epoch:arc.epoch,forces:arc.forces,commands:arc.commands,exactIgnition,
    source:trial?{key:source.key,label:sourceChecks[source.key][0],delta:source.delta}:null,
    version:spec.reference.orekit,reference:spec.sha256,alternate:alternate?.sha256,designSource:bundle.designSource,
    maxReferenceStepS:spec.reference.maxStepS,penumbraStepS:spec.reference.penumbraStepS,
    dailySplit:spec.reference.dailySplit===true,archive:history?.sha256,archiveName:history?.name,
    alternateName:alternate?.name,refinement:refined?.forces,rows};
}
