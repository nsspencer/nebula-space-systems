// Run the actual Studio orbit builder and trajectory, including default solver settings.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as satellite from 'satellite.js';
import { createVehicle } from '../public/vehicles.mjs';
import { satelliteRecord, stateAt } from '../public/astro.mjs';
import { temeToEarthFixed } from '../public/forces.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
export const cases = JSON.parse(read('advanced-cases.json'));
export const reference = JSON.parse(read('advanced-reference.json'));
for (const path of ['advanced-cases.json', 'inputs/egm96-12.txt']) {
  const hash = createHash('sha256').update(read(path).replaceAll('\r\n', '\n')).digest('hex');
  if (hash !== reference.meta.sha256[path.split('/').at(-1)]) throw Error('Stale Orekit reference for ' + path);
}
const utc = Date.parse(cases.epoch);
const vector = ({position:p, velocity:v}) => [p.x,p.y,p.z,v.x,v.y,v.z].map(x => x*1000);
const state = a => ({position:{x:a[1]/1000, y:a[2]/1000, z:a[3]/1000},
  velocity:{x:a[4]/1000,y:a[5]/1000,z:a[6]/1000}});
const diff = (a,b,i=0) => a.slice(i,i+3).map((v,j)=>v-b[i+j]);
const norm = a => Math.hypot(...a);
const unit = a => a.map(x=>x/norm(a));
const cross = ([x,y,z],[a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a];
const dot = (a,b) => a.reduce((s,x,i)=>s+x*b[i],0);
const max = a => Math.max(...a);

export function vehicle(run, settings = {}) {
  const {id,orbit,hours,forces:on,gravity} = run;
  const forces = { ...cases.spacecraft, gravity, ...settings };
  for (const name of ['sun','moon','drag','srp']) forces[name] = on.includes(name);
  if (forces.drag) forces.weather = reference.environment.weather;
  if (on.includes('eop')) forces.eop = reference.environment.eop;
  if (run.extrapolateDrag !== undefined && settings.extrapolateDrag === undefined) forces.extrapolateDrag = run.extrapolateDrag;
  return createVehicle({ kind:'ideal', id:'3000000151', name:id, epoch:utc,
    propagator:'advanced', definition:cases.orbits[orbit], forces }, satellite);
}

export function compare(run, settings = {}) {
  const {id,orbit,hours} = run;
  const record = vehicle(run,settings), forces = record[16].forces;
  const sat = satelliteRecord(record,satellite);
  const samples = reference.runs[id].map((ref,index) => {
    const [t,...pv] = ref;
    if (t !== index * cases.sampleSeconds || ref.length !== (forces.eop ? 13 : 7)) throw Error(id+' reference layout');
    const time = utc+t*1000, actual = stateAt(sat,time,satellite);
    const data = vector(actual), dr = diff(data,pv), dv = diff(data,pv,3);
    const r = unit(pv.slice(0,3)), n = unit(cross(r,pv.slice(3,6))), along = cross(n,r);
    const row = {t,positionM:norm(dr),velocityMmS:norm(dv)*1000,radialM:dot(dr,r),alongM:dot(dr,along),normalM:dot(dr,n)};
    if (forces.eop) {
      // Separate the frame convention from the trajectory error by also
      // rotating the unmodified reference vector with Studio's transform.
      const fixed = s => vector(temeToEarthFixed(s,time,forces,satellite));
      const pure = fixed(state(ref)), target = pv.slice(6);
      row.frameM = norm(diff(pure,target));
      row.frameMmS = norm(diff(pure,target,3))*1000;
      row.fixedM = norm(diff(fixed(actual),target));
    }
    if (!Object.values(row).every(Number.isFinite)) throw Error('Invalid state in '+id);
    return row;
  });
  if (samples.at(-1).t !== hours*3600) throw Error('Incomplete reference for '+id);
  const summary = {id, orbit, hours, count:samples.length, maxM:max(samples.map(s=>s.positionM)),
    rmsM:Math.sqrt(samples.reduce((sum,s)=>sum+s.positionM**2,0)/samples.length),
    maxMmS:max(samples.map(s=>s.velocityMmS)), finalM:samples.at(-1).positionM};
  if (forces.eop) Object.assign(summary,{maxFrameM:max(samples.map(s=>s.frameM)),
    maxFrameMmS:max(samples.map(s=>s.frameMmS)), maxFixedM:max(samples.map(s=>s.fixedM))});
  return {summary,samples};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = cases.runs.map(run=>compare(run, process.argv.includes('--fine') ? {rtol:1e-12,maxStepSeconds:30} : {}).summary);
  console.table(result.map(({id,maxM,rmsM,maxMmS,maxFrameM})=>({id,
    maxM:+maxM.toPrecision(5), rmsM:+rmsM.toPrecision(5), maxMmS:+maxMmS.toPrecision(5), frameM:maxFrameM?.toFixed(4)})));
  if (process.argv[2]?.endsWith('.json')) writeFileSync(process.argv[2],JSON.stringify(result,null,2)+'\n');
}
