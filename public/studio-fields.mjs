import {makeNode} from './studio-script.mjs';
import {buildGraph,isEvent} from './lab-engine.mjs';
import {materialize} from './studio-catalog.mjs';
import {newId} from './scenario-contract.mjs';
import {conversionFactor} from './studio-units.mjs';
import {normalizeExplorations} from './studio-views.mjs';
import {labTradePlan} from './lab-trade.mjs';
import {configureWorkspace} from './workspace-view.mjs';
import {recordedEdit} from './script-program.mjs';

const verify=(v,message)=>{if(!v)throw Error(message);};
const short=prefix=>prefix+'-'+newId().slice(0,12);
export const caption=value=>String(value).trim().slice(0,100);
export function sampleSource(node,items){
  const seen=new Set();
  while(node?.op==='convertUnit'&&!seen.has(node.id)){
    seen.add(node.id);node=items.get(node.refs.value);
  }
  return node?.op==='measurements'?node:null;
}
export function analysisDraft(source,g){
  // Materialization only appends rows. Share read-only sample payloads and
  // clone a promoted provider individually instead of cloning every channel.
  const lab={...g.lab,nodes:g.lab.nodes.slice(),reports:g.lab.reports.slice(),grids:g.lab.grids.slice(),
    ...g.lab.publications&&{publications:{...g.lab.publications}}};
  const project={...source,lab,workspace:{...source.workspace}};
  const ids=new Map(lab.nodes.map(n=>[n.id,n]));
  function add(name,op,refs,params={}){
    const node=makeNode(short('calc'),op,{name:caption(name),refs,params});
    lab.nodes.push(node);ids.set(node.id,node);return node.id;
  }
  function bind(field,part='magnitude',unit='',frame='TEME',object='earth'){
    verify(field?.node?.op,'Choose a quantity.');
    let id=materialize(lab,field,g);
    const n=ids.get(id)??lab.nodes.find(n=>n.id===id);
    verify(n,'The selected quantity is missing.');
    ids.set(id,n);
    if(n.type==='vector'){
      verify(['magnitude','x','y','z'].includes(part),'Choose a component.');
      const scalar=part==='magnitude';
      const basis=object==='earth'?'':' · '+(g.items.get(object)?.name??object);
      id=materialize(lab,{node:makeNode('',scalar?'magnitude':'component',{refs:scalar?{vector:id}:{vector:id,object},
        params:scalar?{}:{axis:part,frame}}),caption:caption(n.name+' · '+(scalar?'Magnitude':frame+' '+part.toUpperCase()+basis))},g);
    }else if(isEvent(n)){
      id=materialize(lab,{node:makeNode('','flag',{refs:{source:id}}),caption:caption(n.name+' · Active')},g);
    }
    if(unit){
      const from=buildGraph(project).unit(id);
      if(unit!==from){
        conversionFactor(from,unit);
        id=materialize(lab,{node:makeNode('','convertUnit',{refs:{value:id},params:{unit}}),caption:caption(n.name+' · '+unit)},g);
      }
    }
    return id;
  }
  function view(raw,yField,xField){
    const y=bind(yField,raw.part,raw.unit,raw.frame,raw.reference);
    const x=xField?bind(xField,raw.xPart,raw.xUnit,raw.xFrame,raw.xReference):'';
    const [definition]=normalizeExplorations([{...raw,id:raw.id||short('view'),y,x}]);
    const report={id:short('preview'),name:definition.name,channels:[...new Set([y,x].filter(Boolean))],
      stepSeconds:definition.step,selection:{start:definition.start,end:definition.end,
        intervalId:definition.interval||undefined,eventStep:definition.eventStep}};
    if(definition.sampling){
      const key=definition.sampling==='x'?x:y;
      const input=sampleSource(ids.get(key)??lab.nodes.find(n=>n.id===key),new Map(lab.nodes.map(n=>[n.id,n])));
      verify(input,'Choose a sampled quantity or switch to a fixed time step.');
      report.selection.timeId=input.id;
    }
    if(definition.kind==='scatter'&&x!==y)report.chart={x};
    const transient={...project,lab:{...lab,reports:[...lab.reports,report]}};
    const graph=buildGraph(transient);
    return {definition,report,graph,transient};
  }
  return {project,lab,bind,add,view};
}
export function publishAnalysis(draft,prepared,action,options={}){
  const {project,lab,add}=draft,{definition:d,report}=prepared;
  const {x,name}=d;
  let {y}=d;
  const restrict=id=>d.interval?add(name+' · In interval','restrict',{source:d.interval,value:id}):id;
  if(['map','trade','graphics','quantity','annotation'].includes(action))y=restrict(y);
  let id=y,recipe=null,workspaceEdit;
  if(action==='save'){
    const views=[...(project.workspace.explorations??[])];
    const index=views.findIndex(row=>row.id===d.id);
    if(index<0)views.push(d);else views[index]=d;
    project.workspace.explorations=normalizeExplorations(views);
  }else if(action==='report'){
    lab.reports.push(report);id=report.id;
  }else if(action==='threshold'){
    verify(['gte','lte','between'].includes(options.relation)&&Number.isFinite(options.limit),'Enter a threshold.');
    const between=options.relation==='between';
    verify(!between||Number.isFinite(options.upper)&&options.upper>options.limit,'Enter a higher upper limit.');
    id=add(name,between?'between':'threshold',{value:y},between?{low:options.limit,high:options.upper}:{threshold:options.limit,relation:options.relation});
    if(d.interval)id=add(name+' · Restricted','and',{a:id,b:d.interval});
  }else if(action==='formula'){
    const formula=options.formula?.trim();
    verify(formula,'Enter an expression in a or a and b.');
    id=restrict(add(name,'calculate',x?{a:y,b:x}:{a:y},{formula,unit:options.outputUnit?.trim()||'1',unitPolicy:options.policy==='manual'?'manual':'checked'}));
  }else if(action==='map'){
    const {pointId,stat,south,north,east,west,spacing,heights}=options;
    id=short('map');
    lab.grids.push({id,name,pointId,component:y,stat,south,north,east,west,spacing,heights,stepSeconds:d.step});
  }else if(action==='annotation'){
    const {view,anchor,precision,ink}=options;
    verify(project.workspace.views.some(v=>v.id===view),'Select an existing viewer.');
    const label=options.caption?.trim();
    verify(!/[{}]/.test(label??''),'Use a caption without template braces.');
    const text=(label||'{title:'+id+'}')+'  {value:'+id+'}'+(options.unit===false?'':' {unit:'+id+'}');
    workspaceEdit={views:[{id:view,display:{textVisible:true},appendBlocks:[{text,anchor,precision,ink,...d.interval&&{when:d.interval}}]}]};
  }else if(action==='graphics'){
    const {target,effect,missing,view,low,high}=options;
    const dest=project.workspace.views.find(v=>v.id===view);
    verify(dest&&/^(sat|point):/.test(target)&&prepared.graph.items.has(target),'Choose a window and a marker.');
    verify(Number.isFinite(low)&&Number.isFinite(high)&&low<high,'Choose an increasing range in the selected units.');
    const binary=['visible','highlight'].includes(effect);
    if(binary)id=add(name+' · Display','threshold',{value:y},{relation:options.relation??'gte',threshold:options.limit});
    const previous=dest.bindings?.[target];
    const other=previous?[previous,...previous.also??[]].filter(b=>b.effect!==effect).map(({also,...s})=>s):[];
    const binding={id,effect,low,high,time:options.time??'clock',from:d.color,to:d.color2,missing,...other.length&&{also:other}};
    workspaceEdit={views:[{id:view,bindings:{[target]:binding}}]};
  }else if(action==='trade'){
    const {axis,levels,stat,direction,limit,relation}=options;
    verify(axis,'Select a numeric input to vary.');
    const metric={node:y,stat,direction};
    if(relation){verify(Number.isFinite(limit),'Enter a feasibility limit.');Object.assign(metric,{threshold:limit,relation});}
    recipe=labTradePlan(buildGraph(project),{method:'grid',dimensions:[{node:axis.node,key:axis.key,values:levels}],
      metrics:[metric],stepSeconds:d.step}).recipe;
  }else{
    verify(action==='quantity','Unknown analysis destination.');
    const index=lab.nodes.findIndex(n=>n.id===id);
    if(lab.nodes[index]?.provider){
      const {provider,...node}=lab.nodes[index];
      lab.nodes[index]=node;
    }
  }
  const graph=buildGraph(project);
  if(workspaceEdit){
    project.workspace.views=structuredClone(project.workspace.views);
    configureWorkspace(project,graph,workspaceEdit);
  }
  return {project,id,recipe,workspaceEdit};
}

// Only the lab changes and the selected viewer operation belong in a recipe.
// Do not copy unrelated cameras, other panels or local workspace preferences.
export function quantityProgram(lab,{project,workspaceEdit}){
  const commands=[];
  const edit=recordedEdit({lab},{lab:project.lab});
  if(edit)commands.push(edit);
  if(workspaceEdit)commands.push({action:'configureWorkspace',spec:workspaceEdit});
  return {version:1,commands};
}

export function quantityChanged(lab,next){
  return !!next.workspaceEdit||['nodes','reports','grids'].some(k=>
    next.project.lab[k].length!==lab[k].length||next.project.lab[k].some((row,i)=>row!==lab[k][i]));
}

// Keep the generated IDs that the user reviewed, but preserve any navigation
// and clock changes between reviewing the commands and pressing Apply.
export function resumePublication(snapshot,next){
  const project={...snapshot,lab:next.project.lab};
  if(next.workspaceEdit)configureWorkspace(project,buildGraph(project),next.workspaceEdit);
  return {...next,project};
}
