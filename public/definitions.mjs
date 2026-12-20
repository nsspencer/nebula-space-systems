import { normalizeFigure } from './figures.mjs';
import { normalizeDelivery } from './delivery.mjs';

export {LEGACY_SCENARIO_PROVENANCE,SCENARIO_PROVENANCE} from './scenario-contract.mjs';

// Definitions reference scenario objects by stable IDs. A null list follows
// all objects, while an empty list deliberately includes none.
export const PARAMETERS={
  halfCone:'Half-cone · °', mask:'Minimum elevation · °', requiredCount:'Required spacecraft',
  altitudeKm:'Circular altitude · km', inclination:'Inclination · °', propagator:'Gravity model',
  fleetSize:'Fleet size · first N', stepSeconds:'Sample step · s', spacing:'Cell size · °',
  planes:'Orbit planes',perPlane:'Spacecraft per plane',phase:'Plane phase · °',
};
function check(value,message){if(!value)throw new Error(message);}

const RAD=Math.PI/180,EARTH=6371;
export const MIN_CELL_DEG=.05;
export function validCoordinate(lon, lat) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180;
}

// Edges follow the shorter longitude arc. Unroll each ring before the
// point-in-polygon test so a region crossing 180° stays on the Pacific side.
function region(ring,columns,spacing) {
  check(Array.isArray(ring) && ring.length >= 3 && ring.length <= 256, 'Use a polygon of 3 to 256 longitude / latitude pairs.');
  const points = [];
  for (const pair of ring) {
    check(Array.isArray(pair) && validCoordinate(pair[0], pair[1]), 'Check polygon longitude and latitude ranges.');
    const [lon, lat] = pair;
    const x = points.length ? lon + 360 * Math.round((points.at(-1)[0] - lon) / 360) : lon;
    points.push([x, lat]);
  }
  check(Math.abs(points.at(-1)[0] - points[0][0]) <= 180, 'Split the ring into smaller regions or use a global grid.');
  const center = (Math.min(...points.map(p => p[0])) + Math.max(...points.map(p => p[0]))) / 2;
  // Unwrapped cell longitudes increase except at a single wrap. Search
  // each side separately, preserving west-to-east output across the date line.
  const longitude=j=>(-180+spacing*j+Math.min(180,-180+spacing*(j+1)))/2;
  const shift=j=>Math.round((center-longitude(j))/360);
  function first(lo,hi,test){
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(test(mid))hi=mid;else lo=mid+1;
    }
    return lo;
  }
  const k=shift(0),split=first(0,columns,j=>shift(j)<k);
  // One scan per latitude, producing only contiguous runs of included
  // centers. No per-cell allocation or global raster scan for small regions.
  return (y,include) => {
    const edges=[];
    let [ax, ay] = points.at(-1);
    for (const [bx, by] of points) {
      if ((ay > y) !== (by > y))edges.push(ax + (bx - ax) * (y - ay) / (by - ay));
      ax = bx; ay = by;
    }
    if(!edges.length)return;
    edges.sort((a,b)=>a-b);
    function ranges(lo,hi,offset){
      for(let i=0;i<edges.length&&lo<hi;i+=2){
        const start=first(lo,hi,j=>longitude(j)+offset>=edges[i]);
        lo=first(start,hi,j=>longitude(j)+offset>=edges[i+1]);
        if(start<lo)include(start,lo);
      }
    }
    ranges(0,split,360*k);
    ranges(split,columns,360*(k-1));
  };
}

// The scenario format reserves ten-digit IDs beginning with 3 for user
// spacecraft. Estimate working memory separately from identifier capacity.
export const MAX_SHELL_ASSETS=1_000_000_000;
// Persisted 'streamed' flags still describe sensor detail in older reports.
// They no longer determine which grid sizes are permitted. Workers request
// a tile on demand, so even the finest globe has a constant-size layout.
export function coverageCellGrid({ spacing, polygon, streamed=false } = {}) {
  check(typeof streamed==='boolean','Check the large-grid option.');
  check(Number.isFinite(spacing) && spacing >= MIN_CELL_DEG && spacing <= 90, 'Use grid spacing between 0.05° and 90°.');
  const rows=Math.ceil(180/spacing),columns=Math.ceil(360/spacing),digits=spacing<1?4:2;
  const runs=polygon==null?null:[];
  let length=rows*columns;
  if(runs){
    const scan=region(polygon,columns,spacing);
    length=0;
    for(let i=0;i<rows;i++){
      const latitude=(-90+spacing*i+Math.min(90,-90+spacing*(i+1)))/2;
      scan(latitude,(start,stop)=>{
        runs.push({i,start,first:length});
        length+=stop-start;
      });
    }
  }
  let row=-1,segment=0,south,north,latitude,strip,prefix,total;
  // Use the same accumulation order as the report, including a partial
  // last column. Skip constructing coordinates and labels for a scalar area.
  function area(){
    if(total!==undefined)return total;
    total=0;
    function add(i,first,end){
      const south=-90+spacing*i,north=Math.min(90,-90+spacing*(i+1));
      const scale=EARTH**2*RAD*(Math.sin(north*RAD)-Math.sin(south*RAD));
      for(let j=first;j<end;j++)total+=scale*(Math.min(180,-180+spacing*(j+1))-(-180+spacing*j));
    }
    if(!runs)for(let i=0;i<rows;i++)add(i,0,columns);
    else for(let r=0;r<runs.length;r++){
      const {i,start,first}=runs[r];
      add(i,start,start+(runs[r+1]?.first??length)-first);
    }
    return total;
  }
  function cell(index,areaOnly){
    if(index<0)index+=length;
    if(!Number.isInteger(index)||index<0||index>=length)return;
    let i,j;
    if(runs){
      if(index<runs[segment].first || index>=runs[segment+1]?.first){
        let lo=0,hi=runs.length;
        while(lo+1<hi){
          const mid=(lo+hi)>>>1;
          if(runs[mid].first<=index)lo=mid;else hi=mid;
        }
        segment=lo;
      }
      const run=runs[segment];
      i=run.i;j=run.start+index-run.first;
    }else{
      i=Math.floor(index/columns);j=index-i*columns;
    }
    if(row!==i){
      row=i;
      south=-90+spacing*i;north=Math.min(90,-90+spacing*(i+1));
      latitude=(north+south)/2;
      strip=EARTH**2*RAD*(Math.sin(north*RAD)-Math.sin(south*RAD));
      prefix=undefined;
    }
    const west=-180+spacing*j,east=Math.min(180,-180+spacing*(j+1));
    const areaKm2=strip*(east-west);
    if(areaOnly)return areaKm2;
    prefix??=latitude.toFixed(digits)+'°, ';
    const longitude=(west+east)/2;
    return {latitude,longitude,heightKm:0,areaKm2,west,east,south,north,
      label:prefix+longitude.toFixed(digits)+'°'};
  }
  const at=index=>cell(index,false),areaAt=index=>cell(index,true);
  const bound=n=>Math.min(length,Math.max(0,n<0?n+length:n));
  function slice(first=0,end=length){
    const start=bound(first),stop=bound(end),out=new Array(Math.max(0,stop-start));
    for(let i=start;i<stop;i++)out[i-start]=at(i);
    return out;
  }
  function map(fn){
    const out=new Array(length);
    for(let i=0;i<length;i++)out[i]=fn(at(i),i);
    return out;
  }
  return {length,get areaKm2(){return area();},get 0(){return at(0);},at,areaAt,slice,map};
}
export function coverageGridCount(grid){
  return coverageCellGrid(grid).length;
}
export function coverageGrid(grid){
  return coverageCellGrid(grid).slice();
}
export const DISCRETE=['planes','perPlane','fleetSize','requiredCount','stepSeconds'];
const bounds={halfCone:[0,90],mask:[0,90],requiredCount:[1,Number.MAX_SAFE_INTEGER],altitudeKm:[0,Infinity],
  inclination:[0,180],fleetSize:[1,Number.MAX_SAFE_INTEGER],spacing:[MIN_CELL_DEG,90],stepSeconds:[1,600],
  planes:[1,MAX_SHELL_ASSETS],perPlane:[1,MAX_SHELL_ASSETS],phase:[0,360]};
function validValue(parameter,v){
  if(parameter==='propagator') return ['two-body','j2','j3','advanced'].includes(v);
  const [lo,hi]=bounds[parameter];
  return Number.isFinite(v)&&v>=lo&&v<=hi&&(!DISCRETE.includes(parameter)||Number.isInteger(v))&&
    (!['halfCone','altitudeKm'].includes(parameter)||v>0)&&(parameter!=='mask'||v<90);
}

export function tradeMetrics(figures){
  const metrics={meanCoveragePct:'Mean coverage · %',spacecraft:'Spacecraft count',longestGapS:'Worst gap · s',
    meanEclipseS:'Mean eclipse per spacecraft · s'};
  for(const f of figures){
    metrics['figure:'+f.id]=f.name+' · '+f.statistic+' '+f.unit;
    if(f.threshold!=null)metrics['satisfied:'+f.id]=f.name+' · meeting '+(f.relation==='gte'?'≥ ':'≤ ')+
      f.threshold+(f.unit?' '+f.unit:'')+' · %';
  }
  return metrics;
}

function normalizeSweep(sweep,figures){
  // Preserve the original one-dimensional file representation and order.
  const legacy=!sweep.dimensions,method=sweep.method??'grid';
  check(['grid','latin','monte-carlo'].includes(method),'Choose grid, Latin hypercube or Monte Carlo sampling.');
  const dims=legacy?[sweep]:sweep.dimensions;
  check(Array.isArray(dims)&&dims.length>=1&&new Set(dims.map(d=>d.parameter)).size===dims.length,
    'Use distinct trade parameters.');
  const dimensions=dims.map(({parameter,values,min,max})=>{
    check(typeof parameter==='string'&&Object.hasOwn(PARAMETERS,parameter),'Unknown trade parameter.');
    if(method!=='grid'&&values==null){
      check(parameter!=='propagator'&&validValue(parameter,min)&&validValue(parameter,max)&&max>min,
        'Check the sampling range for '+PARAMETERS[parameter]+'.');
      return {parameter,min,max};
    }
    check(Array.isArray(values)&&values.length>=2&&new Set(values).size===values.length&&
      values.every(v=>validValue(parameter,v)), 'Enter distinct valid values for '+PARAMETERS[parameter]+'.');
    return {parameter,values:[...values]};
  });
  const keys=dimensions.map(d=>d.parameter);
  check(!keys.some(k=>['planes','perPlane','phase'].includes(k))||sweep.constellation,'Enable the constellation builder to vary plane settings.');
  if(legacy&&method==='grid'&&!sweep.constellation&&!sweep.objectives&&!sweep.constraints)return dimensions[0];
  const {seed=42,objectives=[{metric:'meanCoveragePct',direction:'max'},{metric:'spacecraft',direction:'min'}],
    constraints=[]}=sweep;
  const samples=method==='grid'?dimensions.reduce((count,d)=>count*d.values.length,1):sweep.samples??24;
  check(Number.isSafeInteger(samples)&&samples>=2,'Use at least two cases within exact integer indexing.');
  check(Number.isInteger(seed)&&seed>=0&&seed<=4294967295,'Use a whole seed between 0 and 4294967295.');
  const metrics=tradeMetrics(figures);
  check(Array.isArray(objectives)&&objectives.length>=1&&
    new Set(objectives.map(o=>o.metric)).size===objectives.length,'Choose distinct objectives.');
  check(Array.isArray(constraints),'Choose valid constraints.');
  const output={method,dimensions,samples,seed,objectives:objectives.map(({metric,direction})=>{
    check(Object.hasOwn(metrics,metric)&&['min','max'].includes(direction),'Check the optimization objectives.');
    return {metric,direction};
  }),constraints:constraints.map(({metric,relation,threshold})=>{
    check(Object.hasOwn(metrics,metric)&&['gte','lte'].includes(relation)&&Number.isFinite(threshold),'Check each feasibility limit.');
    return {metric,relation,threshold};
  })};
  if(sweep.constellation){
    check(!keys.includes('fleetSize'),'Use planes and spacecraft per plane instead of first N with a generated shell.');
    const {planes=2,perPlane=3,phase=0,altitudeKm=550,inclination=53,propagator='two-body'}=sweep.constellation;
    const shell={planes,perPlane,phase,altitudeKm,inclination,propagator};
    for(const [key,v] of Object.entries(shell))check(validValue(key,v),'Check constellation '+PARAMETERS[key]+'.');
    output.constellation=shell;
  }
  return output;
}
const validId=id=>typeof id==='string' && /^[\w-]{1,96}$/.test(id);
function ids(values) {
  if(values==null)return null;
  check(Array.isArray(values)&&values.every(validId)&&new Set(values).size===values.length,'Check the object references in the coverage definition.');
  return [...values];
}
function normalizedAssets(data) {
  if(data.assets==null)return {};
  const {assets,countBy='spacecraft'}=data;
  check(!data.sensorId&&Array.isArray(assets)&&assets.length>0,
    'Choose coverage assets or switch to a single mounted sensor.');
  check(['spacecraft','sensor'].includes(countBy),'Choose whether to count distinct spacecraft or sensors.');
  const ids=new Set();
  const rows=assets.map(row=>{
    const {id,required=false,grouped=false,chainId}=row??{};
    const validKey=v=>typeof v==='string'&&/^[\w-][\w:.-]{0,120}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
    check(validKey(id)&&!ids.has(id)&&typeof required==='boolean'&&typeof grouped==='boolean'&&(chainId==null||validKey(chainId)),
      'Select different sensors, spacecraft, groups or relay chains.');
    ids.add(id);
    return {id,...(required&&{required}),...(grouped&&{grouped}),...(chainId&&{chainId})};
  });
  return {assets:rows,countBy};
}
function normalizedSettings(data={}) {
  check(data.sensorId==null||validId(data.sensorId),'Choose a saved spacecraft sensor.');
  const {mask=0,halfCone=90,attitude='nadir',daylight='any',lighting='any',stepSeconds=60,requiredCount=1,sensitivity=false}=data;
  check(data.inheritStationConstraints===undefined||typeof data.inheritStationConstraints==='boolean','Select a station constraint policy.');
  check(Number.isFinite(mask)&&mask>=0&&mask<90,'Set elevation between 0° and less than 90°.');
  check(Number.isFinite(halfCone)&&halfCone>0&&halfCone<=90,'Check the sensor half-cone.');
  check(['nadir','track','solar','inertial'].includes(attitude)&&['any','day','night'].includes(daylight)&&
    ['any','sunlight','penumbra','eclipse'].includes(lighting),'Check pointing and lighting conditions.');
  check(Number.isSafeInteger(requiredCount)&&requiredCount>=1,'Choose a positive number of required spacecraft.');
  check(Number.isInteger(stepSeconds)&&stepSeconds>=1&&stepSeconds<=600,'Check the grid sample step.');
  let grid=null;
  if(data.grid!=null){
    const {spacing,mode='sampled',polygon}=data.grid;
    check(Number.isFinite(spacing)&&spacing>=MIN_CELL_DEG&&spacing<=90&&['sampled','refined'].includes(mode),'Check the grid spacing and timing method.');
    check(data.grid.streamed===undefined||typeof data.grid.streamed==='boolean','Check the large-grid option.');
    grid={spacing,mode,...(data.grid.streamed&&{streamed:true})};
    if(data.grid.regionId!=null){
      check(validId(data.grid.regionId),'Choose an existing area target.');
      grid.regionId=data.grid.regionId;
    }
    if(polygon!=null){
      check(Array.isArray(polygon)&&polygon.length>=3&&polygon.length<=256&&polygon.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90),'Use 3–256 valid longitude, latitude pairs.');
      grid.polygon=polygon.map(pair=>[...pair]);
    }
  }
  return {mask,halfCone,attitude,daylight,lighting,stepSeconds,requiredCount,sensitivity:!!grid&&!!sensitivity,grid,
    ...(data.delivery!=null&&{delivery:normalizeDelivery(data.delivery)}),
    ...normalizedAssets(data),...(data.sensorId&&{sensorId:data.sensorId}),
    ...(data.inheritStationConstraints&&{inheritStationConstraints:true})};
}

export function coverageDefinition(spec={}) {
  const {id='coverage-1',name='Coverage 1',window=null,figures=[{}],sweep=null}=spec;
  check(validId(id)&&typeof name==='string'&&name.trim()&&name.length<=72,'Give the coverage definition a valid ID and name.');
  check(Array.isArray(figures)&&figures.length>=1,'Define at least one figure of merit.');
  const rows=figures.map(normalizeFigure);
  check(new Set(rows.map(row=>row.id)).size===rows.length,'Duplicate figure ID.');
  const value={id,name:name.trim(),assetIds:ids(spec.assetIds),targetIds:ids(spec.targetIds),
    window:null,settings:normalizedSettings(spec.settings),figures:rows,sweep:null};
  if(window){
    const {start,end}=window;
    check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&Number.isSafeInteger(end-start)&&end-start>=60000&&Math.abs(start)<=8640000000000000&&Math.abs(end)<=8640000000000000,'Set a valid UTC coverage window of at least 1 minute.');
    value.window={start,end};
  }
  if(sweep)value.sweep=normalizeSweep(sweep,rows);
  if(value.settings.sensorId){
    check(value.settings.requiredCount===1,'Choose one spacecraft for a mounted sensor.');
    const axes=value.sweep?.dimensions??(value.sweep?[value.sweep]:[]);
    check(!value.sweep?.constellation&&!axes.some(x=>['halfCone','fleetSize','requiredCount'].includes(x.parameter)),
      'This sweep would replace the selected sensor or its spacecraft. Choose a different axis or clear the sweep.');
  }
  if(value.settings.assets&&value.sweep){
    const axes=value.sweep.dimensions??[value.sweep];
    check(!value.sweep.constellation&&!axes.some(x=>['halfCone','fleetSize'].includes(x.parameter)),
      'Use a parameter study to change a combined asset list or vary individual instrument settings.');
  }
  return value;
}

export function normalizeDefinitions(project,definitions,activeId) {
  check(Array.isArray(definitions)&&definitions.length,'Keep at least one coverage definition in a scenario.');
  const rows=definitions.map(coverageDefinition);
  check(new Set(rows.map(v=>v.id)).size===rows.length,'Duplicate coverage definition ID.');
  const active=activeId??rows[0].id;
  check(rows.some(v=>v.id===active),'Unknown active coverage definition.');
  const vehicleIds=new Set(project.records.map(r=>r[0]));
  for(const def of rows) {
    check(def.assetIds==null||def.assetIds.every(id=>vehicleIds.has(id)),def.name+' references a missing spacecraft.');
    check(def.targetIds==null||def.targetIds.every(id=>project.targets.some(t=>t.id===id)),def.name+' references a missing target.');
    check(!def.settings.delivery||def.settings.delivery.stations.every(id=>project.targets.some(t=>t.id===id)),def.name+' references a missing delivery station.');
    check((def.settings.delivery?.links??[]).every(link=>project.records.some(r=>r[0]===link.satId)),def.name+' references a missing downlink spacecraft.');
    const grid=def.settings.grid;
    if(grid?.regionId){
      const point=project.targets.find(t=>t.id===grid.regionId);
      check(point?.geometry?.kind==='area',def.name+' references a missing area target.');
      grid.polygon=point.geometry.vertices.map(([x,y])=>[x,y]);
    }
    if(def.window) check(def.window.start>=project.start&&def.window.end<=project.end,def.name+' must fall inside the scenario time window.');
  }
  return {coverageDefinitions:rows,activeCoverageId:active};
}

// A trial uses the perturbed instrument, including Workbench parameters that
// drive its mount, field, range and availability. Avoid mutating the source.
export function coverageWithOverrides(project,objects){
  if(!project.lab?.nodes)return project;
  const nodes=project.lab.nodes.map(n=>{
    const varied=objects.get(n.id);
    if(!varied?.params||varied.params===n.params)return n;
    if(n.inheritConstraints){
      const limits=Object.values(n.refs).map(id=>project.workspace?.constraints?.[id]??{});
      const inherited=Math.max(n.params.mask??0,...limits.map(s=>s.mask??0));
      const ranges=[n.params,...limits].map(s=>s.maxRangeKm).filter(v=>v>0);
      const params={...varied.params};
      if(params.mask===inherited)params.mask=n.params.mask;
      if(params.maxRangeKm===(ranges.length?Math.min(...ranges):0))params.maxRangeKm=n.params.maxRangeKm;
      return {...n,params};
    }
    return {...n,params:varied.params};
  });
  return {...project,lab:{...project.lab,nodes}};
}

// Resolve group membership before computing, and store the resulting plan on
// the worker request. Each physical spacecraft (or sensor) gets one vote even
// when it appears both on its own and inside an expanded group.
export function coverageFleet(project,data) {
  const {assets,countBy}=normalizedAssets(data);
  check(assets,'Select coverage assets.');
  const records=new Map(project.records.map(r=>['sat:'+r[0],r]));
  const nodes=new Map((project.lab?.nodes??[]).map(n=>[n.id,n]));
  const groups=new Map((project.lab?.groups??[]).map(n=>[n.id,n]));
  const members=new Map(),requirements=[],buckets=new Map();
  for(const entry of assets){
    const group=groups.get(entry.id),keys=group?.members??[entry.id];
    check(!entry.grouped||group,'Only a saved group can count as a single asset.');
    check(Array.isArray(keys)&&keys.length,'Choose a nonempty group of coverage assets.');
    for(const id of keys){
      const n=nodes.get(id),sensorId=n?.device?.kind==='sensor'?id:null;
      const path=n?.chain?.paths?.[0]?.nodes;
      const parent=sensorId?n.device.parent:path?([path[0],path.at(-1)].find(k=>records.has(k))):id;
      const record=records.get(parent);
      check(record,(group?group.name+' includes ':'Choose another coverage asset instead of ')+(n?.name??id)+
        '. Use a spacecraft, a mounted sensor or a chain with a spacecraft endpoint.');
      const chainId=path?id:entry.chainId;
      if(entry.chainId){
        const ends=nodes.get(entry.chainId)?.chain?.paths?.[0]?.nodes;
        check(!path&&ends&&[ends[0],ends.at(-1)].includes(parent),
          'Choose a service chain with '+record[1]+' as an endpoint.');
      }
      const member=members.get(id);
      check(!member||member.chainId===chainId,'Choose one service chain for each coverage asset.');
      const key=countBy==='sensor'?id:parent;
      if(entry.grouped){
        check(!buckets.has(key)||buckets.get(key)===entry.id,
          'Two groups count the same '+countBy+'. Expand one of the groups or change the counting rule.');
        buckets.set(key,entry.id);
      }
      if(!member)members.set(id,{id,recordId:record[0],name:n?.name??record[1],key,
        ...(sensorId&&{sensorId}),...(chainId&&{chainId})});
    }
    if(entry.required)requirements.push({name:group?.name??members.get(entry.id).name,ids:[...keys]});
  }
  for(const member of members.values())member.key=buckets.get(member.key)??member.key;
  return {members:[...members.values()],requirements,capacity:new Set([...members.values()].map(m=>m.key)).size};
}
export function coverageMembers(project,definition){
  const {settings,assetIds}=definition;
  if(settings.assets)return coverageFleet(project,settings).members;
  const included=assetIds&&new Set(assetIds);
  return project.records.filter(r=>!included||included.has(r[0])).map(([recordId,name])=>({
    id:settings.sensorId??'sat:'+recordId,recordId,name,key:'sat:'+recordId,
    ...(settings.sensorId&&{sensorId:settings.sensorId})}));
}
export function coverageCapacity(project,definition){
  return definition.settings.assets?coverageFleet(project,definition.settings).capacity:coverageMembers(project,definition).length;
}

// Only copy the devices and their inputs into the standalone worker request.
// Its steering target is fixed. Scanning a grid never retargets the mount.
function sensorSnapshot(project,id,records,fleet,assets){
  const nodes=new Map((project.lab?.nodes??[]).map(n=>[n.id,n]));
  const root=nodes.get(id),device=root?.device;
  check(fleet||device?.kind==='sensor'&&records.length===1&&device.parent==='sat:'+records[0][0],
    'Choose a spacecraft sensor and its parent as the only coverage asset.');
  const seen=new Set(),fields=[];
  function collect(key){
    if(!key||seen.has(key))return;
    seen.add(key);
    const field=nodes.get(key);
    if(!field)return;
    check(!field.live,'Use an independent steering and availability calculation, or freeze its live source before linking a sensor.');
    if(field.owner)collect(field.owner);
    for(const source of Object.values(field.refs))collect(source);
    if(field.device){
      collect(field.device.parent);collect(field.device.target);collect(field.device.availability);
    }
    if(field.chain||field.device||field.relationship)for(const child of nodes.values())if(child.owner===key)collect(child.id);
    fields.push(field);
  }
  for(const member of fleet?.members??[{sensorId:id}]){
    collect(member.sensorId);collect(member.chainId);
    if(member.sensorId)for(const suffix of ['axis','horizontal','cone','visible'])collect(member.sensorId+'-'+suffix);
  }
  check(!seen.has('moon'),'Freeze Moon-dependent commands before using this device in coverage.');
  const groups=(project.lab?.groups??[]).filter(n=>assets?.some(a=>a.id===n.id));
  const primary=new Set(records);
  const constraints=Object.fromEntries(Object.entries(project.workspace?.constraints??{}).filter(([id])=>seen.has(id)));
  return {...(fleet?{...fleet,groups}:{id,name:root.name,device}),
    ...(Object.keys(constraints).length&&{constraints}),
    nodes:fields,start:project.start,end:project.end,epoch:project.epoch??project.start,
    records:project.records.filter(r=>!primary.has(r)&&seen.has('sat:'+r[0])),
    targets:project.targets.map((p,i)=>({...p,id:p.id??'target-'+i})).filter(p=>seen.has('point:'+p.id))};
}
export function coverageInputs(project,reference=project.activeCoverageId) {
  const supplied=typeof reference==='object'&&reference ? reference :
    project.coverageDefinitions?.find(row=>row.id===reference);
  check(supplied || reference==null,'Unknown coverage definition.');
  const definition=normalizeDefinitions(project,[supplied ?? {settings:{...project.study,mask:project.mask}}]).coverageDefinitions[0];
  const fleet=definition.settings.assets&&coverageFleet(project,definition.settings);
  if(fleet)check(definition.settings.requiredCount<=fleet.capacity,
    'The combined asset list supports at most '+fleet.capacity+' simultaneous contributors. Lower the required count or add assets.');
  const included=fleet?new Set(fleet.members.map(m=>m.recordId)):definition.assetIds&&new Set(definition.assetIds);
  const records=project.records.filter(r=>!included||included.has(r[0]));
  // Resolve before sending a job to the worker. The snapshot also becomes
  // part of the run key, frozen report and each case of a mask sweep.
  const targets=[];
  for(const [index,p] of project.targets.entries()){
    if(definition.targetIds!==null&&!definition.targetIds.includes(p.id))continue;
    if(!definition.settings.inheritStationConstraints){targets.push(p);continue;}
    const id=p.id??'target-'+index;
    const {mask=0,maxRangeKm=0,horizon}=project.workspace?.constraints?.['point:'+id]??{};
    targets.push({...p,id,stationLimits:{mask,maxRangeKm,...(horizon&&{horizon:{...horizon}})}});
  }
  const {start,end}=definition.window??project;
  const {sensorId}=definition.settings;
  const deliveryTerminals=definition.settings.delivery?.stations.map(id=>{
    const p=project.targets.find(t=>t.id===id);
    const limits=definition.settings.inheritStationConstraints&&project.workspace?.constraints?.['point:'+id];
    return p&&limits?{...p,stationLimits:structuredClone(limits)}:p;
  });
  const regionTarget=definition.settings.grid?.regionId&&project.targets.find(p=>p.id===definition.settings.grid.regionId);
  return {records,targets,start,end,...definition.settings,...((sensorId||fleet)&&{sensor:sensorSnapshot(project,sensorId,records,fleet,definition.settings.assets)}),
    ...(deliveryTerminals&&{deliveryTerminals}),
    ...(regionTarget&&{regionTarget}),
    ...(end-start>604800000&&{extended:true})};
}

// Convert a solved case back into editable station properties without
// carrying across unrelated scenario layout or live workspace state.
export function coverageWorkspace(targets,sensor,records,terminals=[],regionTarget){
  if(regionTarget&&!terminals.some(t=>t.id===regionTarget.id))terminals=[...terminals,regionTarget];
  targets=[...targets,...terminals.filter(t=>!targets.some(p=>p.id===t.id))];
  const constraints={...sensor?.constraints};
  for(const t of targets)if(t.id&&t.stationLimits)constraints['point:'+t.id]={...t.stationLimits};
  const restored=Object.keys(constraints).length?{workspace:{constraints}}:{};
  if(!sensor)return terminals.length?{...restored,targets}:restored;
  // Commands such as inertial hold and availability windows refer to the
  // original scenario start, even if the saved coverage period was shorter.
  const ids=new Set(targets.map(t=>t.id));
  return {...restored,start:sensor.start,end:sensor.end,epoch:sensor.epoch,lab:{nodes:sensor.nodes,...(sensor.groups&&{groups:sensor.groups})},
    records:[...records,...sensor.records],targets:[...targets,...sensor.targets.filter(t=>!ids.has(t.id))]};
}
