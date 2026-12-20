import {powerUnits} from './rf-spectrum.mjs';

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const palette=[[6,16,30],[24,53,89],[28,110,142],[57,200,194],[255,194,111],[255,248,208]];
const colors=Array.from({length:256},(_,i)=>{
  const t=i/255*(palette.length-1),j=Math.min(Math.floor(t),palette.length-2);
  return palette[j].map((c,k)=>Math.round(c+(palette[j+1][k]-c)*(t-j)));
});
const clock=(time,ms=false)=>new Date(time).toISOString().slice(11,ms?23:19);
const freq=(n,width)=>n.toFixed(clamp(1-Math.floor(Math.log10(width)),1,11));

function paintImage(grid,axis,bottom,range){
  const canvas=document.createElement('canvas');
  canvas.width=axis.bins;canvas.height=grid.times.length;
  const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(canvas.width,canvas.height);
  for(let i=0;i<grid.data.length;i++){
    const n=grid.data[i],color=Number.isFinite(n)?colors[clamp(Math.round(255*(n-bottom)/range),0,255)]:
      ((i%axis.bins+Math.floor(i/axis.bins))%8<2?[40,49,66]:[11,22,37]);
    const j=i*4;
    pixels.data[j]=color[0];pixels.data[j+1]=color[1];pixels.data[j+2]=color[2];pixels.data[j+3]=255;
  }
  ctx.putImageData(pixels,0,0);return canvas;
}

// Both canvases use an identical frequency axis. Cache the colored matrix
// at bin resolution and draw the current-time marker separately.
export function spectrumPlots(host,readout,seek){
  const trace=host.querySelector('.rf-trace'),fall=host.querySelector('.rf-fall');
  let config,axis,grid,row,profile,top,bottom,range,image,hover,raf,activeBin=0,activeRow=0,names=[];
  const sourceName=signal=>typeof signal.label==='number'?names[signal.label]:signal.label;
  function layout(canvas){
    const width=canvas.clientWidth,height=canvas.clientHeight;
    const left=width<390?57:76,right=width-14,top=canvas===trace&&(names.length>1||row?.contributions?.length>1)?26:7,lower=height-26;
    return {width,height,left,right,top,lower,w:right-left,h:lower-top};
  }
  function draw(canvas,waterfall){
    const {width,height,left,right,top:y0,lower,w,h}=layout(canvas);
    if(w<=1||h<=1)return;
    const ratio=Math.min(2,window.devicePixelRatio||1),r=Math.round;
    if(canvas.width!==r(width*ratio)||canvas.height!==r(height*ratio)){
      canvas.width=r(width*ratio);canvas.height=r(height*ratio);
    }
    const g=canvas.getContext('2d');
    g.setTransform(ratio,0,0,ratio,0,0);
    g.clearRect(0,0,width,height);if(!row)return;
    g.font='10px "IBM Plex Mono",monospace';g.textBaseline='middle';
    function line(x,y,u,v,color,stroke=1){
      g.beginPath();g.moveTo(x,y);g.lineTo(u,v);g.strokeStyle=color;g.lineWidth=stroke;g.stroke();
    }
    const y=v=>lower-(v-bottom)/range*h;
    const x=f=>left+w*(f-axis.min)/config.spanMHz;
    const n=grid.times.length;
    const stamp=t=>y0+h*((t-grid.times[0])/(grid.times[n-1]-grid.times[0])*(n-1)+.5)/n;
    if(!waterfall&&(names.length>1||row.contributions?.length>1)){
      const occupied=[];
      for(const signal of row.contributions??[]){
        const label=sourceName(signal);
        if(!label)continue;
        const color=typeof signal.label==='number'?['#70e0ee','#f5c689','#b9a8ff','#96edc2','#ffab98'][signal.label%5]:'#aec2d8';
        const xx=clamp(x(signal.centerMHz),left,right);
        const max=width<400?9:22,name=label.length>max?label.slice(0,max-1)+'…':label;
        const span=g.measureText(name).width;
        const start=clamp(xx-span/2,left,right-span),end=start+span;
        line(xx,y0-7,xx,y0,color,2);
        if(occupied.some(([a,b])=>start<b+5&&end>a-5))continue;
        occupied.push([start,end]);
        g.textAlign='left';g.fillStyle=color;g.fillText(name,start,10);
      }
    }
    g.fillStyle='#06101d';g.fillRect(left,y0,w,h);
    if(waterfall){
      g.imageSmoothingEnabled=false;g.drawImage(image,left,y0,w,h);
    }else if(row.responseBins){
      // A graded tint shows the actual filter transmission, including
      // asymmetric calibrated masks. The legend uses a separate power scale.
      g.fillStyle='#26517a';
      for(let i=0;i<axis.bins;i++){
        const a=Math.round(left+w*i/axis.bins),b=Math.round(left+w*(i+1)/axis.bins);
        g.globalAlpha=.4*row.responseBins[i];g.fillRect(a,y0,b-a,h);
      }
      g.globalAlpha=1;
    }else{
      const l=clamp(x(profile.rxMHz-profile.bandwidthMHz/2),left,right);
      const u=clamp(x(profile.rxMHz+profile.bandwidthMHz/2),left,right);
      g.fillStyle='#192f447d';g.fillRect(l,y0,u-l,h);
    }
    const divisions=waterfall?3:4;
    for(let i=0;i<=divisions;i++){
      const sample=r(i*(n-1)/divisions),t=grid.times[sample];
      const label=waterfall?clock(t,config.seconds<5&&width>390):(top-range*i/divisions).toFixed(1);
      const yy=waterfall?stamp(t):y0+h*i/divisions;
      line(left,yy,right,yy,'#afddff24');
      g.fillStyle='#9fb5c7';g.textAlign='right';g.fillText(label,left-7,yy);
    }
    const digits=freq(axis.centerMHz,axis.width).length;
    const m=Math.max(1,Math.min(6,Math.floor(w/(digits*7+21))-1));
    for(let i=0;i<=m;i++){
      const xx=left+w*i/m;
      line(xx,y0,xx,lower,'#afddff1e');
      g.fillStyle='#a8bfd2';g.textAlign=i===0?'left':i===m?'right':'center';
      g.fillText(freq(axis.min+config.spanMHz*i/m,axis.width),xx,lower+14);
    }
    g.save();g.beginPath();g.rect(left,y0,w,h);g.clip();
    if(waterfall){
      const yy=stamp(row.time);
      line(left,yy,right,yy,'#050e20be',3);
      line(left,yy,right,yy,'#fff2c8',1.1);
    }else{
      function series(values,color){
        g.beginPath();
        for(let i=0;i<axis.bins;i++)if(Number.isFinite(values[i])){
          const a=left+w*i/axis.bins,b=left+w*(i+1)/axis.bins,yy=y(values[i]);
          if(i===0||!Number.isFinite(values[i-1]))g.moveTo(a,yy);else g.lineTo(a,yy);
          g.lineTo(b,yy);
        }
        g.strokeStyle=color;g.lineWidth=1.7;g.stroke();
      }
      series(row.values,'#79e9f3');g.setLineDash([4,4]);series(row.base,'#f5c27e');g.setLineDash([]);
      if(row.missing||row.peakBin<0){
        g.fillStyle='#adc4d8';g.textAlign='center';
        g.fillText(row.missing?'Missing state at this epoch':'No bins inside the passband',left+w/2,y0+h/2);
      }
    }
    if(hover){
      const xx=left+w*(hover.i+.5)/axis.bins;
      line(xx,y0,xx,lower,'#fff9dfb0');
      if(waterfall&&hover.j!=null){
        const yy=stamp(grid.times[hover.j]);
        line(left,yy,right,yy,'#fff9dfb0');
      }
    }
    g.restore();
    if(waterfall){
      const yy=clamp(stamp(row.time),y0,lower);
      g.fillStyle='#ffd49b';g.beginPath();g.moveTo(left-5,yy-4);g.lineTo(left+2,yy);g.lineTo(left-5,yy+4);g.fill();
    }
  }
  function render(){
    raf=null;draw(trace,false);draw(fall,true);
    if(!row){readout.textContent='';return;}
    let text='Move across the trace to inspect a bin. Click a waterfall row to seek.';
    if(hover){
      const {i,j}=hover,time=j==null?row.time:grid.times[j],v=j==null?row.values[i]:grid.data[j*axis.bins+i];
      text=new Date(time).toISOString().slice(0,-1).replace('T',' ')+' UTC · '+
        freq(axis.min+(i+.5)*axis.width,axis.width)+' MHz · '+
        (Number.isFinite(v)?v.toFixed(3)+' '+powerUnits[config.units]:'Unavailable');
      if(j==null&&Number.isFinite(v)){
        const inBin=row.contributions?.filter(s=>s.low<axis.min+(i+1)*axis.width&&s.high>axis.min+i*axis.width);
        if(inBin?.length)text+=' · '+inBin.map(sourceName).join(', ');
      }
    }
    readout.textContent=text;
  }
  function schedule(){if(raf==null)raf=requestAnimationFrame(render);}
  const observer=new ResizeObserver(schedule);
  for(const canvas of [trace,fall]){
    observer.observe(canvas);
    function locate(e){
      if(!row)return null;
      const rect=canvas.getBoundingClientRect(),{left,top,w,h}=layout(canvas);
      const x=(e.clientX-rect.left-left)/w,y=(e.clientY-rect.top-top)/h;
      if(x<0||x>1||y<0||y>1)return null;
      return {i:Math.min(Math.floor(x*axis.bins),axis.bins-1),
        j:canvas===fall?Math.min(Math.floor(y*grid.times.length),grid.times.length-1):null};
    }
    canvas.onpointermove=e=>{hover=locate(e);schedule();};
    canvas.onpointerleave=canvas.onblur=()=>{hover=null;schedule();};
    canvas.onclick=e=>{
      hover=locate(e);
      if(hover){
        activeBin=hover.i;
        if(hover.j!=null){activeRow=hover.j;seek(grid.times[activeRow]);}
      }
      schedule();
    };
    canvas.onkeydown=e=>{
      if(!row||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Enter'].includes(e.key))return;
      e.preventDefault();
      if(e.key==='ArrowRight'||e.key==='ArrowLeft')activeBin=clamp(activeBin+(e.key==='ArrowRight'?1:-1),0,axis.bins-1);
      if(canvas===fall){
        if(e.key==='ArrowDown'||e.key==='ArrowUp')activeRow=clamp(activeRow+(e.key==='ArrowDown'?1:-1),0,grid.times.length-1);
        if(e.key==='Enter')seek(grid.times[activeRow]);
      }
      hover={i:activeBin,j:canvas===fall?activeRow:null};schedule();
    };
  }
  return {
    reset(){grid=row=image=hover=null;schedule();},
    set(data,options,xAxis,receiver,labels=[]){
      if(data.grid){
        names=labels;
        trace.setAttribute('aria-description',labels.length?'Paths from '+labels.join(', '):'Received spectrum');
        config=options;axis=xAxis;profile=receiver;grid=data.grid;
        const peak=Number.isFinite(grid.peak)?grid.peak:config.top;
        top=config.scale==='manual'?config.top:Math.ceil((peak+2)/5)*5;
        range=config.scale==='manual'?config.range:Math.min(250,Math.max(25,Math.ceil((top-grid.bottom+2)/5)*5));
        bottom=top-range;
        image=paintImage(grid,axis,bottom,range);
        activeBin=Math.floor(axis.bins/2);
        activeRow=clamp(Math.round((data.row.time-grid.times[0])*(grid.times.length-1)/(grid.times.at(-1)-grid.times[0])),0,grid.times.length-1);
        hover=null;
      }
      row=data.row;
      if(config.scale==='auto'&&Number.isFinite(row.peak)&&row.peak>top){
        top=Math.ceil((row.peak+2)/5)*5;
        range=Math.min(250,Math.max(range,top-bottom));bottom=top-range;
        image=paintImage(grid,axis,bottom,range);
      }
      schedule();return {bottom,top};
    },
    dispose(){observer.disconnect();cancelAnimationFrame(raf);}
  };
}
