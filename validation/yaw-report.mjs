// Build a self-contained inspection page from the independent regression fixtures.
import {readFileSync,writeFileSync} from 'node:fs';
import {yawTrack} from './yaw-track.mjs';
import {geometricSun} from '../public/astro.mjs';
import {profileAt} from '../public/mission-sequence.mjs';
import {angle,unit,cross,dot,scale,RAD} from '../public/component-math.mjs';
import {navigationProfiles} from '../public/gnss-yaw.mjs';
const {replay,start}=JSON.parse(readFileSync('validation/inputs/code-turns.json','utf8'));
const events=[];
const xyz=v=>[v.x,v.y,v.z];
for(const [id,{p,kind,samples}] of Object.entries(replay)){
  const at=yawTrack(p,start,id);
  const points=samples.map(([i,...ref])=>{
    const t=start+i*30000,state=at(t),r=profileAt(kind,t,state,geometricSun,null,at);
    const axis=scale(unit(cross(xyz(state.position),xyz(state.velocity))),-1);
    const x=cross(axis,r.primary);
    const yaw=Math.atan2(dot(axis,ref),dot(x,ref))/RAD;
    return {t,yaw,delta:angle(ref,r.reference),n:r.navigation};
  });
  const peak=points.reduce((a,b)=>b.delta>a.delta?b:a);
  const rows=points.filter(r=>Math.abs(r.t-peak.t)<=3600000);
  events.push({id,law:navigationProfiles[kind],rows});
}
const page=String.raw`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Navigation yaw • Nebula Space Systems</title>
<style>
*{box-sizing:border-box}body{background:#071321;color:#ebf2f8;font:16px/1.55 system-ui;margin:0}main{width:min(1080px,94%);margin:5vh auto}small,dt{color:#8da6bf;font:13px/1.6 monospace;letter-spacing:.05em}h1{font:clamp(32px,5vw,56px)/1.16 Georgia;margin:14px 0}p{color:#b3c9dc;max-width:85ch}header,footer{display:flex;justify-content:space-between;gap:16px;align-items:center;flex-wrap:wrap}select,button{font:inherit;background:#132439;color:white;border:1px solid #46647f;border-radius:7px;padding:10px;max-width:100%}button{cursor:pointer}button:hover{background:#243c54}article{background:#0a1a2b;padding:2.5%;border:1px solid #263950;border-radius:12px;margin-top:22px}svg{width:100%;overflow:visible;touch-action:pan-y;display:block;cursor:crosshair}svg text{font:14px monospace;fill:#9eb6cc}dl{display:flex;gap:20px 40px;flex-wrap:wrap;margin:10px 0 24px}dd{margin:2px 0;font:19px monospace}b{font-weight:550}.app{color:#71e4d8}.ref{color:#efbe7c}.err{color:#ff8d82}a{color:#91d9ff}footer{font-size:14px}#note{margin-bottom:0}select:focus-visible,svg:focus-visible,button:focus-visible{outline:2px solid #70e2da}
</style>
<main>
<small>NEBULA SPACE SYSTEMS　 /　 ATTITUDE VALIDATION　　 23 MAR 2024</small>
<h1>Navigation yaw through a turn</h1>
<p>Compare Nebula Space Systems with CODE’s modeled spacecraft attitude around the largest difference in each replay. Select a satellite, then move over the plot or use the arrow keys to inspect a sample.</p>
<header><select id="pick" aria-label="Satellite"></select><button id="peak">Go to largest difference</button></header>
<article>
<dl><div><dt>UTC</dt><dd id="time"></dd></div><div><dt>NEBULA SPACE SYSTEMS</dt><dd class="app" id="app"></dd></div><div><dt>CODE</dt><dd class="ref" id="ref"></dd></div><div><dt>X AXIS ERROR</dt><dd class="err" id="error"></dd></div><div><dt>SOLAR BETA</dt><dd id="beta"></dd></div></dl>
<svg id="plot" viewBox="0 0 990 442" role="slider" aria-label="Inspect UTC sample" aria-valuemin="0" tabindex="0"></svg>
<footer><span id="state"></span><small>Time in UTC　 /　 Angles in degrees</small></footer>
<p id="note"></p></article>
<p>The upper panel unwraps yaw for continuity. Dots on the lower curve mark retained epochs. The lines connect 30-second samples during modeled maneuvers and five-minute checks elsewhere. The lower panel measures angular separation between body X axes. Values in the readout use signed yaw.</p>
<footer><a href="../../validation/gnss-yaw.md">Conventions and accuracy limits</a><a href="code-yaw-holdout.json">Full daily statistics</a><a href="https://download.aiub.unibe.ch/CODE_MGEX/CODE/2024/">CODE products</a></footer>
</main>
<script>
const events=EVENTS_DATA,el=id=>document.getElementById(id),pick=el('pick'),plot=el('plot');
let rows,peak,index,X;
const time=t=>new Date(t).toISOString().slice(11,19);
const text=(x,y,label,align='end')=>'<text x="'+x+'" y="'+y+'" text-anchor="'+align+'">'+label+'</text>';
const line=(x,y,a,b,color='#243950')=>'<path d="M'+x+' '+y+'L'+a+' '+b+'" stroke="'+color+'"/>';
function draw(){
 rows=events[pick.selectedIndex].rows;
 peak=rows.reduce((a,b,i)=>b.delta>rows[a].delta?i:a,0);
 const t0=rows[0].t,t1=rows.at(-1).t;
 X=t=>86+882*(t-t0)/(t1-t0);
 const unwrap=(ys,last)=>ys.map(y=>last=y+360*Math.round((last-y)/360));
 const a=unwrap(rows.map(r=>r.n.yaw),rows[0].n.yaw),b=unwrap(rows.map(r=>r.yaw),a[0]);
 const lo=Math.min(...a,...b),hi=Math.max(...a,...b),max=rows[peak].delta;
 const Y=v=>225-195*(v-lo)/(hi-lo||1),D=v=>392-85*v/(max||1);
 let svg='';
 for(let i=0;i<=4;i++){
  const t=t0+i*(t1-t0)/4,x=X(t),y=225-i*195/4;
  svg+=line(x,22,x,394)+text(x,422,time(t),i===0?'start':i===4?'end':'middle')+line(86,y,968,y)+text(74,y+5,(lo+(hi-lo)*i/4).toFixed(1));
 }
 for(const f of [0,.5,1])svg+=line(86,D(f*max),968,D(f*max))+text(74,D(f*max)+5,(f*max).toFixed(4));
 svg+=text(86,6,'Yaw','start')+text(86,280,'Angular difference','start');
 const path=(ys,y,color,dashed=false)=>'<polyline fill="none" stroke-width="2.5" stroke="'+color+'" '+(dashed?'stroke-dasharray="7 5"':'')+' points="'+ys.map((v,i)=>X(rows[i].t)+','+y(v)).join(' ')+'"/>';
 svg+=path(a,Y,'#71e4d8')+path(b,Y,'#efbe7c',true)+path(rows.map(r=>r.delta),D,'#ff8d82');
 for(const r of rows)svg+='<circle r="2" cx="'+X(r.t)+'" cy="'+D(r.delta)+'" fill="#ff8d82"/>';
 plot.innerHTML=svg+'<g id="cursor">'+line(0,14,0,395,'#d9e4ee')+'</g>';
 plot.setAttribute('aria-valuemax',rows.length-1);
 el('note').textContent='Peak difference '+max.toFixed(5)+'° at '+time(rows[peak].t)+' UTC. '+(max>1?'This case exceeds the 1° design target.':'This case stays below the 1° design target.')+' Agreement with a modeled product cannot establish actual flight accuracy.';
 select(peak);
}
function select(i){
 index=Math.max(0,Math.min(rows.length-1,i));
 const r=rows[index];
 el('time').textContent=time(r.t);el('cursor').setAttribute('transform','translate('+X(r.t)+' 0)');
 for(const [id,v] of Object.entries({app:r.n.yaw,ref:r.yaw,error:r.delta,beta:r.n.beta}))el(id).textContent=v.toFixed(5)+'°';
 el('state').textContent=(r.n.side?r.n.side+' turn':'Nominal command')+(r.n.approximate?' · Incomplete reference history':'');
 plot.setAttribute('aria-valuenow',index);plot.setAttribute('aria-valuetext',time(r.t)+' UTC, difference '+r.delta.toFixed(5)+' degrees');
}
for(const item of events)pick.add(new Option(item.id+'  ·  '+item.law));
pick.onchange=draw;el('peak').onclick=()=>select(peak);
plot.onpointermove=e=>{
 const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(plot.getScreenCTM().inverse()).x;
 select(rows.reduce((best,r,i)=>Math.abs(X(r.t)-x)<Math.abs(X(rows[best].t)-x)?i:best,0));
};
plot.onkeydown=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();select(index+(e.key==='ArrowRight'?1:-1));}};
draw();
</script></html>`;
writeFileSync('output/Attitude-program/yaw-comparison.html',page.replace('EVENTS_DATA',JSON.stringify(events)));
