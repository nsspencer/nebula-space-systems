// Build the evidence tables from current Studio code and the frozen reference.
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {parse} from 'csv-parse/sync';
import {check,compare,reference as ref,studio} from './compare.mjs';
import {csvTable} from '../public/figures.mjs';

const actual=studio(), m=compare(actual);
check(m);
const out=new URL('../output/Validated-studies/',import.meta.url);
mkdirSync(out,{recursive:true});
const write=(file,body)=>writeFileSync(new URL(file,out),body);
const csv=(file,table)=>write(file+'.csv',csvTable(table));
const iso=ms=>new Date(Math.round(ms)).toISOString();
const fixed=(value,digits)=>Number(value).toFixed(digits);
const roundTime=ms=>iso(ms).slice(11,23);
const phase={sunlit:'Full sunlight',penumbra:'Partial shadow',eclipse:'Full shadow'};
const ordered=obj=>Object.entries(obj).flatMap(([key,rows])=>rows.map(([t])=>({name:phase[key],t}))).sort((x,y)=>x.t-y.t).slice(1);
const old=parse(readFileSync(new URL('inputs/Lighting.csv',import.meta.url))).slice(1)
  .map(row=>Date.parse(row[1])).sort((a,b)=>a-b).slice(1);
const current=ordered(actual.blue.lighting),reference=ordered(ref.blue.lighting);
const times=reference.map(({name,t},i)=>[name,iso(t),iso(old[i]),iso(current[i].t),old[i]-t,current[i].t-t]);
csv('Eclipse-transitions',[['Entering','Orekit UTC (rounded to ms)','Original UTC','Corrected UTC','Original minus Orekit ms','Corrected minus Orekit ms'],...times]);
write('Metrics.json',JSON.stringify(m,null,2)+'\n');
const access=[['Station','Pass','Studio start UTC','Studio stop UTC','Orekit start UTC (rounded to ms)','Orekit stop UTC (rounded to ms)','Start error ms','Stop error ms']];
for(const [name,key,field] of [['Dulles','blue','access'],['Hampton','coastal','approach'],['Cape May','atlantic','access']]){
  actual[key][field].forEach(([a,b],i)=>{
    const [x,y]=ref[key][field][i];
    access.push([name,i+1,iso(a),iso(b),iso(x),iso(y),a-x,b-y]);
  });
}
csv('Access-boundaries',access);
const grid=actual.atlantic.refinedGrid.map((c,i)=>{
  const s=actual.atlantic.grid[i],r=ref.atlantic.refinedGrid[i];
  return [c.lat,c.lon,s.access.length,c.access.length,r.access.length,s.coveragePct,c.coveragePct,r.coveragePct,
    s.longestGapS,c.longestGapS,r.longestGapS,1000*(c.longestGapS-r.longestGapS)];
});
csv('Atlantic-grid',[['Latitude deg','Longitude deg','Sampled contacts','Refined contacts','Orekit contacts','Sampled %','Refined %','Orekit %',
  'Sampled longest gap s','Refined longest gap s','Orekit longest gap s','Refined gap error ms'],...grid]);
const trades=actual.coast.cases.map((v,i)=>{
  const t=ref.coast.cases[i].durationS;
  return [v.case,v.altitudeKm,v.maskDeg,v.count,v.durationS,t,1000*(v.durationS-t)];
});
csv('Bergen-comparison',[['Case','Altitude km','Elevation deg','Contacts','Studio s','Orekit s','Error ms'],...trades]);
csv('Geometry-comparison',[['UTC','Studio km','Orekit km','Range error m','Studio km/s','Orekit km/s','Rate error m/s','Studio elevation deg','Orekit elevation deg','Elevation error deg'],
  ...actual.blue.geometry.map(([t,d,v,h],i)=>{
    const [,r,w,e]=ref.blue.geometry[i];
    return [iso(t),d,r,(d-r)*1000,v,w,(v-w)*1000,h,e,h-e];
  })]);
csv('Hampton-comparison',[['UTC','Studio closing km/s','Orekit closing km/s','Difference m/s'],...actual.coastal.samples.map(([t,v],i)=>{
  const [,w]=ref.coastal.samples[i];return [iso(t),v,w,(v-w)*1000];
})]);
const table=(header,rows)=>'<div class="scroll"><table><thead><tr>'+header.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+
  rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
function bars(col,unit,scale,limit,ink){
  return '<svg viewBox="0 0 660 130" role="img" aria-label="Absolute timing differences for 60 transitions">'+
    [0,.5,1].map(n=>'<path d="M50 '+(102-88*n)+'h600" stroke="#294255"/><text x="43" y="'+(106-88*n)+'" text-anchor="end">'+n*limit+' '+unit+'</text>').join('')+
    times.map((r,i)=>{
      const error=Math.abs(r[col])*scale,h=error*88/limit;
      return '<rect x="'+(51+i*10)+'" y="'+(102-h)+'" width="8" height="'+h+'" fill="'+ink+'"><title>'+r[0]+' · '+r[1]+' · '+fixed(error,4)+' '+unit+'</title></rect>';
    }).join('')+'<text x="50" y="122">First transition</text><text x="650" y="122" text-anchor="end">Last transition</text></svg>';
}
const {blue,coastal,atlantic,coast,lighting}=m;
let html=readFileSync(new URL('report-template.html',import.meta.url),'utf8');
const content={
  BEFORE:bars(4,'s',.001,16,'#f2b477'),AFTER:bars(5,'ms',1,2.5,'#79ded4'),
  MAXORIG:fixed(lighting.priorMaxMs/1000,3),MAXNEW:fixed(lighting.maxMs,3),
  TOTALS:table(['Condition','Original (s)','Corrected (s)','Orekit (s)','Difference (ms)'],
    ['eclipse','penumbra','sunlit'].map(k=>{const v=lighting[k];return [phase[k],fixed(v.priorSeconds,3),fixed(v.seconds,3),fixed(v.referenceSeconds,6),fixed((v.seconds-v.referenceSeconds)*1000,3)];})),
  EVENTS:table(['Entering','Reference UTC¹','Original UTC','Corrected UTC','Before (s)','After (ms)'],times.map(r=>[r[0],...r.slice(1,4).map(t=>t.slice(11,23)),fixed(r[4]/1000,5),fixed(r[5],4)])),
  STATIONS:table(['Station','Windows','Studio (s)','Orekit (s)','Worst edge (ms)'],[blue,coastal,atlantic].map((v,i)=>[['Dulles','Hampton','Cape May'][i],v.contacts,fixed(v.seconds,3),fixed(v.referenceSeconds,6),fixed(v.maxBoundaryMs,3)])),
  TRADES:table(['Case','Altitude (km)','Mask (°)','Contacts','Studio (s)','Orekit (s)','Difference (ms)'],trades.map(r=>[...r.slice(0,4),fixed(r[4],3),fixed(r[5],6),fixed(r[6],3)])),
  REGION:table(['Latitude','Longitude','Sampled (%)','Refined (%)','Orekit (%)','Gap error (ms)'],grid.map(r=>[r[0]+'° N',-r[1]+'° W',...r.slice(5,8).map(x=>fixed(x,6)),fixed(r[11],3)])),
  POSITION:fixed(1e3*Math.max(...[blue,coastal,atlantic,coast].map(o=>o.maxPositionM)),4),
  RANGE:fixed(1e3*blue.maxRangeM,2),RATE:fixed(1e3*blue.maxRateMS,3),SPEED:fixed(1e3*coastal.maxClosingSpeedMS,3),
  MID:fixed(atlantic.midpointPct,6),REFINED:fixed(atlantic.refinedPct,8),OREKIT:fixed(atlantic.referenceRefinedPct,8),
  TRADEMAX:fixed(coast.maxDurationErrorMs,3),GAP:fixed(atlantic.worst.gapErrorS/60,3)
};
for(const [k,value] of Object.entries(content))html=html.replaceAll('{{'+k+'}}',value);
if(html.includes('{{'))throw Error('Missing report variable');
write('Validation.html',html);
