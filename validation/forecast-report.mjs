// Render the scored forecasts and portable scenario definitions entirely offline.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as satellite from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {catalog,june,DAY,starts} from './forecast.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const marchResults=JSON.parse(read('inputs/forecast-results.json')),juneResults=JSON.parse(read('inputs/forecast-june.json'));
const runs=[...marchResults.runs,...juneResults.runs],sha256={...marchResults.sha256,...juneResults.sha256};
const dir=new URL('../output/Orbit-forecast/',import.meta.url);
for(const path of ['Scenarios/','References/']) mkdirSync(new URL(path,dir),{recursive:true});
const save=(name,data)=>writeFileSync(new URL(name,dir),data);
save('Readme.md',read('FORECAST.md').replace('../output/Orbit-forecast/Validation.html','Validation.html'));
for(const [key,hash] of Object.entries(sha256)){
  const data=read('inputs/'+key+'.json').replaceAll('\r\n','\n');
  if(createHash('sha256').update(data).digest('hex')!==hash)throw Error('Input changed. Re-run campaign for '+key);
  save('References/'+key+'.json',data);
}
for(const file of ['forecast-results','forecast-june']) save('References/'+file+'.json',read('inputs/'+file+'.json'));
const groups=[
  ['Swarm A','SWA'],['Swarm B','SWB'],['Sentinel-1A · 2019','S1A19'],['Sentinel-1A · 2024','S1A'],
  ['LAGEOS','LAGEOS1','LAGEOS2'],['Etalon','ETALON1','ETALON2'],['GPS IIF','G03','G08','G09'],
  ['Galileo FOC','E02','E04','E05'],['BeiDou-3 IGSO','C38','C39','C40']
];
const hours=[24,72,168], series=[], individual=[], summaries=[],display=[];
const iso=ms=>new Date(ms).toISOString().slice(0,19)+'Z';
const median=values=>{
  const a=values.slice().sort((a,b)=>a-b),i=Math.floor(a.length/2);
  return (a[i]+a[a.length-1-i])/2;
};
const format=n=>+n.toFixed(4);
const csv=(path,rows)=>{
  const keys=Array.from(new Set(rows.flatMap(row=>Object.keys(row))));
  save(path,[keys.join(','),...rows.map(row=>keys.map(k=>row[k]??'').join(','))].join('\r\n')+'\r\n');
};
for(const [name,...ids] of groups){
  const selected=runs.filter(r=>ids.includes(r.id));
  const metrics=['previous','current','fit','hindsight'];
  for (const period of ['All','March','June']){
    const subset=selected.filter(r=>period==='All'||period===(r.day==='june'?'June':'March'));
    if(!subset.length)continue;
    const summary={period,group:name,starts:subset.length};
    const sources=period==='All'?[catalog,june]:[period==='March'?catalog:june];
    const allRadii=sources.flatMap(source=>ids.flatMap(id=>(source[id]?.rows??[]).map(([,x,y,z])=>Math.hypot(x,y,z)/1000-6378.137)));
    summary.meanRadiusMinusEquatorKm=Math.round(allRadii.reduce((a,b)=>a+b)/allRadii.length);
    for(const key of metrics){
      if(!subset.every(r=>r[key]))continue;
      for(const h of hours) {
        const values=subset.map(r=>r[key][h][0]);
        summary[key+'MedianD'+h/24+'m']=format(median(values));
        summary[key+'WorstD'+h/24+'m']=format(Math.max(...values));
      }
    }
    summaries.push(summary);
  }
  for (const run of selected){
    const {start,id,spec,maneuvers,calibration}=run, label=id+'-'+iso(start).slice(0,10);
    const scenario=fit=>{
      const forces=fit?run.fittedForces:spec.forces;
      const record=createVehicle({...spec,forces,id:'3000000'+String(display.length+1).padStart(3,'0')},satellite);
      const project=createScenario({name:label+(fit?' · prior fit':''),start,end:start+7*DAY,
        records:[record],selectedId:record[0],camera:{view:'globe',inertial:true}});
      const file=exportScenario(project,{includePrivate:true});
      if(importScenario(file).records[0][16].provider!=='Advanced · Numerical v3')throw Error(label);
      const path='Scenarios/'+label+(fit?'-fit':'')+'.json';
      save(path,file);
      return path;
    };
    const period=run.day==='june'?'June':'March';
    const item={name,period,id,epoch:iso(start),maneuvers,calibration,path:scenario(false),fitPath:run.fit?scenario(true):null};
    for(const key of metrics)if(run[key])item[key]=run[key].map(row=>row.map(format));
    display.push(item);
    const rows=(period==='June'?june:catalog)[id].rows,index=rows.findIndex(row=>row[0]===start);
    for(let h=0;h<=168;h++){
      const utc=start+h*3600000;
      const truth=rows[index+h*3600000/(rows[1][0]-rows[0][0])];
      if(truth[0]!==utc)throw Error(label);
      const row={id,group:name,period,epoch:iso(start),time:iso(utc),hours:h,
        flaggedWindows:run.maneuvers.filter(t=>t<=h).length,truthXm:truth[1],truthYm:truth[2],truthZm:truth[3]};
      for(const key of metrics){
        if(run[key]) ['NormM','RadialM','AlongM','NormalM'].forEach((label,k)=>row[key+label]=format(run[key][h][k]));
      }
      series.push(row);
      if(hours.includes(h))individual.push(row);
    }
  }
}
if(individual.length!==198||display.length!==66||!Object.keys(catalog).every(id=>starts(id).every(day=>runs.some(r=>r.id===id&&r.day===day)))||
  !Object.keys(june).every(id=>runs.some(r=>r.id===id&&r.day==='june')))throw Error('Incomplete matrix');
csv('Summary.csv',summaries);
csv('Checkpoints.csv',individual);
csv('Hourly.csv',series);
save('Validation.html',read('forecast-template.html').replace('/*RESULTS*/',JSON.stringify({summaries,display})));
console.table(summaries.map(s=>[s.period,s.group,s.meanRadiusMinusEquatorKm,...['current','fit','previous'].flatMap(k=>[1,3,7].map(n=>s[k+'MedianD'+n+'m']))]));
for (const samples of [marchResults.runs,juneResults.runs,runs]) for(const h of hours) console.log(h+'h',samples.filter(r=>r.current[h][0]<r.previous[h][0]).length,'of',samples.length,'improved');
