// Pure plan and projection functions are also used by the design worker.
// Renderers and all DOM access are deferred to mountReportMap.
import {conversionFactor,compatibleUnits} from './unit-catalog.mjs';

const ramps={
  Estuary:['#263858','#1e607f','#188e9a','#6dd5b9','#ffe7a0'],
  Diverging:['#ff9064','#ab6259','#263653','#239c9c','#90f5d4'],
  Ember:['#2f275e','#754086','#c15a74','#fc9858','#fff1a4'],
  Ice:['#1c285f','#2954a5','#2e92bd','#57d5db','#ecf9eb']
};
const isColor=s=>typeof s==='string'&&/^#[0-9a-f]{6}$/i.test(s);
const number={type:'number'};
const name={type:'string',minLength:1};
const optional={type:'string'};
const schema={
  latitude:{...name,description:'Numeric geodetic latitude field in angular units.'},
  longitude:{...name,description:'Numeric east longitude field in angular units.'},
  value:{...name,description:'Numeric value field. Use output IDs after projection and grouping.'},
  height:{...optional,description:'Optional height field with length units. Empty string means ground.'},
  label:{...optional,description:'Optional per-site label field.'},
  time:{...optional,description:'Optional UTC time field.'},
  clock:{type:'boolean',description:'Follow the Studio clock. Off by default. Omit atMs to show all rows when off.'},
  atMs:{type:'integer',minimum:-8640000000000000,maximum:8640000000000000,
    description:'Inspect a fixed UTC instant in Unix milliseconds instead of following the clock.'},
  interpolation:{type:'string',enum:['nearest','previous','linear'],
    description:'Choose nearest (default, earlier on ties), hold the previous sample, or interpolate only matching unmasked stationary locations.'},
  gapSeconds:{type:'number',exclusiveMinimum:0,
    description:'Maximum distance to a sample for nearest or previous, or maximum bracket duration for linear. Omit for no gap limit.'},
  levelKm:{...number,description:'Only show this altitude in kilometers. Omit for all heights.'},
  title:name,unit:name,digits:{type:'integer',minimum:1,maximum:17},
  colors:{type:'array',minItems:5,maxItems:5,items:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'}},
  range:{type:'string',enum:['auto','symmetric','fixed']},minimum:number,maximum:number,
  globe:{type:'boolean',description:'Also project the result on the main globe.'},
  shape:{type:'string',enum:['auto','points','cells'],description:'Auto recognizes complete global cell-center grids. Cells requires angular spans.'},
  widthDeg:{type:'number',exclusiveMinimum:0,maximum:360},
  heightDeg:{type:'number',exclusiveMinimum:0,maximum:180}
};
export function reportMapSchema(){
  return {type:'object',description:'Optional of_design.view.map using final result column IDs. Ranges use the requested display unit.',
    properties:structuredClone(schema),additionalProperties:false,examples:[
      {latitude:'latitude',longitude:'longitude',value:'coverage',unit:'%',range:'fixed',minimum:0,maximum:100,
        colors:[...ramps.Estuary],title:'Coverage',globe:true},
      {latitude:'phi',longitude:'lambda',value:'delta',range:'symmetric',colors:[...ramps.Diverging],shape:'points',clock:true,time:'time'},
      {latitude:'lat',longitude:'lon',value:'winds',time:'utc',clock:true,interpolation:'linear',gapSeconds:3600}
    ]};
}
function check(ok,message,key=''){
  if(!ok)throw Object.assign(Error(message),{code:'INVALID_REPORT_MAP',path:'view.map'+(key?'.'+key:''),
    hint:'Choose final result IDs with compatible units. See of_catalog section map.'});
}
function compatible(column,dest){
  if(column.type!=='number')return false;
  try{conversionFactor(column.unit,dest);return true;}catch{return false;}
}
function infer(columns,style){
  const find=(names,filter)=>columns.find(c=>filter(c)&&names.includes(c.id.toLowerCase()))?.id??
    columns.find(c=>filter(c)&&names.includes(c.sourceColumn?.toLowerCase()))?.id;
  const latitude=style.latitude??find(['latitude','lat'],c=>compatible(c,'deg'));
  const longitude=style.longitude??find(['longitude','lon','lng'],c=>compatible(c,'deg'));
  const inferredHeight=find(['heightkm','height','altitude'],c=>compatible(c,'km'));
  const height=style.height??inferredHeight??'';
  const clocks=columns.filter(c=>c.type==='time');
  const time=style.time??find(['time','utc'],c=>c.type==='time')??(clocks.length===1?clocks[0].id:'');
  const value=style.value??columns.find(c=>c.type==='number'&&![latitude,longitude,height,inferredHeight].includes(c.id))?.id;
  return {latitude,longitude,height,time,value};
}
export function resolveReportMap(columns,style={}){
  check(style&&typeof style==='object'&&!Array.isArray(style),'Choose an object for map settings.');
  for(const [key,x] of Object.entries(style)){
    const rule=Object.hasOwn(schema,key)&&schema[key];
    check(rule,'Unknown map setting '+key+'.',key);
    if(key==='colors')check(Array.isArray(x)&&x.length===5&&x.every(isColor),'Choose five #rrggbb colors from low to high.',key);
    else{
      check((rule.type==='integer'?Number.isInteger(x):typeof x===rule.type)&&
        (typeof x!=='number'||Number.isFinite(x))&&(!rule.minLength||x.trim())&&
        (!rule.enum||rule.enum.includes(x))&&!(x<rule.minimum||x>rule.maximum||x<=rule.exclusiveMinimum),
        'Invalid map setting '+key+'.',key);
    }
  }
  const lookup=new Map(columns.map(c=>[c.id,c]));
  check(lookup.size===columns.length,'Map column IDs must be unique.');
  const keys=infer(columns,style);
  const get=key=>lookup.get(keys[key]);
  for(const key of ['latitude','longitude'])check(get(key)&&compatible(get(key),'deg'),
    'Select a '+key+' field with angular units such as deg or rad.',key);
  check(keys.latitude!==keys.longitude,'Latitude and longitude must be different fields.','longitude');
  if(keys.height)check(get('height')&&compatible(get('height'),'km'),'Height requires a field with length units.','height');
  if(style.levelKm!=null)check(keys.height,'Choose a height field to select a level.','levelKm');
  if(keys.time)check(get('time')?.type==='time','Choose a UTC field to synchronize the map.','time');
  if(style.clock)check(keys.time,'Clock mode requires a UTC column.','clock');
  if(style.atMs!=null)check(keys.time&&!style.clock,'Pin a UTC frame or follow the clock. Choose one time mode.','atMs');
  if(style.interpolation!=null||style.gapSeconds!=null)
    check(style.clock||style.atMs!=null,'Follow the clock or pin a UTC instant to sample a time series.','interpolation');
  if(style.label)check(lookup.has(style.label),'The selected label field is unavailable.','label');
  const value=get('value');
  check(value?.type==='number','Choose a numeric field for marker color.','value');
  const unit=style.unit??value.unit??'1';
  check(unit===value.unit||compatible(value,unit),'The display unit is incompatible with '+value.id+'.','unit');
  const range=style.range??'auto',shape=style.shape??'auto';
  if(range==='fixed')check(Number.isFinite(style.minimum)&&Number.isFinite(style.maximum)&&style.minimum<style.maximum,
    'Enter increasing fixed legend limits in display units.','minimum');
  else check(style.minimum==null&&style.maximum==null,'Use a fixed range to specify limits.','range');
  if(shape==='cells')check(style.widthDeg&&style.heightDeg,'Enter both the width and height of a cell in degrees.','shape');
  else check(style.widthDeg==null&&style.heightDeg==null,'Choose Cells to specify angular spans.','shape');
  return {...style,...keys,label:style.label??'',clock:style.clock??false,globe:style.globe??true,shape,range,
    colors:[...(style.colors??(range==='symmetric'?ramps.Diverging:ramps.Estuary))],
    title:style.title??(value.name||value.id),digits:style.digits??4,unit};
}
function ramp(colors){
  const stops=colors.map(c=>parseInt(c.slice(1),16));
  return Array.from({length:257},(_,i)=>{
    const k=Math.min(3,Math.floor(i/64)),t=i/64-k;
    const channels=[16,8,0].map(s=>Math.round((stops[k]>>s&255)*(1-t)+(stops[k+1]>>s&255)*t));
    return '#'+channels.map(x=>x.toString(16).padStart(2,'0')).join('');
  });
}
function palette(sites,style){
  const {range,colors,digits,title,unit}=style,lookup=ramp(colors);
  let low=Infinity,high=-Infinity,valid=0,excluded=0;
  for(const site of sites){
    if(site.quality==='excluded')excluded++;
    if(!Number.isFinite(site.value))continue;
    low=Math.min(low,site.value);
    high=Math.max(high,site.value);
    valid++;
  }
  if(!valid){low=0;high=1;}
  if(range==='fixed'){low=style.minimum;high=style.maximum;}
  if(range==='symmetric'){high=Math.max(-low,high);low=-high;}
  const flat=low===high;
  const suffix=unit==='1'?'':' '+unit;
  function color(value){
    if(!Number.isFinite(value))return null;
    if(flat)return colors[2];
    if(value<=low)return colors[0];
    if(value>=high)return colors[4];
    const f=Number.isFinite(high-low)?(value-low)/(high-low):(value/2-low/2)/(high/2-low/2);
    return lookup[Math.round(f*256)];
  }
  return {low,high,valid,excluded,missing:sites.length-valid-excluded,
    title:title.length>15?title.slice(0,14)+'…':title,available:valid>0,
    colors:flat?Array(5).fill(colors[2]):colors,color,
    label:(v,detail)=>Number.isFinite(v)?Number(v.toPrecision(detail?Math.max(digits,10):digits))+suffix:'No data',
    valueOf:site=>site.value};
}
function cell(site,width,height){
  return {...site,west:site.longitude-width/2,east:site.longitude+width/2,
    south:Math.max(-90,site.latitude-height/2),north:Math.min(90,site.latitude+height/2)};
}
// Do not trust report order or infer a cell from the distance between
// filtered rows. Only exact, complete world grids can use the indexed raster.
function worldCells(sites){
  if(sites.length<2)return null;
  const longitudes=new Set();
  for(const site of sites)longitudes.add(site.longitude);
  const n=longitudes.size,m=sites.length/n;
  if(!Number.isInteger(m))return null;
  const width=360/n,height=180/m,cells=Array(sites.length);
  for(const p of sites){
    const x=(p.longitude+180)/width-.5,y=(p.latitude+90)/height-.5;
    const i=Math.round(x),j=Math.round(y),index=j*n+i;
    if(Math.abs(x-i)>1e-7||Math.abs(y-j)>1e-7||i<0||i>=n||j<0||j>=m||cells[index])return null;
    cells[index]=cell(p,width,height);
  }
  return cells;
}
function sampleTime(times,time,{interpolation='nearest',gapSeconds=Infinity}){
  if(!times.length)return {};
  if(!Number.isFinite(time))return {epoch:times[0]};
  let lo=0,hi=times.length;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2);
    if(times[mid]<time)lo=mid+1;else hi=mid;
  }
  const before=times[lo-1],after=times[lo],limit=gapSeconds*1000;
  if(time===after)return {epoch:after};
  if(interpolation==='linear'){
    if(before==null||after==null||after-before>limit)return {};
    return {epoch:time,before,after,fraction:(time-before)/(after-before)};
  }
  const epoch=interpolation==='previous'?before:
    before==null||time-before>after-time?after:before;
  return epoch!=null&&Math.abs(time-epoch)<=limit?{epoch}:{};
}

// A row can be on either side of a page boundary and in a different order in
// every frame. Only pair stationary locations, never the nearest moving point.
function alignFrames(left,right){
  const pairs=new Map();
  for(const [side,frame] of [left,right].entries())for(const site of frame){
    const key=site.latitude+','+site.longitude+','+site.heightKm;
    let pair=pairs.get(key);
    if(!pair)pairs.set(key,pair={});
    if(pair[side])pair.ambiguous=true;
    else pair[side]=site;
  }
  return [...pairs.values()];
}
function blendFrame(pairs,{epoch,fraction}){
  return pairs.map(pair=>{
    const a=pair[0],b=pair[1],base=a??b;
    const site={...base,time:epoch,sourceTime:base.time};
    if(a&&b){site.nextOffset=b.offset;site.nextTime=b.time}
    if(pair.ambiguous||!a||!b||a.quality||b.quality){
      site.value=null;
      site.quality=a?.quality==='excluded'||b?.quality==='excluded'?'excluded':'missing';
    }else site.value=a.value*(1-fraction)+b.value*fraction;
    return site;
  });
}
const timed=s=>s.clock||s.atMs!=null;
const projection=s=>JSON.stringify([s.latitude,s.longitude,s.height,s.value,s.label,s.unit,s.time,timed(s),s.levelKm]);
export function reportMapData(columns,style){
  const settings=resolveReportMap(columns,style);
  const {latitude,longitude,height,label,time,value,unit,levelKm}=settings,temporal=timed(settings);
  const units=new Map(columns.map(c=>[c.id,c.unit]));
  const factor=(id,to)=>units.get(id)===to?1:conversionFactor(units.get(id),to);
  const y=factor(latitude,'deg'),x=factor(longitude,'deg'),z=height?factor(height,'km'):1,k=factor(value,unit);
  const sites=[],frames=new Map(),levels=new Set();
  let input=0,invalid=0,other=0,epochs,scale,aligned;
  function append({rows,quality,offset=input}){
    check(offset===input,'Map data changed while loading. Reopen the frozen result.');
    for(let i=0;i<rows.length;i++){
      const row=rows[i],flags=quality?.[i],index=input++;
      const number=(key,multiplier)=>Number.isFinite(row[key])&&(!flags?.[key]||flags[key]==='valid')?row[key]*multiplier:NaN;
      const lat=number(latitude,y),lon=number(longitude,x),heightKm=height?number(height,z):0;
      const epoch=time?number(time,1):NaN;
      if(!Number.isFinite(lat)||Math.abs(lat)>90+1e-9||!Number.isFinite(lon)||lon< -180-1e-9||lon>360+1e-9||
        !Number.isFinite(heightKm)||temporal&&!Number.isFinite(epoch)){invalid++;continue;}
      if(height)levels.add(heightKm);
      if(levelKm!=null&&Math.abs(heightKm-levelKm)>1e-9){other++;continue;}
      const raw=number(value,k);
      check(![Infinity,-Infinity].includes(raw),'A map value overflowed during conversion. Choose another display unit.','unit');
      const site={offset:index,latitude:Math.max(-90,Math.min(90,lat)),
        longitude:lon>=180?lon-360:lon< -180?lon+360:lon,heightKm,value:Number.isFinite(raw)?raw:null};
      if(!Number.isFinite(raw))site.quality=flags?.[value]==='excluded'?'excluded':'missing';
      if(label&&row[label]!=null)site.label=String(row[label]);
      if(Number.isFinite(epoch))site.time=epoch;
      sites.push(site);
      if(temporal){
        if(!frames.has(epoch))frames.set(epoch,[]);
        frames.get(epoch).push(site);
      }
    }
    epochs=scale=aligned=null;
  }
  const times=()=>epochs??=[...frames.keys()].sort((a,b)=>a-b);
  const sample=t=>temporal?sampleTime(times(),settings.atMs??t,settings):{};
  function stepAt(t,direction){
    const list=times();
    let lo=0,hi=list.length;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(list[mid]<t||direction>0&&list[mid]===t)lo=mid+1;else hi=mid;
    }
    return list[direction>0?lo:lo-1];
  }
  function frame(t){
    const timing=sample(t),{epoch,before,after}=timing;
    let current=temporal?frames.get(epoch)??[]:sites;
    if(before!=null){
      if(aligned?.before!==before||aligned?.after!==after)
        aligned={before,after,pairs:alignFrames(frames.get(before),frames.get(after))};
      current=blendFrame(aligned.pairs,timing);
    }
    const cells=settings.shape==='cells'?current.map(p=>cell(p,settings.widthDeg,settings.heightDeg)):
      settings.shape==='auto'?worldCells(current):null;
    return {sites:current,cells:cells??[],targets:cells?[]:current,...timing,epoch,
      scale:scale??=palette(sites,settings),input,invalid,other,levels};
  }
  function restyle(style){
    const next=resolveReportMap(columns,style);
    check(projection(settings)===projection(next),'Reload rows after changing map data fields.');
    for(const key of Object.keys(settings))delete settings[key];
    Object.assign(settings,next);
    scale=null;
  }
  return {settings,append,frame,restyle,stepAt,epochAt:t=>sample(t).epoch};
}

export function mountReportMap(area,{ctx,table,total,view,read,onChange,onSelect,message}){
  const {el,input,select,btn}=ctx,{columns}=table;
  const name=c=>(c.name??c.id)+(c.unit&&c.unit!=='1'&&c.type!=='time'?' · '+c.unit:'')+'  ('+c.id+')';
  const options=(filter,placeholder)=>Object.fromEntries([
    ...(placeholder!==undefined?[['',placeholder]]:[]),...columns.filter(filter).map(c=>[c.id,name(c)])]);
  const line=parent=>el(parent,'div','','rd-line');
  const field=(parent,label,key,value,type='text',extra={})=>input(parent,label,'map-'+key,value,type,{required:false,...extra});
  const choice=(parent,label,key,values,initial)=>select(parent,label,'map-'+key,values,initial,true);
  const available=columns.filter(c=>compatible(c,'deg'));
  if(available.length<2){
    el(area,'p','Include latitude and longitude as two numeric columns with angular units. Use a spatial grid or two geodetic coordinates in degrees or radians.');
    return {dispose(){},sync(){},ready:Promise.resolve()};
  }
  const style=view.map??{},defaults=infer(columns,style);
  const primary=line(area);
  const value=choice(primary,'Color by','value',options(c=>c.type==='number'),defaults.value);
  const unit=choice(primary,'Color unit','unit',{},'');
  const range=choice(primary,'Range','range',{auto:'Fit all values',symmetric:'Center on zero',fixed:'Fixed bounds'},style.range??'auto');
  const fixed=line(area);
  const low=field(fixed,'Lower bound','minimum',style.minimum??'','number');
  const high=field(fixed,'Upper bound','maximum',style.maximum??'','number');
  const globe=field(primary,'2D / 3D layer','globe','','checkbox',{checked:style.globe??true});
  const clock=field(primary,'Follow UTC','clock','','checkbox',{checked:style.clock??false});
  const pin=field(primary,'Pin UTC','pin','','checkbox',{checked:style.atMs!=null});
  const sampling=line(area);
  const utc=t=>new Date(t).toISOString().slice(0,-1);
  const at=field(sampling,'Fixed time (UTC)','atMs',style.atMs==null?'':utc(style.atMs),'datetime-local',{step:.001});
  const previous=btn(sampling,'Previous sample',()=>step(-1));
  const next=btn(sampling,'Next sample',()=>step(1));
  const interpolation=choice(sampling,'Time sampling','interpolation',
    {nearest:'Nearest sample',previous:'Hold previous',linear:'Linear at fixed locations'},style.interpolation??'nearest');
  const gap=field(sampling,'Maximum gap (s)','gapSeconds',style.gapSeconds??'','number',{min:0,placeholder:'No limit'});
  interpolation.title='Linear blends the two closest times only at matching locations with valid samples at both times.';
  gap.title='Limit the time to the chosen sample or, for linear interpolation, the full interval between samples.';
  const details=el(area,'details','','rd-step');
  el(details,'summary','Location fields, markers and legend');
  const geo=line(details);
  const coordinates=options(c=>compatible(c,'deg'),'Choose angle');
  const latitude=choice(geo,'Latitude','latitude',coordinates,defaults.latitude??'');
  const longitude=choice(geo,'Longitude','longitude',coordinates,defaults.longitude??'');
  const height=choice(geo,'Altitude','height',options(c=>compatible(c,'km'),'Ground'),defaults.height);
  const level=field(geo,'Level (km)','levelKm',style.levelKm??'','number',{placeholder:'All'});
  const labels=line(details);
  const time=choice(labels,'UTC sample','time',options(c=>c.type==='time','None'),defaults.time);
  const label=choice(labels,'Site label','label',options(()=>true,'None'),style.label??'');
  const title=field(labels,'Legend title','title',style.title??'');
  const digits=field(labels,'Significant digits','digits',style.digits??4,'number',{min:1,max:17});
  const markers=line(details);
  const shape=choice(markers,'Geometry','shape',{auto:'Detect global grid',points:'Points',cells:'Fixed cells'},style.shape??'auto');
  const width=field(markers,'Width (°)','widthDeg',style.widthDeg??'','number',{min:0,max:360});
  const depth=field(markers,'Height (°)','heightDeg',style.heightDeg??'','number',{min:0,max:180});
  const colors=line(details);
  const preset=choice(colors,'Palette','palette',{'':'Custom',...Object.fromEntries(Object.keys(ramps).map(k=>[k,k]))},'');
  const stops=(style.colors??(style.range==='symmetric'?ramps.Diverging:ramps.Estuary)).map((color,i)=>
    field(colors,['Low','25%','Mid','75%','High'][i],'stop'+i,color,'color'));
  btn(colors,'Reverse',()=>replaceColors(stops.map(s=>s.value).reverse()));
  const controls=line(area);
  const apply=btn(controls,'Apply map',()=>applyStyle(true),'accept');
  const status=el(controls,'small');
  status.setAttribute('role','status');
  const canvas=el(area,'canvas','','rd-map-canvas');
  const foot=line(area),selection=el(foot,'small');
  const jump=btn(foot,'Show row',()=>selected&&onSelect?.({offset:selected.offset,time:selected.sourceTime??selected.time}));
  const jumpNext=btn(foot,'Later row',()=>selected&&onSelect?.({offset:selected.nextOffset,time:selected.nextTime}));
  jump.hidden=jumpNext.hidden=true;
  const camera={};
  let disposed=false,generation=0,model,viewer,layer,renderer,selected,drawn,cursor=ctx.project?.time;
  function configure(){
    fixed.hidden=range.value!=='fixed';
    fixed.style.display=fixed.hidden?'none':'';
    level.disabled=!height.value;
    pin.disabled=clock.disabled=!time.value;
    if(clock.disabled)clock.checked=pin.checked=false;
    sampling.style.display=clock.checked||pin.checked?'':'none';
    at.parentElement.style.display=previous.style.display=next.style.display=pin.checked?'':'none';
    width.disabled=depth.disabled=shape.value!=='cells';
  }
  const currentColumn=()=>columns.find(c=>c.id===value.value);
  function setUnits(display){
    const c=currentColumn();
    if(!c)return;
    const names=[...new Set([c.unit,...compatibleUnits(c.unit)])].filter(Boolean);
    unit.replaceChildren(...names.map(u=>new Option(u,u)));
    unit.value=names.includes(display)?display:c.unit;
    unit.dataset.previous=unit.value;
    title.placeholder=c.name??c.id;
  }
  function replaceColors(palette){
    palette.forEach((color,i)=>stops[i].value=color);
    preset.value=Object.keys(ramps).find(k=>ramps[k].every((color,i)=>color===stops[i].value))??'';
  }
  function settings(){
    const source=currentColumn();
    return resolveReportMap(columns,{
      latitude:latitude.value,longitude:longitude.value,height:height.value,label:label.value,time:time.value,
      ...(height.value&&level.value!==''&&{levelKm:level.valueAsNumber}),
      clock:clock.checked,globe:globe.checked,value:value.value,unit:unit.value,range:range.value,
      ...(pin.checked&&{atMs:at.valueAsNumber}),
      ...(pin.checked||clock.checked?{interpolation:interpolation.value,...(gap.value!==''&&{gapSeconds:gap.valueAsNumber})}:{}),
      ...(range.value==='fixed'&&{minimum:low.valueAsNumber,maximum:high.valueAsNumber}),
      shape:shape.value,...(shape.value==='cells'&&{widthDeg:width.valueAsNumber,heightDeg:depth.valueAsNumber}),
      title:title.value.trim()||source?.name||value.value,digits:digits.valueAsNumber,colors:stops.map(s=>s.value)
    });
  }
  function pick(site){
    selected=site;
    jump.hidden=!site||!onSelect;
    jumpNext.hidden=site?.nextOffset==null||!onSelect;
    jump.textContent=jumpNext.hidden?'Show row':'Earlier row';
    if(!site){selection.textContent='Select a sample to inspect its value and source row.';return;}
    const parts=[site.nextOffset==null?'Row '+(site.offset+1):'Rows '+(site.offset+1)+' and '+(site.nextOffset+1),
      site.label,Number(site.latitude.toPrecision(8))+'°, '+Number(site.longitude.toPrecision(8))+'°',
      site.heightKm?site.heightKm+' km':'',Number.isFinite(site.time)?new Date(site.time).toISOString():'',
      site.quality??drawn.scale.label(site.value,true)];
    selection.textContent=parts.filter(Boolean).join(' · ');
  }
  function overlay(next){
    if(layer===next)return;
    const old=layer;
    layer=next;
    ctx.reportLayer(layer??null);
    old?.dispose();
  }
  const fieldDoc={spec:{zoom:{}}};
  let earth,metric,previousSamples,timer,lastPaint=0,cooldown=0;
  const slot=Symbol('map index');
  function step(direction){
    const t=model?.stepAt(at.valueAsNumber,direction);
    if(t==null)return;
    at.value=utc(t);auto();
  }
  function draw(){
    clearTimeout(timer);timer=null;
    const start=performance.now();
    const frame=model.frame(cursor),{sites,scale,invalid,other,epoch}=frame;
    const {title,globe:showEarth}=model.settings;
    previous.disabled=model.stepAt(at.valueAsNumber,-1)==null;
    next.disabled=model.stepAt(at.valueAsNumber,1)==null;
    drawn=frame;
    let valid=0,excluded=0;
    for(const p of sites){
      if(Number.isFinite(p.value))valid++;
      else if(p.quality==='excluded')excluded++;
    }
    const info=[title,valid.toLocaleString()+' colored of '+sites.length.toLocaleString(),
      excluded&&excluded+' excluded',sites.length-valid-excluded&&(sites.length-valid-excluded)+' missing',
      invalid&&invalid+' invalid locations or times',other&&other+' at other levels',epoch!=null&&new Date(epoch).toISOString(),
      frame.before!=null&&'Linear between '+new Date(frame.before).toISOString()+' and '+new Date(frame.after).toISOString(),
      timed(model.settings)&&epoch==null&&'No sample within the selected time range or gap'];
    status.textContent=info.filter(Boolean).join(' · ');
    status.title=status.textContent;
    if(!frame.levels.size)level.title='';
    else{
      const sample=[];
      for(const value of frame.levels){sample.push(value);if(sample.length===5)break;}
      level.title='Heights in km · '+sample.join(', ')+(frame.levels.size>5?'…':'');
    }
    viewer.draw({cells:frame.cells,targets:frame.targets},scale);
    viewer.select(null);
    canvas.setAttribute('aria-description',status.textContent);
    pick(null);
    if(ctx.earthFields){
      const current=model.settings.value+' / '+model.settings.unit;
      const samples=frame.cells.length?frame.cells:sites;
      // Keep existing GPU geometry when the coordinates are unchanged. Its
      // samples belong to the original frame, so read the new values by slot.
      let layout=previousSamples?.length!==samples.length;
      for(let i=0;i<samples.length;i++){
        const p=samples[i],old=previousSamples?.[i];
        p[slot]=i;
        if(!layout)layout=p.latitude!==old.latitude||p.longitude!==old.longitude||p.heightKm!==old.heightKm||
          p.west!==old.west||p.east!==old.east||p.south!==old.south||p.north!==old.north;
      }
      const data={samples,points:!frame.cells.length,
        scale,read:p=>samples[p[slot]].value,title,unit:model.settings.unit,
        time:()=>epoch==null?timed(model.settings)?'No sample':'Frozen report':new Date(epoch).toISOString()};
      if(!earth)earth=ctx.earthFields.bind(fieldDoc,primary,data,showEarth,globe);
      else{
        if(frame.cells.length&&previousSamples?.length&&!Number.isFinite(previousSamples[0].west)&&fieldDoc.spec.zoom.earth?.mode==='points')
          fieldDoc.spec.zoom.earth.mode='cells';
        earth.update(data,layout||metric!==current,metric!==current);
        if(earth.enabled!==showEarth)earth.setVisible(showEarth);
      }
      previousSamples=samples;
      metric=current;
    }else overlay(showEarth&&valid?renderer.gridLayer(sites,scale):null);
    lastPaint=performance.now();cooldown=Math.max(33,Math.min(250,2*(lastPaint-start)));
  }
  async function applyStyle(changed){
    const token=++generation;
    try{
      const next=settings();
      apply.disabled=true;
      if(!model||projection(model.settings)!==projection(next)){
        const pending=reportMapData(columns,next);
        let offset=0,start=performance.now();
        while(offset<total){
          const page=await read(offset,1024);
          if(disposed||generation!==token)return;
          check(page.offset===offset&&page.total===total&&page.rows?.length&&
            (!table.revision||!page.summary?.table?.revision||page.summary.table.revision===table.revision),
            'The requested map pages do not share a single result revision.');
          pending.append(page);
          offset+=page.rows.length;
          check(offset<=total&&page.next===(offset===total?null:offset),'Invalid map page cursor.');
          if(performance.now()-start>=25){
            status.textContent='Loading '+offset.toLocaleString()+' / '+total.toLocaleString();
            await new Promise(resolve=>setTimeout(resolve,0));
            if(disposed||generation!==token)return;
            start=performance.now();
          }
        }
        model=pending;
      }else model.restyle(next);
      if(!viewer){
        const {createRegionMap}=await import('./region-map.mjs');
        if(disposed||generation!==token)return;
        viewer=createRegionMap(canvas,pick,camera);
      }
      if(next.globe&&!renderer)renderer=await import('./studio-layer.mjs');
      if(disposed||generation!==token)return;
      draw();
      view.map=structuredClone(next);
      if(changed)onChange?.(next);
      else message?.('Map · all '+total.toLocaleString()+' frozen rows. Select a site for its source row.');
    }catch(e){
      if(disposed||generation!==token)return;
      details.open=true;
      message?.(e.message,true);
      status.textContent=e.message;
      if(!viewer)canvas.hidden=true;
    }finally{
      if(!disposed&&generation===token){apply.disabled=false;canvas.hidden=!viewer;}
    }
  }
  function auto(){configure();return applyStyle(true);}
  value.onchange=()=>{
    setUnits();
    title.value='';
    if(range.value==='fixed')range.value='auto';
    return auto();
  };
  unit.onchange=()=>{
    const factor=conversionFactor(unit.dataset.previous,unit.value);
    for(const bound of [low,high])if(bound.value!=='')bound.value=String(bound.valueAsNumber*factor);
    unit.dataset.previous=unit.value;
    return auto();
  };
  range.onchange=()=>{
    if(range.value==='fixed'&&drawn?.scale.available){
      if(!low.value)low.value=String(drawn.scale.low);
      if(!high.value)high.value=String(drawn.scale.high);
    }
    return auto();
  };
  globe.onchange=interpolation.onchange=gap.onchange=at.onchange=auto;
  clock.onchange=()=>{if(clock.checked)pin.checked=false;return auto()};
  pin.onchange=()=>{
    if(pin.checked){
      clock.checked=false;
      at.value=utc(cursor??drawn?.epoch??ctx.project.start);
    }
    return auto();
  };
  time.onchange=height.onchange=shape.onchange=configure;
  preset.onchange=()=>{if(preset.value)replaceColors(ramps[preset.value]);};
  for(const stop of stops)stop.onchange=()=>{preset.value='';};
  setUnits(style.unit);
  configure();
  replaceColors(stops.map(s=>s.value));
  const ready=applyStyle(false);
  function sync(t){
    cursor=t;
    if(disposed||apply.disabled||!drawn||!model.settings.clock||model.epochAt(t)===drawn.epoch)return;
    const wait=lastPaint+cooldown-performance.now();
    if(model.settings.interpolation==='linear'&&wait>0){
      timer??=setTimeout(()=>{timer=null;sync(cursor)},Math.ceil(wait));
    }else draw();
  }
  return {ready,sync,
    dispose(){
      disposed=true;generation++;clearTimeout(timer);
      viewer?.destroy();
      ctx.earthFields?.remove(fieldDoc);
      overlay(null);
      model=viewer=drawn=previousSamples=null;
    }
  };
}
