// One-factor stress test using the live link model for the synthetic archived study.
// The project files are read-only. node validation/sable-sensitivity.mjs
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {importScenario} from '../public/scenarios.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {inspectPass} from '../public/studio-link-pass.mjs';
import {satelliteRecord} from '../public/astro.mjs';

const dir=new URL('../output/Sable-sensitivity/',import.meta.url);
const file=readFileSync(new URL('../output/Sable/Sable-study.json',import.meta.url),'utf8');
const scenario=importScenario(file),{start,end}=scenario;
const paths=rfPaths(scenario);
assert.deepEqual(paths.map(p=>p.station.label),['Ochre','Quartz','Salt']);
const orbit=satelliteRecord(scenario.records[0],lib);
const csv=['case,columns,rows,added_loss_dB,Ochre_s,Quartz_s,Salt_s,all_sites_at_least_40s'];
const series=JSON.parse(file).study.result.rows.sort((a,b)=>a.index-b.index).map(row=>{
  const {p0:x,p1:y}=row.parameters;
  const samples=Array.from({length:41},(_,k)=>{
    const loss=k/20;
    const seconds=paths.map((path,i)=>{
      const p=path.profile;
      const config={...p,rxAntenna:{...p.rxAntenna,columns:x,rows:y},lossesDb:p.lossesDb+loss};
      const pass=inspectPass(config,{...path,orbit,lib,start,end});
      const duration=pass.rows.reduce((sum,s)=>sum+(s.qualified?s.end-s.start:0),0)/1000;
      if(!k)assert.ok(Math.abs(duration-row['m'+i])<=.00101,'Unexpected nominal duration for case '+(row.index+1));
      return duration;
    });
    csv.push([row.index+1,x,y,loss,...seconds,Math.min(...seconds)>=40].join(','));
    return seconds;
  });
  return {id:row.index+1,x,y,samples};
});
for(const k of [0,5,10,15,20,30,40]){
  const passing=series.filter(d=>Math.min(...d.samples[k])>=40);
  console.log(k/20+' dB',passing.map(d=>d.id),'best minimum',Math.max(...series.map(d=>Math.min(...d.samples[k]))));
}
mkdirSync(dir,{recursive:true});
writeFileSync(new URL('sweep.csv',dir),csv.join('\r\n')+'\r\n');
const template=readFileSync(new URL('sable-sensitivity.html',import.meta.url),'utf8');
writeFileSync(new URL('index.html',dir),template.replace('/*SWEEP*/',JSON.stringify(series)));
