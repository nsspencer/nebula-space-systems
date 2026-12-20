// Stored analysis definitions contain only configuration and graph identifiers.
// Statistics refer to finite samples, not to a time-weighted continuous curve.
const requireValue=(test,message)=>{if(!test)throw Error(message);};
const ref=s=>typeof s==='string'&&/^[\w:.-]{1,121}$/.test(s);
export const charts={line:'Time history',scatter:'XY scatter',histogram:'Histogram',cdf:'Cumulative distribution',stats:'Statistics',table:'Sample table'};
export function normalizeExplorations(entries){
  requireValue(Array.isArray(entries),'Provide a list of saved analysis views.');
  const ids=new Set();
  return entries.map(e=>{
    requireValue(e&&ref(e.id)&&!ids.has(e.id)&&ref(e.y)&&(!e.x||ref(e.x))&&(!e.interval||ref(e.interval)),'Check analysis view IDs and references.');
    ids.add(e.id);
    requireValue(typeof e.name==='string'&&e.name.trim()&&e.name.length<=100,'Name the analysis in 1–100 characters.');
    requireValue(Object.hasOwn(charts,e.kind)&&(e.kind!=='scatter'||e.x),'Choose a graph type and an X quantity for scatter plots.');
    const row={id:e.id,name:e.name.trim(),y:e.y,x:e.x||'',kind:e.kind,interval:e.interval||'',join:e.join===true,
      color:e.color??'#77dfd1',color2:e.color2??'#f7be74',unit:e.unit??'',xUnit:e.xUnit??'',scale:e.scale??'count'};
    if(e.sampling){
      requireValue(e.sampling==='y'||(e.sampling==='x'&&e.x),'Choose an axis that supplies sample times.');
      row.sampling=e.sampling;
    }
    requireValue([row.color,row.color2].every(v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v))&&
      [row.unit,row.xUnit].every(v=>typeof v==='string'&&v.length<=128)&&['count','percent','density'].includes(row.scale),'Invalid graph style or units.');
    for(const [key,base,min,max,integer] of [
      ['step',30,.1,86400],['eventStep',5,.1,86400],['bins',20,1,300,true],['digits',3,0,12,true],
      ['quantile',95,0,100],['width',2,.5,8],['radius',3,.5,10]]){
      const v=e[key]??base;
      requireValue(Number.isFinite(v)&&v>=min&&v<=max&&(!integer||Number.isInteger(v)),
        key+' must be '+(integer?'an integer ':'')+'between '+min+' and '+max+'.');
      row[key]=v;
    }
    for(const pair of [['start','end'],['low','high'],['left','right']]){
      const [a,b]=pair;
      if(e[a]==null&&e[b]==null)continue;
      requireValue((a==='start'?Number.isSafeInteger: Number.isFinite)(e[a])&&(a==='start'?Number.isSafeInteger: Number.isFinite)(e[b])&&
        e[b]>e[a]&&Number.isFinite(e[b]-e[a]),'Set both '+a+' and '+b+' in increasing order.');
      row[a]=e[a];row[b]=e[b];
    }
    return row;
  });
}
export function describeSamples(values,percentile=95){
  requireValue(Number.isFinite(percentile)&&percentile>=0&&percentile<=100,'Percentile must be between 0 and 100.');
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  const n=sorted.length,out={count:n,missing:values.length-n};
  if(!n)return out;
  let mean=0,m2=0,squares=0;
  for(let i=0;i<n;i++){
    const v=sorted[i],delta=v-mean;mean+=delta/(i+1);m2+=delta*(v-mean);squares+=v*v;
  }
  const quantile=q=>{
    const x=(n-1)*q/100,i=Math.floor(x);
    return sorted[i]+(x-i)*(sorted[Math.min(n-1,i+1)]-sorted[i]);
  };
  return {...out,min:sorted[0],max:sorted[n-1],mean,sd:Math.sqrt(Math.max(0,m2/n)),rms:Math.sqrt(squares/n),
    median:quantile(50),p05:quantile(5),p95:quantile(95),percentile:quantile(percentile)};
}
export function distribution(values,{kind='histogram',bins=20,scale='count',low,high}={}){
  const valid=values.filter(Number.isFinite);
  if(!valid.length)return [];
  if(kind==='cdf'){
    const sorted=valid.sort((a,b)=>a-b),rows=[];
    for(let j=0;j<sorted.length;){
      const x=sorted[j],i=j++;
      while(j<sorted.length&&sorted[j]===x)j++;
      rows.push([x,100*j/sorted.length,j-i]);
    }
    return rows;
  }
  requireValue(Number.isInteger(bins)&&bins>=1&&bins<=300,'Select 1–300 bins.');
  let a=low??valid.reduce((s,v)=>Math.min(s,v),Infinity),b=high??valid.reduce((s,v)=>Math.max(s,v),-Infinity);
  if(a===b&&low==null&&high==null){a-=Math.max(.5,Math.abs(b)*.01);b+=Math.max(.5,Math.abs(b)*.01);bins=1;}
  const step=(b-a)/bins;
  requireValue(Number.isFinite(step)&&step>0,'Choose an increasing range for the bins.');
  const counts=new Uint32Array(bins);
  for(const x of valid)if(x>=a&&x<=b)counts[Math.min(bins-1,Math.floor((x-a)/step))]++;
  return Array.from(counts,(n,i)=>[a+step*i,i===bins-1?b:a+step*(i+1),n,
    scale==='density'?n/(valid.length*step):scale==='percent'?100*n/valid.length:n]);
}
export function sampleSummary(result,view){
  const {times,series}=result;
  const y=series.find(s=>s.id===view.y),x=view.x&&series.find(s=>s.id===view.x);
  requireValue(y&&(!view.x||x),'The analysis source changed. Recompute the view.');
  const rows=times.map((t,i)=>[t,y.values[i],x?x.values[i]:null]);
  const eligible=rows.filter(r=>Number.isFinite(r[1])&&(view.kind!=='scatter'||Number.isFinite(r[2])));
  const stats=describeSamples(y.values,view.quantile);
  const dist=['cdf','histogram'].includes(view.kind)?distribution(y.values,view):[];
  const name=s=>s.name+(s.unit?' ('+s.unit+')':'');
  const raw=[['UTC',name(y),...(x?[name(x)]:[])],...rows.map(([t,b,a])=>[new Date(t).toISOString(),b,...(x?[a]:[])])];
  const statRows=[['Metric','Value','Unit'],...Object.entries(stats).map(([k,v])=>[k==='percentile'?'P'+view.quantile:k,v,['count','missing'].includes(k)?'samples':y.unit])];
  const data=view.kind==='histogram'?[['From ('+y.unit+')','To ('+y.unit+')','Samples','Height · '+view.scale],...dist]:
    view.kind==='cdf'?[[name(y),'At or below (%)','Occurrences'],...dist]:view.kind==='stats'?statRows:raw;
  return {rows,raw,eligible,dist,stats,statRows,data,x,y};
}

export function analysisPlot(host,model,d,seek){
  const {eligible,rows,dist,x,y}=model,scatter=d.kind==='scatter',time=d.kind==='line',hist=d.kind==='histogram';
  const make=(name,attrs={},label,parent=svg)=>{
    const tag=document.createElementNS('http://www.w3.org/2000/svg',name);
    for(const [k,v] of Object.entries(attrs))tag.setAttribute(k,v);
    if(label!=null)tag.textContent=label;
    parent.append(tag);return tag;
  };
  const svg=make('svg',{viewBox:'0 0 740 315',role:'img','aria-label':d.name+' · '+charts[d.kind]},null,host);
  const width=628,height=208,left=84,top=44,bottom=top+height;
  const label=f=>f.name+(f.unit?' · '+f.unit:'');
  const title=(s,n)=>s.length>n?s.slice(0,n-1)+'…':s;
  const fmt=v=>Number(v.toPrecision(5)).toString();
  const bounds=(values,a,b)=>{
    if(a!=null&&b!=null)return [a,b];
    let low=Infinity,high=-Infinity;
    for(const n of values)if(n!=null&&Number.isFinite(n)){low=Math.min(low,n);high=Math.max(high,n);}
    if(low===high){const pad=Math.max(1,Math.abs(low)*.05);low-=pad;high+=pad;}
    return [low,high];
  };
  const halfStep=Math.max(1,Math.round(500*d.step));
  const [x0,x1]=time?(rows.length===1?[rows[0][0]-halfStep,rows[0][0]+halfStep]:bounds(rows.map(r=>r[0]))):
    scatter?bounds(eligible.map(r=>r[2]),d.left,d.right):
    hist?[dist[0][0],dist.at(-1)[1]]:bounds(dist.map(r=>r[0]),d.low,d.high);
  const [y0,y1]=hist?[0,Math.max(...dist.map(r=>r[3]))||1]:d.kind==='cdf'?[0,100]:bounds(eligible.map(r=>r[1]),d.low,d.high);
  const px=v=>left+width*(v-x0)/(x1-x0),py=v=>bottom-height*(v-y0)/(y1-y0);
  const text=(x,y,s,anchor='start',fill='#abc0d2')=>make('text',{x,y,fill,'font-size':12,'font-family':'monospace','text-anchor':anchor},s);
  make('rect',{width:740,height:315,rx:7,fill:'#071423'});
  text(left,24,title(hist?{count:'Sample count',percent:'Share of valid samples (%)',density:'Density'}[d.scale]:
    d.kind==='cdf'?'At or below (%)':label(y),time||scatter?44:78),'start',d.color);
  text(left+width/2,303,title(time?'Time · UTC':label(scatter?x:y),80),'middle','#dce7f2');
  for(let i=0;i<=4;i++){
    const u=x0+i*(x1-x0)/4,v=y0+i*(y1-y0)/4;
    make('path',{d:'M'+px(u)+' '+top+'V'+bottom+'M'+left+' '+py(v)+'h'+width,stroke:'#284056',fill:'none'});
    text(left-9,py(v)+4,fmt(v),'end');
    const xt=time?new Date(u).toISOString().slice(x1-x0>=86400000?5:11,x1-x0<60000?23:19).replace('T',' '):fmt(u);
    text(px(u),bottom+22,xt,i===4?'end':i===0?'start':'middle');
  }
  const clipId='qplot-'+Math.random().toString(36).slice(2);
  const clip=make('clipPath',{id:clipId});make('rect',{x:left,y:top,width,height},null,clip);
  const g=make('g',{'clip-path':'url(#'+clipId+')'});
  if(hist){
    for(const [a,b,n,v] of dist){
      const rect=make('rect',{x:px(a)+.45,y:py(v),width:Math.max(.6,px(b)-px(a)-.9),height:bottom-py(v),fill:d.color,opacity:.8},null,g);
      make('title',{},fmt(a)+' – '+fmt(b)+' · '+n+' samples',rect);
    }
  }else if(scatter){
    const stride=Math.ceil(eligible.length/6500);
    const dot=i=>{
      const [t,b,a]=eligible[i];
      const circle=make('circle',{cx:px(a),cy:py(b),r:d.radius,fill:d.color,'fill-opacity':.65},null,g);
      make('title',{},new Date(t).toISOString()+' · '+fmt(a)+', '+fmt(b),circle);
      circle.onclick=()=>seek(t);
    };
    for(let i=0;i<eligible.length;i+=stride)dot(i);
    if((eligible.length-1)%stride)dot(eligible.length-1);
    if(stride>1)text(left+width,303,'Stride '+stride,'end',d.color2);
  }else{
    let path='',pen=false;
    if(time){
      // Reduce long traces by retaining both extrema per horizontal pixel.
      // Flush on missing values so decimation never draws through a data gap.
      let bucket=-1,lo,hi,previous=null,isolated,sparse='';
      const flush=()=>{
        if(!lo)return;
        for(const [t,b] of (lo===hi?[lo]:lo[0]<hi[0]?[lo,hi]:[hi,lo])){
          isolated=pen?null:[t,b];
          path+=(pen?'L':'M')+px(t).toFixed(2)+' '+py(b).toFixed(2);pen=true;
        }
        lo=hi=null;
      };
      // SVG move commands have no stroke. Give every isolated observation a
      // marker, including segments on either side of an excluded time range.
      const finishSegment=()=>{
        flush();
        if(isolated){
          const [t,b]=isolated;
          if(eligible.length>6500){
            // One SVG path avoids thousands of individual DOM elements.
            sparse+='M'+px(t).toFixed(2)+' '+py(b).toFixed(2)+'h0';
          }else{
            const dot=make('circle',{cx:px(t),cy:py(b),r:d.radius,fill:d.color},null,g);
            make('title',{},new Date(t).toISOString()+' · '+fmt(b),dot);
            dot.onclick=()=>seek(t);
          }
        }
        isolated=null;pen=false;
      };
      for(const row of rows){
        const [t,b]=row,bin=Math.floor(px(t));
        if(!d.join&&((previous!=null&&t-previous>1000*d.step+.5)||!Number.isFinite(b)))finishSegment();
        previous=t;
        if(!Number.isFinite(b))continue;
        if(bin!==bucket){flush();bucket=bin;}
        if(!lo||b<lo[1])lo=row;
        if(!hi||b>hi[1])hi=row;
      }
      finishSegment();
      if(sparse)make('path',{d:sparse,fill:'none',stroke:d.color,'stroke-width':2*d.radius,'stroke-linecap':'round'},null,g);
    }else{
      path='M'+left+' '+bottom;
      // Keep the first and last step in each half-pixel. A fixed row stride can
      // displace a large jump across an arbitrarily wide gap in the distribution.
      for(let i=0;i<dist.length;){
        const [q,p]=dist[i++];
        if(q<x0){if(i===dist.length||dist[i][0]>=x0)path='M'+left+' '+py(p).toFixed(2);continue;}
        if(q>x1)break;
        const column=Math.floor(px(q)*2),first=i;
        path+='H'+px(q).toFixed(2)+'V'+py(p).toFixed(2);
        while(i<dist.length&&dist[i][0]<=x1&&Math.floor(px(dist[i][0])*2)===column)i++;
        if(i>first)path+='H'+px(dist[i-1][0]).toFixed(2)+'V'+py(dist[i-1][1]).toFixed(2);
      }
      path+='H'+(left+width);
    }
    make('path',{d:path,fill:'none',stroke:d.color,'stroke-width':d.width,'stroke-linejoin':'round'},null,g);
  }
  if(!time&&!scatter)return {svg};
  const cursor=make('path',{d:'M0 '+top+'v'+height,stroke:d.color2,'stroke-width':1.5,'stroke-dasharray':'4 4','pointer-events':'none'},null,g);
  const readout=make('text',{x:left+width,y:24,fill:d.color2,'text-anchor':'end','font-size':12,'font-family':'monospace'});
  const point=e=>{
    const raw=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    if(raw.x<left||raw.x>left+width||raw.y<top||raw.y>bottom)return null;
    const a=x0+(raw.x-left)/width*(x1-x0);
    if(time)return Math.round(a);
    let nearest,dist=Infinity;
    for(const [t,b,x] of eligible){
      const D=(px(x)-raw.x)**2+(py(b)-raw.y)**2;
      if(D<dist){dist=D;nearest=t;}
    }
    return nearest;
  };
  const sync=t=>{
    let l=0,r=rows.length;
    while(l<r){const m=(l+r)>>1;if(rows[m][0]<t)l=m+1;else r=m;}
    if(l&&(!rows[l]||t-rows[l-1][0]<rows[l][0]-t))l--;
    const row=rows[l];
    const active=t>=rows[0][0]&&t<=rows.at(-1)[0]&&Math.abs(row[0]-t)<=halfStep;
    const xPos=time?px(t):active&&Number.isFinite(row[2])?px(row[2]):-20;
    cursor.setAttribute('transform','translate('+xPos+',0)');
    const value=Number.isFinite(row[1])?row[1].toFixed(d.digits):'Missing';
    readout.textContent=active?new Date(row[0]).toISOString().slice(11,d.step<1?23:19)+'  '+(value.length>22?fmt(row[1]):value):'';
  };
  svg.onclick=e=>{if(e.target.localName==='circle')return;const t=point(e);if(t!=null)seek(t);};
  svg.style.cursor='crosshair';
  return {svg,sync};
}
