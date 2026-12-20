import {geoAnchor,geoKinds,normalizeEnvironment,normalizeGeometry} from './geography.mjs';
import {newId} from './scenario-contract.mjs';
const utc=t=>new Date(t).toISOString().slice(0,-1);
function parseUTC(iso){
  if(!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(iso))throw Error('Begin timed rows with a UTC date and time.');
  return Date.parse(iso.endsWith('Z')?iso:iso+'Z');
}
function vertices(text,timed){
  return text.trim().split(/\r?\n/).map((line,index)=>{
    const row=line.split(',').map(v=>v.trim());
    if(row.some(x=>!x))throw Error('Missing value on row '+(index+1)+'.');
    if(!timed)return row.map(Number);
    if(timed==='gaps')return row.map(parseUTC);
    const time=parseUTC(row.shift());
    return timed==='route'?[...row.map(Number),time]:[time,...row.map(Number)];
  });
}
function sample(kind,project){
  const a=project.start,b=project.end;
  const shape=kind==='route'?[[-76,37,0,a],[-75.5,38,0,Math.floor((a+b)/2)],[-76,39,0,b]]:
    kind==='line'?[[-77,37],[-76,38],[-74,39]]:[[-77,37],[-75,37],[-75,39],[-77,39]];
  return {kind,vertices:shape,limits:[[a,0,10],[b,0,30]]};
}
export function geoFields(ctx,host,geometry){
  const {el}=ctx,kind=geometry.kind,route=kind==='route';
  el(host,'p',route?'UTC, longitude, latitude, ellipsoid height in km. Great-circle interpolation stops at the last waypoint.':
    'One longitude, latitude pair per line. Optional third column for ellipsoid height in km. Pointing and access use the reference center. Use the boundary for grids or region conditions.');
  const area=el(el(host,'label',route?'Timed waypoints':'Vertices'),'textarea');
  area.name='vertices';area.rows=6;area.spellcheck=false;
  area.value=geometry.vertices.map(v=>(route?[utc(v[3])+'Z',...v.slice(0,3)]:v).join(', ')).join('\n');
  let limits,attitude,gaps,mount;
  if(route){
    const advanced=el(host,'details');
    el(advanced,'summary','Platform attitude, antenna mount & data gaps');
    advanced.open=!!(geometry.attitude||geometry.gaps||geometry.mountM);
    el(advanced,'p','Heading clockwise from true north, pitch positive nose up and roll positive right side down. One row holds a fixed orientation. Multiple rows interpolate only within their dates. Blank follows local north, east and zenith.');
    attitude=el(el(advanced,'label','UTC, heading °, pitch °, roll °'),'textarea');
    attitude.name='attitude';attitude.rows=3;attitude.spellcheck=false;
    attitude.value=(geometry.attitude??[]).map(([t,...v])=>[utc(t)+'Z',...v].join(', ')).join('\n');
    mount=el(el(advanced,'label','Radio phase center · forward, right, up in m'),'input');
    mount.name='mountM';mount.value=(geometry.mountM??[0,0,0]).join(', ');
    el(advanced,'p','Local RF antennas share this phase center and face deck-up at zero tilt. Geometric access uses the route origin. A gap removes this platform from the start time up to the end time.');
    gaps=el(el(advanced,'label','Data gaps · start UTC, end UTC'),'textarea');
    gaps.name='gaps';gaps.rows=2;gaps.spellcheck=false;
    gaps.value=(geometry.gaps??[]).map(row=>row.map(t=>utc(t)+'Z').join(', ')).join('\n');
  }
  if(kind==='volume'){
    limits=el(el(host,'label','UTC, floor km, ceiling km · linear between rows'),'textarea');
    limits.name='limits';limits.rows=4;
    limits.value=geometry.limits.map(([t,lo,hi])=>[utc(t)+'Z',lo,hi].join(', ')).join('\n');
  }
  const review=el(host,'p');
  const read=()=>normalizeGeometry({kind,vertices:vertices(area.value,route?'route':null),limits:limits&&vertices(limits.value,'volume'),
    ...(route&&{attitude:attitude.value.trim()?vertices(attitude.value,'attitude'):[],
      gaps:gaps.value.trim()?vertices(gaps.value,'gaps'):[],
      mountM:mount.value.trim()?vertices(mount.value)[0]:[0,0,0]})});
  function preview(){
    try{
      const shape=read(),point=geoAnchor(shape);
      review.textContent=shape.vertices.length+' vertices · '+(route?'Start':'Reference')+' '+point.latitude.toFixed(4)+'°, '+point.longitude.toFixed(4)+'°'+
        (route?' · '+(shape.attitude?.length??0)+' attitude rows · '+(shape.gaps?.length??0)+' gaps':'');
    }catch(error){review.textContent=error.message;}
  }
  for(const field of [area,limits,gaps,attitude,mount])if(field)field.oninput=preview;
  preview();
  return read;
}

export function insertGeography(ctx,kind){
  const {el,input,btn,project}=ctx;
  const w=ctx.windowFor('geography','Insert '+geoKinds[kind].toLowerCase());
  const name=input(w.body,'Name','name',geoKinds[kind]);
  const read=geoFields(ctx,w.body,sample(kind,project));
  el(w.body,'p','The editable example uses the scenario period. Replace the coordinates before applying.');
  btn(w.body,'Insert object',async()=>{
    const geometry=read(),id='geo-'+newId().slice(0,16);
    const next=structuredClone(ctx.snapshot());
    next.targets.push({id,label:name.value.trim(),geometry,...geoAnchor(geometry)});
    if(next.targetIndex<0)next.targetIndex=0;
    await ctx.change(next,'point:'+id,'Insert '+geoKinds[kind]);
    w.close();
  },'primary');
}
export function environmentFields(ctx,f,point){
  const {el,input,project}=ctx,e=point.environment;
  el(f,'p','Use a dated observation or forecast valid at this location. Outside the interval the provider reports missing data. The globe’s current cloud texture is never used for historical analysis.');
  const source=input(f,'Source and version','environmentSource',e?.source??'');
  const pair=el(f,'div','','sd-pair');
  const start=input(pair,'From UTC','environmentStart',utc(e?.start??project.start),'datetime-local',{step:.001});
  const end=input(pair,'Until UTC','environmentEnd',utc(e?.end??project.end),'datetime-local',{step:.001});
  const terrain=input(f,'Terrain height above ellipsoid · km','terrainKm',e?.terrainKm??'','number',{min:-12,max:12,step:'any'});
  const clouds=input(f,'Cloud fraction · %','cloudPct',e?.cloudPct??'','number',{min:0,max:100,step:'any'});
  for(const node of [source,terrain,clouds])node.required=false;
  el(f,'p','Leave a value empty if unknown. Clear both values to remove the observation. Use the Environment providers to build constraints.');
  return target=>{
    if(!terrain.value&&!clouds.value){delete target.environment;return;}
    target.environment=normalizeEnvironment({source:source.value,start:start.valueAsNumber,end:end.valueAsNumber,
      terrainKm:terrain.value?terrain.valueAsNumber:null,cloudPct:clouds.value?clouds.valueAsNumber:null});
  };
}
