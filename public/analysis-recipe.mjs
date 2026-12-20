// A portable selection of authored inputs. Run it through the same validators
// as a project open, then merge by stable identity in one transaction.
import {snapshot,validateScenario} from './scenarios.mjs';
import {registry} from './studio-registry.mjs';
import {calculationDefaults} from './workspace-view.mjs';

const collections=['nodes','groups','grids','reports'];
const singletons=['engineering','rfStudy','rfOperations','spectrum','link'];
const maps=['radiation','vehicleSystems'];
const check=(ok,message)=>{if(!ok)throw Error(message)};
const canonical=v=>JSON.stringify(v,(_,x)=>x&&Object.getPrototypeOf(x)===Object.prototype?
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const same=(a,b)=>canonical(a)===canonical(b);
function fields(x,keys){
  check(x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).every(k=>keys.includes(k)),
    'Unexpected analysis recipe fields. Check the generated command.');
}
function context(p){
  const {stepSeconds,eventStep,inputFrame,boundaryTolerance}=calculationDefaults(p);
  return snapshot({epoch:p.epoch??p.start,start:p.start,end:p.end,mask:p.mask,
    calculation:{stepSeconds,eventStep,inputFrame,boundaryTolerance}});
}
function roots(index,id){
  const root=index.items.get(id);
  check(root&&!['body','view','scenario'].includes(root.type),'Choose a scenario object, analysis or study.');
  const owned=new Map();
  for(const n of index.graph.lab.nodes)if(n.owner){
    if(!owned.has(n.owner))owned.set(n.owner,[]);
    owned.get(n.owner).push(n.id);
  }
  const keep=new Set([id]);
  for(const key of keep){
    const n=index.items.get(key);
    check(n,'Missing input '+key+' in this analysis.');
    for(const dep of index.links(key))keep.add(dep);
    // Relationships and instruments regenerate and edit as one unit.
    for(const child of owned.get(key)??[])keep.add(child);
    if(n.domain==='pnt')keep.add('@clock:'+n.effective.local);
  }
  return keep;
}
function subset(map,allow){
  return Object.fromEntries(Object.entries(map??{}).filter(([k])=>allow(k)));
}
function selection(p,index,id){
  const keep=roots(index,id);
  const w=p.workspace??{},workspace={},lab={version:1};
  for(const key of collections)lab[key]=p.lab[key].filter(n=>keep.has(n.id));
  const runs=new Set(lab.nodes.map(n=>n.origin?.revision).filter(Boolean));
  if(runs.size)lab.publications=subset(p.lab.publications,k=>runs.has(k));
  const records=p.records.filter(r=>keep.has('sat:'+r[0]));
  const targets=p.targets.filter(t=>keep.has('point:'+t.id));
  const coverageDefinitions=(p.coverageDefinitions??[]).filter(d=>keep.has('coverage:'+d.id));
  const catalogPins=subset(p.catalogPins,k=>keep.has('sat:'+k));
  for(const [key,prefix] of [['outputs','output:'],['explorations','@analysis:']]){
    const rows=w[key]?.filter(v=>keep.has(prefix+v.id));
    if(rows?.length)workspace[key]=rows;
  }
  for(const key of singletons)if(keep.has('@'+key))workspace[key]=w[key];
  for(const key of ['constraints',...maps]){
    const entries=subset(w[key],k=>keep.has(key==='constraints'?k:'@'+key+':'+k));
    if(Object.keys(entries).length)workspace[key]=entries;
  }
  const clocks=w.pnt?.clocks.filter(c=>keep.has('@clock:'+c.id));
  if(clocks?.length){
    const studies=w.pnt.studies.filter(s=>keep.has('@pnt:'+s.id));
    workspace.pnt={version:1,clocks,studies,active:studies[0]?.id??''};
  }
  return snapshot({records,targets,lab,workspace,...(coverageDefinitions.length&&{coverageDefinitions}),
    ...(Object.keys(catalogPins).length&&{catalogPins})});
}
function inspect(id,spec){
  fields(spec,['version','clock','context','inputs']);
  check(spec.version===1&&['source','destination'].includes(spec.clock),'Unknown recipe version or clock policy.');
  const {context:c,inputs:i}=spec;
  fields(c,['start','end','epoch','mask','calculation']);
  fields(c.calculation,['stepSeconds','eventStep','inputFrame','boundaryTolerance']);
  fields(i,['records','targets','lab','workspace','coverageDefinitions','catalogPins']);
  fields(i.lab,['version',...collections,'publications']);
  fields(i.workspace,['constraints','outputs','explorations','pnt',...maps,...singletons]);
  const p=validateScenario({id:'check',name:'Recipe check',...c,time:c.start,selectedId:null,
    targetIndex:i.targets?.length?0:-1,...i,workspace:{...i.workspace,calculation:c.calculation}});
  const idx=registry(p),data=selection(p,idx,id);
  check(same(data,i)&&same(context(p),c),'The recipe contains unrelated or invalid settings. Regenerate it from the source object.');
  return {data,idx};
}
function counts(i){
  return {spacecraft:i.records.length,locations:i.targets.length,components:i.lab.nodes.length,
    publications:Object.keys(i.lab.publications??{}).length};
}
export function analysisRecipe(source,id,{clock='source'}={}){
  const p=validateScenario({...source,lab:source.lab??{}});
  const inputs=selection(p,registry(p),id),spec={version:1,clock,context:context(p),inputs};
  inspect(id,spec);
  return {document:{version:1,commands:[{action:'assemble',id,spec}]},summary:counts(inputs)};
}
function merge(a=[],b=[],key=x=>x.id){
  const rows=new Map(a.map(x=>[key(x),x]));
  for(const item of b){
    const id=key(item);
    check(!rows.has(id)||same(rows.get(id),item),'Conflicting input '+id+'. Rename it or use an empty scenario.');
    rows.set(id,item);
  }
  return [...rows.values()];
}
const combine=(a,b)=>Object.fromEntries(merge(Object.entries(a??{}),Object.entries(b??{}),row=>row[0]));
function verifyBindings(before,after){
  for(const [id,n] of before.items){
    if(['scenario','view','body'].includes(n.type))continue;
    const row=after.items.get(id);
    check(row&&row.type===n.type&&same([...before.links(id)].sort(),[...after.links(id)].sort()),
      'Inputs would change for '+n.name+'. Use explicit membership or an empty scenario.');
  }
}
export function assembleRecipe(p,id,spec){
  const {data:i,idx}=inspect(id,spec);
  const before=registry(p),w=p.workspace??{},add=i.workspace;
  const empty=![...before.items.values()].some(n=>!['scenario','view','body'].includes(n.type));
  const adopt=spec.clock==='source'&&empty;
  check(adopt||spec.clock==='destination'||same(context(p),spec.context),
    'Scenario time, mask or calculation settings differ. Use an empty scenario or choose the destination clock.');
  const workspace={...w},lab={...p.lab};
  for(const key of collections)lab[key]=merge(lab[key],i.lab[key]);
  if(i.lab.publications)lab.publications=combine(lab.publications,i.lab.publications);
  for(const key of ['outputs','explorations'])if(add[key])workspace[key]=merge(w[key],add[key]);
  for(const key of singletons)if(add[key]){
    check(!w[key]||same(w[key],add[key]),'A different '+key+' study already exists.');
    workspace[key]=add[key];
  }
  for(const key of [...maps,'constraints'])if(add[key])workspace[key]=combine(w[key],add[key]);
  for(const n of idx.items.values())if((n.point||n.record)&&before.items.has(n.id)){
    check(same(w.constraints?.[n.id],add.constraints?.[n.id]),'Conflicting constraints for '+n.id+'.');
  }
  if(add.pnt)workspace.pnt={version:1,clocks:merge(w.pnt?.clocks,add.pnt.clocks),
    studies:merge(w.pnt?.studies,add.pnt.studies),active:w.pnt?.active||add.pnt.active};
  const records=merge(p.records,i.records,r=>r[0]),targets=merge(p.targets,i.targets);
  const {calculation,...times}=spec.context;
  if(adopt)workspace.calculation=calculation;
  const project=validateScenario({...p,...(adopt&&{...times,time:times.start}),records,targets,lab,workspace,
    targetIndex:targets.length?Math.max(0,p.targetIndex):-1,
    ...(i.catalogPins&&{catalogPins:combine(p.catalogPins,i.catalogPins)}),
    ...(i.coverageDefinitions&&{coverageDefinitions:merge(p.coverageDefinitions,i.coverageDefinitions)})});
  const after=registry(project);
  verifyBindings(idx,after);
  verifyBindings(before,after);
  return {project,selected:after.graph.items.has(id)?id:null,summary:{...counts(i),clock:spec.clock,adoptedClock:adopt}};
}
