// SVGs carry explicit styles and axes for the Studio export dialog.
const svgNS='http://www.w3.org/2000/svg';
const palette=['#ffcc83','#61dcff','#bc9afb','#7de0b0','#ff8677','#f89ed9','#acbed0'];
export const stamp=t=>new Date(t).toISOString();
export const fmt=x=>typeof x==='number'?(!Number.isFinite(x)?'—':x===0?'0':
  Math.abs(x)>=1e5||Math.abs(x)<.001?x.toExponential(3):Number(x.toPrecision(4)).toLocaleString('en-US',{maximumFractionDigits:7})):x??'—';
function node(parent,tag,attr,caption){
  const n=document.createElementNS(svgNS,tag);
  for(const [key,val] of Object.entries(attr))n.setAttribute(key,val);
  if(caption!=null)n.textContent=caption;
  parent.append(n);return n;
}
function chart(host,label,width,height){
  const s=node(host,'svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':label,
    'font-family':'IBM Plex Mono,monospace','font-size':11,fill:'#b4cdde'});
  node(s,'rect',{width,height,fill:'#071421',rx:5});return s;
}
const text=(s,x,y,v,extra={})=>node(s,'text',{x,y,...extra},v);
const line=(s,x1,y1,x2,y2,stroke='#1c3547')=>node(s,'line',{x1,y1,x2,y2,stroke});
function chartBounds(values,log){
  let lo=Infinity,hi=-Infinity;
  for(const v of values)if(Number.isFinite(v)&&(!log||v>0)){lo=Math.min(lo,v);hi=Math.max(hi,v);}
  if(!Number.isFinite(lo))return [0,1];
  if(log){lo=Math.log10(lo);hi=Math.log10(hi);}
  if(lo===hi){const d=Math.max(.01,Math.abs(lo)*.1);return [lo-d,hi+d];}
  return [lo,hi];
}
export function curves(ctx,host,{xTitle,yTitle,lines,logX=false,logY=false,seek,mark}){
  const s=chart(host,yTitle,740,274),x0=92,x1=718,y0=32,y1=221;
  lines=lines.filter(l=>l.points.some(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)&&(!logY||y>0)));
  const [a,b]=chartBounds(lines.flatMap(l=>l.points.map(p=>p[0])),logX);
  let [c,d]=chartBounds(lines.flatMap(l=>l.points.map(p=>p[1])),logY);
  if(!logY)c=Math.min(c,0);
  const X=v=>x0+(x1-x0)*((logX?Math.log10(v):v)-a)/(b-a),Y=v=>y1-(y1-y0)*((logY?Math.log10(v):v)-c)/(d-c);
  const lerp=(lo,hi,f,log)=>log?10**(lo+(hi-lo)*f):lo+(hi-lo)*f;
  text(s,14,18,yTitle+(logY?'  ·  log':''),{fill:'#f2eee4'});
  text(s,(x0+x1)/2,263,xTitle+(logX?'  ·  log':''),{'text-anchor':'middle'});
  for(let i=0;i<=5;i++){
    const x=x0+(x1-x0)*i/5,y=y1-(y1-y0)*i/5;
    line(s,x,y0,x,y1);line(s,x0,y,x1,y);
    text(s,x,239,fmt(lerp(a,b,i/5,logX)),{'text-anchor':i===5?'end':'middle'});
    text(s,x0-8,y+4,fmt(lerp(c,d,i/5,logY)),{'text-anchor':'end'});
  }
  if(!lines.length){text(s,170,128,'No positive values in the modeled range');return s;}
  if(mark!=null&&X(mark)>=x0&&X(mark)<=x1)line(s,X(mark),y0,X(mark),y1,'#7391a3').setAttribute('stroke-dasharray','4 3');
  const legend=ctx.el(host,'div','','rd-legend');
  for(const [j,l] of lines.entries()){
    const color=l.color??palette[j%palette.length];let path='',pen=false;
    const label=ctx.el(legend,'span','● '+l.title);label.style.color=color;
    for(const [x,y] of l.points){
      if(!Number.isFinite(y)||logY&&y<=0){pen=false;continue;}
      const xx=X(x).toFixed(2),yy=Y(y).toFixed(2);
      path+=(pen?'L':'M')+xx+' '+yy;pen=true;
      if(l.markers||l.points.length<=48)node(s,'circle',{cx:xx,cy:yy,r:l.markers?5:2.5,fill:color,stroke:l.markers?'#081b30':'none'});
    }
    node(s,'path',{d:path,stroke:color,'stroke-width':j===0?2:1.45,fill:'none','stroke-dasharray':l.dashed?'5 4':'none'});
  }
  const info=ctx.el(host,'p',seek?'Click the graph to move the scenario clock.':'Move over the graph to inspect samples.','rd-readout');
  const marker=line(s,x0,y0,x0,y1,'#9cbbcc');marker.setAttribute('visibility','hidden');
  const point=event=>{
    const rect=s.getBoundingClientRect();
    const pixel=Math.max(x0,Math.min(x1,740*(event.clientX-rect.left)/rect.width));
    const x=lerp(a,b,(pixel-x0)/(x1-x0),logX);
    const nearest=({points})=>{
      let i=0,j=points.length-1;
      while(i<j){const mid=(i+j)>>1;if(points[mid][0]<x)i=mid+1;else j=mid;}
      return i&&x-points[i-1][0]<points[i][0]-x?points[i-1]:points[i];
    };
    const xy=nearest(lines[0]);
    marker.setAttribute('visibility','visible');marker.setAttribute('x1',X(xy[0]));marker.setAttribute('x2',X(xy[0]));
    info.textContent=xTitle+' '+fmt(xy[0])+'   ·   '+lines.map(l=>{
      const data=nearest(l);
      return l.title+' '+(l.markers&&data[0]!==xy[0]?'—':fmt(data[1]));
    }).join('   ·   ');
    return xy;
  };
  s.onpointermove=point;s.onpointerleave=()=>marker.setAttribute('visibility','hidden');
  if(seek){s.style.cursor='crosshair';s.onclick=e=>seek(point(e)[2]);}
  return s;
}

export function paged(ctx,host,rows,seek){
  const [labels,...values]=rows;
  const controls=ctx.el(host,'div','','rd-flex rd-page'),size=40;
  let page=0,sort=-1,dir=1;
  const back=ctx.btn(controls,'Previous',()=>{page--;paint();});
  const caption=ctx.el(controls,'span');
  const next=ctx.btn(controls,'Next',()=>{page++;paint();});
  const box=ctx.el(host,'div','','rd-scroll');
  function paint(){
    box.replaceChildren();back.disabled=page===0;next.disabled=(page+1)*size>=values.length;
    controls.hidden=values.length<=size;
    caption.textContent=(page*size+1)+'–'+Math.min(values.length,(page+1)*size)+' of '+values.length;
    const table=ctx.el(box,'table'),head=ctx.el(ctx.el(table,'thead'),'tr');
    for(const [i,label] of labels.entries()){
      const th=ctx.el(head,'th');
      ctx.btn(th,label+(sort===i?(dir===1?' ↑':' ↓'):''),()=>{
        dir=sort===i?-dir:1;sort=i;
        values.sort((a,b)=>dir*(typeof a[i]==='string'?String(a[i]).localeCompare(String(b[i])):(a[i]??-Infinity)-(b[i]??-Infinity)));
        for(let j=0;j<values.length;j++)rows[j+1]=values[j];
        page=0;paint();
      });
    }
    const body=ctx.el(table,'tbody');
    for(const row of values.slice(page*size,(page+1)*size)){
      const tr=ctx.el(body,'tr');
      for(const [i,v] of row.entries()){
        const td=ctx.el(tr,'td');
        if(i===0&&seek)ctx.btn(td,fmt(v),()=>seek(row)).title=fmt(v);
        else td.textContent=fmt(v);
        if(typeof v==='number')td.title=String(v);
      }
    }
  }
  paint();
}
export const rateComponents={total:'Total trapped',electron:'Electrons',proton:'Protons',brems:'Bremsstrahlung'};
function trackSample(b,k){
  if(k==='total')return b;
  return b.peaks?.[k]??{...b,peak:b[k]};
}
export function trackPeak(q,k){
  let peak=null;
  for(const b of q.history){
    const s=trackSample(b,k);
    if(s.peak>(peak?.peak??0))peak=s;
  }
  return peak;
}
const coverage=(s,k)=>s[k+'L']!=null?'in range':s[k+'Shell']!=null?'outside table':'missing field';
export function rowsFor(q,key,runs,c,component='total'){
  const list=key==='matrix'?runs.flatMap(r=>r.curve.map(v=>[r,v])):key==='trades'?runs.map(r=>[r,r.focus]):q.curve.map(v=>[q,v]);
  if(key==='shield'||key==='trades'||key==='matrix')return [
    ['Orbit','Environment','Al mm','TID krad(Si)','Electron krad','Brems krad','Trapped p krad','Solar p krad','Design factor achieved','Headroom krad','Budget life y','Al mass kg','g/cm²','DDD MeV/g','1 MeV n/cm²','Expected events','P ≥1','First meeting mm','Half-step Δ at reference %','Orbit ID','Rating required krad(Si)','Inside budget','Geometry','Life y','Start UTC','End UTC','Peak e >1 MeV /cm²/s','Peak p >50 MeV /cm²/s'],
    ...list.map(([r,v])=>[r.name,r.source,v.depth,v.total/1000,v.electron/1000,v.brems/1000,v.proton/1000,v.solar/1000,v.ratio,v.headroomKrad,v.lifeYears,v.mass,v.areal,v.effects?.ddd??null,v.effects?.neq??null,v.effects?.events??null,v.effects?.probability??null,r.firstMeets,r.refined?.percent??null,r.id,v.requiredKrad,v.total?(v.meets?'Yes':'No'):'Review',c.geometry,c.model==='import'&&!c.life?null:r.interval.years,c.model==='import'?null:stamp(r.interval.start),c.model==='import'?null:stamp(r.interval.end),r.stats.ePeak??null,r.stats.pPeak??null])];
  if(key==='effects')return [['Al mm','DDD MeV/g','Trapped DDD','Solar DDD','1 MeV n/cm²','p/cm² at part','Proton events','Ion events','Expected events','P ≥1','Proton fraction covered','Ion fraction covered'],
    ...q.curve.map(({depth,effects:e})=>[depth,e?.ddd,e?.trappedDdd,e?.solarDdd,e?.neq,e?.transmittedProtons,e?.protonEvents,e?.ionEvents,e?.events,e?.probability,e?.protonCoverage,e?.ionCoverage].map(n=>n??null))];
  if(key==='spectrum')return [['Particle','Energy MeV','Differential fluence /cm²/MeV'],...Object.entries(q.spectra).flatMap(([k,v])=>v.energy.map((e,i)=>[k,e,v.fluence[i]]))];
  if(key==='reference')return [['Al mm','Reference krad(Si)','At reference geometry krad(Si)','Difference %','Study krad(Si)','Reference geometry','Study geometry','Reference days','Study days'],
    ...q.reference.map(v=>[v.depth,v.ref,v.estimate,v.percent,v.study,q.refGeometry,c.geometry,c.referenceDays||null,q.days])];
  if(key==='sectors')return [['Sector','Weight %','Al mm','TID krad(Si)','DDD MeV/g','Expected events','P ≥1'],
    ...numericSectors(c,q),['Weighted',100,q.sector.meanDepth,q.sector.total/1000,q.sector.ddd,q.sector.events,q.sector.probability]];
  const k=key==='map'?component:'total';
  return [['Peak sample UTC','Bin start UTC','Bin end UTC','Latitude °','Longitude °','Altitude km','Total mean rad(Si)/h',rateComponents[k]+' peak rad(Si)/h','Total cumulative rad(Si)','Electron L','Proton L','AE8','AP8'],
    ...q.history.map(b=>{
      const s=trackSample(b,k);
      return [stamp(s.time),stamp(b.start),stamp(b.end),s.latitude,s.longitude,s.altitude,b.rate*3600,s.peak*3600,b.cumulative,
        s.eShell??s.eL,s.pShell??s.pL,coverage(s,'e'),coverage(s,'p')];
    })];
}
import {shieldPlan} from './radiation-settings.mjs';
function numericSectors(c,q){
  return shieldPlan(c).sectors.map(([d,w],i)=>{
    const v=q.curve.find(r=>r.depth===d);
    return [i+1,w,d,v.total/1000,v.effects?.ddd??null,v.effects?.events??null,v.effects?.probability??null];
  });
}

let coastlines;
export function loadCoastlines(){
  return coastlines??=fetch('/orbit-assets/earth-coastlines.json').then(r=>r.json()).then(data=>{
    const outline=new Path2D(),scale=1536/360;
    for(const line of data)for(let j=0;j<line.length;j+=2){
      const x=(line[j]/1e4+180)*scale,y=(90-line[j+1]/1e4)*scale;
      if(!j||Math.abs(line[j]-line[j-2])>18e5)outline.moveTo(x,y);else outline.lineTo(x,y);
    }
    return outline;
  }).catch(()=>{coastlines=null;return null;});
}
export function doseTrack(ctx,host,q,k='total'){
  const canvas=ctx.el(host,'canvas');canvas.width=1536;canvas.height=828;
  const title=rateComponents[k],top=trackPeak(q,k);
  canvas.setAttribute('role','img');canvas.setAttribute('aria-label',title+' dose rate along the spacecraft ground track');
  const g=canvas.getContext('2d'),scale=canvas.width/360;
  const color=['#546d90','#3eb2d1','#61dabb','#c1ec9e','#ffe085','#ffb054','#ff7056','#ff547f'];
  const bins=color.map(()=>[]),peak=top?.peak??0,omitted=[],zero=[];
  const points=q.history.map(b=>{
    const s=trackSample(b,k);
    const x=(s.longitude+180)*scale,y=(90-s.latitude)*scale;
    const level=peak&&s.peak>0?Math.max(0,Math.min(1,1+Math.log10(s.peak/peak)/4)):0;
    const index=Math.round((color.length-1)*level);
    const unavailable=k==='total'?s.eL==null&&s.pL==null:k==='proton'?s.pL==null:s.eL==null;
    const dot={x,y,s,unavailable};
    (unavailable?omitted:s.peak>0?bins[index]:zero).push(dot);return dot;
  });
  const desc=ctx.el(host,'p','Hover to inspect the rate and magnetic shells. Click to move the clock.','rd-readout');
  function paint(coast){
    g.fillStyle='#051322';g.fillRect(0,0,1536,828);
    g.fillStyle='#8faabc';g.font='18px monospace';
    for(let lon=-150;lon<180;lon+=30){
      const x=(lon+180)*scale;g.fillStyle='#112637';g.fillRect(x,0,1.5,768);
      if(lon%60===0){g.fillStyle='#7391a8';g.fillText(lon+'°',x+6,25);}
    }
    for(let lat=-60;lat<=60;lat+=30){
      const y=(90-lat)*scale;g.fillStyle='#112637';g.fillRect(0,y,1536,1.5);
      g.fillStyle='#7391a8';g.fillText(lat+'°',6,y-8);
    }
    if(coast){g.strokeStyle='#57758a';g.lineWidth=1.6;g.stroke(coast);}
    g.fillStyle='#28465d';
    for(const {x,y} of zero)g.fillRect(x-1,y-1,2,2);
    g.strokeStyle='#a6aab6';g.lineWidth=1.3;g.beginPath();
    for(const {x,y} of omitted){g.moveTo(x-2,y+2);g.lineTo(x+2,y-2);}
    g.stroke();
    for(let i=0;i<bins.length;i++){
      g.fillStyle=color[i];g.globalAlpha=i ? .92 : .5;g.beginPath();
      for(const {x,y} of bins[i]){const radius=2.4+i*.64;g.moveTo(x+radius,y);g.arc(x,y,radius,0,Math.PI*2);}
      g.fill();
    }
    g.globalAlpha=1;g.strokeStyle='#fff5e1';g.lineWidth=2;g.beginPath();
    if(top){g.arc((top.longitude+180)*scale,(90-top.latitude)*scale,13,0,Math.PI*2);g.stroke();}
    g.fillStyle='#daebfc';g.font='21px monospace';
    g.fillText(title+' · rad(Si)/h',26,802);
    if(peak){
      g.fillText('≤ '+fmt(peak*.36),520,802);
      for(let i=0;i<color.length;i++){g.fillStyle=color[i];g.fillRect(725+i*70,783,70,18);}
      g.fillStyle='#ffb579';g.fillText(fmt(peak*3600),1310,802);
    }else g.fillText('No positive modeled rates',600,802);
  }
  paint();
  loadCoastlines().then(coast=>{if(canvas.isConnected)paint(coast);});
  const hit=e=>{
    const rect=canvas.getBoundingClientRect(),x=(e.clientX-rect.left)*canvas.width/rect.width,y=(e.clientY-rect.top)*canvas.height/rect.height;
    let best=35**2,nearest;
    for(const dot of points){
      const d=(x-dot.x)**2+(y-dot.y)**2;
      if(d<best){best=d;nearest=dot;}
    }
    if(nearest){
      const {s,unavailable}=nearest;
      desc.textContent=stamp(s.time)+' · '+fmt(s.latitude)+'° lat · '+fmt(s.longitude)+'° lon · '+fmt(s.altitude)+' km · '+
        (unavailable?'Omitted':fmt(s.peak*3600)+' rad(Si)/h')+' · AE8 L '+fmt(s.eShell)+' ('+coverage(s,'e')+') · AP8 L '+fmt(s.pShell)+' ('+coverage(s,'p')+')';
    }
    return nearest?.s;
  };
  canvas.onpointermove=hit;canvas.onclick=e=>{const s=hit(e);if(s)ctx.seek(s.time);};
  return canvas;
}
