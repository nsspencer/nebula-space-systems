import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverageCellGrid, coverageGrid, coverageGridCount, tradeMetrics } from '../public/definitions.mjs';

test('a fine regional scan wraps the antimeridian and preserves cell area',()=>{
  const polygon=[[179.9,0],[-179.9,0],[-179.9,.1],[179.9,.1]];
  const cells=coverageGrid({spacing:.05,polygon});
  const coarse=coverageGrid({spacing:.1,polygon});
  assert.equal(cells.length,8);
  assert.equal(coarse.length,2);
  assert.equal(cells.filter(c=>c.longitude>0).length,4);
  assert.ok(cells.every(c=>Math.abs(c.longitude)>179.9 && c.latitude>0 && c.latitude<.1));
  assert.deepEqual(cells,coverageGrid({spacing:.05,polygon:polygon.slice().reverse()}));
  const area=rows=>rows.reduce((sum,c)=>sum+c.areaKm2,0);
  assert.ok(Math.abs(area(cells)-area(coarse))<1e-8);
  assert.throws(()=>coverageGrid({spacing:.01,polygon}),/spacing/);
  assert.equal(coverageGridCount({spacing:.05}),25920000);
  assert.equal(coverageGridCount({spacing:.05,polygon}),cells.length);
});

test('lazy coverage tiles preserve global area, wrapping, row order and partial last columns',()=>{
  const full=coverageCellGrid({spacing:.25});
  assert.equal(full.length,1036800);
  assert.equal(full[0].west,-180);
  assert.equal(full.at(-1).north,90);
  assert.equal(full.at(-1).east,180);
  assert.equal(full.at(full.length),undefined);
  assert.ok(Math.abs(full.areaKm2-4*Math.PI*6371**2)<1e-3);
  for(const grid of [{spacing:7},{spacing:.07,polygon:[[179,0],[-178,0],[-179,.6],[179,.6]]}]){
    const view=coverageCellGrid(grid),cells=coverageGrid(grid);
    assert.deepEqual(view.slice(-2),cells.slice(-2));
    assert.deepEqual(view.slice(1,5),cells.slice(1,5));
    assert.equal(view.areaKm2,cells.reduce((sum,c)=>sum+c.areaKm2,0));
    assert.deepEqual(view.map((p,i)=>view.areaAt(i)),cells.map(c=>c.areaKm2));
  }
});

test('the trade selector identifies the actual requirement, including its unit',()=>{
  const stats=tradeMetrics([{name:'Gap',id:'gap',threshold:30,relation:'lte',unit:'s'},
    {name:'Contact count',id:'contact',threshold:1,relation:'gte',unit:''}]);
  assert.equal(stats['satisfied:gap'],'Gap · meeting ≤ 30 s · %');
  assert.equal(stats['satisfied:contact'],'Contact count · meeting ≥ 1 · %');
});
