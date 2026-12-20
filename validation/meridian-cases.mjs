// Generate a reproducible comparison from the same modules as the browser.
// Only test fixtures are written to the cache. No validation dependency is
// imported into the application.
import {mkdir,writeFile} from 'node:fs/promises';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {caseSummary,runPnt} from '../public/pnt-model.mjs';
import {preciseEarthFixed,dateAxes} from '../public/forces.mjs';
import {geometricSun} from '../public/astro.mjs';
const cache='.orbital-cache/pnt/validation',output='output/PNT';
for(const dir of [cache,output])await mkdir(dir,{recursive:true});
const p=pntExample(true),bank=p.workspace.pnt;
const rows=[],reference=[],data={start:p.start,cases:[],reference};
const xyz=({x,y,z})=>[x,y,z];
function common(e,t){
  const ms=p.start+1000*t,frame=v=>xyz(preciseEarthFixed({position:v},ms).position);
  return {t,rx:e.truth,clock:e.clock,sun:frame(geometricSun(ms)).map(x=>1000*x),
    eci:dateAxes(ms).map(([x,y,z])=>frame({x,y,z}))};
}
for(const c of bank.studies){
  const input={...bank,active:c.id,studies:[c]};
  const {result:r,inspect}=runPnt(p,input,lib);
  const a=caseSummary(r),samples=[];
  for(let i=0;i<r.rows.length;i++){
    const epoch=inspect(i),n=epoch.nav;
    if(!data.cases.length)reference.push(common(epoch,r.rows[i].t));
    const observed=n.observations.map(o=>[o.id,o.hardware?.antennaIndex??0,o.hardware?.cn0DbHz,
      o.pseudorangeM,o.measuredRateMps,o.codeSigmaM,o.rateSigmaMps,...o.position,...o.velocity]);
    samples.push({observed,fix:n.available,pdop:n.pdop,p:n.position,v:n.velocity,bias:n.biasS,rate:n.fractional});
  }
  const again=structuredClone(input);
  again.studies[0].stepS=2;
  const fine=caseSummary(runPnt(p,again,lib).result);
  const {gaps,...stats}=a;
  rows.push({...stats,fineAvailability:fine.availability,fineGap:fine.longest});
  data.cases.push({c,samples});
  console.log(a.id,a.fixes,'/',a.epochs,'gap',a.longest,'s',a.position?.toFixed(3),'m',
    (fine.availability-a.availability).toFixed(3),'pp at 2 s');
}
await writeFile(cache+'/cases.json',JSON.stringify(data));
await writeFile(output+'/meridian-cases.json',JSON.stringify({epoch:new Date(p.start).toISOString(),stepS:10,fineStepS:2,rows,settings:bank},null,2));
const header='ID,Study,Epochs,Fixes,Fix availability (%),Longest gap (s),Mean above mask,Mean tracked,3D p95 (m),3D velocity p95 (m/s),PDOP p95,GNSS time absolute p95 (ns),Duration (s),Mean tracked C/N0 (dB-Hz),2s availability (%),2s longest gap (s)';
await writeFile(output+'/meridian-cases.csv',[header,...rows.map(r=>Object.values(r).join(','))].join('\n')+'\n');
