import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {rankTrade,shellRecords} from '../public/trades.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {solveLabTrade,labTradePlan,labTradeProject,archivedStudy} from '../public/lab-trade.mjs';
const start=Date.UTC(2026,2,20),end=start+60000;
test('Pareto depth with ties equals repeated exhaustive removal of all nondominated cases',()=>{
  const rows=Array.from({length:257},(_,index)=>({index,a:index%17,b:(index*13)%11,partial:index%23===0}));
  for(const n of [1,2]){
    const objectives=[{metric:'a',direction:'max'},{metric:'b',direction:'min'}].slice(0,n);
    const ranked=rankTrade({sweep:{objectives,constraints:[{metric:'b',relation:'lte',threshold:9}]}},rows);
    let rest=rows.filter(r=>!r.partial&&r.b<=9);
    assert.equal(ranked.filter(r=>r.feasible).length,rest.length);
    for(let depth=1;rest.length;depth++){
      const front=rest.filter(r=>!rest.some(q=>n===1?q.a>r.a:(q.a>=r.a&&q.b<=r.b&&(q.a>r.a||q.b<r.b))));
      const expected=front.map(r=>r.index).sort((a,b)=>a-b);
      assert.deepEqual(ranked.filter(r=>r.front===depth).map(r=>r.index).sort((a,b)=>a-b),expected);
      rest=rest.filter(r=>!front.includes(r));
    }
  }
});
test('large parameter study accepts 8193 draws, promotes the winner and replays full precision',()=>{
  const project=createScenario({start,end,lab:{nodes:[makeNode('x','constant',{params:{value:2}})]}});
  const recipe={large:true,method:'latin',samples:8193,stepSeconds:60,dimensions:[{node:'x',key:'value',min:0,max:6}],
    metrics:[{node:'x',stat:'mean',direction:'max'}]};
  const graph=buildGraph(project);
  assert.equal(labTradePlan(graph,{...recipe,large:false}).cases.length,8193);
  const result=solveLabTrade(project,recipe,lib);
  assert.equal(result.rows.length,8193);
  assert.ok(result.rows[0].m0>5.999);
  const chosen=labTradeProject(project,recipe,result.rows[0].index,lib);
  assert.equal(chosen.lab.nodes[0].params.value,result.rows[0].parameters.p0);
  assert.ok(Math.abs(chosen.lab.nodes[0].params.value-result.rows[0].m0)<1e-14);
  const replay=archivedStudy(project,{recipe,result,version:1});
  assert.equal(replay.rows.at(-1).m0,result.rows.at(-1).m0);
});
test('the general shell generator supports 256 independent members with unique object identities',()=>{
  const shell={planes:2,perPlane:128,altitudeKm:550,inclination:60,phase:2,propagator:'two-body'};
  const records=shellRecords(shell,start,lib,new Set(),256);
  assert.equal(new Set(records.map(r=>r[0])).size,256);
  assert.throws(()=>shellRecords({...shell,perPlane:129},start,lib,new Set(),256),/256/);
});
