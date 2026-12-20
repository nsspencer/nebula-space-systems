// Compare production outputs to recorded Orekit results without a JVM or network.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parse} from 'csv-parse/sync';

const here = name => new URL(name,import.meta.url);
const read = name => readFileSync(here(name),'utf8');
export const reference = JSON.parse(read('./orekit-reference.json'));
const sum = rows => rows.reduce((s,[a,b])=>s+(b-a)/1000,0);
function max(a,b,fn){
  assert.equal(a.length,b.length,'Unexpected sample, event or cell count');
  assert.ok(a.length>0);
  return Math.max(...a.map((v,i)=>fn(v,b[i])));
}
const edgeError=(a,b)=>max(a,b,([t,u],[x,y])=>Math.max(Math.abs(t-x),Math.abs(u-y)));
const col=(a,b,k)=>max(a,b,(x,y)=>Math.abs(x[k]-y[k]));
const vec=(a,b,k)=>max(a,b,(x,y)=>Math.hypot(...[k,k+1,k+2].map(i=>x[i]-y[i]))*1000);
const ordered=lighting=>Object.entries(lighting).flatMap(([phase,rows])=>rows.map(([start,end])=>({phase,start,end}))).sort((a,b)=>a.start-b.start);
export function studio(){
  const data=execFileSync(process.execPath,[fileURLToPath(here('studio-results.mjs'))],{encoding:'utf8',windowsHide:true});
  return JSON.parse(data);
}
export function compare(s, r=reference){
  const output={};
  for(const key of ['blue','coastal','atlantic','coast']){
    const a=s[key].pv,b=r[key].pv;
    assert.equal(col(a,b,0),0);
    output[key]={states:a.length,maxPositionM:vec(a,b,1),maxVelocityMS:vec(a,b,4)};
  }
  for(const [key,attr] of [['blue','access'],['coastal','approach'],['atlantic','access']]){
    const a=s[key][attr],b=r[key][attr];
    Object.assign(output[key],{contacts:a.length,seconds:sum(a),referenceSeconds:sum(b),maxBoundaryMs:edgeError(a,b)});
  }
  const a=s.blue.geometry,b=r.blue.geometry;
  assert.equal(col(a,b,0),0);
  Object.assign(output.blue,{samples:a.length,maxRangeM:1000*col(a,b,1),maxRateMS:1000*col(a,b,2),maxElevationDeg:col(a,b,3)});
  const old={eclipse:[],sunlit:[],penumbra:[]};
  for(const [name,start,end] of parse(read('inputs/Lighting.csv')).slice(1)){
    const type={'Full Earth shadow':'eclipse','Partial Earth shadow':'penumbra','Full sunlight':'sunlit'}[name.split(' · ')[0]];
    old[type].push([Date.parse(start),Date.parse(end)]);
  }
  const previous=ordered(old),now=ordered(s.blue.lighting),truth=ordered(r.blue.lighting);
  assert.deepEqual(now.map(x=>x.phase),truth.map(x=>x.phase));
  assert.deepEqual(previous.map(x=>x.phase),truth.map(x=>x.phase));
  assert.equal(now[0].start,s.blue.start);
  assert.equal(now.at(-1).end,s.blue.end);
  now.slice(1).forEach((v,i)=>assert.equal(v.start,now[i].end));
  output.lighting={transitions:now.length-1,priorMaxMs:col(previous,truth,'start'),maxMs:col(now,truth,'start')};
  for(const phase of Object.keys(old))output.lighting[phase]={
    priorSeconds:sum(old[phase]),seconds:sum(s.blue.lighting[phase]),referenceSeconds:sum(r.blue.lighting[phase])
  };
  assert.equal(col(s.coastal.samples,r.coastal.samples,0),0);
  Object.assign(output.coastal,{samples:s.coastal.samples.length,maxClosingSpeedMS:1000*col(s.coastal.samples,r.coastal.samples,1)});
  const grid=s.atlantic.grid,refined=s.atlantic.refinedGrid,oracle=r.atlantic.refinedGrid;
  for(const [i,c] of grid.entries()){
    assert.deepEqual([c.lat,c.lon],[oracle[i].lat,oracle[i].lon]);
    assert.deepEqual([refined[i].lat,refined[i].lon],[c.lat,c.lon]);
    assert.deepEqual(c.access,r.atlantic.grid[i].access);
  }
  const worst=grid.map((c,i)=>({lat:c.lat,lon:c.lon,sampledGapS:c.longestGapS,refinedGapS:refined[i].longestGapS,
    referenceGapS:oracle[i].longestGapS,gapErrorS:Math.abs(c.longestGapS-oracle[i].longestGapS)}))
    .sort((x,y)=>y.gapErrorS-x.gapErrorS)[0];
  Object.assign(output.atlantic,{cells:grid.length,midpointPct:s.atlantic.weightedMeanPct,referenceMidpointPct:r.atlantic.weightedMeanPct,
    refinedPct:s.atlantic.refinedWeightedMeanPct,referenceRefinedPct:r.atlantic.refinedWeightedMeanPct,
    sampledContacts:grid.flatMap(c=>c.access).length,refinedContacts:refined.flatMap(c=>c.access).length,
    maxGridBoundaryMs:max(refined,oracle,(x,y)=>edgeError(x.access,y.access)),
    maxGapErrorMs:col(refined,oracle,'longestGapS')*1000,maxCellDifferencePp:col(refined,oracle,'coveragePct'),worst});
  const cases=s.coast.cases;
  for(const [i,c] of cases.entries()){
    const {access,durationS,...ref}=r.coast.cases[i],{durationS:value,...trial}=c;
    assert.deepEqual(trial,ref);
  }
  Object.assign(output.coast,{caseCount:cases.length,maxDurationErrorMs:1000*col(cases,r.coast.cases,'durationS')});
  return output;
}
export function check(result){
  for(const [key,v] of Object.entries(result)){
    if(v.states){
      assert.equal(v.states,97);
      assert.ok(v.maxPositionM<.001 && v.maxVelocityMS<1e-6,key+' propagation');
    }
    if(v.contacts)assert.ok(v.maxBoundaryMs<1.1,key+' access');
  }
  const {blue,coastal,lighting,atlantic,coast}=result;
  assert.ok(blue.maxRangeM<.02&&blue.maxRateMS<.0002&&blue.maxElevationDeg<.000002,'Blue Ridge geometry');
  assert.ok(coastal.maxClosingSpeedMS<.0002,'Hampton closing speed');
  assert.equal(lighting.transitions,60);
  assert.ok(lighting.maxMs<10,'lighting transitions');
  for(const v of [lighting.eclipse,lighting.sunlit,lighting.penumbra])assert.ok(Math.abs(v.referenceSeconds-v.seconds)<.05);
  assert.equal(atlantic.cells,56);
  assert.ok(Math.abs(atlantic.midpointPct-atlantic.referenceMidpointPct)<1e-10);
  assert.ok(Math.abs(atlantic.refinedPct-atlantic.referenceRefinedPct)<1e-6);
  assert.ok(atlantic.maxGridBoundaryMs<1.1&&atlantic.maxGapErrorMs<1.1&&atlantic.maxCellDifferencePp<.00001);
  assert.equal(coast.caseCount,9);
  assert.ok(coast.maxDurationErrorMs<5,'Bergen duration');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const results=compare(studio());
  const text=JSON.stringify(results,null,2)+'\n';
  process.stdout.write(text);
  check(results);
  if(process.argv[2])writeFileSync(process.argv[2],text);
}
