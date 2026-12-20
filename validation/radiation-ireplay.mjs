import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {readIrene} from '../public/radiation-irene.mjs';
import {runRadiation} from '../public/radiation-model.mjs';
import {radiationExample} from '../examples/radiation-trades.mjs';
const refs=JSON.parse(await readFile('validation/radiation-ireplay.json','utf8'));
const p=radiationExample();
const rows=[['source','mm','native_radSi','studio_radSi','difference_percent']];
for(const t of refs){
  const s=readIrene(await readFile('.orbital-cache/radiation/'+t.file,'utf8'),'electron');
  const r=await runRadiation(p,p.records[0],{model:'import',source:s.source,electron:s.csv,depths:t.depths.join(' ')});
  for(const [i,d] of r.curve.entries()){
    const target=t.doses[i].total;
    rows.push([t.file,d.depth,target,d.total,100*(d.total/target-1)]);
  }
}
await mkdir('output/Radiation',{recursive:true});
await writeFile('output/Radiation/AE9-replay.csv',rows.map(r=>r.join(',')).join('\n')+'\n');
console.log('Max absolute differential fluence replay dose %',Math.max(...rows.slice(1).map(r=>Math.abs(r[4]))));
