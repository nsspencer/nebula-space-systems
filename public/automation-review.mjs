// Operator-only three-way review. Keep immutable mission snapshots outside
// the transport and never evaluate paths or executable text from a project.
import {validateScenario} from './scenarios.mjs';
import {referenceFiles} from './science-rules.mjs';

export function equal(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a)){
    if(a.length!==b.length)return false;
    for(let i=0;i<a.length;i++)if(!equal(a[i],b[i]))return false;
    return true;
  }
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]));
}
function comparable(project){
  const {id,updatedAt,provenance,targetIndex,...fields}=project;
  // Never stringify a complete page archive into the live consent dialog.
  // The validated digest binds the schema, provenance and every binary page.
  // Keep definitions and run evidence separately inspectable and selectable.
  const {definitions=[],datasets=[],runs=[],files={},views=[]}=project.science??{};
  const references=new Set([...definitions,...runs.map(r=>r.definition)].flatMap(referenceFiles));
  fields.science={definitions,runs,views,references:[...references].map(hash=>({
    id:hash,digest:hash,name:files[hash]?.table.name,rows:files[hash]?.total,bytes:files[hash]?.bytes})),
    datasets:datasets.map(entry=>{
    const file=files[entry.digest];
    if(!file)return entry;
    const {columns,time,epoch,run}=file.table;
    return {...entry,preview:{rows:file.total,bytes:file.bytes,kind:file.kind,shape:file.shape,time,epoch,
      origin:run?.metadata?.sourceType??run?.sourceType??run?.source,
      fields:columns.map(({id,type,unit,frame})=>({id,type,unit,frame}))}};
  })};
  // A positional selection must not silently move to another target if
  // a different reviewer accepts only some of the target insertions.
  fields.currentTarget=project.targets[targetIndex]?.id??null;
  return fields;
}
export const sameMission=(a,b)=>equal(comparable(a),comparable(b));

const keyed=new Set(['targets','records','coverageDefinitions','lab.nodes','workspace.views','workspace.outputs',
  'science.definitions','science.runs','science.datasets','science.views','science.references']);
const sections=new Set(['lab','workspace','catalogPins','science']);
const label={records:'Satellite',targets:'Target',coverageDefinitions:'Coverage','lab.nodes':'Calculation',
  'workspace.views':'View','workspace.outputs':'Output','science.definitions':'Custom analysis',
  'science.datasets':'Dataset','science.runs':'Retained run','science.views':'Presentation','science.references':'Validation reference'};
const byId=obj=>Array.isArray(obj)?obj[0]:obj.id;
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const read=(x,k)=>Object.hasOwn(x,k)?x[k]:undefined;
function changeKind(a,b){return a===undefined?'Add':b===undefined?'Remove':'Change'}

// The change list holds references into stable snapshots. Only the final
// candidate is materialized and validated, never one project per row.
export function compareMissions(base,local,incoming){
  const refs=[base,local,incoming].map(comparable);
  const changes=[];
  function visit(path,values){
    const [before,ours,theirs]=values;
    if(equal(before,theirs)||equal(ours,theirs))return ()=>ours;
    if((!path||sections.has(path))&&values.every(object)){
      const keys=new Set(values.flatMap(x=>Object.keys(x)));
      const children=[...keys].map(key=>[key,visit(path?path+'.'+key:key,values.map(v=>read(v,key)))]);
      return selected=>{
        const out={};
        for(const [key,child] of children){
          const value=child(selected);
          if(value!==undefined)Object.defineProperty(out,key,{value,enumerable:true,writable:true,configurable:true});
        }
        return out;
      };
    }
    if(keyed.has(path)&&values.every(Array.isArray)){
      const maps=values.map(rows=>new Map(rows.map(row=>[byId(row),row])));
      const [old,current,proposed]=maps;
      // An explicit reordering can change presentation or dependencies.
      // Show it as one indivisible edit instead of silently changing order.
      const sameOrder=equal([...old.keys()].filter(id=>proposed.has(id)),[...proposed.keys()].filter(id=>old.has(id)));
      if(sameOrder&&maps.every((m,i)=>m.size===values[i].length&&!m.has(undefined))){
        const ids=new Set([...current.keys(),...proposed.keys()]);
        const children=new Map([...ids].map(id=>{
          const row=proposed.get(id)??current.get(id);
          const title=Array.isArray(row)?row[1]:row.name??row.label;
          return [id,visit(label[path]+' · '+(title?title+' · ':'')+id,maps.map(m=>m.get(id)))];
        }));
        // Keep the current order for existing objects. Attach new objects
        // immediately before their next shared neighbor.
        const order=[],pending=new Map();
        let next=null;
        for(const id of [...proposed.keys()].reverse()){
          if(current.has(id))next=id;
          else{if(!pending.has(next))pending.set(next,[]);pending.get(next).push(id)}
        }
        for(const id of [...current.keys(),null]){
          for(const item of (pending.get(id)??[]).reverse())order.push(item);
          if(id!==null)order.push(id);
        }
        return selected=>order.map(id=>children.get(id)(selected)).filter(v=>v!==undefined);
      }
    }
    const index=changes.length;
    changes.push({index,path,before,ours,theirs,conflict:!equal(before,ours),kind:changeKind(ours,theirs)});
    return selected=>selected.has(index)?theirs:ours;
  }
  const build=visit('',refs);
  return {changes,apply(selected){
    const choice=new Set(selected);
    if(!choice.size)throw Error('Select at least one change.');
    if([...choice].some(i=>!Number.isInteger(i)||!changes[i]))throw Error('Unknown change. Review the latest comparison.');
    const candidate=build(choice);
    const {definitions,datasets,runs,views}=candidate.science;
    if(local.science||definitions.length||datasets.length||runs.length||views.length){
      // Only bring in new files reachable from approved rows. An unchecked
      // dataset or a discarded run must never arrive with a selected script.
      const files={...local.science?.files};
      const include=({digest})=>{
        if(Object.hasOwn(files,digest))return;
        if(!Object.hasOwn(incoming.science?.files??{},digest))throw Error('Missing scientific input or output.');
        files[digest]=incoming.science.files[digest];
      };
      for(const row of datasets)include(row);
      for(const row of candidate.science.references)include(row);
      for(const run of runs){run.inputs.forEach(include);run.outputs.forEach(include)}
      candidate.science={version:1,definitions,datasets:datasets.map(({id,name,digest})=>({id,name,digest})),runs,views,files};
    }else delete candidate.science;
    const {currentTarget,targets}=candidate;
    delete candidate.currentTarget;
    candidate.id=local.id;
    candidate.targetIndex=targets.findIndex(t=>t.id===currentTarget);
    if(candidate.targetIndex<0&&targets.length){
      if(currentTarget!==null)throw Error('The selected target would be missing. Review the target and currentTarget changes together.');
      candidate.targetIndex=0;
    }
    if(candidate.selectedId&&!candidate.records.some(r=>r[0]===candidate.selectedId))
      throw Error('The selected satellite would be missing. Review the satellite and selectedId changes together.');
    return validateScenario(structuredClone(candidate));
  }};
}

// Only compare branches with an established common ancestor. Never infer
// parentage from a title or a short display hash.
export function mergeBase(current,incoming){
  if(current.id===incoming.id)throw Error('Select another branch.');
  if(!current.family||current.family!==incoming.family)throw Error('No shared branch family. Select a related branch.');
  if(current.id===incoming.parent)return incoming.base;
  if(incoming.id===current.parent)return current.base;
  if(sameMission(current.base,incoming.base))return current.base;
  throw Error('No shared fork point. Compare a parent with its fork, or forks made from the same version.');
}

// A pinned version is a deliberate restore *to* a prior state. Comparing
// it as a child fork would incorrectly report that it has no changes.
export function compareBranches(current,local,incoming){
  if(incoming.version&&current.family&&current.family===incoming.family&&current.id!==incoming.id)
    return compareMissions(local,local,incoming.project);
  return compareMissions(mergeBase(current,incoming),local,incoming.project);
}
