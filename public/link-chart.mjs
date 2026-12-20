const labels = {delay:'One-way delay · ms', dopplerFactor:'Doppler factor · ratio', doppler:'Doppler shift · Hz'};
const cyan = '#7be5ee', gold = '#ffcd89', muted = '#a4bdcf';
const clamp = (n,lo,hi) => Math.min(hi,Math.max(lo,n));
const utc = ms => new Date(ms).toISOString().replace('T',' ');

// The plotted times may be unevenly spaced, e.g. a shortened final interval.
function nearest(times,t) {
  let i=0, j=times.length-1;
  while(j-i>1) {
    const mid=(i+j)>>1;
    if(times[mid]<t)i=mid;else j=mid;
  }
  return Math.abs(t-times[i])<=Math.abs(t-times[j])?i:j;
}

function reading(metric,value) {
  if(!Number.isFinite(value))return 'No sample';
  if(metric==='dopplerFactor')return value.toFixed(11);
  if(metric==='delay')return value.toFixed(5)+' ms';
  return (value!==0&&Math.abs(value)<.1?value.toPrecision(5):value.toFixed(3))+' Hz';
}

// Rasterize axes, access bands and the complete trace only on data, metric or
// size changes. Playback touches two narrow strips and one interpolated dot.
export function linkChart(canvas,{seek}) {
  const bg=document.createElement('canvas'), base=bg.getContext('2d'), ctx=canvas.getContext('2d');
  const events=new AbortController();
  const on=(name,handler)=>canvas.addEventListener(name,handler,{signal:events.signal});
  const saved=['tabindex','role','aria-label','aria-valuenow','aria-valuemin','aria-valuemax','aria-valuetext']
    .map(name=>[name,canvas.getAttribute(name)]);
  const style={cursor:canvas.style.cursor,touchAction:canvas.style.touchAction};
  canvas.style.cursor='crosshair';
  canvas.style.touchAction='none';
  canvas.tabIndex=0;
  canvas.setAttribute('role','slider');
  let data,metric,layout,now,hover,drag,paintedX,paintedY,hoverIndex,lastAria;
  function render() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    layout=null;
    if(!w||!h)return;
    const dpr=Math.min(window.devicePixelRatio||1,2);
    bg.width=canvas.width=Math.round(w*dpr);
    bg.height=canvas.height=Math.round(h*dpr);
    for(const c of [base,ctx]) {
      c.setTransform(bg.width/w,0,0,bg.height/h,0,0);
      c.font='10px Plex, monospace';
      c.textBaseline='middle';
    }
    const times=data?.times,values=data?.[metric];
    const start=times?.[0],end=times?.[times.length-1];
    if(!values||!(end>start))return;
    const ticks=h>=190?4:2;
    let low=Infinity,high=-Infinity;
    for(const v of values)if(Number.isFinite(v)){low=Math.min(v,low);high=Math.max(v,high);}
    const valid=Number.isFinite(low);
    if(!valid)low=high=0;
    const pad=Math.max((high-low)*.07,metric==='dopplerFactor'?1e-10:1e-5);
    low-=pad;high+=pad;
    if(metric==='delay')low=Math.max(0,low);
    const precision=clamp(1-Math.floor(Math.log10((high-low)/ticks)),0,11);
    const axis=Array.from({length:ticks+1},(_,i)=>{
      const label=(high-(high-low)*i/ticks).toFixed(precision);
      return Number(label)===0?(0).toFixed(precision):label;
    });
    const left=valid?Math.ceil(Math.max(...axis.map(label=>base.measureText(label).width)))+12:36;
    const top=25,bottom=h-23,right=w-8;
    if(right-left<70||bottom-top<22)return;
    const x=t=>left+(right-left)*(t-start)/(end-start);
    const y=v=>bottom-(bottom-top)*(v-low)/(high-low);
    const timeAt=p=>start+(end-start)*clamp((p-left)/(right-left),0,1);
    layout={w,h,left,right,top,bottom,x,y,start,end,timeAt};
    base.fillStyle='#03101c77';base.fillRect(left,top,right-left,bottom-top);
    base.textAlign='right';base.fillStyle=muted;
    base.fillText('UTC',left-7,h-10);
    const day=end-start>=86400000 || utc(start).slice(0,10)!==utc(end).slice(0,10);
    const count=Math.max(1,Math.floor((right-left)/(day?103:78)));
    for(let i=0;i<=count;i++) {
      const t=start+(end-start)*i/count;
      base.textAlign=i===0?'left':i===count?'right':'center';
      base.fillStyle=muted;
      base.fillText(day?utc(t).slice(5,16):utc(t).slice(11,19),x(t),h-10);
      base.fillStyle='#b6d8ff19';base.fillRect(Math.round(x(t)),top,1,bottom-top);
    }
    base.textAlign='right';
    if(valid)axis.forEach((label,i)=>{
      const py=top+(bottom-top)*i/ticks;
      base.fillStyle=muted;base.fillText(label,left-7,py);
      base.fillStyle='#b6d8ff22';base.fillRect(left,Math.round(py),right-left,1);
    });
    const trace=new Path2D(),access=new Path2D();
    let drawing=false,first=null,hasAccess=false;
    for(let i=0;i<times.length;i++) {
      const v=values[i],finite=Number.isFinite(v);
      if(finite) {
        if(drawing)trace.lineTo(x(times[i]),y(v));else trace.moveTo(x(times[i]),y(v));
      }
      drawing=finite;
      if(finite&&data.visible?.[i]) {
        hasAccess=true;
        first??=i?x((times[i-1]+times[i])/2):left;
        if(i+1<times.length)continue;
      }
      if(first!=null) {
        const last=finite&&data.visible?.[i]?right:x((times[i-1]+times[i])/2);
        access.rect(first,top,Math.max(1,last-first),bottom-top);
        first=null;
      }
    }
    const baseline=metric==='dopplerFactor'?1:0;
    if(low<baseline&&high>baseline) {
      base.fillStyle='#b2cce74d';base.fillRect(left,y(baseline),right-left,1);
    }
    base.lineJoin='round';base.strokeStyle='#61a9be';base.lineWidth=1.25;base.stroke(trace);
    if(hasAccess) {
      base.save();base.clip(access);
      base.fillStyle='#50dbe42e';base.fillRect(left,top,right-left,bottom-top);
      base.fillStyle=cyan;base.fillRect(left,top,right-left,2);
      base.strokeStyle=cyan;base.lineWidth=2;base.stroke(trace);
      base.restore();
    }
    base.textAlign='left';base.fillStyle='#d9ebf7';
    base.fillText(labels[metric],5,10,w-101);
    base.textAlign='right';base.fillStyle=hasAccess?cyan:muted;
    base.fillText(hasAccess?'▰ In footprint':'No pass sampled',right,10);
    if(!valid) {
      base.textAlign='center';
      base.fillText('No trajectory samples',(left+right)/2,(top+bottom)/2);
    }
    canvas.setAttribute('aria-label',labels[metric]+'. Use the arrow keys to seek.');
    canvas.setAttribute('aria-valuemin',String(start));
    canvas.setAttribute('aria-valuemax',String(end));
    ctx.drawImage(bg,0,0,w,h);
    paintedX=paintedY=hoverIndex=lastAria=undefined;
    sync(now??start);
  }

  function sync(timeMs) {
    now=timeMs;
    if(!layout)return;
    const {w,h,x,y,top,bottom,start,end}=layout;
    const {times}=data,values=data[metric];
    const t=clamp(now,start,end);
    const i=nearest(times,t);
    const active=now>=start&&now<=end;
    const px=active?Math.round(x(t)*2)/2:null;
    const j=t===times[i]?i:t<times[i]?i-1:i+1;
    const v=j===i?values[i]:values[i]+(values[j]-values[i])*(t-times[i])/(times[j]-times[i]);
    const py=active&&Number.isFinite(v)?Math.round(y(v)*2)/2:null;
    if(i!==lastAria) {
      lastAria=i;
      canvas.setAttribute('aria-valuenow',String(times[i]));
      canvas.setAttribute('aria-valuetext',utc(times[i]).slice(0,19)+' UTC · '+reading(metric,values[i]));
    }
    if(px===paintedX&&py===paintedY&&hoverIndex===hover)return;
    if(hoverIndex!=null||hover!=null) {
      ctx.clearRect(0,0,w,h);ctx.drawImage(bg,0,0,w,h);
    } else if(paintedX!=null) {
      ctx.save();ctx.beginPath();ctx.rect(Math.floor(paintedX)-6,0,13,h);ctx.clip();
      ctx.clearRect(0,0,w,h);ctx.drawImage(bg,0,0,w,h);ctx.restore();
    }
    if(active) {
      ctx.fillStyle=gold;ctx.fillRect(px-.65,top-2,1.3,bottom-top+4);
      if(py!=null) {
        ctx.beginPath();ctx.arc(px,py,3.5,0,Math.PI*2);ctx.fill();
        ctx.strokeStyle='#071728';ctx.lineWidth=1.3;ctx.stroke();
      }
    }
    if(hover!=null) {
      const at=times[hover];
      ctx.fillStyle='#d8eeff99';ctx.fillRect(x(at),top,1,bottom-top);
      ctx.clearRect(0,0,w,18);
      ctx.fillStyle=data.visible?.[hover]?cyan:'#e1edf8';
      ctx.fillText(utc(at).slice(5,23)+' UTC · '+reading(metric,values[hover]),5,10,w-10);
    }
    paintedX=px;paintedY=py;hoverIndex=hover;
  }

  function point(e) {
    if(!layout)return;
    const box=canvas.getBoundingClientRect();
    const t=layout.timeAt((e.clientX-box.left)*layout.w/box.width);
    hover=nearest(data.times,t);
    if(drag===e.pointerId) {
      sync(Math.round(t));
      seek(Math.round(t));
    } else sync(now);
  }
  on('pointerdown',e=>{
    if(!layout||e.button!==0||!e.isPrimary)return;
    drag=e.pointerId;canvas.setPointerCapture(drag);point(e);
  });
  on('pointermove',e=>{if(e.isPrimary)point(e);});
  function clear() {drag=hover=undefined;sync(now);}
  on('lostpointercapture',clear);
  on('pointerleave',()=>{if(drag==null)clear();});
  on('keydown',e=>{
    if(!layout)return;
    const step={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key];
    const {times}=data;
    const i=e.key==='Home'?0:e.key==='End'?times.length-1:step?nearest(times,now)+step:null;
    if(i==null)return;
    e.preventDefault();e.stopPropagation();hover=undefined;
    const t=times[clamp(i,0,times.length-1)];
    sync(t);seek(t);
  });
  const resize=new ResizeObserver(render);
  resize.observe(canvas);
  return {
    draw(samples,key) {data=samples;metric=key;hover=undefined;render();},
    sync,
    destroy() {
      resize.disconnect();events.abort();layout=data=null;
      bg.width=bg.height=1;
      Object.assign(canvas.style,style);
      for(const [key,value] of saved)if(value==null)canvas.removeAttribute(key);else canvas.setAttribute(key,value);
    },
  };
}
