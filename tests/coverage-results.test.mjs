import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageGrid } from '../public/definitions.mjs';
import { evaluateFigures, figureRows, locationMetrics, METRICS } from '../public/figures.mjs';
import { globalGridIndex, regionBounds } from '../public/region-map.mjs';

test('global map lookup preserves original half-degree cells across the seam, poles and 16-bit boundary', () => {
  const cells=coverageGrid({spacing:.5});
  const index=globalGridIndex(cells);
  assert.equal(cells.length,259200);
  for(const id of [0,1,719,720,65534,65535,65536,187654,cells.length-1]) {
    const cell=cells[id];
    assert.equal(index.at(cell.longitude,cell.latitude),cell);
    assert.equal(index.at(cell.longitude-360,cell.latitude),cell);
    assert.equal(index.at(cell.longitude+360,cell.latitude),cell);
  }
  assert.equal(index.at(180,-90),cells[0]);
  assert.equal(index.at(179.999,90),cells.at(-1));
  assert.equal(index.at(0,90.001),undefined);
  assert.deepEqual(regionBounds({cells}),{longitude:0,latitude:0,width:360,height:180});
  assert.equal(globalGridIndex(cells.slice(1)),null);
  cells.reverse();
  assert.equal(globalGridIndex(cells),null);
  assert.equal(globalGridIndex(coverageGrid({spacing:7})),null);
});

test('figures evaluate only requested scalar columns even when used by an expression or export', () => {
  const create=(areaKm2,passCount)=>({
    coveragePct:passCount*10,areaKm2,passCount,contactMs:passCount*1000,
    get intervals(){throw Error('Contact list decoded');},
    get revisitsMs(){throw Error('Gap list decoded');},
    get stages(){throw Error('Stages decoded');}
  });
  const result={start:0,end:100000,cells:[create(1,1),create(3,3)],targets:[create(0,8)]};
  const figures=[{metric:'coveragePct'},{metric:'custom',expression:'contactS + passes * 2 + 1e-3'},
    {metric:'passes',statistic:'max'},{metric:'meanPassS',statistic:'min'}];
  const rows=evaluateFigures(result,figures);
  const lookups=evaluateFigures(result,figures,{lookupOnly:true});
  assert.deepEqual(rows.map(r=>r.value),[25,7.501,3,1]);
  assert.equal(rows[0].bySite.get(result.targets[0]),80);
  assert.equal(lookups[0].bySite.get(result.targets[0]),80);
  assert.deepEqual(figureRows(result,figures,result.cells,lookups),figureRows(result,figures,result.cells,rows));
  assert.deepEqual(figureRows(result,figures,result.cells,rows).map(r=>r.slice(-2)).slice(1),[[1,1],[3,1]]);
});

test('single-field and complete location reports retain identical pass statistics', () => {
  const site={coveragePct:50,contactMs:10000,longestGapMs:7000,meanRevisitMs:4000,firstAccess:1000,
    maxSimultaneous:1,intervals:[{start:1000,end:5000},{start:9000,end:15000}],revisitsMs:[4000],
    stages:{geometric:12000,attitude:11000,daylight:10000}};
  const result={cells:[site],targets:[],start:0,end:20000};
  const metrics=locationMetrics(site,result);
  assert.equal(metrics.shortestPassS,4);assert.equal(metrics.longestPassS,6);
  assert.equal(metrics.p95RevisitS,4);assert.equal(metrics.firstAccessS,1);
  for(const metric of Object.keys(METRICS).filter(key=>key!=='custom')){
    const [direct,derived]=evaluateFigures(result,[{metric},{metric:'custom',expression:metric}]);
    assert.equal(direct.value,metrics[metric]);
    assert.equal(derived.value,direct.value);
  }
});
