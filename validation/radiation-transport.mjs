// Re-evaluate the browser transport against direct SpacePy/IRBEM fixtures.
// This script runs standalone. It needs no Python installation.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {doseAt,prepareDose} from '../public/radiation-transport.mjs';

const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'));
export const fixture=read('radiation-transport.json');
const parts=['electron','brems','proton','solar'];
export function comparisons(){
  const rows=[];
  for(const {name,spectra,reference} of fixture.cases){
    for(const [geometry,ref] of Object.entries(reference)){
      for(const [i,mm] of fixture.depths.entries()){
        const estimated=doseAt(spectra,mm,geometry),target=ref[i];
        const row={name,geometry,mm,reference_radSi:target.total,studio_radSi:estimated.total,
          error_percent:100*(estimated.total/target.total-1)};
        for(const k of parts){
          row[k+'_reference']=target[k];row[k+'_studio']=estimated[k];
        }
        rows.push(row);
      }
    }
  }
  return rows;
}
function describe(label,rows){
  const abs=rows.map(r=>Math.abs(r.error_percent)).sort((a,b)=>a-b);
  const q=p=>abs[Math.ceil(p*abs.length)-1].toFixed(4);
  console.log(label,abs.length,'median',q(.5),'p95',q(.95),'max',q(1));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const rows=comparisons();
  writeFileSync(new URL('radiation-transport.csv',import.meta.url),
    [Object.keys(rows[0]).join(','),...rows.map(r=>Object.values(r).join(','))].join('\n')+'\n');
  console.log('Absolute percent differences in total dose');
  describe('All',rows);
  for(const g of ['semi','slab','sphere'])describe(g,rows.filter(r=>r.geometry===g));
  for(const s of fixture.cases)describe(s.name,rows.filter(r=>r.name===s.name));
  // Time one fixed depth and two 64-bin source spectra with warm kernels.
  const {electron:e,proton:p}=fixture.cases.at(-1).spectra;
  const fold=prepareDose({electron:e.energy,proton:p.energy},2.54);
  const incident=[Float64Array.from(e.fluence),Float64Array.from(p.fluence)];
  let sum=0;
  for(let i=0;i<500;i++)sum+=fold(...incident).total;
  const times=[];
  for(let pass=0;pass<5;pass++){
    const t=performance.now();
    for(let i=0;i<10000;i++)sum+=fold(...incident).total;
    times.push(performance.now()-t);
  }
  if(!Number.isFinite(sum)||!(sum>0))throw Error('Failed to calculate absorbed dose.');
  console.log('Median milliseconds per 10,000 rate evaluations',times.sort((a,b)=>a-b)[2].toFixed(2));
}
