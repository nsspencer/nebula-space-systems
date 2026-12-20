// Async solve, synchronous Workbench consumers. Live samples carry exact
// dependency receipts. Stale samples are refused by the graph evaluator.
import {buildGraph} from './lab-engine.mjs';
import {validateScenario} from './scenarios.mjs';
import {publishChannel} from './run-manifest.mjs';
import {makeNode} from './studio-script.mjs';
import {specialistPlan,refreshQuantity} from './specialist-state.mjs';
import {runSpecialist} from './specialist-dispatch.mjs';

const check=(ok,message)=>{if(!ok)throw Error(message);};
const sourceKey=r=>JSON.stringify([r.id,r.source,r.at??null]);
const copy=p=>validateScenario({...p,lab:p.lab??{}});
const validId=id=>typeof id==='string'&&/^[\w-][\w:.-]{0,120}$/.test(id)&&
  !['constructor','prototype','__proto__'].includes(id)&&!/^(?:point|sat|coverage|output):/.test(id);
export function specialistStatus(project,g=buildGraph(project)){
  return [...g.objects.values()].filter(n=>n.specialist).map(n=>({
    id:n.id,name:n.name,state:n.specialistState,reason:n.specialistReason??'',
    request:{...n.specialist.request},quantity:n.specialist.quantity,revision:n.origin.revision,
    unit:g.unit(n.id),frame:n.params.frame??'Scalar'
  }));
}
function publish(p,result,{id,quantity,name,behavior,request},previous){
  const field=result.fields.find(f=>f.study.metadata.quantity===quantity);
  check(field,'Missing output '+quantity+'. Run the study and choose one of its current quantities.');
  const {params,run}=field.study.resolve();
  if(behavior==='live'&&params.source)params.source=params.source.replace(/^Frozen /,'Live ');
  const node=makeNode(id,field.node.op,{name:name??field.node.name,params});
  if(previous){
    check(previous.op===node.op&&previous.params.unit===node.params.unit&&previous.params.frame===node.params.frame,
      'Type, frame or units changed for '+id+'. Bind a new channel and check dependent expressions.');
    const i=p.lab.nodes.findIndex(n=>n.id===id);
    check(i>=0,'Missing live channel '+id+'.');
    p.lab.nodes.splice(i,1);
    publishChannel(p.lab,node,run,quantity);
    p.lab.nodes.splice(i,0,p.lab.nodes.pop());
  }else publishChannel(p.lab,node,run,quantity);
  if(behavior==='live')node.specialist={version:1,request:{...request},quantity};
}

export async function bindSpecialist(project,{request,quantity,id,name,behavior='live'},{signal,onProgress,result}={}){
  signal?.throwIfAborted();
  check(['live','frozen'].includes(behavior),'Choose live or frozen study evidence.');
  check(validId(id),'Choose a valid, unreserved Workbench ID.');
  check(name==null||typeof name==='string'&&name.trim()&&name.length<=100,'Enter a name of 1 to 100 characters.');
  check(typeof quantity==='string'&&quantity.length,'Choose one output quantity from the study result.');
  check(request?.id!=='radiation'||!/^(dose|belt)-\d+\//.test(quantity),
    'A positional radiation quantity cannot identify the original case. Run the study and select an output with a spacecraft ID and model.');
  const p=copy(project),g=buildGraph(p);
  check(!g.items.has(id),'Object '+id+' already exists. Choose a new ID.');
  const solved=result??await runSpecialist(p,request,{signal,onProgress});
  signal?.throwIfAborted();
  const expected=specialistPlan(p,g,request).run;
  check(solved.run.inputs===expected.inputs&&solved.run.revision===expected.revision,'Study inputs changed. Run the study again.');
  publish(p,solved,{id,quantity,name,behavior,request});
  const next=copy(p);
  if(behavior==='live')check(buildGraph(next).items.get(id)?.specialistState==='current','The new study result did not match the applied source.');
  return {project:next,selected:id,revision:solved.run.revision};
}

export async function refreshSpecialists(project,{ids,signal,onProgress=()=>{}}={}){
  signal?.throwIfAborted();
  let p=copy(project),g=buildGraph(p);
  const updated=[];
  if(ids!==undefined){
    check(Array.isArray(ids)&&ids.length&&ids.every(id=>g.items.get(id)?.specialist),
      'Choose existing live study channel IDs, or omit ids to refresh all.');
  }
  // Refresh upstream channels first. Rebuild the graph between groups so a
  // downstream model sees new inputs and publishes matching run metadata.
  const requested=ids??specialistStatus(p,g).map(n=>n.id);
  while(true){
    const needed=new Set();
    for(const id of requested)g.walk(id,g.inputs,needed);
    const stale=specialistStatus(p,g).filter(s=>needed.has(s.id)&&s.state!=='current');
    if(!stale.length)break;
    const blocked=stale.find(s=>s.state==='unavailable'||updated.includes(s.id));
    if(blocked)throw Error('Cannot refresh '+blocked.name+'. '+blocked.reason+' Restore the study or bind a replacement.');
    const pending=new Set(stale.map(s=>s.id));
    const first=stale.find(n=>![...g.walk(n.id)].some(id=>id!==n.id&&pending.has(id)));
    check(first,'Circular study dependencies. Freeze an upstream channel first.');
    const {request}=first;
    const batch=stale.filter(s=>sourceKey(s.request)===sourceKey(request));
    const solved=await runSpecialist(p,request,{signal,onProgress:event=>onProgress({...event,source:request.source})});
    signal?.throwIfAborted();
    for(const s of batch){
      const previous=g.items.get(s.id);
      publish(p,solved,{...s,quantity:refreshQuantity(previous),behavior:'live'},previous);
      updated.push(s.id);
    }
    p=copy(p);g=buildGraph(p);
  }
  return {project:p,updated};
}
