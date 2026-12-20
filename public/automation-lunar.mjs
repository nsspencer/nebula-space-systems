// The discovery path imports only the native, data-only GUI schema.
import {lunarOrbitFields,lunarStationFields,lunarEvents,lunarFields,lunarRecipe} from './lunar-schema.mjs';

const earthFields=[
  ['semiMajorAxisKm','Semimajor axis · km',42164.17,6378.137],
  ['eccentricity','Eccentricity',0,0,1],['inclination','Inclination · °',0,0,180],
  ['raan','Ascending node · °',0],['argument','Argument of perigee · °',0],['anomaly','Mean anomaly · °',0]
];
const label=description=>({type:'string',minLength:1,description});
const object=properties=>({type:'object',properties,additionalProperties:false});
const utc=description=>({type:'integer',description:description+' · Unix UTC milliseconds'});
const params=fields=>Object.fromEntries(fields.map(([key,description,value,minimum,maximum])=>[key,{type:'number',
  description,default:value,...(minimum!=null&&{minimum}),...(maximum!=null&&{[key==='eccentricity'?'exclusiveMaximum':'maximum']:maximum})}]));
const defaults=fields=>Object.fromEntries(fields.map(([key,,value])=>[key,value]));
const tables=['samples','contacts','edges','chain','vectors'];
const settingsSchema=object({
  id:label('Prefix of generated Workbench IDs. Default moon or a variant of the saved design.'),
  name:label('Study name'),from:label('Saved lunar prefix from catalog. Start a new variant using its fixed controls.'),
  start:utc('Preview start, defaults to scenario start'),end:utc('Preview end, defaults to scenario end'),
  orbit:object(params(lunarOrbitFields)),station:object(params(lunarStationFields)),
  mask:{type:'number',minimum:0,maximum:90,default:0,description:'Lunar station elevation mask · °'},
  relayId:label('Existing Earth spacecraft such as sat:25544. Choose this or newRelay.'),
  newRelay:object({id:label('Unused sat:3 followed by nine digits. Defaults to the first available design ID.'),
    name:label('Earth relay name'),...params(earthFields)}),
  stepSeconds:{type:'number',minimum:.001,default:30,description:'Preview sample cadence, rounded to the nearest millisecond.'},
  searchSeconds:{type:'number',minimum:.001,default:15,description:'Independent event bracketing cadence. Halve to check convergence.'}
});
export function lunarTool(){
  return {name:'of_lunar',scope:'run',description:'[run] Lunar mission designer and contact preview. Use catalog for controls, relays, saved prefixes and example. Estimate or run with settings. Read samples with of_results. Open contacts, edges, chain or vectors via mode table. Mode recipe with settings or a current run job produces a document for of_commands without changing the mission.',
    inputSchema:structuredClone({...object({mode:{type:'string',enum:['catalog','estimate','recipe','run','table']},
      settings:settingsSchema,job:label('Original lunar run ID.'),
      table:{type:'string',enum:tables},offset:{type:'integer',minimum:0},count:{type:'integer',minimum:1}}),required:['mode']})};
}
const hint='Call of_lunar mode catalog and review the relay, orbit, station and preview interval.';
function requireInput(ok,message,path='settings'){
  if(!ok)throw Object.assign(Error(message),{code:'INVALID_LUNAR',path,hint});
}
const names=(id,base)=>base.find(x=>x.id===id);
function savedSettings(project,id){
  const nodes=project.lab?.nodes??[],find=key=>names(id+'-'+key,nodes);
  const height=find('altitudeKm'),elevation=find('stationElevationDeg'),range=find('relayRangeKm'),mask=find('station');
  const orbiter=names(height?.refs.orbiter,nodes),station=names(elevation?.refs.station,nodes);
  const report=names(id+'-report',project.lab?.reports??[]);
  requireInput(orbiter?.op==='lunarOrbit'&&station?.op==='lunarStation'&&range?.refs.relay,
    'Choose a saved lunar prefix with a complete orbiter, station and relay.','settings.from');
  requireInput(![orbiter,station,mask].some(n=>n?.links||Object.keys(n?.refs??{}).some(k=>k.startsWith('parameter-'))),
    'This profile has linked parameters. Run its existing report with of_run or supply fixed parameters for a new preview.','settings.from');
  return {name:orbiter.name.replace(/ · Orbiter$/,''),orbit:orbiter.params,station:station.params,
    mask:mask?.params.threshold,relayId:range.refs.relay,stepSeconds:report?.stepSeconds,searchSeconds:report?.selection?.eventStep};
}
function availableRelay(project){
  const used=new Set(project.records.map(r=>r[0]));
  let id=3000000000;
  while(used.has(String(id)))id++;
  requireInput(id<4000000000,'No free design IDs. Choose an existing relay.','settings.newRelay');
  return 'sat:'+id;
}
function catalog(project,{offset=0,count=50}){
  const total=project.records.length;
  const saved=(project.lab?.nodes??[]).filter(n=>n.op==='lunarValue'&&n.id.endsWith('-altitudeKm')).map(n=>n.id.slice(0,-11));
  return {epoch:project.epoch??project.start,start:project.start,end:project.end,offset,total,next:offset+count<total?offset+count:null,
    relays:project.records.slice(offset,offset+count).map(r=>({id:'sat:'+r[0],name:r[1],epoch:r[2]})),saved,
    schema:structuredClone(settingsSchema),fields:lunarFields,events:lunarEvents,tables,
    model:'Moon-centred GCRF two-body, DE440, IAU Moon spherical, Earth TEME relay. Samples and event search are independent.',
    example:{mode:'run',settings:{id:'moon',name:'Moon',orbit:defaults(lunarOrbitFields),station:defaults(lunarStationFields),
      newRelay:{id:availableRelay(project),name:'Earth relay',...defaults(earthFields)},stepSeconds:30,searchSeconds:15,mask:0}}};
}
function resolve(project,settings,allowCollision=false){
  const original=settings.from?savedSettings(project,settings.from):{};
  const {start=project.start,end=project.end}=settings,epoch=project.epoch??project.start;
  requireInput(start>=project.start&&end<=project.end&&end>start,'Choose an increasing interval inside the scenario.','settings.start');
  const name=(settings.name??original.name??'Moon').trim();
  const id=settings.id??(settings.from?settings.from+'-variant':'moon');
  requireInput(name&&!/[\x00-\x1f]/.test(name),'Enter a non-empty lunar study name.','settings.name');
  const orbit={...defaults(lunarOrbitFields),...original.orbit,...settings.orbit};
  const station={...defaults(lunarStationFields),...original.station,...settings.station};
  const mask=settings.mask??original.mask??0;
  const stepSeconds=Math.round(1000*(settings.stepSeconds??original.stepSeconds??30))/1000;
  const searchSeconds=Math.round(1000*(settings.searchSeconds??original.searchSeconds??15))/1000;
  const cfg={name,id,orbit,station,mask,start,end,epoch,stepSeconds,searchSeconds};
  requireInput(!(settings.relayId&&settings.newRelay),'Select an existing relay or define a new one.','settings.relayId');
  if(settings.newRelay){
    const {id:relayId=availableRelay(project),name:relayName='Earth relay',...elements}=settings.newRelay;
    requireInput(/^sat:3\d{9}$/.test(relayId),'Use sat:3 followed by nine digits.','settings.newRelay.id');
    requireInput(allowCollision||!project.records.some(r=>'sat:'+r[0]===relayId),
      'This relay ID exists. Reuse it through relayId or choose an unused ID.','settings.newRelay.id');
    const definition={sourceType:'keplerian',anomalyType:'mean',...defaults(earthFields),...elements};
    requireInput(definition.semiMajorAxisKm*(1-definition.eccentricity)>6378.137,
      'Choose a relay orbit with periapsis above Earth.','settings.newRelay.semiMajorAxisKm');
    requireInput(relayName.trim(),'Give the relay a name.','settings.newRelay.name');
    const relayCommand={action:'insert',kind:'vehicle',id:relayId,spec:{kind:'ideal',epoch:project.start,
      name:relayName.trim(),propagator:'two-body',definition}};
    return {...cfg,relay:null,relayCommand,relayId};
  }
  const relayId=settings.relayId??original.relayId;
  const relay=project.records.find(r=>'sat:'+r[0]===relayId);
  requireInput(relay,'Select an existing Earth relay by its sat: ID, or provide newRelay.','settings.relayId');
  return {...cfg,relay,relayCommand:null,relayId};
}

export async function planLunar(project,settings){
  const [{lunarEstimate},{checkOrbit,ephemerisAt}]=await Promise.all([import('./lunar-study.mjs'),import('./body-services.mjs')]);
  const cfg=resolve(project,settings);
  const {station}=cfg;
  requireInput(Math.abs(station.latitudeDeg)<=90&&Math.abs(station.longitudeDeg)<=180&&station.heightKm>=0,
    'Check latitude, longitude and station height above the lunar sphere.','settings.station');
  try{
    checkOrbit(cfg.orbit);
    ephemerisAt(cfg.start);ephemerisAt(cfg.end);
    const size=lunarEstimate(cfg);
    const publishable=[cfg.stepSeconds,cfg.searchSeconds].every(s=>s>=.1&&s<=86400);
    return {cfg,estimate:{...size,start:cfg.start,end:cfg.end,epoch:cfg.epoch,relayId:cfg.relayId,
      workbenchCadence:publishable,previewSubset:cfg.start!==project.start||cfg.end!==project.end,
      note:'Native workingMiB assumes retained samples. This worker emits pages of 512 rows. Contacts and event boundaries remain in memory. Halve searchSeconds to test short contacts.'}};
  }catch(e){requireInput(false,e.message);}
}
function recipe(project,cfg){
  requireInput([cfg.stepSeconds,cfg.searchSeconds].every(s=>s>=.1&&s<=86400),
    'Workbench report cadence is 0.1 to 86400 s. Choose compatible stepSeconds and searchSeconds for publication.','settings.stepSeconds');
  const document=lunarRecipe(cfg);
  const used=new Set(['nodes','groups','reports','grids'].flatMap(key=>(project.lab?.[key]??[]).map(n=>n.id)));
  for(const c of document.commands){
    if(c.kind==='vehicle')requireInput(!project.records.some(r=>'sat:'+r[0]===c.id),'This relay already exists. Use an existing relay with relayId.','settings.newRelay.id');
    else requireInput(/^[\w-][\w:.-]{0,120}$/.test(c.id)&&!/^(sat|point|coverage|output):/.test(c.id)&&!used.has(c.id),
      'Choose a distinct Workbench prefix. Invalid or existing ID '+c.id+'.','settings.id');
    requireInput(c.spec.name.length<=100,'Use a shorter name for the generated components.','settings.name');
  }
  return {document,reportId:cfg.id+'-report',relayId:cfg.relayId,epoch:cfg.epoch,start:project.start,end:project.end,
    previewSubset:cfg.start!==project.start||cfg.end!==project.end,
    note:'The new Workbench report follows the full scenario period. Review this document with of_commands mode preview before committing.'};
}

const measured=(id,name,unit,interpolation='linear')=>({id,name,type:'number',unit,interpolation});
const text=(id,name)=>({id,name,type:'text'});
const bool=(id,name)=>({id,name,type:'boolean',interpolation:'hold'});
const utcColumn=(id,name)=>({id,name,type:'time',unit:'ms'});
const time=utcColumn('time','UTC');
const frameNames={moonRelative:'Moon-centred GCRF',earthGcrf:'Orbiter Earth GCRF',earthTeme:'Orbiter Earth TEME',
  stationGcrf:'Station Earth GCRF',relayGcrf:'Relay Earth GCRF'};
const frames=Object.entries(frameNames);
const kinds=Object.keys(lunarEvents);
const contactColumns=[text('kind','Event ID'),text('condition','Condition'),
  utcColumn('start','Start UTC'),utcColumn('end','Stop UTC'),measured('durationS','Duration','s'),
  text('fromUTC','From UTC'),text('throughUTC','Through UTC'),text('revision','Run revision'),text('state','State')];
const iso=t=>new Date(t).toISOString();
function pageSink(meta,id,columns,progress){
  let batch=[];
  const table={id,total:0,columns};meta.push(table);
  function flush(){
    if(!batch.length)return;
    progress({table:id,chunk:{offset:table.total,count:batch.length,blob:new Blob([JSON.stringify(batch)],{type:'application/json'})}});
    table.total+=batch.length;batch=[];
  }
  return {flush,write(row){batch.push(row);if(batch.length===512)flush();}};
}
function intersect(stations,relays){
  const both=[];
  for(let i=0,j=0;i<stations.length&&j<relays.length;){
    const a=stations[i],b=relays[j],start=Math.max(a.start,b.start),end=Math.min(a.end,b.end);
    if(end>start)both.push({kind:'chain',start,end});
    if(a.end<=b.end)i++;
    if(b.end<=a.end)j++;
  }
  return both;
}

export async function lunarTables({cfg,revision},library,progress=()=>{}){
  const {analyzeLunar}=await import('./lunar-study.mjs');
  const tables=[],sink=(id,columns)=>pageSink(tables,id,columns,progress);
  const samples=sink('samples',[time,...Object.entries(lunarFields).map(([key,[name,unit]])=>
    measured(key,name,unit,key==='longitudeDeg'?'nearest':'linear')),
    ...kinds.map(k=>bool(k,lunarEvents[k][0])),bool('chain','Station and relay')]);
  const contacts=sink('contacts',contactColumns);
  const edges=sink('edges',[time,text('kind','Event ID'),text('condition','Condition'),
    measured('offsetS','Seconds from start','s'),bool('entered','Entry')]);
  const chain=sink('chain',contactColumns);
  const vectors=sink('vectors',[time,...frames.flatMap(([key,name])=>['X','Y','Z'].map(c=>measured(key+c,name+' '+c,'km')))]);
  const solved=analyzeLunar(cfg,library,{retain:false,progress,sample(time,values){
    const row={time},xyz={time};
    for(const k of Object.keys(lunarFields))row[k]=values[k];
    for(const k of kinds){
      const [,quantity,relation]=lunarEvents[k],threshold=k==='station'?cfg.mask:0;
      row[k]=relation==='gte'?row[quantity]>=threshold:row[quantity]<=threshold;
    }
    row.chain=row.station&&row.relay;
    for(const [key] of frames)for(const [i,c] of ['X','Y','Z'].entries())xyz[key+c]=values[key][i];
    samples.write(row);vectors.write(xyz);
  }});
  samples.flush();vectors.flush();
  const events=[],boundary=[],byKind={};
  for(const kind of kinds){
    let start=solved.initial[kind]?solved.start:null;
    const spans=byKind[kind]=[];
    for(const [offsetS,entered] of solved.events[kind]){
      const time=solved.start+Math.round(offsetS*1000);
      boundary.push({time,kind,condition:lunarEvents[kind][0],offsetS,entered});
      if(entered)start=time;
      else{spans.push({kind,start,end:time});start=null;}
    }
    if(start!=null&&start<solved.end)spans.push({kind,start,end:solved.end});
    for(const span of spans)events.push(span);
  }
  for(const edge of boundary.sort((a,b)=>a.time-b.time))edges.write(edge);
  const writeInterval=({kind,start,end},out)=>out.write({kind,condition:lunarEvents[kind]?.[0]??'Station and relay',start,end,
    durationS:(end-start)/1000,fromUTC:iso(start),throughUTC:iso(end),revision,state:'frozen'});
  for(const span of events.sort((a,b)=>a.start-b.start))writeInterval(span,contacts);
  byKind.chain=intersect(byKind.station,byKind.relay);
  for(const span of byKind.chain)writeInterval(span,chain);
  contacts.flush();edges.flush();chain.flush();
  const durations=Object.fromEntries(Object.entries(byKind).map(([k,list])=>{
    const seconds=list.reduce((sum,r)=>sum+(r.end-r.start),0)/1000;
    return [k,{count:list.length,seconds,percent:seconds*100000/(solved.end-solved.start)}];
  }));
  const {format,frame,initial,eventOrigin}=solved;
  return {tables,durations,format,frame,initial,eventOrigin};
}
function expose(job,owner){
  job.controller.signal.throwIfAborted();
  const {run,tables,pages}=owner.lunar;
  const id=job.input.table??'samples',selected=tables.find(t=>t.id===id);
  requireInput(selected,'Choose a table from this study.','table');
  job.chunks=pages.get(id)?.chunks??[];
  return {kind:'lunar',total:selected.total,keys:selected.columns.map(c=>c.id),selected:id,
    tables:tables.map(({id,total})=>({id,total})),run,
    table:{columns:selected.columns,revision:run.revision+':'+id,epoch:run.epoch,run,
      ...(['samples','vectors'].includes(id)&&{time:'time'})}};
}
async function runLunar(job,cfg){
  const [{runTask},{budgetWorker},{studyRun},{revisionOf}]=await Promise.all([import('./worker-protocol.mjs'),
    import('./compute-settings.mjs'),import('./run-manifest.mjs'),import('./experiment.mjs')]);
  const {signal}=job.controller;signal.throwIfAborted();
  const manifest=studyRun(job.project,'lunar','@lunar:'+cfg.relayId,cfg,cfg.relay?[cfg.relayId]:[],
    {referenceOrbit:'IAU Moon · '+cfg.name,stepSeconds:cfg.stepSeconds});
  const worker=budgetWorker('/lunar-worker.mjs','Lunar study',{workerMiB:34});
  const pages=new Map();
  job.stage='Propagating lunar and Earth trajectories';
  const {tables,...metadata}=await runTask(worker,'tables',{cfg,revision:manifest.revision},{signal,progress:data=>{
    if(typeof data==='number'){job.progress=data/100;return;}
    const {table,chunk}=data;
    if(!pages.has(table))pages.set(table,{chunks:[],count:0});
    const page=pages.get(table);
    if(chunk.offset!==page.count)throw Error('Missing '+table+' page.');
    page.chunks.push(chunk);page.count+=chunk.count;
    if(table==='samples')job.completed=page.count;
  }});
  for(const table of tables)if((pages.get(table.id)?.count??0)!==table.total)throw Error('Incomplete '+table.id+' output.');
  const {inputs,...record}=manifest;
  const run={...record,...metadata,inputSha256:revisionOf(cfg),stepSeconds:cfg.stepSeconds,searchSeconds:cfg.searchSeconds,
    scenarioStart:manifest.start,scenarioEnd:manifest.end,start:cfg.start,end:cfg.end,mask:cfg.mask,orbit:cfg.orbit,station:cfg.station,
    relayId:cfg.relayId,relayEpoch:cfg.relay?.[2]??cfg.relayCommand.spec.epoch,relayCommand:cfg.relayCommand,
    relayCapture:cfg.relay?job.project.catalogPins?.[cfg.relay[0]]:undefined};
  job.lunar={cfg,run,pages,tables};
  job.stage='Lunar study complete';
  return expose(job,job);
}

export async function executeLunar(a,{source,expected,signal,check,checkRevision,completed,current,begin,problem}){
  check('run');signal.throwIfAborted();
  const accepted={catalog:['offset','count'],estimate:['settings'],run:['settings'],recipe:['settings','job'],table:['job','table']}[a.mode];
  requireInput(accepted,'Choose catalog, estimate, recipe, run or table.','mode');
  for(const key of Object.keys(a))requireInput(key==='mode'||accepted.includes(key),'Remove '+key+' for '+a.mode+'.',key);
  if(a.mode==='catalog')return catalog(source,a);
  if(a.mode==='table'||a.job){
    requireInput(!a.settings&&a.job,'Supply the original run job without settings.','job');
    const owner=completed(a.job);
    requireInput(owner.lunar,'Choose the original of_lunar run job.','job');
    if(a.mode==='recipe'){
      if(!current(owner))throw problem('STALE','The study inputs changed.','job','Preview the current design before creating the document.');
      return recipe(source,owner.lunar.cfg);
    }
    requireInput(tables.includes(a.table),'Choose a lunar table.','table');
    return begin('lunarTable',owner.project,a,j=>expose(j,owner),undefined,{sources:[owner],revision:owner.revision,compute:owner.compute});
  }
  requireInput(a.settings,'Supply settings or use mode catalog to get an example.');
  const {cfg,estimate}=await planLunar(source,a.settings);
  if(a.mode==='estimate')return estimate;
  if(a.mode==='recipe')return recipe(source,cfg);
  const settings=a.settings.newRelay?{...a.settings,newRelay:{...a.settings.newRelay,id:cfg.relayId}}:a.settings;
  const stamp=JSON.stringify(cfg);
  signal.throwIfAborted();checkRevision(expected);
  return begin('lunar',source,{...a,settings},j=>runLunar(j,cfg),estimate,
    {total:estimate.rows,matches:p=>JSON.stringify(resolve(p,settings,true))===stamp});
}
