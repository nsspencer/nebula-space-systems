import {check,normalizeRadiation,radiationInterval,shieldPlan,solarFluence,spectrum,numericPairs,modes,geometries} from './radiation-settings.mjs';
import {checkBinding,dosePedigree,compareFluence} from './radiation-pedigree.mjs';
import {radiationTrack} from './radiation-orbit.mjs';
import {doseAt,prepareDose} from './radiation-transport.mjs';
import {radiationEffects} from './radiation-effects.mjs';

const components=['electron','brems','proton','solar'];
const vector=n=>new Float64Array(n);
const total=d=>components.reduce((s,k)=>s+d[k],0);
const iso=t=>new Date(t).toISOString();
let maps;
export async function loadEnvironment(){
  if(!maps)maps=import('./radiation-belts.mjs').then(async m=>({...m,sample:await m.loadBelts()}))
    .catch(error=>{maps=undefined;throw error;});
  return maps;
}
function adjust(d,geometry){
  if(geometry==='half')for(const k of [...components,'total'])d[k]*=.5;
  return d;
}
function summary(d,c,interval){
  const tolerance=c.limit*1000,allowance=tolerance/c.factor;
  const afterSolar=allowance-d.solar;
  const annual=(d.electron+d.proton+d.brems)/interval.years;
  return {annual,requiredKrad:d.total*c.factor/1000,ratio:d.total?tolerance/d.total:null,
    headroomKrad:(allowance-d.total)/1000,meets:d.total>0&&d.total<=allowance,
    lifeYears:c.model==='import'?null:afterSolar<=0?0:annual>0?afterSolar/annual:null};
}

function evaluate(spectra,c,depth,interval){
  const d=adjust(doseAt(spectra,depth,c.geometry==='half'?'sphere':c.geometry),c.geometry);
  // Device effects use the sphere path model only. Never transfer slab
  // or hemisphere TID geometry to a proton CSDA result.
  const effects=c.geometry==='sphere'&&(spectra.proton||spectra.solar||c.ionSpectrum.trim()||c.ionCrossSection.trim())?radiationEffects({
    energyMeV:spectra.proton?.energy??[.1,1000],protonFluence:spectra.proton?.fluence??[0,0],solar:spectra.solar,
    depthMm:depth,material:c.material,count:c.count,protonCrossSection:c.protonCrossSection,
    ionSpectrum:c.ionSpectrum,ionCrossSection:c.ionCrossSection}):null;
  return {...d,...summary(d,c,interval),depth,mass:2.7*depth*c.area,areal:depth*.27,effects};
}

function combine(curve,sectors,c,interval){
  const weighted=fn=>sectors.reduce((n,[mm,pct])=>n+fn(curve.find(v=>v.depth===mm))*pct/100,0);
  const d=Object.fromEntries(components.map(k=>[k,weighted(v=>v[k])]));
  d.total=total(d);
  const depth=weighted(v=>v.depth);
  const ddd=curve[0].effects?weighted(v=>v.effects.ddd):null;
  const events=sectors.every(([mm])=>curve.find(v=>v.depth===mm).effects?.events!=null)?
    weighted(v=>v.effects.events):null;
  return {...d,...summary(d,c,interval),meanDepth:depth,ddd,events,probability:events==null?null:-Math.expm1(-events)};
}

// Full fluence integration at every midpoint. Retain bounded history bins
// with actual duration weights and an independent sample peak in each bin.
async function fly(record,c,interval,lib,progress,env,historyLimit){
  const {sample,electronMeV,protonMeV}=env;
  const ne=electronMeV.length,np=protonMeV.length;
  const e=vector(ne),p=vector(np),scratch={electron:vector(ne),proton:vector(np)};
  const geometry=c.geometry==='half'?'sphere':c.geometry;
  const rate=historyLimit?prepareDose({electron:electronMeV,proton:protonMeV},c.depth,geometry):null;
  const status={},history=[];
  let ePeak=0,pPeak=0;
  const bins=rate?Math.max(1,Math.ceil((interval.end-interval.start)/Math.round(c.step*1000)/historyLimit)):0;
  let count=0,peak=null,bin,minimum=Infinity,maximum=-Infinity;
  const coverage={noField:0,outsideBoth:0,outsideBothSeconds:0,eOutside:0,pOutside:0,eMissing:0,pMissing:0};
  for await(const q of radiationTrack(record,interval.start,interval.end,c.step,lib,c.engine,status)){
    const f=sample(q.latitude,q.longitude,q.altitude,c.model,scratch);
    ePeak=Math.max(ePeak,f.eAbove1??0);
    pPeak=Math.max(pPeak,f.pAbove50??0);
    const eShell=f.eShell??f.eL??null,pShell=f.pShell??f.pL??null;
    if(eShell==null)coverage.eMissing++;else if(f.eL==null)coverage.eOutside++;
    if(pShell==null)coverage.pMissing++;else if(f.pL==null)coverage.pOutside++;
    if(eShell==null||pShell==null)coverage.noField++;
    else if(f.eL==null&&f.pL==null){
      coverage.outsideBoth++;coverage.outsideBothSeconds+=q.dt;
    }
    minimum=Math.min(minimum,q.altitude);maximum=Math.max(maximum,q.altitude);
    for(let j=0;j<ne;j++)e[j]+=f.electron[j]*q.dt;
    for(let j=0;j<np;j++)p[j]+=f.proton[j]*q.dt;
    if(!rate){
      if(++count%128===0)await progress(count/status.count);
      continue;
    }
    const d=adjust(rate(f.electron,f.proton),c.geometry);
    if(!peak||peak.rate<d.total)peak={...q,rate:d.total};
    if(count%bins===0){
      bin={start:q.start,dt:0,raw:0,peak:-1};
      history.push(bin);
    }
    if(d.total>bin.peak){
      Object.assign(bin,{peak:d.total,time:q.time,latitude:q.latitude,longitude:q.longitude,
        altitude:q.altitude,eL:f.eL??null,pL:f.pL??null,eShell,pShell,
        electron:d.electron,brems:d.brems,proton:d.proton});
    }
    // The largest proton rate need not coincide with the largest total.
    // Allocate additional locations only for grouped histories.
    if(bins>1){
      const peaks=bin.peaks??={};
      for(const k of ['electron','brems','proton']){
        if(!peaks[k]||d[k]>peaks[k].peak)peaks[k]={peak:d[k],time:q.time,latitude:q.latitude,longitude:q.longitude,
          altitude:q.altitude,eL:f.eL??null,pL:f.pL??null,eShell,pShell};
      }
    }
    bin.end=q.end;bin.dt+=q.dt;bin.raw+=d.total*q.dt;
    if(++count%128===0)await progress(count/status.count);
  }
  const scale=a=>Array.from(a,n=>n*interval.scale);
  const spectra={electron:{energy:electronMeV,fluence:scale(e)},proton:{energy:protonMeV,fluence:scale(p)}};
  return {spectra,history,peak,stats:{...status,bins,minimum,maximum,...coverage,ePeak,pPeak}};
}

// Standalone calls evaluate the incident environment without constructing
// any shielding kernel. A full study requests history in this same pass.
export async function incidentEnvironment(project,record,raw,lib,progress=()=>{},env,historyLimit=0){
  const c=normalizeRadiation(raw),interval=radiationInterval(project,c);
  check(c.model!=='both','Run minimum and maximum as separate environments.');
  const external=c.model==='import',warnings=[];
  let flight;
  if(external){
    checkBinding(project,record,c);
    check(c.proton.trim()||c.electron.trim(),'Supply a proton or electron mission fluence.');
    check(c.source.trim(),'Identify the external model, version and statistic.');
    const spectra={};
    if(c.proton.trim())spectra.proton=spectrum(c.proton,'Proton');
    if(c.electron.trim())spectra.electron=spectrum(c.electron,'Electron');
    if(!spectra.electron||!spectra.proton)warnings.push('Only the supplied species contribute to total dose.');
    flight={spectra,history:[],peak:null,stats:{engine:'Integrated mission spectra',count:0}};
    warnings.push('Imported fluence already spans the specified life. No orbit integration or lifetime rescaling was applied.');
    if(/pctile|percentile/i.test(c.source))warnings.push('An energy-by-energy fluence percentile does not imply the same percentile of dose.');
  }else{
    flight=await fly(record,c,interval,lib,progress,env??await loadEnvironment(),historyLimit);
    if(interval.seconds<86400)warnings.push('Less than a day sampled. Short arcs can miss radiation belt crossings.');
    if(c.life&&Math.abs(interval.scale-1)>1e-6)warnings.push('Trapped fluence scaled by '+Number(interval.scale.toPrecision(5))+' from this arc. Check longer spans, orbit evolution and both solar phases.');
    if(c.step>60)warnings.push('Coarse sampling can miss peaks. Use the half-step check.');
    if(flight.stats.fallback)warnings.push('WASM unavailable. Used JavaScript SGP4. '+flight.stats.fallback);
    const {noField,eOutside,pOutside,outsideBoth,outsideBothSeconds}=flight.stats;
    if(noField)warnings.push(noField+' samples lack one or both magnetic coordinates. The affected contributions are unknown and omitted.');
    if(eOutside||pOutside)warnings.push('Magnetic coordinates outside the model tables · AE8 (L 1.2–12) '+eOutside+
      ' samples · AP8 (L 1–11) '+pOutside+' · both '+outsideBoth+' ('+(100*outsideBothSeconds/interval.seconds).toFixed(2)+
      '% of the arc). Affected contributions are omitted. A model cutoff does not establish zero exposure.');
    if(flight.stats.bins>1)warnings.push('History groups up to '+flight.stats.bins+' samples. Locations show the highest rate in each bin. The integral uses every sample.');
    if(flight.stats.engine.includes('SGP4')&&Math.max(Math.abs(interval.start-record[2]),Math.abs(interval.end-record[2]))>7*86400000)
      warnings.push('SGP4 is sampled more than seven days from the element epoch. Check element validity.');
  }
  const {spectra}=flight;
  if(c.solar!=='off')spectra.solar=solarFluence(c);
  const references={};
  if(c.electronReference?.trim())references.electron=spectrum(c.electronReference,'Electron');
  if(c.protonReference?.trim())references.proton=spectrum(c.protonReference,'Proton');
  const comparisons=compareFluence(spectra,references);
  const source=external?c.source:modes[c.model];
  const pedigree=dosePedigree(c,record,interval,source,spectra,geometries[c.geometry],comparisons);
  if(comparisons.length&&!c.spectrumReferenceSource?.trim())pedigree.unmet.push('Spectrum reference source unspecified.');
  if(!historyLimit)await progress(1);
  return {...flight,interval,c,external,warnings,comparisons,pedigree,source};
}

export async function runRadiation(project,record,raw,lib,progress=()=>{},env,historyLimit=20000){
  const plan=shieldPlan(normalizeRadiation(raw));
  const {spectra,history,peak,stats,c,interval,external,warnings,comparisons,pedigree,source}=
    await incidentEnvironment(project,record,raw,lib,progress,env,historyLimit);
  if(c.solar==='king')warnings.push('King stress event uses the published 30–200 MeV band only, with no geomagnetic cutoff. Count is fixed over mission life.');
  if(c.solar==='off')warnings.push('Solar proton events excluded.');
  if(c.geometry!=='sphere')warnings.push('DDD and device effects require a full spherical shield.');
  const curve=[];
  for(const mm of plan.depths){
    if(curve.length&&curve.length%32===0)await progress(.999);
    curve.push(evaluate(spectra,c,mm,interval));
  }
  const focus=curve.find(v=>v.depth===c.depth);
  if(!focus.total)warnings.push('No dose from modeled particles at this depth. Verify the energy range and trajectory before using the result.');
  if(!external&&(!spectra.proton.fluence.some(x=>x>0)||!spectra.electron.fluence.some(x=>x>0)))warnings.push('No modeled flux for one or more trapped species. Model cutoffs and missing flux do not establish a radiation-free environment.');
  if(focus.effects)warnings.push(...new Set(curve.flatMap(v=>v.effects.warnings)));
  const sector=plan.sectors.length?combine(curve,plan.sectors,c,interval):null;
  if(sector)warnings.push('Sector result is a solid-angle weighted sphere approximation. The reference thickness still drives history and uniform-shield trades.');
  const trapped=focus.electron+focus.proton+focus.brems;
  const arcDose=external?null:trapped/interval.scale;
  let cumulative=0;
  for(const b of history){
    b.rate=b.raw/b.dt;
    cumulative+=b.raw;b.cumulative=cumulative;
  }
  // Nonlinear spectral interpolation can make a fold of the integrated
  // spectrum differ from integrating local rates. Report the residual.
  const foldError=arcDose?(cumulative-arcDose)/arcDose:null;
  if(Math.abs(foldError)>.02)warnings.push('Local-rate and mission-spectrum integrations differ by '+(100*foldError).toFixed(2)+'%. Review spectrum sampling.');
  const refGeometry=c.referenceGeometry==='same'?c.geometry:c.referenceGeometry;
  const days=external&&!c.life?null:interval.years*365.25;
  // Evaluate the actual geometry at the supplied depths. Do not rescale the
  // reference or assume the spectrum is constant over a different mission.
  const comparable=!c.referenceDays||days!=null&&Math.abs(days-c.referenceDays)*86400<=1;
  const at=(depth,g)=>adjust(doseAt(spectra,depth,g==='half'?'sphere':g),g).total/1000;
  const reference=c.reference.trim()?numericPairs(c.reference,'Reference depth and TID').map(([input,ref])=>{
    const depth=c.referenceUnit==='mil'?input*0.0254:input;
    check(depth>=.05&&depth<=50&&ref>0,'Reference needs 0.05–50 mm Al and a positive TID in krad(Si).');
    const estimate=at(depth,refGeometry),study=refGeometry===c.geometry?estimate:at(depth,c.geometry);
    return {depth,ref,estimate,study,percent:comparable?100*(estimate-ref)/ref:null};
  }):[];
  const referenceCurve=reference.length&&comparable?curve.map(v=>[v.depth,
    refGeometry===c.geometry?v.total/1000:at(v.depth,refGeometry)]):[];
  if(reference.length&&!comparable)warnings.push('Reference duration differs or mission duration is unknown. Percent differences withheld.');
  await progress(1);
  return {id:record[0],name:record[1],model:c.model,source,interval,curve,pedigree,comparisons,
    focus,sector,history,peak,spectra,stats,warnings,reference,referenceCurve,refGeometry,days,comparable,foldError,arcDose,
    firstMeets:curve.find(v=>v.meets)?.depth??null,epoch:iso(record[2])};
}

export async function runCases(project,records,raw,lib,progress=()=>{},refine=false){
  const settings=normalizeRadiation(raw),runs=[];
  const phases=settings.model==='both'?['min','max']:[settings.model];
  check(records.length>0,'Select at least one spacecraft.');
  check(settings.model!=='import'||records.length===1,'Imported spectra describe one mission. Clear the orbit comparison.');
  const step=Math.round(settings.step*500)/1000;
  if(refine&&settings.model!=='import')check(step>=.01,'The half-step check requires a step of at least 0.02 seconds.');
  const total=records.length*phases.length;
  // Retain detailed profiles for ordinary studies. Bound chart history
  // across fleets. Each bin still accumulates every sample and peak.
  const historyLimit=Math.max(1,Math.min(20000,Math.floor(160000/total)));
  for(const record of records)for(const model of phases){
    const c={...settings,model},again=refine&&model!=='import',label=record[1]+' · '+modes[model];
    const send=f=>progress((runs.length+f)/total,label);
    await send(0);
    const result=await runRadiation(project,record,c,lib,f=>send(f/(again?2:1)),undefined,historyLimit);
    if(again){
      const fine=await runRadiation(project,record,{...c,step},lib,f=>send(.5+.5*f),undefined,1);
      const delta=fine.focus.total-result.focus.total;
      result.refined={step,total:fine.focus.total,delta,percent:fine.focus.total?100*delta/fine.focus.total:null,
        trappedPercent:fine.arcDose?100*(fine.arcDose-result.arcDose)/fine.arcDose:null};
    }
    runs.push(result);
  }
  return {settings,runs};
}
