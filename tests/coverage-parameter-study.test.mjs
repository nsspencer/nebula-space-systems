import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {buildGraph} from '../public/lab-engine.mjs';
import {coverageRecipe, solveLabTrade, labTradeProject, archivedStudy} from '../public/lab-trade.mjs';
import {atlanticExample} from '../public/studio-script.mjs';
import {solveTrade, metricValue} from '../public/trades.mjs';
import {coverageDefinition,coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';

const node='coverage:station';
for(const method of ['grid','latin','monte-carlo']){
  test('coverage and shared parameter studies use the same '+method+' cases, constraints and figures',async()=>{
    const p=await atlanticExample();
    const i=p.coverageDefinitions.findIndex(d=>d.id==='station');
    const source=p.coverageDefinitions[i];
    if(method!=='grid'){
      p.coverageDefinitions[i]=coverageDefinition({...source,window:{start:p.start,end:p.start+7200000},sweep:{...source.sweep,method,seed:918,samples:5,
        dimensions:[{parameter:'mask',min:1,max:20},{parameter:'fleetSize',min:1,max:3},{parameter:'altitudeKm',min:450,max:800}],
        constraints:[{metric:'spacecraft',relation:'lte',threshold:2}]}});
    }
    const expected=solveTrade(p,p.coverageDefinitions[i],satellite);
    const recipe=coverageRecipe(buildGraph(p),node);
    const result=solveLabTrade(p,recipe,satellite,astronomy);
    assert.deepEqual(result.rows.map(r=>[r.index,r.front,r.feasible]),expected.rows.map(r=>[r.index,r.front,r.feasible]));
    for(const [j,r] of result.rows.entries()){
      const ref=expected.rows[j];
      for(const [k,d] of recipe.dimensions.entries())assert.equal(r.parameters['p'+k],ref.parameters[d.key]);
      for(const [k,m] of recipe.metrics.entries())assert.equal(r['m'+k],metricValue(ref,m.stat));
    }
    const restored=archivedStudy(p,JSON.parse(JSON.stringify({version:1,recipe,result})));
    assert.deepEqual(restored.rows.map(r=>r.m0),result.rows.map(r=>r.m0));
    const row=result.rows[0];
    const promoted=labTradeProject(p,recipe,row.index,satellite);
    assert.equal(computeCoverage(coverageInputs(promoted,'station'),satellite).meanCoveragePct,row.m0);
    assert.equal(promoted.records.length,p.records.length);
    assert.equal(p.coverageDefinitions[i].assetIds,null);
  });
}
test('one study combines a coverage objective, a Workbench output and a station requirement',async()=>{
  const p=await atlanticExample(),g=buildGraph(p);
  const recipe=coverageRecipe(g,node);
  recipe.dimensions=[{node:'point:atlantic',key:'mask',values:[10,20]}];
  recipe.metrics.push({node:'panel-charge',stat:'min',relation:'gte',threshold:15});
  const result=solveLabTrade(p,recipe,satellite,astronomy);
  assert.ok(result.rows.every(r=>Number.isFinite(r.m3)&&!r.partial));
  assert.equal(result.rows[0].m3,result.rows[1].m3);
  assert.notEqual(result.rows[0].m0,result.rows[1].m0);
  assert.throws(()=>solveLabTrade(p,{...recipe,dimensions:[{node,key:'fleetSize',values:[1.5]}]},satellite,astronomy),/distinct, valid levels/);
});
