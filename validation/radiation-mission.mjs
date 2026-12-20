import {radiationExample} from '../examples/radiation-trades.mjs';
import {radiationTrack} from '../public/radiation-orbit.mjs';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import * as library from 'satellite.js';
const p=radiationExample(),dir='.orbital-cache/radiation';
await mkdir(dir,{recursive:true});
if(process.argv.includes('--tracks')){
  const cases=[];
  for(const [i,row] of p.records.entries()){
    const track=[];
    for await (const s of radiationTrack(row,p.start,p.end,60,library,'js'))track.push([s.latitude,s.longitude,s.altitude,s.dt]);
    for(const model of i===1||i===4?['worst','min','max']:['worst'])cases.push({id:row[0],name:row[1],model,track});
    const h=track.map(v=>v[2]);console.log(row[1],Math.min(...h),Math.max(...h));
  }
  await writeFile(dir+'/tracks.json',JSON.stringify(cases));
}else await benchmark();

async function benchmark(){
  const {runRadiation}=await import('../public/radiation-model.mjs');
  const reference=JSON.parse(await readFile('validation/radiation-mission.json','utf8'));
  const results=[],out='output/Radiation';await mkdir(out,{recursive:true});
  for(const ref of reference){
    const rec=p.records.find(v=>v[0]===ref.id);
    const t=performance.now(),data=await runRadiation(p,rec,{depths:ref.depths.join(','),model:ref.model},library);
    const elapsed=performance.now()-t;
    data.curve.forEach((row,i)=>{
      const target=ref.dose[i],percent=100*(row.total/target.total-1);
      results.push({name:ref.name,model:ref.model,mm:row.depth,reference_radSi:target.total,studio_radSi:row.total,
        error_percent:percent,electron_reference:target.electron,electron:row.electron,brems_reference:target.brems,brems:row.brems,
        proton_reference:target.proton,proton:row.proton,arcMs:elapsed});
    });
  }
  await csv('native-comparison',results);
  const abs=results.map(r=>Math.abs(r.error_percent)).sort((a,b)=>a-b);
  console.log('Absolute percent errors vs direct IRBEM + SHIELDOSE-2',abs.length,'median',abs[Math.floor(abs.length/2)],'max',abs.at(-1));
  if(!process.argv.includes('--paper'))return;
  // Soria-Santacruz Pich et al., Space Weather (2017), Table 3.
  // https://doi.org/10.1002/2017SW001612. Environment/model sensitivity
  // comparison. The paper supplies nominal orbits and month ranges but
  // not the initial state or longitude. The bundled v1.20 "spherical"
  // convention was subsequently renamed spherical2pi, see AFRL 1.56 notes.
  // Test the raw output convention without assuming a rescaled paper value.
  const rows=[];
  const peakE=[.10e6,.37e6,3.73e6,.46e6],peakP=[.25e4,1.20e4,0,0];
  for(const [index,mission,from,to,ae8,ap8,ae9,ap9] of [
    [2,'SMAP','2015-02-01','2015-07-01',.34,.08,.09,.19],
    [3,'Jason-3','2017-01-01','2019-01-01',9.08,6.55,2.54,21.62],
    [4,'GPS','2018-01-01','2020-01-01',481,0,185.8,0],
    [5,'TDRS-M','2016-01-01','2018-01-01',89.58,0,69.72,0]]){
    const rec=structuredClone(p.records[index]),start=Date.parse(from),end=Date.parse(to);rec[2]=rec[16].start=start;
    const step=120;
    const q=await runRadiation({start,end},rec,{step,depth:2.54,depths:'2.5',model:'worst',geometry:'sphere',
      reference:'100,'+(ae8+ap8),referenceUnit:'mil',referenceGeometry:'half',referenceDays:(end-start)/86400000},library);
    const f=q.focus,v=q.reference[0],i=rows.length;
    if(!Number.isFinite(v.percent)||Math.abs(v.study/v.estimate-2)>1e-10)throw Error('Geometry or duration mismatch');
    const entry={mission,from,to_exclusive:to,step_s:step,counts:q.stats.count,days:q.days,
      studio_2pi_100mil_kradSi:v.estimate,published_ae8ap8_kradSi:ae8+ap8,delta_percent:v.percent,
      studio_2pi_e_with_brems_kradSi:(f.electron+f.brems)/2000,published_e_kradSi:ae8,
      studio_2pi_p_kradSi:f.proton/2000,published_p_kradSi:ap8,
      studio_2pi_2p50mm_kradSi:q.curve[0].total/2000,studio_4pi_100mil_kradSi:v.study,
      peak_e_above_1MeV_cm2_s:q.stats.ePeak,paper_peak_e:peakE[i],peak_p_above_50MeV_cm2_s:q.stats.pPeak,paper_peak_p:peakP[i],
      published_ae9ap9_mean_for_context_only_kradSi:ae9+ap9};
    rows.push(entry);console.log(mission,v.estimate,ae8+ap8,v.percent);
  }
  await csv('published-comparison',rows);
  async function csv(name,rows){
    await writeFile(out+'/'+name+'.csv',[Object.keys(rows[0]),...rows.map(Object.values)].map(r=>r.join(',')).join('\n')+'\n');
  }
}
