import {reportMapSchema,resolveReportMap} from './report-map.mjs';
import {plotSchema,validatePlot,withChart,plotBudget,traceOutline} from './plot-schema.mjs';

const flag={type:'boolean'},text={type:'string',minLength:1};
const size={type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER};
const ids={type:'array',minItems:1,items:text,uniqueItems:true};
const color={type:'string',pattern:'^#[0-9a-fA-F]{6}$'};
const stroke={type:'string',enum:['auto','line','points','step','dash','both']};
const weight={type:'number',minimum:.5,maximum:6};
const bounds={type:'array',minItems:2,maxItems:2,items:{type:'number'}};
const title={...text,maxLength:120};
const chartFields={
  chart:plotSchema,
  column:{...text,description:'One numeric Y column. For an overlay use series instead.'},
  series:{...ids,description:'Numeric Y column IDs sharing one unit. Use separate panels for different units.'},
  x:{...text,description:'Numeric or UTC horizontal field. Defaults to table time, then one-based row.'},
  limits:{...bounds,description:'Fixed Y limits [low, high].'},
  xLimits:{...bounds,description:'Fixed X limits [low, high]. UTC limits use Unix milliseconds.'},
  stroke,weight,color:{...color,description:'Color of the first series.'},
  styles:{type:'object',description:'Style overrides keyed by Y column ID.',additionalProperties:{
    type:'object',additionalProperties:false,properties:{color,weight,stroke,...traceOutline}}}
};
const tableFields={
  fields:{...ids,description:'Ordered table column IDs.'},
  offset:{type:'integer',minimum:0,description:'Zero-based first row.'},
  count:{...size,description:'Rows to display. A rendered table must fit in its panel.'},
  digits:{type:'integer',minimum:1,maximum:17,description:'Significant digits in the table.'}
};
const map=reportMapSchema();
// The panel projection determines the destination, independently of Studio.
delete map.properties.globe;
delete map.examples;
map.description='Color a globe or map with a typed job. Use final result IDs and angular units. Track UTC with clock:true or pin atMs. Linear sampling needs matching stationary sites.';
export const liveViewFields={
  viewId:{...text,description:'Target an existing 2D or 3D pane by workspace view ID.'},
  placement:{type:'string',enum:['tab','compare','replace','float'],description:'Open a result in a new tab (default), compare beside another, replace a session tab or float the results group.'},
  tabId:{...text,description:'Result ID from of_live. Required for compare or replace. Optional with dismiss to close one session tab.'},
  title,...chartFields,...tableFields,
  map:{...map,description:'Map rows of this page in a report or dashboard. Set the initial camera with latitudeDeg, longitudeDeg and zoom. Keep both times on this page when interpolating.'},
  count:{...tableFields.count,maximum:500,description:'Rows per live result page. Default 120.'}
};
const camera={type:'object',additionalProperties:false,required:['projection'],properties:{
  projection:{type:'string',enum:['globe','map','plot','table']},longitude:{type:'number',minimum:-180,maximum:180},
  job:{...text,description:'Completed current typed job. Required for charts, tables and geographic overlays.'},
  title,...chartFields,...tableFields,map,
  latitude:{type:'number',minimum:-90,maximum:90},zoom:{type:'number',exclusiveMinimum:0},
  follow:{...text,description:'Vehicle ID, such as sat:25544. Centers on its subpoint.'},
  labels:flag,tracks:flag,vehicles:flag,sites:flag,grid:flag,imagery:flag,
  trailSeconds:{type:'number',minimum:0},samples:size,
}};
export const renderFields={
  mode:{type:'string',enum:['estimate','start','preview']},job:text,
  format:{type:'string',enum:['png','apng','webm'],description:'Defaults to PNG for one frame and APNG for animation. WebM uses VP8 keyframes.'},
  quality:{type:'number',minimum:.1,maximum:1,description:'WebM only. Default .9. Lossy WebP encoding is capped at .99.'},
  width:{...size,minimum:320},height:{...size,minimum:180},views:{type:'array',minItems:1,items:camera},columns:size,
  time:{type:'integer',description:'UTC milliseconds. Defaults to scenario clock.'},end:{type:'integer',description:'Last UTC frame in milliseconds.'},
  frames:{...size,maximum:2147483647},fps:{...size,maximum:65535},vehicles:{type:'array',items:text,uniqueItems:true},
};
function invalid(message,path,code='INVALID_ARGUMENT'){
  throw Object.assign(Error(message),{code,path,hint:'Inspect of_results summary.table.columns and the of_render or of_view schema.'});
}
const palette=['#70e1ed','#ffc889','#c9a6ff','#91e9bf','#f6a5bb','#a9caff'];
export function indexedColumns(table){
  const columns=new Map(table.columns.map((c,index)=>[c.id,{...c,index}]));
  for(const c of columns.values())if(c.qualityColumn)c.qualityIndex=columns.get(c.qualityColumn)?.index;
  return columns;
}
export function chartSpec(table,v,path=''){
  const columns=indexedColumns(table);
  const key=v.x??table.time,x=columns.get(key);
  const numeric=c=>c&&['number','scalar'].includes(c.type);
  if(key&&!numeric(x)&&x?.type!=='time')invalid('Choose a numeric or UTC horizontal field.',path+'x','NO_TABLE');
  if(v.series&&v.column)invalid('Choose column or series.',path+'column');
  const ids=v.series??(v.column?[v.column]:[]);
  if(!ids.length)invalid('Select a numeric column or series.',path+'column');
  for(const k of Object.keys(v.styles??{}))if(!ids.includes(k))invalid('Style must name a displayed series.',path+'styles.'+k);
  for(const k of ['limits','xLimits'])if(v[k]&&!(v[k][0]<v[k][1]))invalid('Choose two increasing limits.',path+k);
  if(x?.type==='time'&&v.xLimits?.some(t=>Math.abs(t)>8.64e15))invalid('Invalid UTC axis limits.',path+'xLimits');
  const series=ids.map((id,i)=>{
    const field=columns.get(id),style=v.styles?.[id]??{};
    if(!numeric(field)||field===x)invalid('Choose a numeric Y field different from X. Check '+id+'.',path+(v.column?'column':'series'),'NO_TABLE');
    const stroke=style.stroke??v.stroke??'auto';
    return {field,color:style.color??(i===0?v.color:null)??palette[i%palette.length],weight:style.weight??v.weight??1.6,
      outlineColor:style.outlineColor??'#071323',outlineWidth:style.outlineWidth??0,
      stroke:stroke==='auto'?(field.interpolation==='hold'?'step':'line'):stroke};
  });
  if(new Set(series.map(s=>s.field.unit??'1')).size>1)invalid('Choose a common unit with of_transform or use separate panels.',path+'series');
  return {series,x,pass:columns.get('pass')};
}
export function tableSpec(table,v,total,path=''){
  if(v.offset!=null&&v.offset>=total)invalid('Choose an offset inside the result.',path+'offset');
  const columns=indexedColumns(table);
  return (v.fields??[...columns.keys()]).map(id=>{
    if(!columns.has(id))invalid('Unknown table column '+id+'.',path+'fields','NO_TABLE');
    return columns.get(id);
  });
}
export function validateLiveView(a){
  if(a.motion&&a.window!=='ride')invalid('Choose the ride window for motion.','motion');
  if(a.window==='ride'){
    if(!a.objectId?.startsWith('sat:'))invalid('Choose a scenario spacecraft, e.g. sat:25544.','objectId');
    for(const k of ['latitudeDeg','longitudeDeg','zoom','jobId','resultId'])if(a[k]!=null)invalid('Remove '+k+' for a ride.',k);
  }
  if(a.chart)withChart(a);
  const result=['plot','table','report','dashboard'].includes(a.window);
  const target=['compare','replace'].includes(a.placement)||a.window==='dismiss';
  if(target&&a.window!=='dismiss'&&!a.tabId)invalid('Choose a tabId from of_live to compare or replace.','tabId');
  if(a.map){
    if(!['report','dashboard'].includes(a.window))invalid('Use a dashboard or report to show a result map.','map');
    if((a.latitudeDeg==null)!==(a.longitudeDeg==null))invalid('Supply latitudeDeg and longitudeDeg together.','latitudeDeg');
  }
  for(const key of Object.keys(a)){
    if(!Object.hasOwn(liveViewFields,key))continue;
    const supported=key==='viewId'?['2d','3d','ride'].includes(a.window):key==='tabId'?target:
      result&&!(a.window==='table'&&Object.hasOwn(chartFields,key))&&!(a.window==='plot'&&['fields','digits'].includes(key));
    if(!supported)invalid('Remove '+key+' for this window.',key);
  }
}
export function renderSources(project,args,completed,current){
  return args.views?.map((v,k)=>{
    if(!v.job)return null;
    const owner=completed(v.job),path='views['+k+'].',table=owner.output.table;
    if(!current(owner)||owner.project.id!==project.id)invalid('Recompute this result for the current scenario.',path+'job','STALE');
    if(!table?.columns||!owner.total)invalid('Choose a nonempty typed result.',path+'job','NO_TABLE');
    // Preserve immutable chunks and study cases. Do not copy job inputs into the render request.
    return {table,total:owner.total,...(owner.type==='study'?{cases:owner.output.rows}:{chunks:owner.chunks})};
  });
}
export const tableCapacity=h=>Math.floor((h-54)/19);
export function renderPlan(project,args,plots){
  const {width=960,height=540,frames=1,fps=12,time=project.time,end=time,views=[{}],columns=Math.ceil(Math.sqrt(views.length))}=args;
  const format=args.format??(frames>1?'apng':'png');
  if(format==='png'&&frames>1||format==='apng'&&frames===1)invalid('Use PNG for stills and APNG for multiple frames.','format');
  if(format!=='webm'&&args.quality!=null)invalid('Quality applies to WebM only.','quality');
  if(format==='webm'&&(width>16383||height>16383))invalid('WebM dimensions must fit in a VP8 frame (16383 pixels per axis).','format');
  if(time<project.start||time>project.end||end<time||end>project.end||frames>1&&end===time||frames===1&&end!==time)
    throw Error('Choose frame times inside the scenario. Multiple frames need a later end time.');
  if(columns>views.length||width/columns<160||height/Math.ceil(views.length/columns)<120)throw Error('Each panel needs at least 160 by 120 pixels.');
  const w=Math.floor(width/columns),h=Math.floor(height/Math.ceil(views.length/columns));
  let plotBytes=0,chartScratch=0;
  for(const [k,v] of views.entries()){
    const source=plots?.[k],path='views['+k+'].';
    const fields=v.projection==='plot'?chartFields:v.projection==='table'?tableFields:null;
    for(const key of Object.keys(v)){
      if(['projection','title','job'].includes(key))continue;
      const supported=fields?Object.hasOwn(fields,key):!Object.hasOwn(chartFields,key)&&!Object.hasOwn(tableFields,key);
      if(!supported)invalid('Remove '+key+' for this projection.',path+key);
    }
    if((fields||v.map)&&!v.job)invalid('Provide a typed job for this panel.',path+'job');
    if(v.projection==='plot'){
      if(v.chart){
        withChart(v);
        if(source)validatePlot(source.table,v.chart,path+'chart');
        // Panels persist for animation, but the temporary chart, decoded rows
        // and staging canvas are disposed before preparing the next panel.
        plotBytes+=w*h*4;
        chartScratch=Math.max(chartScratch,w*h*4+plotBudget(v.chart,source?.total??0));
        continue;
      }
      if(source)chartSpec(source.table,v,path);
      else if(!v.column&&!v.series)invalid('Select column or series.',path+'column');
      const n=v.series?.length??1;
      if(n>Math.floor(w/80))invalid('Widen this panel or split the series across panels.',path+'series');
      plotBytes+=w*h*4+w*256*n;
    }else if(v.projection==='table'){
      if(source)tableSpec(source.table,v,source.total,path);
      if(v.fields?.length>Math.floor(w/80))invalid('Widen this panel or select fewer fields.',path+'fields');
      if(v.count>tableCapacity(h))invalid('Panel fits '+tableCapacity(h)+' data rows. Reduce count or increase height.',path+'count');
      plotBytes+=w*h*4;
    }else if(v.map){
      if(source){
        try{resolveReportMap(source.table.columns,v.map)}
        catch(e){e.path=path+(e.path??'map').replace(/^view\./,'');throw e}
        // Map points, cell bounds, epoch index and label data are retained across frames.
        plotBytes+=source.total*1024;
      }
    }else if(v.job)invalid('Include map settings to place a result on the map or globe.',path+'map');
  }
  const ids=new Set(project.records.map(r=>'sat:'+r[0]));
  for(const id of args.vehicles??[])if(!ids.has(id))throw Error('Unknown mission vehicle '+id);
  for(const view of views)if(view.follow&&(!ids.has(view.follow)||args.vehicles&&!args.vehicles.includes(view.follow)))throw Error('Include the camera target in the vehicle selection.');
  return {width,height,frames,columns,time,end,scratchBytes:width*height*24+8388608+plotBytes+chartScratch,secondsPerFrame:1/fps,format,
    ...(format==='webm'&&{quality:Math.min(.99,args.quality??.9)})};
}
