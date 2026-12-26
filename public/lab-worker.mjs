import * as library from '/assets/satellite.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import {buildGraph,newEngine,reportRows,reportCSV,pathEventSession} from './lab-engine.mjs';
import {gridLayout} from './lab-model.mjs';
import {createEvaluator} from './components.mjs';
import {spatialRun} from './studio-spatial.mjs';
import {workerRuntime,workerReport,withCoverageRuntime} from './coverage.mjs';
let engine=newEngine(library,astronomy),runtime,signature;
// A timeline map owns a separate worker for as long as it is open. The
// geometry, graph and orbital records are pinned once. Only a timestamp goes
// in and a transferred array of values comes out on subsequent clock ticks.
let sample,streamProject,pathEvents,controllerInputs;
function mapSession(project,id) {
  const graph=buildGraph(project);
  const item=graph.items.get(id);
  if(item?.type!=='grid'||item.stat!=='instant')throw new Error('Choose an instantaneous map.');
  if(item.coverageId)return spatialRun({project,graph,item,library,astronomy,
    step:Math.round(item.stepSeconds*1000),request:{mode:'session'},cached:(_,calc)=>calc(),stats:{}});
  const sites=gridLayout(item);
  const evaluator=createEvaluator({project,objects:graph.objects,library,astronomy});
  return time=>{
    if(!Number.isSafeInteger(time)||time<project.start||time>project.end)throw new Error('Time outside the scenario.');
    const values=evaluator.grid(item.component,item.pointId,sites,time);
    return Float64Array.from(values,value=>value??NaN);
  };
}
let pending=Promise.resolve();
self.onmessage=({data})=>{pending=pending.then(()=>evaluate(data));};
async function evaluate({project,request,serial,compute}){
  const started=performance.now();
  const calculate=fn=>withCoverageRuntime(runtime,fn);
  const execution=()=>workerReport(runtime,'Workbench',started);
  try {
    // Drawing event windows alone does not need a coverage worker pool.
    if(project&&request.mode!=='pathEvents'&&request.mode!=='controllerInputs'){
      const key=JSON.stringify([compute,!!project.coverageDefinitions?.some(d=>d.settings?.grid)]);
      if(key!==signature){
        runtime?.close();
        runtime=await workerRuntime(project,compute);
        if(signature)engine=newEngine(library,astronomy);
        signature=key;
      }
    }
    if(request.mode==='controllerInputs'){
      if(project){
        const {objects}=buildGraph(project);
        const evaluator=createEvaluator({project,objects,library,astronomy});
        const node=objects.get(request.id),refs=Object.values(node.refs),step=Math.round(node.params.stepSeconds*1000);
        controllerInputs=i=>refs.map(id=>evaluator.at(id,project.start+i*step));
      }
      const rows=Array.from({length:request.count},(_,j)=>controllerInputs(request.offset+j));
      self.postMessage({serial,rows});return;
    }
    if(request.mode==='releasePathEvents'){pathEvents=null;return;}
    if(request.mode==='pathEvents'){
      if(project){
        pathEvents=null;
        pathEvents=calculate(()=>pathEventSession(project,library,astronomy));
      }
      if(!pathEvents)throw Error('The event session has expired. Reopen the view.');
      const result=calculate(()=>pathEvents(request));
      self.postMessage({serial,result},result.flatMap(item=>item.bounds?[item.bounds.buffer,item.known.buffer]:[]));
    }else if(request.mode==='actions'){
      const {applyActions}=await import('./analysis-api.mjs');
      const result=applyActions(project,request.document,library,request.progress?progress=>self.postMessage({serial,progress}):undefined,request.studyOutputs);
      if(['at','explain','intervals'].includes(result.request?.mode))result.answer=calculate(()=>engine.run(result.project,result.request));
      self.postMessage({serial,result,execution:execution()});
    }else if(request.mode==='reportChunk'){
      if(project)streamProject=project;
      const report=calculate(()=>engine.run(streamProject,request));
      const json=request.format==='jsonl';
      const rows=json?reportRows(report):null;
      const columns=rows?.[0]??reportRows({...report,times:[]})[0];
      const csv=json?'':reportCSV(report);
      const data=json?rows.slice(1).map(r=>JSON.stringify(r)+'\n'):
        request.block.offset?[csv.slice(reportCSV({...report,times:[]}).length)]:[csv];
      const result={blob:new Blob(data),columns,total:report.block.total,next:request.block.offset+report.times.length};
      self.postMessage({serial,result,execution:execution()});
    }else if(request.mode==='oem'){
      const {orbitOem}=await import('./analysis-api.mjs');
      self.postMessage({serial,result:orbitOem(project,request.id,request.options,library)});
    }else if(request.mode==='gridFrame') {
      if(project)sample=calculate(()=>mapSession(project,request.id));
      const values=calculate(()=>sample(request.time));
      self.postMessage({time:request.time,values,execution:execution()},[values.buffer]);
    } else self.postMessage({serial,view:request.view,result:calculate(()=>engine.run(project,request)),execution:execution()});
  }
  catch (err) {runtime?.take();self.postMessage({serial,error:err.message});}
}
