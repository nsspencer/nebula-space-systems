// Re-run the four exported projects through the application's analysis code.
// No archived answers or reference values enter the calculations here.
// Usage: node validation/studio-results.mjs [output.json]
import {readFileSync, writeFileSync} from 'node:fs';
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {stateAt, satelliteRecord} from '../public/astro.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';

const read = name => readFileSync(new URL('inputs/' + name + '.json', import.meta.url), 'utf8');
const spans = rows => rows.map(({start,end}) => [start,end]);
const samples = ({times,series}) => times.map((t,i) => [t,...series.map(s => s.values[i])]);

function study(file, calculate) {
  const p = importScenario(read(file));
  const {start,end,records:[record],targets:[target]} = p;
  const orbit = satelliteRecord(record,satellite);
  const pv = [];
  for (let t=start; t<=end; t+=900000) {
    const {position:r,velocity:v} = stateAt(orbit,t,satellite);
    pv.push([t,r.x,r.y,r.z,v.x,v.y,v.z]);
  }
  const engine = newEngine(satellite,astronomy);
  function report(name) {
    const definition = p.lab.reports.find(r => r.name===name);
    if (!definition) throw new Error('Missing report ' + name);
    return engine.run(p,{id:definition.id});
  }
  return {record,start,end,target,pv,...calculate(p,report)};
}

const blue = study('Blue-Ridge',(p,report) => {
  const geometry = report('Station geometry');
  const light = report('Kestrel lighting');
  const lighting = Object.fromEntries(light.series.map(s => [
    p.lab.nodes.find(n => n.id===s.id).op,spans(s.intervals)
  ]));
  return {access:spans(geometry.passes),geometry:samples(geometry),lighting};
});

const coastal = study('Coastal-link',(_,report) => ({
  approach:spans(report('Approach contacts').series[0].intervals),
  samples:samples(report('In-pass closing rate'))
}));

function grid(result) {
  return result.cells.map(site => ({
    lat:site.latitude,lon:site.longitude,areaKm2:site.areaKm2,
    coveragePct:site.coveragePct,longestGapS:site.longestGapMs/1000,
    access:spans(site.intervals)
  }));
}
const atlantic = study('Atlantic-imaging',p => {
  const input = coverageInputs(p);
  const original = computeCoverage(input,satellite);
  const refined = computeCoverage({...input,grid:{...input.grid,mode:'refined'},sensitivity:false},satellite);
  return {
    grid:grid(original), weightedMeanPct:original.meanCoveragePct,
    access:spans(original.targets[0].intervals),
    refinedGrid:grid(refined), refinedWeightedMeanPct:refined.meanCoveragePct
  };
});

const coast = study('Coast-watch',p => {
  const recipe = JSON.parse(read('Bergen-recipe'));
  // Preserve the original sweep and request the event count alongside duration.
  recipe.metrics.push({node:recipe.metrics[0].node,stat:'count'});
  const result = solveLabTrade(p,recipe,satellite,astronomy);
  const cases = result.rows.sort((a,b) => a.index-b.index).map(row => {
    if (row.partial) throw new Error(row.error || row.missing.join(', '));
    return {case:row.index+1,altitudeKm:row.parameters.p1,maskDeg:row.parameters.p0,durationS:row.m0,count:row.m1};
  });
  return {cases};
});

const json = JSON.stringify({blue,coastal,atlantic,coast}) + '\n';
if (process.argv[2]) writeFileSync(process.argv[2],json);
else process.stdout.write(json);
