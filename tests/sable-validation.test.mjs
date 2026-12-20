// Independent reference checkpoints are built by validation/sable-compare.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {importScenario} from '../public/scenarios.mjs';
import {capture} from '../validation/sable-studio.mjs';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const reference=JSON.parse(read('validation/sable-checkpoints.json'));
function near(actual,expected,limit,label){
  assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=limit,
    label+' measured '+actual+' vs independent '+expected+' ± '+limit);
}

for(const design of ['study','selected']){
  test('Sable '+design+' · Orekit geometry, both Doppler models, budget, intervals and coverage',()=>{
    const actual=capture(importScenario(read('output/Sable/Sable-'+design+'.json')));
    const expected=reference[design];
    for(const [name,ref] of Object.entries(expected.links)){
      const path=actual.links[name];
      for(const {t,...fields} of ref.samples){
        for(const [key,value] of Object.entries(fields)){
          near(path.samples[t][key],value,reference.limits[key],name+' '+t+'s '+key);
        }
      }
      for(const key of ['visible','qualified','timeline']){
        const truth=ref[key==='timeline'?'qualified':key];
        assert.equal(path[key].length,1);
        for(const i of [0,1])near(path[key][0][i],truth[i],.00101,name+' '+key);
      }
    }
    for(const kind of ['margin','duration']){
      for(const [i,...point] of expected[kind]){
        const limit=kind==='duration'?.00105:point[3]>=-12?1e-5:1e-4;
        point.forEach((v,col)=>near(actual[kind][i][col],v,col===3?limit:1e-9,kind+' cell '+i));
      }
    }
  });
}
