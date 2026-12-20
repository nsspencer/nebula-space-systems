import {localSha256} from './local-sha256.mjs';

const requireValue=(ok,msg)=>{if(!ok)throw Error(msg);};
const hash=value=>localSha256(new TextEncoder().encode(JSON.stringify(value,(_,v)=>
  v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)));
const iso=time=>new Date(time).toISOString();
export function radiationTrajectoryId(record){
  const spec=record[16];
  const sequence=spec?.sequence;
  const physics=spec&&{kind:spec.kind,propagator:spec.propagator,forces:spec.forces,
    start:spec.start,end:spec.end,insertion:spec.insertion,samples:spec.samples,
    sequence:sequence&&{...sequence,targeting:undefined,segments:sequence.segments.map(({name,...s})=>s)}};
  return hash([record.slice(2,16),physics]);
}
export const spectrumId=({electron,proton,source})=>hash([electron,proton,source]);
export function bindingFor(input){
  const {id,start,end,trajectory,spectra,count,maxErrorKm,toleranceKm,product,version,matchedName}=input;
  requireValue(typeof id==='string'&&/^\d+$/.test(id)&&Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&
    start<end&&[start,end].every(t=>Math.abs(t)<=8.64e15)&&Number.isSafeInteger(count)&&count>0&&
    [trajectory,spectra].every(s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s))&&
    [product,version].every(s=>typeof s==='string'&&s.length<=128)&&typeof matchedName==='boolean'&&
    [maxErrorKm,toleranceKm].every(Number.isFinite)&&maxErrorKm>=0&&toleranceKm>=maxErrorKm,
    'Invalid radiation source binding. Reload the original AE9 and AP9 files.');
  return {id,start,end,trajectory,spectra,count,maxErrorKm,toleranceKm,product,version,matchedName};
}
export function checkBinding(project,record,c){
  const b=c.binding;
  if(!b)return;
  requireValue(b.id===record[0]&&b.trajectory===radiationTrajectoryId(record),
    'Radiation trajectory changed. Regenerate the environment for this spacecraft or detach the pair for an unverified spectrum study.');
  requireValue(b.start>=project.start&&b.end<=project.end,'The paired environment falls outside this scenario. Check the project dates.');
  requireValue(b.spectra===spectrumId(c),'The paired spectra or source text changed. Reload the files or detach the pair.');
  requireValue(c.life>0&&Math.abs(c.life*31557600-(b.end-b.start)/1000)<=.001,
    'The entered exposure does not match the paired files. Restore the supplied duration or detach the pair.');
}

// Retain native nodes. Interpolate only for an independent comparison at
// different reference energies, never as an input to the shielding solver.
export function compareFluence(incident,references){
  const rows=[];
  for(const [species,reference] of Object.entries(references)){
    const data=incident[species];
    let j=0;
    for(const [i,x] of reference.energy.entries()){
      const expected=reference.fluence[i];
      let value=null,method='Outside supplied range';
      if(data){
        const {energy,fluence}=data;
        while(j+1<energy.length&&energy[j+1]<=x)j++;
        if(energy[j]===x){value=fluence[j];method='Native node';}
        else if(x>energy[j]&&j+1<energy.length){
          const f=Math.log(x/energy[j])/Math.log(energy[j+1]/energy[j]);
          const a=fluence[j],b=fluence[j+1];
          value=a&&b?Math.exp((1-f)*Math.log(a)+f*Math.log(b)):a*(1-f)+f*b;
          method=a&&b?'Log–log':'Linear fluence on log energy';
        }
      }
      const residual=value===null?null:value-expected;
      rows.push({species,energy:x,value,expected,residual,percent:expected&&residual!==null?100*residual/expected:null,method});
    }
  }
  return rows;
}
export function dosePedigree(c,record,interval,source,spectra,geometry,comparisons){
  const external=c.model==='import',binding=external?c.binding:null;
  const gaps=[];
  if(external&&!binding)gaps.push('No verified trajectory. Confirm mission dates, source settings and particle files independently.');
  if(binding&&!binding.matchedName)gaps.push('Legacy filename lacks the trajectory fingerprint. Only supplied coordinates were checked at import.');
  if(binding?.count===1)gaps.push('Single terminal position. Intermediate trajectory samples are unavailable in this file.');
  if(!external)gaps.push('Static empirical trapped environment. Time-varying weather and probabilistic percentiles are unavailable.');
  if(!spectra.proton||!spectra.electron)gaps.push('Missing '+(!spectra.proton?'trapped proton':'electron')+' fluence.');
  if(!spectra.solar)gaps.push('Solar protons excluded.');
  if(!c.protonCrossSection.trim())gaps.push('No proton device cross section.');
  if(!c.ionCrossSection.trim()||!c.ionSpectrum.trim())gaps.push('Incomplete heavy-ion LET and device cross section.');
  if(c.geometry!=='sphere')gaps.push('Device effects require the full sphere.');
  if(!comparisons.length)gaps.push('No independent incident spectrum comparison supplied.');
  if(comparisons.some(v=>v.value==null))gaps.push('Some reference energies lie outside the incident range.');
  const percentile=source.match(/(?:pctile|percentile|conf_level)[_\s-]*(\d+(?:\.\d+)?)/i);
  const statistic=binding?.product??(external?'User supplied. See source description.':'Solar phase climatology');
  return {
    environment:{source,version:binding?.version??(external?'See source description':'NASA AE8/AP8 · PT-11B'),
      origin:binding?'Paired external IRENE spectra':external?'External user spectra':'Browser belt integration',
      statistic,percentile:percentile?Number(percentile[1]):null,
      validity:external?'Model validity must be checked against the external run.':'Static historical maps. No dated forecast validity.',
      startUTC:external&&!binding?null:iso(binding?.start??interval.start),endUTC:external&&!binding?null:iso(binding?.end??interval.end),
      years:external?c.life||null:interval.years,projection:external?1:interval.scale,
      trajectory:binding?.trajectory??(external?null:radiationTrajectoryId(record)),binding:binding??null,
      fluenceUnit:'cm⁻² MeV⁻¹ · omnidirectional',fluenceSha256:hash(spectra),
      species:Object.fromEntries(Object.entries(spectra).map(([k,s])=>[k,[s.energy[0],s.energy.at(-1),s.energy.length]])),
      solar:c.solar,comparisonSource:c.spectrumReferenceSource||null},
    shielding:{response:'IRBEM SHIELDOSE-2 · INUC 3',geometry,depthMm:c.depth,material:'Al · 2.7 g/cm³',
      detector:'Si',dose:'rad(Si) internally · krad(Si) in reports',sectorWeights:c.sectors||null,
      interpolation:'Slope-limited cubic in log energy and log fluence. Linear fluence near zeros. Interpolated log depth response.'},
    unmet:gaps
  };
}
