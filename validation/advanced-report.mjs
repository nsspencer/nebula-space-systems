// Build the portable comparison and editable Studio files without a network connection.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {cases,compare,vehicle,reference} from './advanced-studio.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
const read = name => readFileSync(new URL(name, import.meta.url),'utf8');
const dir = new URL('../output/Advanced-validation/',import.meta.url);
mkdirSync(new URL('Scenarios/',dir),{recursive:true});
const write = (name,value) => writeFileSync(new URL(name,dir), value);
const before = JSON.parse(read('inputs/advanced-before.json'));
const convergence = JSON.parse(read('inputs/advanced-convergence.json'));
const names = {
  control:'Two-body control', 'field-2':'EGM96 · 2 × 2', 'field-4':'EGM96 · 4 × 4', 'field-8':'EGM96 · 8 × 8',
  'field-12':'EGM96 · 12 × 12', 'earth-eop':'EGM96 with Earth orientation', drag:'Drag at 410 km',
  'drag-upper':'Drag at 975 km', 'srp-leo':'Solar pressure · LEO', 'srp-geo':'Solar pressure · GEO',
  sun:'Solar gravity · GEO', moon:'Lunar gravity · GEO', 'all-leo':'Low Earth orbit', 'all-polar':'Near-polar orbit',
  'all-meo':'Medium Earth orbit','all-geo':'Geosynchronous orbit','heo-no-drag':'Elliptical · drag off',
  'all-heo':'Elliptical · extrapolated drag','heo-bounded':'Elliptical · bounded drag'
};
const compact = n=>Number(n.toPrecision(7));
const stats = [], samples = [], plots = {};
for (const run of cases.runs) {
  const {id} = run, {summary,samples:series} = compare(run);
  const v1 = before.find(b=>b.id===id);
  if (v1.count!==summary.count || v1.hours!==summary.hours) throw Error('Baseline sampling changed');
  stats.push({...summary,name:names[id],beforeM:v1.maxM,beforeFrameM:v1.maxFrameM,...convergence[id]});
  samples.push(...series.map(row=>({id,...row})));
  plots[id] = series.map(row=>['positionM','velocityMmS','radialM','alongM','normalM','frameM','fixedM']
    .filter(key=>key in row).map(key=>compact(row[key]*(key==='velocityMmS'?1:1000))));
  if (id.startsWith('all-') || id==='heo-bounded') {
    const start = Date.parse(cases.epoch), craft = vehicle(run);
    craft[1] = names[id];
    const p = createScenario({name:'Orekit comparison · '+names[id],records:[craft],start,end:start+run.hours*3600000,
      selectedId:craft[0],camera:{view:'globe',inertial:true}});
    const json = exportScenario(p,{includePrivate:true});
    if (importScenario(json).records[0][16].provider!==craft[16].provider) throw Error(id);
    write('Scenarios/'+id+'.json',json);
  }
}
function csv(rows) {
  const keys = [...new Set(rows.flatMap(row=>Object.keys(row)))];
  return [keys.join(','),...rows.map(row=>keys.map(k=>row[k]??'').join(','))].join('\r\n')+'\r\n';
}
const sensitivity = compare(cases.runs.find(run=>run.id==='all-heo'),{extrapolateDrag:false}).summary;
const metrics = {
  epoch:cases.epoch, count:samples.length, runs:stats.length, maxM:Math.max(...stats.map(s=>s.maxM)),
  maxMmS:Math.max(...stats.map(s=>s.maxMmS)), maxFrameM:Math.max(...stats.map(s=>s.maxFrameM||0)),
  maxFixedM:Math.max(...stats.map(s=>s.maxFixedM||0)), mismatchM:sensitivity.maxM,
  convergenceM:Math.max(...stats.map(s=>s.peak8vs4m??s.peak20vs8m))
};
write('Summary.csv',csv(stats));
write('Residuals.csv',csv(samples));
write('Reference.json',read('advanced-reference.json'));
write('Cases.json',read('advanced-cases.json'));
write('Validation.html',read('advanced-template.html').replace('/*DATA*/',JSON.stringify({
  metrics,stats,plots,cases,meta:reference.meta,environment:reference.environment
})));
console.log(metrics);
