// One offline renderer for the Studio panels, MCP and publication exports.
// No DOM, arbitrary CSS, active content, external references or remote fonts.
const ramps={
  viridis:['440154','414487','2a788e','22a884','7ad151','fde725'],
  ocean:['13264a','165888','0d9da8','50d9c8','e7fff0'],
  thermal:['330d51','882c80','d94765','ff864e','ffcd62','fffae1'],
  diverging:['305993','6ab7d6','f5f4ea','f5a267','b52e46']
};
export const figureKinds=['contour','surface','vector','covariance','distribution'];
export const figurePalettes=Object.keys(ramps);
const channels=['x','y','z','u','v','color','sliceBy'];
const natural={width:480,height:340,slice:0,selection:0,bins:1,levels:2};
const known=new Set([...channels,...Object.keys(natural),'title','kind','palette','azimuth','elevation','min','max','sigma']);
const check=(ok,message)=>{if(!ok)throw Object.assign(Error(message),{code:'INVALID_FIGURE'})};
const finite=Number.isFinite;
const clamp=(n,min=0,max=1)=>Math.min(max,Math.max(min,n));
const esc=v=>String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu,'\ufffd')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const clip=(s,n)=>n<=0?'':s.length>n?s.slice(0,n-1)+'…':s;
const px=n=>{check(finite(n),'Plot coordinates exceed floating point range. Rescale the input values.');return Math.round(n*100)/100};
const xy=p=>px(p.x)+','+px(p.y);
const label=f=>(f.name||f.id)+(f.type==='time'?' (UTC)':f.unit&&f.unit!=='1'?' ('+f.unit+')':'')+(f.frame?' · '+f.frame:'');
const colorOf=(colors,t)=>{
  const n=clamp(t)*(colors.length-1),i=Math.min(colors.length-2,Math.floor(n));
  let rgb='#';
  for(let j=0;j<6;j+=2){
    const a=parseInt(colors[i].slice(j,j+2),16),b=parseInt(colors[i+1].slice(j,j+2),16);
    rgb+=Math.round(a+(b-a)*(n-i)).toString(16).padStart(2,'0');
  }
  return rgb;
};
const number=n=>n===0?'0':Math.abs(n)<.001||Math.abs(n)>=100000?n.toExponential(2):String(+n.toPrecision(4));
const date=n=>finite(n)&&Math.abs(n)<=8.64e15?new Date(n).toISOString():String(n);
const timestamp=v=>typeof v==='string'?Date.parse(v):v;
const formatted=(value,field)=>field.type==='time'?date(value):finite(value)?number(value):String(value);

export function validateFigure(figure={}){
  check(figure&&typeof figure==='object'&&!Array.isArray(figure),'Use a figure settings object.');
  for(const [k,v] of Object.entries(figure)){
    check(known.has(k),'Unknown figure setting '+k+'.');
    if(k==='kind')check(figureKinds.includes(v),'Choose a supported figure kind.');
    else if(k==='palette')check(figurePalettes.includes(v),'Choose a supported color palette.');
    else if(k==='title'||channels.includes(k))check(k==='sliceBy'&&v===null||typeof v==='string'&&v.trim(),'Enter a valid '+k+'.');
    else if(Object.hasOwn(natural,k))check(Number.isSafeInteger(v)&&v>=natural[k],k+' must be an integer of at least '+natural[k]+'.');
    else check(finite(v),'Enter a finite '+k+'.');
  }
  const {min,max,width=960,height=600,sigma=2,elevation=30,levels=10,bins=1}=figure;
  check(sigma>0,'Sigma must be positive.');
  check(elevation>=-90&&elevation<=90,'Use an elevation from −90 to 90 degrees.');
  check(min==null||max==null||max>min,'The color maximum must exceed the minimum.');
  check(levels<=height&&bins<=width,'Use at most one band per pixel of height and one bin per pixel of width.');
  check(width*height<=16*1024*1024,'This export needs over 64 MiB for one RGBA frame. Reduce the dimensions.');
  return {...figure};
}

export function figureFields(data){
  check(Array.isArray(data?.columns)&&Array.isArray(data.rows),'Choose a typed dataset.');
  const fields=data.columns.map((field,index)=>({...field,type:field.type==='scalar'?'number':field.type,index}));
  const byId=new Map(fields.map(f=>[f.id,f]));
  let stride=data.rows.length;
  const axes=[];
  for(const [i,size] of (data.shape??[]).entries()){
    check(Number.isSafeInteger(size)&&size>0&&stride%size===0,'Shape and row count disagree.');
    stride/=size;
    const given=data.axes?.[i];
    const axis=typeof given==='string'?{id:given}:given??{};
    const id=axis.id??axis.name??'axis'+(i+1);
    const type=axis.type==='time'?'time':axis.values?.some(v=>!finite(v))?'text':'number';
    const field=byId.get(id)??{...axis,id,type,stride,size};
    if(field.index===undefined){fields.push(field);byId.set(id,field)}
    axes.push(field);
  }
  return {fields,axes};
}
function limits(lo,hi,step=1){
  if(lo===hi){const d=Math.max(Math.abs(lo)*1e-6,.5*step);lo-=d;hi+=d}
  check(hi>lo&&finite(hi-lo),'Invalid range. Change the scale or rescale the data.');
  return [lo,hi];
}
function extent(points,id,step){
  let lo=Infinity,hi=-Infinity;
  for(const p of points){lo=Math.min(lo,p[id]);hi=Math.max(hi,p[id])}
  return limits(lo,hi,step);
}
function valueAt(data,field,i){
  const status=data.quality?.[i]?.[field.id];
  if(status==='excluded'||status==='missing')return null;
  const index=field.stride?Math.floor(i/field.stride)%field.size:0;
  const value=field.index===undefined?(field.values?field.values[index]:index):data.rows[i]?.[field.index];
  return field.type==='time'?timestamp(value):value;
}
export function figureDefaults(data,settings={}){
  const {fields,axes}=figureFields(data);
  const numeric=fields.filter(f=>f.type==='number'||!f.type);
  const xy=fields.filter(f=>f.type==='time'||f.type==='number'||!f.type);
  const kind=settings.kind??(axes.length>=2&&numeric.length?'contour':xy.filter(f=>f.index!==undefined).length>=2?'covariance':'distribution');
  const slices=Object.hasOwn(settings,'sliceBy')?settings.sliceBy:axes.length>2?axes[0].id:undefined;
  const coords=xy.filter(f=>f.id!==slices),eligible=new Set(coords),spatial=axes.filter(f=>eligible.has(f));
  const grid=['contour','surface','vector'].includes(kind);
  const x=settings.x??(grid?spatial.at(-1)?.id:undefined)??coords[0]?.id;
  const y=settings.y??(grid?spatial.at(-2)?.id:undefined)??coords.find(f=>f.id!==x)?.id;
  const rest=numeric.filter(f=>![slices,x,y].includes(f.id));
  const u=settings.u??rest[0]?.id;
  const values={kind,x,...(kind!=='distribution'&&{y}),...(slices&&{sliceBy:slices}),
    ...(['contour','surface'].includes(kind)&&{z:settings.z??rest[0]?.id}),
    ...(kind==='vector'&&{u,v:settings.v??rest.find(f=>f.id!==u)?.id}),...settings};
  return Object.fromEntries(Object.entries(values).filter(([,v])=>v!==undefined));
}
function pointsFor(data,spec,budget){
  const {fields}=figureFields(data);
  const refs={};
  for(const key of channels)if(spec[key]){
    refs[key]=fields.find(f=>f.id===spec[key]);
    check(refs[key],'Missing '+key+' field '+spec[key]+'.');
  }
  const {kind,slice=0,selection}=spec;
  check(selection===undefined||selection<data.rows.length,'Selection must identify a source row.');
  check(!slice||refs.sliceBy,'Choose the slice dimension first.');
  const needs=kind==='distribution'?['x']:kind==='covariance'?['x','y']:kind==='vector'?['x','y','u','v']:['x','y','z'];
  if(spec.color&&['covariance','vector'].includes(kind))needs.push('color');
  for(const key of needs){
    const f=refs[key];
    check(f&&(!f.type||f.type==='number'||(['x','y'].includes(key)&&f.type==='time')),'Choose a numeric '+key+' field.');
  }
  const slices=new Map(),points=[],xs=new Set(),ys=new Set();
  let masked=0,excluded=0;
  for(let i=0;i<data.rows.length;i++){
    if(refs.sliceBy){
      const v=valueAt(data,refs.sliceBy,i);
      if(v==null||typeof v==='number'&&!finite(v))continue;
      if(!slices.has(v)){budget(80);slices.set(v,slices.size)}
      if(slices.get(v)!==slice)continue;
    }
    budget(240);
    const p={row:i};
    for(const key of needs)p[key]=valueAt(data,refs[key],i);
    if(['contour','surface'].includes(kind)){
      if(finite(p.x))xs.add(p.x);
      if(finite(p.y))ys.add(p.y);
    }
    if(!needs.every(k=>finite(p[k]))){
      if(needs.some(k=>data.quality?.[i]?.[refs[k].id]==='excluded'))excluded++;
      else masked++;
      continue;
    }
    if(kind==='vector')p.magnitude=Math.hypot(p.u,p.v);
    points.push(p);
  }
  budget(xs.size*80+ys.size*80);
  check(!refs.sliceBy||slice<slices.size,'Choose an available slice.');
  check(points.length,'This slice has no valid samples.');
  const value=refs.sliceBy?[...slices.keys()][slice]:undefined;
  const caption=refs.sliceBy?label(refs.sliceBy)+' = '+formatted(value,refs.sliceBy):'';
  return {points,refs,xs,ys,caption,slices:slices.size,masked,excluded};
}

// Preserve entirely masked rows and columns in the coordinate lattice so no
// cell is drawn across a gap. Iterate observed neighbors only for sparse grids.
function cellsFor({points,xs,ys},budget){
  const next=set=>{const a=[...set].sort((a,b)=>a-b);return new Map(a.map((v,i)=>[v,a[i+1]]))};
  const nx=next(xs),ny=next(ys),byX=new Map(),cells=[];
  budget(points.length*320);
  for(const p of points){
    let col=byX.get(p.x);
    if(!col)byX.set(p.x,col=new Map());
    check(!col.has(p.y),'Repeated grid coordinates. Choose distinct axes or select a slice dimension.');
    col.set(p.y,p);
  }
  for(const p of points){
    const r=byX.get(nx.get(p.x)),n=ny.get(p.y);
    if(r?.has(p.y)&&r.has(n)&&byX.get(p.x).has(n))cells.push([p,r.get(p.y),r.get(n),byX.get(p.x).get(n)]);
  }
  check(cells.length,'Choose a rectilinear grid with at least one complete 2 × 2 cell.');
  return cells;
}
const lerp=(a,b,t)=>a*(1-t)+b*t;
function clipped(vertices,threshold,over){
  const out=[];
  let a=vertices.at(-1);
  for(const b of vertices){
    if((b.z>=threshold)!==(a.z>=threshold)){
      const t=(threshold-a.z)/(b.z-a.z);
      out.push({x:lerp(a.x,b.x,t),y:lerp(a.y,b.y,t),z:threshold});
    }
    if((b.z>=threshold)===over)out.push(b);
    a=b;
  }
  return out;
}
function contours({cells,X,Y,levels,lo,hi,fill,budget,path}){
  // A common linear center resolves saddles identically for adjacent triangles.
  const bands=Array.from({length:levels},()=>[]);
  const band=z=>Math.min(levels-1,Math.floor(clamp((z-lo)/(hi-lo))*levels));
  for(const cell of cells){
    const corners=cell.map(p=>({x:X(p.x),y:Y(p.y),z:p.z}));
    const mid={x:(corners[0].x+corners[2].x)/2,y:(corners[0].y+corners[2].y)/2,z:corners.reduce((s,p)=>s+p.z/4,0)};
    for(let i=0;i<4;i++){
      const a=corners[i],b=corners[(i+1)%4],triangle=[a,b,mid];
      const first=band(Math.min(a.z,b.z,mid.z)),last=band(Math.max(a.z,b.z,mid.z));
      budget((last-first+1)*240);
      for(let j=first;j<=last;j++){
        let polygon=triangle;
        if(j>first)polygon=clipped(polygon,lerp(lo,hi,j/levels),true);
        if(j<last)polygon=clipped(polygon,lerp(lo,hi,(j+1)/levels),false);
        if(polygon.length>=3)bands[j].push('M'+polygon.map(xy).join('L')+'Z');
      }
    }
  }
  bands.forEach((segments,i)=>{
    if(!segments.length)return;
    const c=fill(lerp(lo,hi,(i+.5)/levels));
    path(segments.join(''),c,c,.78);
  });
}
function covariance(points,sigma){
  check(points.length>=2,'Covariance needs at least two valid pairs.');
  let n=0,mx=0,my=0,xx=0,yy=0,ab=0;
  for(const p of points){
    const dx=p.x-mx,dy=p.y-my;
    n++;mx+=dx/n;my+=dy/n;
    xx+=dx*(p.x-mx);yy+=dy*(p.y-my);ab+=dx*(p.y-my);
  }
  const sx=Math.sqrt(Math.max(0,xx/(n-1))),sy=Math.sqrt(Math.max(0,yy/(n-1))),cov=ab/(n-1);
  check([sx,sy,cov].every(finite),'Covariance overflow. Rescale the selected columns.');
  const rho=sx&&sy?clamp(cov/sx/sy,-1,1):null;
  const a=sx?cov/sx:0,b=Math.sqrt(Math.max(0,sy*sy-a*a));
  const ellipse=Array.from({length:129},(_,i)=>{
    const t=i*Math.PI/64;
    return {x:mx+sigma*sx*Math.cos(t),y:my+sigma*(a*Math.cos(t)+b*Math.sin(t))};
  });
  return {mx,my,sx,sy,cov,rho,ellipse};
}
function histogram(points,bins,[min,max]){
  const step=(max-min)/bins;
  const counts=Array.from({length:bins},(_,i)=>({min:min+i*step,max:i===bins-1?max:min+(i+1)*step,n:0}));
  let peak=0;
  for(const p of points){
    const i=clamp(Math.floor((p.x-min)/step),0,bins-1);
    p.bin=i;
    const bin=counts[i];bin.row??=p.row;
    peak=Math.max(peak,++bin.n);
  }
  return {counts,peak};
}
function projection(spec,bounds,xr,yr,zr){
  const a=((spec.azimuth??35)%360)*Math.PI/180,b=(spec.elevation??30)*Math.PI/180;
  const c=Math.cos(a),s=Math.sin(a),e=Math.sin(b),f=Math.cos(b);
  const {left,top,width,height}=bounds;
  const scale=.93*Math.min(width/(Math.abs(c)+Math.abs(s)),height/(Math.abs(e)*(Math.abs(c)+Math.abs(s))+.72*f));
  const unit=(x,[lo,hi])=>(x-lo)/(hi-lo)-.5;
  return p=>{
    const x=unit(p.x,xr),y=unit(p.y,yr),z=.72*unit(p.z,zr),away=x*s+y*c;
    return {x:left+width*.5+scale*(x*c-y*s),y:top+height*.5-scale*(away*e+z*f),depth:away*f-z*e};
  };
}

export function layoutFigure(data,figure={},{maxBytes=32*1024*1024}={}){
  let reserved=0;
  const budget=n=>{
    reserved+=n;
    check(reserved<=maxBytes,'Plot geometry exceeds its working memory budget. Filter the data, decrease levels or reduce the export size.');
  };
  check(Array.isArray(data?.rows)&&data.rows.length,'This dataset has no rows.');
  budget(2048+data.rows.length*48+(data.columns?.length??0)*240+(data.shape?.length??0)*240);
  const spec=figureDefaults(data,validateFigure(figure));
  const {width:W=960,height:H=600,kind,palette='viridis',levels=10,sigma=2}=spec;
  const grid=kind==='contour'||kind==='surface',bar=grid||kind==='vector'||kind==='covariance'&&spec.color;
  const values=pointsFor(data,spec,budget);
  const {points,masked,excluded,refs,caption,slices}=values;
  const cells=grid?cellsFor(values,budget):null;
  const stats={count:points.length,missing:masked,excluded,...(grid&&{cells:cells.length})};
  const left=Math.min(103,W*.17),top=78,right=W-(bar?Math.min(W*.23,145):39),bottom=H-83;
  const width=right-left,height=bottom-top;
  const colors=ramps[palette],fg='#d5e7ef',dim='#95b4c9',accent='#ffd795';
  const title=String(spec.title||data.name||'Scientific plot');
  budget(title.length*8);
  const kindTitle={covariance:'Sample covariance',distribution:'Distribution',surface:'Surface',contour:'Filled contours',vector:'Vector field'}[kind];
  const parts=[];
  const add=s=>{budget(80+s.length*3);parts.push(s)};
  const text=(x,y,t,size=13,color=dim,anchor='middle',rotation=0)=>{
    const rotate=rotation?' transform="rotate('+rotation+' '+px(x)+' '+px(y)+')"':'';
    add('<text x="'+px(x)+'" y="'+px(y)+'" text-anchor="'+anchor+'" font-size="'+size+'" fill="'+color+'"'+rotate+'>'+esc(t)+'</text>');
  };
  const path=(d,fill='none',stroke='none',w=1,opacity=1)=>add('<path d="'+d+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+w+'" opacity="'+opacity+'"/>');
  const circle=(x,y,r,fill,stroke='none',opacity=1)=>add('<circle cx="'+px(x)+'" cy="'+px(y)+'" r="'+r+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="1.8" opacity="'+opacity+'"/>');
  const rect=(x,y,w,h,c)=>add('<rect x="'+px(x)+'" y="'+px(y)+'" width="'+px(w)+'" height="'+px(h)+'" fill="'+c+'"/>');
  const hits=[];
  const hit=(p,x,y)=>hits.push({row:p.row,x,y});
  const selected=points.find(p=>p.row===spec.selection);
  const cov=kind==='covariance'?covariance(points,sigma):null;
  let xr=extent(points,'x'),yr=kind==='distribution'?[0,1]:extent(points,'y');
  const zr=grid?extent(points,'z'):null;
  const bins=spec.bins??Math.min(Math.ceil(Math.sqrt(points.length)),Math.floor(width/3));
  const hist=kind==='distribution'?histogram(points,bins,xr):null;
  if(cov){
    const {mx,my,sx,sy,rho,cov:xyCov}=cov;
    Object.assign(stats,{mx,my,sx,sy,rho,covariance:xyCov});
    xr=[Math.min(xr[0],mx-sigma*sx),Math.max(xr[1],mx+sigma*sx)];
    yr=[Math.min(yr[0],my-sigma*sy),Math.max(yr[1],my+sigma*sy)];
  }
  if(hist){yr[1]=hist.peak;stats.bins=hist.counts}
  const pad=kind==='vector'?.095:kind==='covariance'?.04:0;
  const X=v=>left+width*(pad+(1-2*pad)*(v-xr[0])/(xr[1]-xr[0]));
  const Y=v=>bottom-height*(pad+(1-2*pad)*(v-yr[0])/(yr[1]-yr[0]));
  const magnitude=kind==='vector'&&!spec.color;
  const field=magnitude?{id:'Magnitude',unit:refs.u.unit,frame:refs.u.frame}:grid?refs.z:refs.color;
  const scale=grid?zr:bar?extent(points,magnitude?'magnitude':'color'):[0,1];
  const [lo,hi]=limits(spec.min??scale[0],spec.max??scale[1]);
  const fill=v=>colorOf(colors,(v-lo)/(hi-lo));
  const color=p=>bar?fill(magnitude?p.magnitude:p.color):colorOf(colors,.72);
  const footer=[];
  add('<svg xmlns="http://www.w3.org/2000/svg" role="img" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" font-family="Segoe UI,Arial,sans-serif">');
  add('<title>'+esc(title)+'</title><desc>'+esc(kindTitle+' · '+caption+' · '+points.length+' valid samples')+'</desc>');
  rect(0,0,W,H,'#0a1423');
  text(24,32,clip(title,Math.floor((W-44)/12)),21,fg,'start');
  text(24,56,clip(kindTitle+(caption?'   /   '+caption:''),Math.floor((W-48)/7.5)),13,'#81cfcd','start');

  if(kind!=='surface'){
    rect(left,top,width,height,'#101f30');
    function ticks(range,coord,f,horizontal){
      const dt=range[1]-range[0];
      const count=Math.min(6,Math.max(2,Math.floor(horizontal?width/(f.type==='time'?110:85):height/54)),f.count?dt:Infinity);
      for(let i=0;i<=count;i++){
        const n=lerp(...range,i/count),q=px(coord(n));
        let t=number(n);
        if(f.type==='time'){
          const s=date(n);
          t=dt>=86400000?s.slice(0,10):dt>=10000?s.slice(11,19):s.slice(14,23);
        }
        path(horizontal?'M'+q+','+top+'V'+bottom:'M'+left+','+q+'H'+right,'none','#254056',1);
        if(horizontal)text(q,bottom+18,t,11.5);
        else text(left-9,q+4,t,11.5,dim,'end');
      }
      const name=label(f)+(f.type==='time'&&dt<86400000?' · '+date(range[0]).slice(0,10):'');
      if(horizontal)text(left+width/2,bottom+41,clip(name,Math.floor(width/7)),13,fg);
      else text(16,top+height/2,clip(name,Math.floor(height/7)),13,fg,'middle',-90);
    }
    ticks(xr,X,refs.x,true);ticks(yr,Y,refs.y??{id:'Count',count:true},false);
  }
  if(kind==='contour'){
    contours({cells,X,Y,levels,lo,hi,fill,budget,path});
    for(const p of points)hit(p,X(p.x),Y(p.y));
    footer.push(levels+' bands');
  }else if(kind==='surface'){
    const project=projection(spec,{left,top,width,height},xr,yr,zr);
    const projected=new Map(points.map(p=>[p,project(p)]));
    const faces=cells.map(cell=>({corners:cell.map(p=>projected.get(p)),z:cell.reduce((n,p)=>n+p.z/4,0),
      depth:cell.reduce((n,p)=>n+projected.get(p).depth,0)}));
    faces.sort((a,b)=>b.depth-a.depth);
    for(const face of faces)path('M'+face.corners.map(xy).join('L')+'Z',fill(face.z),'#142034',.55);
    for(const p of points){const q=projected.get(p);hit(p,q.x,q.y)}
    const corner=(i,j)=>project({x:xr[i],y:yr[j],z:zr[0]});
    const origin=corner(0,0),a=corner(1,0),b=corner(0,1);
    path('M'+xy(a)+'L'+xy(origin)+'L'+xy(b),'none','#afc3d3',1.2);
    text(a.x,a.y+12,'X',12,fg);text(b.x,b.y-4,'Y',12,fg);
    const span=(id,f,r)=>id+'   '+label(f)+'   '+formatted(r[0],f)+' … '+formatted(r[1],f);
    text(left+width/2,bottom+22,clip(span('X',refs.x,xr),Math.floor((width+65)/7)),12,fg);
    text(left+width/2,bottom+39,clip(span('Y',refs.y,yr),Math.floor((width+65)/7)),12,fg);
    footer.push('Az '+number(spec.azimuth??35)+'°   El '+number(spec.elevation??30)+'°');
  }else if(kind==='distribution'){
    const dx=width/bins;
    hist.counts.forEach((bin,i)=>{
      if(!bin.n)return;
      const y=Y(bin.n),x=left+dx*i;
      rect(x+.25,y,Math.max(.25,dx-.5),bottom-y,selected?.bin===i?accent:colorOf(colors,.25+.65*bin.n/yr[1]));
      hits.push({row:bin.row,x:x+dx*.5,y,bin:i});
    });
    footer.push(bins+' bins');
  }else if(kind==='covariance'){
    const {mx,my,rho,ellipse}=cov;
    const curve=ellipse.map(p=>xy({x:X(p.x),y:Y(p.y)})).join('L');
    path('M'+curve+'Z','#385579','none',1,.36);
    for(const p of points){
      const x=X(p.x),y=Y(p.y);hit(p,x,y);
      circle(x,y,points.length>1000?1.9:3.1,color(p),'none',.8);
    }
    path('M'+curve+'Z','none',accent,1.8);
    circle(X(mx),Y(my),4,'#18273a',accent);
    footer.push(number(sigma)+'σ   ρ '+(rho==null?'n/a':number(rho)));
  }else{
    const {u,v}=refs;
    check((u.unit??'1')===(v.unit??'1')&&(u.frame??'')===(v.frame??''),'Vector components must have matching units and frames.');
    let peak=0;
    for(const p of points)peak=Math.max(p.magnitude,peak);
    const length=Math.min(Math.min(width,height)*.085,.72*Math.sqrt(width*height/points.length));
    for(const p of points){
      const x=X(p.x),y=Y(p.y),c=color(p);hit(p,x,y);
      if(p.magnitude===0){circle(x,y,2.2,c);continue}
      const dx=p.u/peak*length,dy=-p.v/peak*length;
      const tip={x:x+dx,y:y+dy},k=Math.min(.45,6/Math.hypot(dx,dy));
      const wing=d=>xy({x:tip.x-k*(dx+d*dy),y:tip.y-k*(dy-d*dx)});
      path('M'+xy({x,y})+'L'+xy(tip)+'M'+wing(.56)+'L'+xy(tip)+'L'+wing(-.56),'none',c,1.65);
    }
    stats.maxMagnitude=peak;
    footer.push(u.id+', '+v.id+'   max '+number(peak)+' '+(u.unit??''));
  }
  if(selected&&!hist){
    const p=hits.find(h=>h.row===selected.row);
    circle(p.x,p.y,7,'none','#111e32');circle(p.x,p.y,5,'none','#fff5c0');
  }
  if(bar){
    const x=right+24,h=height/levels;
    for(let j=0;j<levels;j++)rect(x,top+height-h*(j+1),14,h+.04,colorOf(colors,(j+.5)/levels));
    for(let i=0;i<=4;i++)text(x+20,top+height*(1-i/4)+4,number(lerp(lo,hi,i/4)),11.5,dim,'start');
    text(x-5,top-13,clip(label(field),Math.floor((W-x)/7)),12,fg,'start');
    stats.colorLimits=[lo,hi];
  }
  const count=points.length+' valid'+(masked?' · '+masked+' missing':'')+(excluded?' · '+excluded+' excluded':'');
  if(spec.selection!==undefined)footer.unshift('Row '+spec.selection+(selected?'':' unavailable'));
  const status=footer.join('   ·   ');
  text(24,H-15,count,12,dim,'start');
  text(W-24,H-15,clip(status,Math.max(0,Math.floor((W-60)/7)-count.length)),12,accent,'end');
  add('</svg>');
  return {svg:parts.join(''),width:W,height:H,points:hits,stats,caption,slices,spec};
}
export function renderFigure(data,figure={},options){
  return layoutFigure(data,figure,options).svg;
}
