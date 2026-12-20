import {readFileSync} from 'node:fs';
import {createScenario,applyActions} from '../analysis.mjs';
import assert from 'node:assert/strict';
const file=new URL('../validation/inputs/tracking-lageos.json',import.meta.url);
export const f=JSON.parse(readFileSync(file,'utf8'));
export const commands=[
  {action:'insert',kind:'vehicle',id:'sat:3000022195',spec:{name:'LAGEOS 2 · SGF prediction',kind:'ephemeris',
    source:JSON.stringify({frame:'TEME',timeScale:'UTC',samples:f.seed})}},
  ...Object.entries(f.stations).map(([label,[latitude,longitude,h]])=>({
    action:'insert',kind:'point',id:'point:'+label,spec:{label,latitude,longitude,heightKm:h/1000}
  }))
];
export const mission={name:'Lageos station holdout',area:'Tracking-station',epoch:f.epoch.slice(0,16),end:f.end.slice(0,16),commands};
export function request(){
  const base=createScenario({start:Date.parse(f.epoch),end:Date.parse(f.end)});
  const {project}=applyActions(base,{version:1,commands});
  return {trial:project.records[0],stations:project.targets,product:structuredClone(f.product),cutoff:f.cutoff,
    options:{model:'nominal',mask:10}};
}
const rms=a=>Math.sqrt(a.reduce((sum,x)=>sum+x*x,0)/a.length);
export function score(result){
  const prediction=result.rows.filter(r=>r.status==='holdout');
  const residuals=prediction.map(r=>r.innovation);
  const baseline=prediction.map(r=>r.value-r.bias-f.comparison[r.index].rangeM);
  const widths=prediction.map(r=>(r.upper-r.lower)/2);
  const byStation=Object.fromEntries(Object.keys(f.stations).map(name=>{
    const rows=result.rows.filter(r=>r.station==='point:'+name&&r.weight);
    return [name,{count:rows.length,rmsM:rms(rows.map(r=>r.innovation)),rmsZ:rms(rows.map(r=>r.z))}];
  }));
  return {input:f.digests,cutoff:result.source.cutoff,nominal:'SGF 5441 CPF',dayExcluded:f.excludedDay,
    training:result.training,byStation,rejected:result.rows.filter(r=>r.status==='rejected').map(r=>r.index),
    excluded:result.excluded,downweighted:result.downweighted,held:result.prediction,
    baselineRmsM:rms(baseline),heldRmsM:rms(residuals),heldMeanM:residuals.reduce((a,b)=>a+b)/residuals.length,
    heldPeakM:Math.max(...residuals.map(Math.abs)),heldInside:prediction.filter(r=>r.inside).length,
    halfWidthM:[Math.min(...widths),Math.max(...widths)],estimatedBiases:result.fitted.biases};
}
export function requireAcceptance(q){
  assert.equal(Date.parse(q.cutoff),Date.parse(f.cutoff));
  assert.ok(q.held.count>=8&&q.heldRmsM<40&&q.held.contained>=.8);
  assert.ok(Object.values(q.byStation).every(s=>s.count>0));
}
