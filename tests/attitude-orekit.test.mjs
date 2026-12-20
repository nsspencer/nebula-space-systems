import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {programmedAxes} from '../public/attitude-program.mjs';
import {angle} from '../public/component-math.mjs';
const rows=JSON.parse(readFileSync(new URL('../validation/inputs/attitude-frames.json',import.meta.url)));
const obj=([x,y,z])=>({x,y,z});
test('Orekit LOF and inertial axes in TEME across LEO, GEO and HEO',t=>{
  const maxima={};
  for(const r of rows){
    const state={position:obj(r.position),velocity:obj(r.velocity)},time=Date.parse(r.utc);
    for(const [frame,ref] of Object.entries(r.refs)){
      const pose=programmedAxes({kind:'fixed',frame},time,time,state);
      maxima[frame]=Math.max(maxima[frame]??0,...ref.map((v,i)=>angle(v,pose[i])));
    }
  }
  t.diagnostic(JSON.stringify(maxima));
  assert.equal(rows.length,36);
  for(const [name,v] of Object.entries(maxima))assert.ok(v<(name==='GCRF'?1e-5:1e-9),name+' mismatch '+v);
});
