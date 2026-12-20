// Paired, month-stratified subset of the nominal orbits in radiation-mission.mjs.
// This isolates sensitivity to magnetic field settings with practical native run times.
// Run from the project root, followed by python validation/radiation-field.py.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import * as library from 'satellite.js';
import {radiationExample} from '../examples/radiation-trades.mjs';
import {radiationTrack} from '../public/radiation-orbit.mjs';

const cases=[
  [2,'SMAP','2015-02-01','2015-07-01'],
  [3,'Jason-3','2017-01-01','2019-01-01'],
  [4,'GPS','2018-01-01','2020-01-01'],
  [5,'TDRS-M','2016-01-01','2018-01-01']
];
const example=radiationExample(),day=86400000,step=120;
const output=[];
for(const [index,mission,from,until] of cases){
  const start=Date.parse(from),end=Date.parse(until);
  const vehicle=structuredClone(example.records[index]);
  vehicle[2]=vehicle[16].start=start;
  const track=[];
  for(let t=start;t<end;){
    const date=new Date(t),year=date.getUTCFullYear(),month=date.getUTCMonth();
    const next=Date.UTC(year,month+1,1),days=(next-t)/day;
    assert.equal(t,Date.UTC(year,month,1));
    assert(next<=end);
    for await(const p of radiationTrack(vehicle,t,t+day,step,library,'js')){
      track.push([year,month+1,(p.time-t)/1000,p.latitude,p.longitude,p.altitude,p.dt*days]);
    }
    t=next;
  }
  assert.equal(track.reduce((s,v)=>s+v[6],0),(end-start)/1000);
  output.push({mission,from,until,step,track});
  console.log(mission,track.length,'samples representing',(end-start)/day,'days');
}
const dir=new URL('../.orbital-cache/radiation/',import.meta.url);
await mkdir(dir,{recursive:true});
await writeFile(new URL('field-tracks.json',dir),JSON.stringify(output));
