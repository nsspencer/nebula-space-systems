// A serializable scenario extension. References are immutable IDs, never labels.
import {checkChain} from './chain-model.mjs';
const lists = ['nodes','groups','reports','grids'];
const idPattern = /^[\w-][\w:.-]{0,120}$/;
const validId = s => typeof s === 'string' && idPattern.test(s) && !['constructor','prototype','__proto__'].includes(s);
function check(ok, message) { if (!ok) throw new Error(message); }
export function nativeObjects(project) {
  return [
    ...['earth','sun','moon'].map(id => ({ id, type:'body', name:id[0].toUpperCase()+id.slice(1) })),
    ...project.records.map(record => ({id:'sat:'+record[0],type:'satellite',name:record[1],record})),
    ...project.targets.map((point,i)=>({id:'point:'+(point.id ?? 'target-'+i),type:'point',name:point.label,point})),
  ];
}

export function normalizeLab(project, data={}) {
  check(data && (!('version' in data) || data.version === 1),'Unsupported workbench version.');
  const lab = {version:1};
  for (const key of lists) {
    const list = data[key] ?? [];
    check(Array.isArray(list), 'Invalid workbench '+key+'.');
    lab[key] = list;
  }
  const objects = new Map(nativeObjects(project).map(n=>[n.id,n]));
  const ids = new Set(objects.keys());
  for (const key of lists) for (const n of lab[key]) {
    check(n && validId(n.id) && !ids.has(n.id) && !/^(?:point|sat|coverage|output):/.test(n.id),'Duplicate or invalid workbench ID.');
    check(typeof n.name === 'string' && n.name.trim() && n.name.length <= 100 && !/[\x00-\x1f]/.test(n.name),'Give each workbench item a name up to 100 characters.');
    ids.add(n.id);
    if (key==='nodes') objects.set(n.id,n);
  }
  const dep = (n,id) => check(objects.has(id),n.name+' uses '+id+'. Update its workbench references before removing that object.');
  function checkList(n,items,max) {
    check(Array.isArray(items) && items.length>0 && (max==null||items.length<=max) && new Set(items).size===items.length,
      max==null?'Choose one or more distinct report channels for '+n.name+'.':'Choose 1–'+max+' different inputs for '+n.name+'.');
    for (const id of items) dep(n,id);
  }
  const cadence = n=>check(Number.isFinite(n.stepSeconds) && n.stepSeconds>=0.1 && n.stepSeconds<=86400,'Use a time step from 0.1 to 86400 seconds.');
  for (const n of lab.nodes) {
    check(validId(n.op),'Invalid operation on '+n.name+'.');
    n.params ??= {}; n.refs ??= {};
    if(n.origin){
      const {revision,source,domain,quantity,fingerprint}=n.origin;
      const run=data.publications?.[revision];
      check(typeof revision==='string'&&/^[a-f0-9]{16}$/.test(revision)&&run?.revision===revision&&
        run.schema==='orbital-field/run/1'&&typeof run.inputs==='string'&&typeof source==='string'&&run.source===source&&
        typeof domain==='string'&&run.domain===domain&&typeof quantity==='string'&&typeof fingerprint==='string'&&
        Array.isArray(run.dependencies)&&run.dependencies.every(ref=>typeof ref?.id==='string'),'Missing or invalid publication for '+n.name+'.');
      (lab.publications??={})[revision]=run;
    }
    for (const fields of [n.refs,n.params]) check(fields && Object.getPrototypeOf(fields)===Object.prototype,'Invalid fields on '+n.name+'.');
    for (const id of Object.values(n.refs)) dep(n,id);
    if(n.owner){
      const owner=objects.get(n.owner);
      check(owner&&owner!==n&&!owner.owner&&(owner.relationship||owner.device||owner.chain),n.name+' has an invalid owner.');
    }
    if(n.chain){
      check(n.op==='minDuration'&&!n.device&&!n.relationship&&!n.owner,'Invalid relay chain.');
      checkChain(n.chain,objects);
    }
    if(n.device||n.relationship){
      const spec=n.device||n.relationship;
      const a=objects.get(n.device?spec.parent:spec.from),b=objects.get(n.device?spec.target:spec.to);
      const nadir=n.device?.kind==='sensor'&&a?.record&&spec.target==='earth';
      check(nadir||a!==b&&(a?.point||a?.record)&&(b?.record||b?.point)&&(a.record||b.record),n.name+' needs distinct endpoints including a spacecraft.');
      if(n.device){
        check(['sensor','antenna','transmitter','receiver'].includes(spec.kind)&&
          (a.point?['target','zenith']:['target','nadir','velocity','sun','inertial']).includes(spec.law),n.name+' has an incompatible device or pointing law.');
        if(spec.availability)dep(n,spec.availability);
        if(spec.history){
          const path=objects.get(spec.history),gate=objects.get(n.id+'-ready');
          check(path?.op==='attitudePath'&&path.refs?.satellite===spec.parent&&gate?.refs?.history===spec.history&&
            gate.op==='pointingPhase'&&gate.params.phase==='ready',
            'Update the attitude history on '+n.name+' before changing its parent or pointing inputs.');
        }
      }else{
        checkList(n,spec.gates,12);
        if(spec.extra)dep(n,spec.extra);
      }
    }
  }
  for (const n of lab.groups) checkList(n,n.members,objects.size);
  for (const n of lab.reports) { checkList(n,n.channels); cadence(n); }
  for (const n of lab.grids) {
    dep(n,n.component); dep(n,n.pointId); cadence(n);
    check(objects.get(n.pointId).type==='point','Spatial analysis requires a target to vary.');
    check(['instant','mean','min','max','coverage','duration','longestGap','count'].includes(n.stat),'Invalid spatial statistic.');
    if(n.colorRange!=null)check(Array.isArray(n.colorRange)&&n.colorRange.length===2&&n.colorRange.every(Number.isFinite)&&
      n.colorRange[1]>n.colorRange[0]&&Number.isFinite(n.colorRange[1]-n.colorRange[0]),'Use an increasing pair of map color limits.');
    if(n.coverageId){
      const definition=project.coverageDefinitions?.find(d=>d.id===n.coverageId);
      check(definition,'A spatial figure needs its parent coverage definition.');
      check(['min','max','mean','sum','any','all','single'].includes(n.assets)&&['min','max','mean','sum'].includes(n.space),'Choose asset and spatial reductions.');
      if(n.assets!=='single')check(objects.get(n.assetId)?.type==='satellite','Choose the asset to vary.');
      continue;
    }
    check([n.south,n.north,n.west,n.east,n.spacing].every(Number.isFinite) && -90<=n.south && n.south<=n.north && n.north<=90 &&
      n.west>=-180 && n.west<=180 && n.east>=-180 && n.east<=180 && n.spacing>=0.01 && n.spacing<=180,'Check grid bounds and spacing.');
    check(Array.isArray(n.heights) && n.heights.length>0 &&
      n.heights.every(h=>Number.isFinite(h) && h>=-0.5 && h<=100000) && new Set(n.heights).size===n.heights.length,'Choose distinct heights between −0.5 and 100,000 km.');
  }
  const seen=new Set(), path=new Set();
  function visit(n) {
    if (seen.has(n.id)) return;
    check(!path.has(n.id),'Circular dependency at '+n.name+'.');
    path.add(n.id);
    for (const id of Object.values(n.refs??{})) visit(objects.get(id));
    path.delete(n.id);
    seen.add(n.id);
  }
  lab.nodes.forEach(visit);
  return lab;
}

// Multi-height Workbench fields place points at user-defined bounds,
// unlike coverage cells. Materialize only one evaluation batch at a time.
export function gridLayout(n) {
  const span = n.east>=n.west ? n.east-n.west : 360+n.east-n.west;
  const columns = Math.min(Math.floor(span/n.spacing+1e-9)+1,Math.ceil(360/n.spacing));
  const rows = Math.floor((n.north-n.south)/n.spacing+1e-9)+1;
  const perLayer=rows*columns,length=perLayer*n.heights.length;
  check(Number.isSafeInteger(length)&&length>0&&length<=0xffffffff,
    'This grid cannot be represented by a JavaScript array. Split the height layers or area into separate maps.');
  function at(i){
    if(i<0)i+=length;
    if(!Number.isInteger(i)||i<0||i>=length)return;
    const layer=Math.floor(i/perLayer),row=i-layer*perLayer,y=Math.floor(row/columns),x=row-y*columns;
    const lon=n.west+x*n.spacing;
    return {latitude:Math.min(90,n.south+y*n.spacing),longitude:lon>180?lon-360:lon,heightKm:n.heights[layer]};
  }
  function map(fn){
    const values=new Array(length);
    for(let i=0;i<length;i++)values[i]=fn(at(i),i);
    return values;
  }
  return {length,at,map};
}
export function gridPoints(n) {
  return gridLayout(n).map(p=>p);
}
