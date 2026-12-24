// Graph-side contracts only. No workers or engines are imported here.
// Plans are also used by the asynchronous dispatcher. Matching the exact
// normalized inputs avoids using a timestamp or a short hash as authority.
import {studyRun,channelKey} from './run-manifest.mjs';
import {ready} from './pnt-settings.mjs';
import {installationNode} from './rf-installation.mjs';
import {systemsVersion} from './systems-schema.mjs';
import {engineeringPlan} from './specialist-engineering-state.mjs';
import {radiationPlan,radiationBinding} from './specialist-radiation-state.mjs';
import {rfSpecialistPlan} from './specialist-rf-state.mjs';
import {schedulePlan,checkScheduleCycles} from './schedule-state.mjs';
import {trajectoryProvider} from './trajectory.mjs';

const check=(ok,detail)=>{if(!ok)throw Error(detail);};
// Derived on graph construction. A serialized node cannot supply a redirect.
const migratedQuantities=new WeakMap();
export const refreshQuantity=n=>migratedQuantities.get(n)??n.specialist.quantity;
export function specialistPlan(p,g,request){
  check(request&&Object.getPrototypeOf(request)===Object.prototype&&Object.keys(request).every(k=>['id','source'].includes(k)||
    k==='at'&&request.id==='rf-spectrum')&&
    typeof request.source==='string'&&request.source.trim(),'Use a saved study request with id and source.');
  const {id,source}=request;
  if(id==='resource-schedule')return schedulePlan(p,g,request);
  if(['rf-spectrum','rf-operations','rf-campaign','rf-study'].includes(id))return rfSpecialistPlan(p,g,request);
  if(id==='engineering')return engineeringPlan(p,g,request);
  if(id==='radiation')return radiationPlan(p,g,request);
  if(id==='pnt'){
    const bank=p.workspace?.pnt;
    const study=bank?.studies.find(s=>'@pnt:'+s.id===source);
    check(study,'Apply a PNT study first, then select its @pnt: identifier.');
    ready(study);
    const wanted=new Set([study.receiver,study.peer,study.guide,...(study.source==='scenario'?study.transmitters:[])].filter(Boolean));
    const project={start:p.start,end:p.end,targets:[],records:[]};
    for(const key of wanted){
      const node=g.items.get(key);
      check(node?.point||node?.record,'Missing platform '+key+' for '+study.name+'.');
      if(node.point)project.targets.push({...node.point,id:key.slice(6)});
      else project.records.push(node.record);
    }
    if(study.installationId)project.lab={nodes:[installationNode(p,study.installationId,study.receiver)]};
    const clocks=bank.clocks.filter(c=>c.id===study.local||c.id===study.reference);
    const workspace={version:1,active:study.id,clocks,studies:[study]};
    const input={project,workspace,compare:false};
    const run=studyRun(p,'pnt',source,input,[...wanted,study.installationId||'@clock:'+study.local,'@clock:'+study.reference],
      {model:'PNT v2',comparison:false,referenceOrbit:'Scenario trajectories'});
    return {id,source,run,input,title:study.name};
  }
  if(id==='spacecraft-systems'){
    const model=g.items.get(source);
    check(model?.op==='vehicleBus','Apply a spacecraft systems model and select its vehicleBus identifier.');
    const record=g.items.get(model.refs.satellite)?.record;
    check(record,'Missing spacecraft for '+model.name+'.');
    const roots=Object.values(model.refs);
    const settings={model:systemsVersion,provider:trajectoryProvider(record[16]),sampleSeconds:model.params.sampleS,
      stepSeconds:model.params.stepS,refine:false};
    const run=studyRun(p,'spacecraft-systems',source,
      {model,inputs:roots.map(key=>[key,g.signature(key,0)]),refine:false},
      roots.flatMap(key=>[...g.walk(key)]),settings);
    const project={...p,workspace:{...p.workspace,desk:undefined}};
    return {id,source,run,title:model.name,input:{project,modelId:source,refine:false}};
  }
  throw Error('Unknown specialist '+id+'. Query the specialist catalog.');
}

export function specialistInputs(n,items,lab){
  const spec=n.specialist;
  if(!spec)return [];
  check(n.origin&&['measurements','constant'].includes(n.op)&&spec.version===1&&
    typeof spec.quantity==='string'&&spec.quantity===n.origin.quantity&&spec.request?.id===n.origin.domain&&
    spec.request.source===n.origin.source&&typeof spec.request.id==='string','Invalid live study channel '+n.name+'.');
  const run=lab.publications[n.origin.revision];
  return run.dependencies.map(d=>d.id).filter(id=>items.has(id));
}
export function checkSpecialists(project,g){
  checkScheduleCycles(project,g);
  const active=new Set(),done=new Set(),plans=new Map();
  function checkOne(n){
    if(done.has(n))return;
    check(!active.has(n),'Circular study binding at '+n.name+'.');
    active.add(n);
    const {request}=n.specialist;
    const source=g.items.get(request.source);
    if(source)check(!g.walk(source.id).has(n.id),'A study cannot consume its own live result. Freeze a copy first.');
    for(const id of g.inputs.get(n.id)){
      const dep=g.items.get(id);
      if(dep?.specialist)checkOne(dep);
    }
    let state='current',reason='';
    const saved=g.lab.publications[n.origin.revision];
    const key=JSON.stringify([request.id,request.source,request.at??null]);
    try{
      if(!plans.has(key))plans.set(key,specialistPlan(project,g,request));
      const {run:next,input}=plans.get(key);
      const quantity=n.specialist.quantity;
      const target=request.id==='radiation'?radiationBinding(quantity,saved,input):quantity;
      if(target!==quantity){
        state='stale';reason='Refresh to replace the legacy radiation index with '+target+'.';
        migratedQuantities.set(n,target);
      }else if(next.inputs!==saved.inputs||next.revision!==saved.revision){
        state='stale';reason='Study inputs or scenario bounds changed.';
      }else if(n.origin.fingerprint!==channelKey(n)){
        state='stale';reason='Saved channel values were modified.';
      }
    }catch(e){state='unavailable';reason=e.message;}
    n.specialistState=state;
    if(reason)n.specialistReason=reason;
    // Workbench grid/trade substitution can bypass the normal graph rebuild.
    // Reusing one solve for changed study inputs would be silently wrong.
    const deps=g.inputs.get(n.id);
    Object.defineProperty(n,'guardSpecialist',{value:(objects,override)=>{
      if(n.specialistState!=='current')
        throw Error(n.name+' is '+n.specialistState+'. '+n.specialistReason+' Open Analysis → Study outputs → Refresh stale, or call of_refresh.');
      for(const id of deps)g.objects.get(id)?.guardScience?.(objects,override);
      if(deps.some(id=>override?.id===id||objects.get(id)!==g.objects.get(id)))
        throw Error('Study input varied while evaluating '+n.name+'. Refresh each design separately or use frozen evidence.');
    }});
    done.add(n);active.delete(n);
  }
  for(const n of g.objects.values())if(n.specialist)checkOne(n);
}
