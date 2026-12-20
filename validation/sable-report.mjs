// Build the Sable report for a local file URL. The page has no network dependencies.
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const out='../output/Sable-validation/';
const data=JSON.parse(read(out+'results.json'));
const previous='sable-before.json';
if(existsSync(new URL(previous,import.meta.url))){
  const before=JSON.parse(read(previous));
  const fields=['Slant range','Light time','Elevation','Array off-axis angle','Doppler','Margin grid'];
  const combined=(report,label)=>['study','selected'].map(key=>report.cases[key].metrics.find(m=>m.label===label));
  data.corrections=fields.map(label=>{
    const old=combined(before,label),current=combined(data,label);
    if(old.some((m,i)=>m.unit!==current[i].unit||m.count!==current[i].count||m.limit!==current[i].limit))
      throw Error('Incompatible prior comparison for '+label);
    return {label,unit:current[0].unit,limit:current[0].limit,
      prior:Math.max(...old.map(m=>m.max)),now:Math.max(...current.map(m=>m.max))};
  });
}
const {patterns,packages}=JSON.parse(read('sable-patterns.json'));
for(const [key,run] of Object.entries(data.cases)){
  const index=packages['Sable-'+key];
  run.cuts=[
    ...patterns[index['Survey array']].cuts.filter((_,i)=>i!==1),
    patterns[index['Ochre helix']].cuts[0]
  ].map(cut=>cut.slice(0,361));
  if(run.cuts.length!==3||!Object.keys(run.links).length||!run.metrics.length)
    throw Error('Missing comparison data for '+key);
  for(const m of Object.values(run.maps))if(m.n!==m.width**2||[m.reference,m.actual].some(x=>x.length!==m.n))
    throw Error('Grid shape mismatch for '+key);
}
const html=read('sable-template.html').replace('/*SABLE_DATA*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'));
writeFileSync(new URL(out+'index.html',import.meta.url),html);
console.log('Offline report saved to output/Sable-validation/index.html');
