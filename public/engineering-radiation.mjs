import {budgetWorker} from './compute-settings.mjs';
// Transfer one shielded silicon TID result into the engineering life model.
// Uses Studio's existing local solver worker. No ephemerides are uploaded.
import {normalizeRadiation,radiationInterval} from './radiation-settings.mjs';
import {localSha256} from './local-sha256.mjs';

const YEAR=31557600;
const check=(ok,text)=>{if(!ok)throw Error(text);};
const sha=data=>localSha256(new TextEncoder().encode(JSON.stringify(data)));
export const radiationChoices={
  beltModel:['worst','min','max','saved fluence'],
  geometryMode:['sphere','slab','semi','half']
};
export function radiationDefaults(){
  return {beltModel:'worst',geometryMode:'sphere',aluminumMm:2.54,offsetS:0,durationS:0,stepS:60,
    annualize:false,halfStep:true,maxStepDifferencePct:5};
}
function plan(project,id,raw){
  const record=project.records.find(r=>r[0]===id);
  check(record,'Select an existing Studio spacecraft for radiation exposure.');
  const defaults=radiationDefaults(),c={...defaults,...raw};
  for(const [k,v] of Object.entries(defaults)){
    check(typeof c[k]===typeof v&&(typeof v!=='number'||Number.isFinite(c[k])),'Check radiation '+k+'.');
    if(radiationChoices[k])check(radiationChoices[k].includes(c[k]),'Unknown radiation '+k+'.');
  }
  check(c.maxStepDifferencePct>=0,'Use a nonnegative dose convergence tolerance.');
  const external=c.beltModel==='saved fluence';
  const options={model:c.beltModel,step:c.stepS,offset:c.offsetS,duration:c.durationS,
    geometry:c.geometryMode,depth:c.aluminumMm,depths:'',factor:1,solar:'off'};
  if(external){
    const saved=project.workspace?.radiation?.[id];
    check(saved?.model==='import','Save an external mission fluence for this spacecraft in Radiation environment first.');
    const s=normalizeRadiation(saved);
    check(s.electron.trim()&&s.proton.trim()&&s.source.trim(),'Identify the source and supply both electron and proton mission fluence.');
    check(s.life>0,'Declare the exposure life in years for the saved mission fluence.');
    check(s.solar==='off','Save a separate trapped-only fluence with solar events off before transferring dose.');
    // Already-integrated fluence has no user-selectable sub-arc. Disallow
    // windowing in the bridge to avoid suggesting it can crop the spectrum.
    check(c.offsetS===0&&c.durationS===0,'Set offset and duration to zero. Saved fluence covers its full declared life.');
    Object.assign(options,{model:'import',source:s.source,electron:s.electron,proton:s.proton,life:s.life,
      ...(s.binding&&{binding:s.binding})});
  }
  const settings=normalizeRadiation(options),interval=radiationInterval(project,settings);
  const refine=c.halfStep&&!external;
  check(!refine||settings.step>=.02,'Use a sample step of at least 0.02 seconds for the half-step check.');
  const bounds={start:project.start,end:project.end};
  const hash=sha(['engineering-silicon-tid-v1',bounds,record,settings,c.annualize,c.halfStep,c.maxStepDifferencePct]);
  return {settings,record,bounds,interval,external,refine,c,hash};
}
export function radiationMatches(project,id,settings,result){
  if(!result?.inputSha256)return false;
  try{
    const {resultSha256,...fields}=result;
    return plan(project,id,settings).hash===result.inputSha256&&sha(fields)===resultSha256;
  }catch{return false;}
}
function summarize(input,result){
  const {interval,record,c,external,refine,hash,settings}=input;
  const r=result?.runs?.[0],f=r?.focus;
  check(result?.runs?.length===1&&r?.id===record[0]&&r.model===settings.model&&f?.depth===settings.depth&&
    r.interval.start===interval.start&&r.interval.end===interval.end&&r.interval.years===interval.years,
    'Radiation result does not match the selected interval or spacecraft.');
  check([f.electron,f.proton,f.brems,f.total].every(v=>Number.isFinite(v)&&v>=0)&&f.solar===0&&
    Math.abs(f.electron+f.proton+f.brems-f.total)<=1e-10*Math.max(1,f.total),'Inconsistent silicon dose components.');
  const warnings=[...r.warnings],issues=[];
  if(!f.total)issues.push('No modeled dose. Review energy range and orbit.');
  if(!external){
    check(r.stats.count===Math.ceil((interval.end-interval.start)/Math.round(c.stepS*1000)),'Incomplete orbit sampling.');
    if(r.stats.noField)issues.push('Missing field coordinates. Annual transfer withheld.');
    if(refine&&(!Number.isFinite(r.refined?.percent)||Math.abs(r.refined.percent)>c.maxStepDifferencePct))
      issues.push('Half-step dose difference exceeds tolerance or could not be resolved. Reduce the sample step.');
    warnings.push('Selected Studio trajectory only. Separate engineering maneuvers are excluded unless published into this trajectory.');
  }else warnings.push('Verify the external fluence source, duration and trajectory. The browser cannot recover that orbit from spectra alone.');
  const years=external?settings.life:interval.seconds/YEAR;
  const annualized=!issues.length&&(external||c.annualize);
  const doseKradPerYear=annualized?f.total/1000/years:null;
  check(!annualized||Number.isFinite(doseKradPerYear),'Invalid annual dose. Check the source interval.');
  const annualization=issues.length?'Transfer withheld':external?'Mean over declared life only. Keep engineering design life equal to that exposure.':
    c.annualize?'Repeat sampled arc × '+Number((1/years).toPrecision(7))+' per Julian year. Static environment and orbit assumed.':
    'Sampled arc only. Select annualize to explicitly assume a repeating orbit and environment.';
  const validation=issues.length?issues.join(' '):external?'Integrated fluence and dose components checked. No orbit or half-step validation.':
    refine?'Sample coverage, component sum and half-step tolerance passed.':'Sample coverage and component sum checked. Half-step test disabled.';
  const fields={spacecraftId:record[0],spacecraft:record[1],inputSha256:hash,source:r.source,
    ...(r.pedigree&&{pedigree:r.pedigree}),
    scope:(external?'Supplied electron and proton fluence':'Historical AE8/AP8 trapped electron and proton maps')+
      ' plus electron bremsstrahlung. Silicon TID only. No additional solar events, galactic cosmic rays, single-event effects or displacement damage.',
    engine:r.stats.engine,geometryMode:c.geometryMode,aluminumMm:c.aluminumMm,
    startUtc:external?null:new Date(interval.start).toISOString(),endUtc:external?null:new Date(interval.end).toISOString(),
    durationS:external?years*YEAR:interval.seconds,lifeYears:external?years:null,
    stepS:external?null:Math.round(c.stepS*1000)/1000,samples:r.stats.count,missingFieldSamples:r.stats.noField??null,
    outsideBothSamples:r.stats.outsideBoth??null,outsideBothSeconds:r.stats.outsideBothSeconds??null,
    electronOutsideSamples:r.stats.eOutside??null,protonOutsideSamples:r.stats.pOutside??null,
    minAltitudeKm:r.stats.minimum??null,maxAltitudeKm:r.stats.maximum??null,
    electronKrad:f.electron/1000,protonKrad:f.proton/1000,bremsKrad:f.brems/1000,
    arcKrad:f.total/1000,doseKradPerYear,annualization,
    halfStepS:r.refined?.step??null,halfStepKrad:r.refined?r.refined.total/1000:null,
    stepDifferencePct:r.refined?.percent??null,foldDifferencePct:r.foldError==null?null:r.foldError*100,
    validated:!issues.length,validation,warnings:warnings.join(' ')};
  return {...fields,resultSha256:sha(fields)};
}

export async function runEngineeringRadiation(project,id,settings,{progress=()=>{},signal}={}){
  signal?.throwIfAborted();
  const input=plan(project,id,settings);
  const worker=budgetWorker('/radiation-worker.mjs','Engineering radiation',{workerMiB:96});
  let stop;
  try{
    return await new Promise((resolve,reject)=>{
      stop=()=>reject(signal.reason??new DOMException('Dose calculation stopped.','AbortError'));
      signal?.addEventListener('abort',stop,{once:true});
      worker.onerror=e=>reject(new Error(e.message||'The radiation worker stopped.'));
      worker.onmessageerror=()=>reject(new Error('Could not read the radiation result.'));
      worker.onmessage=({data})=>{
        if(data?.ready||data?.id!==1)return;
        try{
          if(data.error)throw Error(data.error);
          if(data.result)resolve(summarize(input,data.result));
          else if(Number.isFinite(data.progress))progress(data.progress,data.label);
        }catch(e){reject(e);}
      };
      worker.postMessage({id:1,project:input.bounds,records:[input.record],settings:input.settings,refine:input.refine});
    });
  }finally{
    signal?.removeEventListener('abort',stop);
    worker.terminate();
  }
}
