// Offline validation harness. Input binaries stay in the H: cache.
import {readFileSync,writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {yawTrack} from './yaw-track.mjs';
import {angle,scale,resolve,compose} from '../public/component-math.mjs';
import {frameBasis} from '../public/studio-frames.mjs';
import {quaternionAxes} from '../public/attitude-history.mjs';
import {profileAt} from '../public/mission-sequence.mjs';
import {geometricSun} from '../public/astro.mjs';
const hold=process.argv.includes('--holdout'),linear=process.argv.includes('--linear');
const hashes={},base='.orbital-cache/yaw/',prefix='COD0MGXFIN_202408'+(hold?3:0)+'0000_01D_';
function read(name){
  const raw=readFileSync(base+name);
  hashes[name]=createHash('sha256').update(raw).digest('hex');
  return (name.endsWith('.gz')?gunzipSync(raw):raw).toString().split(/\r?\n/);
}
const blocks={},mapping={},day=hold?'2024:083:00000':'2024:080:00000';
let section;
for(const row of read('metadata.snx')){
  if(row.startsWith('+')||row.startsWith('-'))section=row.trim();
  if(!/^ [GE]\d{3} /.test(row))continue;
  const [svn,a,b,c]=row.trim().split(/\s+/);
  if(section==='+SATELLITE/IDENTIFIER')blocks[svn]=c;
  if(section==='+SATELLITE/PRN'&&a<=day&&(b>day||b==='0000:000:00000')){
    const type=blocks[svn];
    const kind=type?.startsWith('GPS-IIR')?'gpsIIR':type==='GPS-IIF'?'gpsIIF':type==='GAL-1'?'galileoIOV':type==='GAL-2'?'galileoFOC':null;
    if(kind)mapping[c]={svn,kind};
  }
}
const start=Date.UTC(2024,2,hold?23:20)-18000;
const {eop}=JSON.parse(readFileSync(hold?'validation/inputs/yaw-eop83.json':'validation/inputs/attitude-profiles.json'));
const basis=new Map();
function frame(t){
  if(!basis.has(t))basis.set(t,frameBasis('ITRF',t,{iau:true,eop}));
  return basis.get(t);
}
const positions={},results={},arcs={};
let idx=-1;
for(const line of read(prefix+'05M_ORB.SP3.gz')){
  if(line.startsWith('* '))idx++;
  if(line[0]!=='P')continue;
  const prn=line.slice(1,4);
  if(!mapping[prn])continue;
  const fixed=line.slice(4).trim().split(/\s+/).slice(0,3).map(Number);
  const t=start+idx*300000;
  (positions[prn]??=[])[idx]=resolve(frameBasis('GCRF',t),compose(frame(t),fixed));
}
for(const [prn,p] of Object.entries(positions))arcs[prn]=yawTrack(p,start,prn);
const replay={};
if(hold&&!linear&&process.argv.includes('--write')){
  for(const prn of ['G06','G31','E11','E36'])replay[prn]={...mapping[prn],p:positions[prn],samples:[]};
}
idx=-1;
const all={},bad=[],selected=[];
for(const line of read(prefix+'30S_ATT.OBX.gz')){
  if(line.startsWith('## '))idx++;
  if(!/^ ATT [GE]/.test(line))continue;
  const [,prn,,w,x,y,z]=line.trim().split(/\s+/);
  if(!arcs[prn])continue;
  const t=start+idx*30000,{kind,svn}=mapping[prn];
  const state=arcs[prn](t),g=profileAt(linear&&kind==='gpsIIF'?'gpsIIFLinear':kind,t,state,geometricSun,undefined,arcs[prn]);
  // CODE uses the IGS positive X convention for Galileo and GPS IIR.
  const axes=quaternionAxes([-x,-y,-z,+w]).map(e=>compose(frame(t),e));
  const ref=kind==='gpsIIF'?axes[0]:scale(axes[0],-1);
  const ez=angle(g.primary,axes[2]),ex=angle(ref,g.reference);
  const {mode,beta,approximate}=g.navigation;
  const s=results[prn]??={kind,svn,n:0,beta:90,z:0,x:0,turn:0,fallback:0};
  s.n++;s.beta=Math.min(s.beta,Math.abs(beta));s.z=Math.max(s.z,ez);s.x=Math.max(s.x,ex);
  if(replay[prn]&&(mode||idx%10===0))replay[prn].samples.push([idx,...ref]);
  if(mode)s.turn++;
  if(approximate)s.fallback++;
  const group=kind+' '+(approximate?'edge':mode?'turn':'nominal');
  (all[group]??=[]).push(ex);
  if(ex>1)bad.push({prn,idx,beta,mode,ex,ez,approximate});
  if(idx%300===100&&!approximate&&!mode&&ez<.001)selected.push({prn,kind,svn,t,state,ref,z:axes[2]});
}
const summary={};
for(const [key,v] of Object.entries(all)){
  v.sort((a,b)=>a-b);
  summary[key]={n:v.length,median:v[Math.floor(v.length*.5)],p95:v[Math.floor(v.length*.95)],max:v.at(-1)};
}
console.table(summary);
console.table(Object.entries(results).filter(([k,s])=>s.beta<10||s.x>1).map(([prn,s])=>({prn,...s})).slice(0,15));
writeFileSync('output/Attitude-program/code-yaw'+(hold?'-holdout':'')+(linear?'-linear':'')+'.json',JSON.stringify({hashes,summary,results,bad},null,2));
if(!linear&&!hold&&process.argv.includes('--write'))writeFileSync('validation/inputs/code-yaw.json',JSON.stringify({hashes,selected})+'\n');
if(Object.keys(replay).length)writeFileSync('validation/inputs/code-turns.json',JSON.stringify({hashes,start,replay})+'\n');
