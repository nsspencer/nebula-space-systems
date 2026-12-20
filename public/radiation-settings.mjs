// Stored input, separate from transient worker buffers, caches and results.
import {bindingFor} from './radiation-pedigree.mjs';
export const modes={worst:'AE8 MAX + AP8 MIN',min:'Solar minimum · AE8 / AP8',max:'Solar maximum · AE8 / AP8',
  both:'Compare solar minimum & maximum',import:'External mission fluence'};
export const geometries={sphere:'Sphere · 4π isotropic',half:'Hemisphere · 2π (legacy IRENE)',slab:'Finite slab · exit surface',semi:'Semi-infinite slab · at depth'};
export const referenceGeometries={same:'Same as study',...geometries};
export const solarModes={off:'Exclude solar events',king:'August 1972 · King stress case',csv:'Mission solar fluence'};
export const defaults={model:'worst',step:60,offset:0,duration:0,life:0,depth:2.54,
  depths:'0.25, 0.5, 1, 1.5, 2, 2.54, 3, 4, 5, 6, 8, 10, 15, 20',geometry:'sphere',sectors:'',
  factor:2,limit:30,area:1,solar:'off',events:1,material:'Si',count:1,protonCrossSection:'',ionCrossSection:'',ionSpectrum:'',
  proton:'',electron:'',solarSpectrum:'',reference:'',referenceGeometry:'same',referenceDays:0,referenceUnit:'mm',
  source:'',engine:'auto',compare:[]};
export const check=(ok,msg)=>{if(!ok)throw Error(msg);};
export function normalizeRadiation(input={}){
  check(input&&typeof input==='object'&&!Array.isArray(input),'Invalid radiation settings.');
  const output={};
  if(input.binding)output.binding=bindingFor(input.binding);
  for(const k of ['electronReference','protonReference','spectrumReferenceSource']){
    if(input[k]){
      check(typeof input[k]==='string'&&input[k].length<=8000000,'Check '+k+'.');
      output[k]=input[k];
    }
  }
  if(input.toleranceKm!=null){
    check(Number.isFinite(input.toleranceKm)&&input.toleranceKm>=0,'Use a nonnegative matching distance in km.');
    output.toleranceKm=input.toleranceKm;
  }
  for(const [k,def] of Object.entries(defaults)){
    const v=input[k]??def;
    if(k==='compare'){
      check(Array.isArray(v)&&v.every(id=>typeof id==='string'&&/^\d{1,10}$/.test(id)),'Invalid comparison spacecraft IDs.');
      output[k]=[...new Set(v)];continue;
    }
    check(typeof v===typeof def&&(typeof v==='string'?v.length<=8000000:Number.isFinite(v)),'Check radiation input '+k+'.');
    output[k]=v;
  }
  for(const [k,list] of Object.entries({model:modes,geometry:geometries,solar:solarModes,material:{Si:1,GaAs:1},engine:{auto:1,js:1,wasm:1}}))
    check(Object.hasOwn(list,output[k]),'Choose a valid '+k+'.');
  check(Object.hasOwn(referenceGeometries,output.referenceGeometry)&&['mm','mil'].includes(output.referenceUnit),'Check reference units and geometry.');
  for(const k of ['offset','duration','life','area','referenceDays'])check(output[k]>=0,'Use a nonnegative '+k+'.');
  check(output.depth>=.05&&output.depth<=50,'Use 0.05–50 mm of aluminum.');
  check(output.step>=.01&&output.step<=86400,'Use a time step from 0.01 to 86,400 s.');
  check(output.limit>0&&output.factor>=1,'Use a positive dose tolerance and design factor of at least one.');
  check(Number.isSafeInteger(output.count)&&output.count>=1&&Number.isSafeInteger(output.events)&&output.events>=1,'Device and event counts must be positive whole numbers.');
  return output;
}
export function radiationWorkspace(project,raw){
  check(raw&&typeof raw==='object'&&!Array.isArray(raw),'Invalid radiation workspace.');
  const ids=new Set(project.records.map(r=>r[0])),result={};
  for(const [id,settings] of Object.entries(raw))if(ids.has(id)){
    const value=normalizeRadiation(settings);
    value.compare=value.compare.filter(k=>ids.has(k)&&k!==id);
    result[id]=value;
  }
  return result;
}
export function numericPairs(text,label){
  const pairs=[];
  for(const [i,row] of text.replace(/^\uFEFF/,'').split(/\r?\n/).entries()){
    if(!row.trim()||row.trim().startsWith('#'))continue;
    const vs=row.trim().split(/\s*[,;\t]\s*| +/);
    if(!pairs.length&&/^[a-z]/i.test(vs[0])&&!/^NaN|^Inf/i.test(vs[0])&&vs.every(s=>/[a-z]/i.test(s)))continue;
    check(vs.length===2&&vs.every(s=>s!==''&&Number.isFinite(Number(s))),label+' needs two numbers at line '+(i+1)+'.');
    pairs.push(vs.map(Number));
  }
  check(pairs.length,'Supply '+label+'.');
  return pairs;
}
export function shieldPlan(raw){
  const depths=raw.depths.trim()?raw.depths.trim().split(/[\s,;]+/).map(Number):[];
  check(depths.every(d=>d>=.05&&d<=50),'Use thicknesses from 0.05 to 50 mm Al.');
  const sectors=raw.sectors.trim()?numericPairs(raw.sectors,'Shield sectors'):[];
  check(!sectors.length||raw.geometry==='sphere','Choose the full sphere for sector weighting.');
  check(sectors.every(([d,w])=>d>=.05&&d<=50&&w>0),'Each sector needs 0.05–50 mm Al and a positive percent of solid angle.');
  check(!sectors.length||Math.abs(sectors.reduce((n,s)=>n+s[1],0)-100)<.001,'Sector percentages must add to 100.');
  return {depths:[...new Set([...depths,raw.depth,...sectors.map(v=>v[0])])].sort((a,b)=>a-b),sectors};
}
export function radiationInterval(project,c){
  if(c.model==='import'&&c.binding){
    const {start,end}=c.binding;
    check(start>=project.start&&end<=project.end,'The paired environment falls outside this scenario. Check the project dates.');
    return {start,end,seconds:(end-start)/1000,years:c.life,scale:1};
  }
  const start=project.start+Math.round(c.offset*1000),end=c.duration?start+Math.round(c.duration*1000):project.end;
  check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=project.start&&start<end&&end<=project.end,'Choose an exposure window inside the scenario.');
  const seconds=(end-start)/1000,years=c.life||seconds/31557600;
  return {start,end,seconds,years,scale:years*31557600/seconds};
}
export function spectrum(text,species){
  const data=numericPairs(text,species+' fluence'),electron=species==='Electron',lo=electron ? .01 : .1,hi=electron?10:1000;
  check(data.length>=3&&data.every(([x,y],i)=>x>=lo&&x<=hi&&y>=0&&(!i||data[i-1][0]<x)),
    species+' needs at least three ascending energies within '+lo+'–'+hi+' MeV and nonnegative differential fluences.');
  return {energy:data.map(v=>v[0]),fluence:data.map(v=>v[1])};
}
export function solarFluence(c){
  if(c.solar==='off')return;
  if(c.solar==='csv')return spectrum(c.solarSpectrum,'Solar proton');
  // Derivative of King's J(>E), equation 1, NASA NTRS 19740002645. Remain
  // inside the published 30–200 MeV fit. No invented magnetic cutoff.
  const energy=Array.from({length:101},(_,i)=>30+170*i/100);
  return {energy,fluence:energy.map(e=>c.events*7.9e9/26.5*Math.exp((30-e)/26.5))};
}
