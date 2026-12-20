// Reformat a completed browser run. This script does not propagate or score.
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {suites,DIGEST,all,checkInventory} from '../public/validation-store.mjs';
import assert from 'node:assert/strict';
const path=process.argv[2];
if(!path)throw Error('Pass the full-record.json file from a full browser run.');
const {run}=JSON.parse(await readFile(path,'utf8'));
assert.equal(run.reference,DIGEST);
assert.deepEqual(run.selected,all);
assert.deepEqual(run.errors,[]);
for(const id of all)checkInventory(id,run.rows.filter(r=>r.suite===id));
const csv=value=>typeof value==='string'?'"'+value.replaceAll('"','""')+'"':value??'';
async function publish(name,rows){
  const columns=Object.keys(rows[0]);
  await writeFile(join(dirname(path),name+'.csv'),[columns.join(','),...rows.map(row=>columns.map(k=>csv(row[k])).join(','))].join('\n')+'\n');
  console.log(name,rows.length);
}
await publish('models',run.rows.map(r=>({
  group:suites[r.suite].name,metric:r.title,source:suites[r.suite].source,unit:r.unit,
  count:r.count,peak:r.peak,rms:r.rms,median:r.median,defaultLimit:r.limit,
  usedLimit:r.original.threshold,status:r.original.status,worst:r.worst[0],scope:suites[r.suite].scope,
  limits:suites[r.suite].limits,reference:run.reference
})));
const table=[];
for(const suite of ['envelopes','gnss','slr','low'])for(const day of [1,3,7]){
  const get=key=>run.rows.find(row=>row.id===suite+'.day'+day+key);
  const model=suite==='envelopes',position=get(model?'position':'');
  for(const [i,[name,,,positionM]] of position.points.entries()){
    const val=key=>get(key)?.points[i];
    const signed=k=>val(k)?.[1];
    const row={suite,day,name,positionM,limitM:position.original.threshold,
      R:signed('rtn0'),T:signed('rtn1'),N:signed('rtn2'),
      velocityMmS:val('velocity')?.[3],fixedM:val('fixed')?.[3],
      eventEpoch:val('crossing')?.[0],eventDelayMs:signed('crossing'),
      studioStepChangeM:val('refine')?.[3],orekitStepChangeM:signed('oracle')};
    assert.ok(Math.abs(Math.hypot(row.R,row.T,row.N)-positionM)<1e-6);
    table.push(row);
  }
}
await publish('horizons',table);
