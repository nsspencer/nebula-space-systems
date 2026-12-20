// Isolate physical inputs versus the legacy columns of Table 3,
// https://doi.org/10.1002/2017SW001612. The article used the SHIELDOSE-2
// bundled with AE9/AP9 1.20.003. Use its hemisphere output convention.
// See AFRL AE9AP9_TechDoc_Ax8_report.pdf, section 6.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {radiationExample} from '../examples/radiation-trades.mjs';
import {beltSampler,electronMeV,protonMeV} from '../public/radiation-belts.mjs';
import {runRadiation} from '../public/radiation-model.mjs';
const missions=[
  ['SMAP',2,'2015-02-01','2015-07-01',.34,.08,100000,2500],
  ['Jason-3',3,'2017-01-01','2019-01-01',9.08,6.55,370000,12000],
  ['GPS',4,'2018-01-01','2020-01-01',481,0,3730000,0],
  ['TDRS-M',5,'2016-01-01','2018-01-01',89.58,0,460000,0]
];
const output=new URL('../output/Radiation/',import.meta.url);
const grid=(a,b,n)=>Array.from({length:n},(_,i)=>i===n-1?b:a*(b/a)**(i/(n-1)));
const axes=(n,a=.05,b=300)=>[grid(a,7,n),grid(.1,b,n)];

async function analyze(index){
  const bytes=await readFile(new URL('../public/radiation-maps.bin',import.meta.url));
  const [mission,id,from,to,refE,refP,refEpeak,refPpeak]=missions[index],start=Date.parse(from),end=Date.parse(to);
  const period=(end-start)/1000,ref=refE+refP;
  const rec=radiationExample().records[id];rec[2]=rec[16].start=start;
  const rows=[];
  const baseline=beltSampler(bytes,{peakFlux:true});
  async function evaluate(label,{step=120,propagator='two-body',phase=0,axis,station}={}){
    const record=structuredClone(rec);
    record[16].propagator=propagator;
    record[16].definition.raan=record[6]+=phase;
    const [e,p]=axis??[electronMeV,protonMeV];
    const probe=axis?beltSampler(bytes,{peakFlux:true,electronAxis:e,protonAxis:p}):baseline;
    let firstLon;
    const env={electronMeV:e,protonMeV:p,sample:(lat,lon,h,m,out)=>{
      // A fixed GEO longitude experiment holds every orbit coordinate
      // constant. One step times interval duration is exact for this case.
      if(station!=null){lat=0;lon=station;h=35786;}
      firstLon??=lon;
      return probe(lat,lon,h,m,out);
    }};
    const cfg={model:'worst',depth:2.54,depths:'2.5',geometry:'half',step};
    const arc={start,end};
    if(station!=null){arc.end=start+step*1000;cfg.life=period/31557600;}
    const q=await runRadiation(arc,record,cfg,lib,undefined,env,1);
    const {ePeak:peakE,pPeak:peakP}=q.stats;
    const a=q.curve[0],b=q.focus;
    assert.equal(a.depth,2.5);assert.equal(b.depth,2.54);
    assert.ok(peakE>0&&b.total>0&&Number.isFinite(b.total));
    const tid=b.total/1000;
    return {mission,case:label,days:period/86400,step_s:station==null?step:'',samples:q.stats.count,
      first_degEast:firstLon,eN:e.length,pN:p.length,minimum_e_MeV:e[0],maximum_p_MeV:p.at(-1),
      e_above_1_peak:peakE,published_e_peak:refEpeak,p_above_50_peak:peakP,published_p_peak:refPpeak,
      e_brems_kradSi:(b.electron+b.brems)/1000,published_e_kradSi:refE,p_kradSi:b.proton/1000,published_p_kradSi:refP,
      hemisphere_2_50_kradSi:a.total/1000,hemisphere_2_54_kradSi:tid,published_legacy_kradSi:ref,
      delta_published_2_50_pct:100*(a.total/1000/ref-1),delta_published_2_54_pct:100*(tid/ref-1)};
  }
  const base=await evaluate('Baseline');rows.push(base);
  if(id===5)for(let lon=-180;lon<180;lon++)rows.push(await evaluate('Fixed GEO',{station:lon}));
  for(const [title,options] of [
    ['60s',{step:60}],['RAAN+90deg',{phase:90}],['J2',{propagator:'j2'}],
    ['21 log energies',{axis:axes(21)}],['128 log energies',{axis:axes(128)}],
    // Add endpoints to the original grid, avoiding any change in spacing
    // or fluence evaluation at common energies.
    ['Wider band',{axis:[[.04,...electronMeV],[...protonMeV,350,400]]}]
  ])rows.push(await evaluate(title,options));
  for(const row of rows){
    row.delta_baseline_2_54_pct=100*(row.hemisphere_2_54_kradSi/base.hemisphere_2_54_kradSi-1);
    if(row.case!=='Fixed GEO')console.log(mission,row.case,row.hemisphere_2_54_kradSi,
      row.delta_baseline_2_54_pct,row.e_above_1_peak,row.p_above_50_peak);
  }
  return rows;
}
if(isMainThread){
  const all=(await Promise.all(missions.map((_,i)=>new Promise((resolve,reject)=>{
    const w=new Worker(new URL(import.meta.url),{workerData:i});
    w.on('message',resolve);w.on('error',reject);
    w.on('exit',code=>{if(code)reject(Error('Mission worker exited '+code));});
  })))).flat();
  await mkdir(output,{recursive:true});
  await writeFile(new URL('sensitivity.csv',output),[Object.keys(all[0]),...all.map(Object.values)].map(row=>row.join(',')).join('\n')+'\n');
}else parentPort.postMessage(await analyze(workerData));
