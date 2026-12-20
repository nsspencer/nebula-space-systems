// Edits stay in a detached graph until the user applies the whole change.
import {operations,validateVariables,componentUnit} from './components.mjs';
import {isEvent,buildGraph} from './lab-engine.mjs';
import {gridLayout} from './lab-model.mjs';
import {makeNode} from './studio-script.mjs';
import {compatibleUnits} from './studio-units.mjs';
import {newId} from './scenario-contract.mjs';
import {reportTiming} from './workspace-view.mjs';

const key=()=> 'calc-'+newId().slice(0,12);
export const kinds={satellite:'Spacecraft',point:'Location',body:'Body',vector:'Vector',scalar:'Scalar',condition:'Condition',interval:'Interval'};
export const mathPresets={
  add:['Add','a + b'], subtract:['Subtract','a - b'], multiply:['Multiply','a * b'], divide:['Divide','a / b'],
  minimum:['Minimum','min(a, b)'], maximum:['Maximum','max(a, b)'], average:['Average','(a + b) / 2'],
};
export function asStep(node) {
  const n=structuredClone(node);
  if(n.op==='calculate')n.bindings=Object.entries(n.refs);
  return n;
}
export const parents=n=>n.bindings?.map(pair=>pair[1])??Object.values(n.refs??{});
export function draftFor(project,graph,{edit,subject,view}={}) {
  const target=graph.items.get(edit);
  const grid=target?.type==='grid'?target:null;
  const channels=target?.channels??(grid?[grid.component]:target?.op?[target.id]:[]);
  const steps=[],seen=new Set();
  function include(id){
    const n=graph.items.get(id);
    if(!n?.op||seen.has(id))return;
    seen.add(id);
    for(const input of graph.inputs.get(id))include(input);
    steps.push(asStep(n));
  }
  channels.forEach(include);
  const source=graph.items.get(subject);
  if(!target&&source?.op)channels.push(source.id);
  const timing=reportTiming(project,target?.channels?target:null);
  return {steps,channels:[...channels],edited:target?.id,source:source?.id??null,
    reportId:target?.channels?target.id:key(),gridId:grid?.id??key(),
    name:target?.channels||grid?target.name:'',mode:view??(grid?'map':target?.op?'values':target?.view==='passes'?'table':target?.view??'plot'),
    step:grid?.stepSeconds??timing.stepSeconds,eventStep:timing.eventStep,
    intervalId:target?.selection?.intervalId??'',
    grid:{south:-60,north:60,west:-180,east:180,spacing:5,heights:[0],stat:'instant',...structuredClone(grid)}};
}

export function sources(graph,d) {
  const items=new Map(graph.objects);
  for(const n of d.steps)items.set(n.id,n);
  return items;
}

export function wouldCycle(items,start,id,seen=new Set()) {
  if(start===id)return true;
  if(!start||seen.has(start))return false;
  seen.add(start);
  const item=items.get(start);
  return !!item?.op&&parents(item).some(k=>wouldCycle(items,k,id,seen));
}
export function upstreamPoints(items,id) {
  const seen=new Set(),points=[];
  function walk(k){
    if(!k||seen.has(k))return;
    seen.add(k);
    const n=items.get(k);
    if(n?.type==='point')points.push(n);
    if(n?.op)parents(n).forEach(walk);
  }
  walk(id);
  return points;
}
export function addStep(graph,d,op,{preset,into,source}={}) {
  const schema=operations[op];
  const items=sources(graph,d),rows=[...items.values()];
  const preferred=items.get(source);
  const refs={},used=new Set();
  const params={};
  const match=types=>{
    const can=n=>n&&types.includes(n.type)&&!used.has(n.id)&&(!into||!wouldCycle(items,n.id,into.id));
    const options=rows.filter(can);
    const recent=d.steps.filter(can).at(-1);
    const id=(can(preferred)?preferred:recent??(options.length===1?options[0]:null))?.id??'';
    used.add(id);return id;
  };
  if(op==='calculate') {
    refs.a=match(['scalar']);
    if(preset) {
      refs.b=match(['scalar']);
      params.formula=mathPresets[preset][1];
    } else params.formula='a';
  } else {
    // A selected spacecraft belongs in the spacecraft slot, even when
    // the observer slot precedes it.
    for(const field of schema.slots)refs[field.key]=match(field.types);
  }
  if(op==='convertUnit'&&refs.value){
    try{
      const current=componentUnit(refs.value,items);
      params.unit=compatibleUnits(current).find(unit=>unit!==current)??current;
    }catch{ /* Validation will flag an unfinished input in the draft. */ }
  }
  const base=preset?mathPresets[preset][0]:schema.label;
  let name=base;
  for(let i=2;rows.some(n=>n.name===name);i++)name=base+' '+i;
  const n=asStep(makeNode(key(),op,{name,refs,params}));
  if(into) {
    const index=d.steps.findIndex(k=>k.id===into.id);
    const owner=d.steps[index];
    if(owner.bindings)owner.bindings[into.index][1]=n.id;
    else owner.refs[into.field]=n.id;
    d.steps.splice(index,0,n);
  } else {
    d.steps.push(n);
    if(d.channels.length===1&&parents(n).includes(d.channels[0])&&!d.edited)d.channels=[];
    d.channels.push(n.id);
  }
  return n;
}
export function materialize(project,d) {
  const changed=new Map();
  for(const row of d.steps) {
    const {bindings,...n}=row;
    if(!n.name.trim())throw new Error('Name each calculation.');
    if(bindings) {
      validateVariables(bindings.map(([name])=>name));
      n.refs=Object.fromEntries(bindings);
    }
    const missing=Object.entries(n.refs).find(([,v])=>!v);
    if(missing) {
      const slot=operations[n.op].slots.find(s=>s.key===missing[0]);
      throw new Error(n.name+' needs an input for '+(slot?.label??missing[0])+'.');
    }
    changed.set(n.id,n);
  }
  const base=project.lab??buildGraph(project).lab;
  const nodes=new Map(base.nodes.map(n=>[n.id,n]));
  for(const [id,node] of changed)nodes.set(id,node);
  const lab={...base,nodes:[...nodes.values()]};
  return {lab,graph:buildGraph({...project,lab})};
}
export function finishDraft(project,d,existing) {
  const {lab,graph}=existing??materialize(project,d);
  const ids=d.channels;
  const first=graph.items.get(ids[0]);
  if(d.mode==='values') {
    const id=d.steps.at(-1)?.id??first?.id;
    if(!id)throw new Error('Add a calculation first.');
    return {lab,id};
  }
  if(!first||ids.some(id=>!graph.items.get(id)?.op))throw new Error('Choose a calculation to include in your result.');
  if(d.mode==='events'&&!ids.some(id=>isEvent(graph.items.get(id))))throw new Error('Events need at least one condition or interval.');
  const name=d.name.trim()||(first.name+(ids.length>1?' + '+(ids.length-1):'')+(d.mode==='map'?' map':' report')).slice(0,100);
  const map=d.mode==='map';
  const type=map?'grids':'reports';
  const id=map?d.gridId:d.reportId;
  const output=map?{...d.grid,id,name,component:first.id,stepSeconds:d.step}:
    {...lab.reports.find(r=>r.id===id),id,name,channels:[...ids],stepSeconds:d.step,view:d.mode};
  if(!map&&(output.selection||d.intervalId||ids.some(id=>isEvent(graph.items.get(id))))){
    output.selection={...output.selection,eventStep:d.eventStep??d.step};
    if(d.intervalId)output.selection.intervalId=d.intervalId;else delete output.selection.intervalId;
  }
  if(output.chart?.x&&(!ids.includes(output.chart.x)||ids.length<2))output.chart={...output.chart,x:null};
  const next={...lab,[type]:[...lab[type].filter(n=>n.id!==id),output]};
  if(map&&ids.length!==1)throw new Error('Choose one scalar, condition or interval for the map.');
  buildGraph({...project,lab:next});
  if(map&&!output.coverageId)gridLayout(output);
  return {lab:next,id,view:d.mode,run:true};
}
