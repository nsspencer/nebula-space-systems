import {problem} from './automation-tools.mjs';
import {validateWorkflow,workflowRunner} from './automation-workflow.mjs';

// A run is private to one authorized workspace. Checkpoints can only be
// attached at workspace creation, never supplied as an agent tool argument.
export function createWorkflowService({call,revision,compute,grants,notify=()=>{},restore}){
  const runs=new Map();
  let closed=false;
  const scopes=[...grants].sort();
  const sameGrants=restore?.version===1&&JSON.stringify(restore.grants)===JSON.stringify(scopes);
  const active=r=>r.state==='running'||r.state==='pausing';
  const summary=r=>({id:r.id,name:r.document.name??'Workflow',state:r.state,
    completed:r.runner.index,total:r.document.steps.length,concurrency:r.runner.budget,
    revision:r.runner.revision,current:r.runner.current,
    active:[...r.active.values()],created:r.created,updated:r.updated,error:r.error,
    recovered:r.recovered,replayingJobs:r.runner.replayCount,checkpointed:r.state==='paused'});
  const list=()=>[...runs.values()].map(summary);
  function emit(r,force=false){
    if(closed)return;
    const now=Date.now();
    if(!force&&now-r.updated<250)return;
    r.updated=now;
    notify({name:'of_workflow',workflow:summary(r),utc:new Date(now).toISOString(),ok:!r.error,revision:revision()});
  }
  function create(document,saved){
    const r={id:saved?.id??crypto.randomUUID(),document,active:new Map(),state:'paused',
      created:saved?.created??Date.now(),updated:saved?.updated??Date.now(),recovered:!!saved};
    r.runner=workflowRunner(document,{call},event=>{
      if(!active(r))return;
      const {id,tool,iteration,point,total,job}=event;
      if(event.state==='running')r.active.set(id,{id,tool,iteration,point,total,job:job?.id,progress:job?.progress});
      else r.active.delete(id);
      emit(r);
    },{shared:true,revision,compute,checkpoint:saved?.checkpoint});
    if(saved){
      if(!active(saved)){r.state=saved.state;r.error=saved.error}
      else if(saved.checkpoint.unsafe){
        r.state='failed';
        r.error={code:'INTERRUPTED',message:'Interrupted during a possible edit. Review the recovered project before starting a new workflow.'};
      }else if(r.runner.done)r.state='complete';
    }
    runs.set(r.id,r);
    return r;
  }
  const incompatible=!!restore&&!sameGrants;
  if(sameGrants)for(const saved of restore.runs)create(saved.document,saved);
  restore=undefined;
  function launch(r){
    if(!r.runner.current)throw problem('STALE','The workspace changed since the last checkpoint.','id','Restore the original compute policy, or review the changed revision and start a new workflow.');
    r.state='running';
    const start=summary(r);
    r.runner.run().then(()=>{
      if(!active(r))return;
      r.state=r.runner.done?'complete':'paused';
    },e=>{
      if(!active(r))return;
      r.state='failed';
      r.error={code:e.detail?.code??'WORKFLOW_FAILED',message:e.message,path:e.detail?.path,
        hint:e.detail?.hint??'Inspect step inputs and the current revision before submitting a new run.'};
    }).finally(()=>{r.active.clear();emit(r,true)});
    return start;
  }
  function pause(r){
    if(r.state==='running'){r.state='pausing';r.runner.pause();emit(r,true)}
  }
  function cancel(r){
    r.state='cancelled';r.runner.cancel();r.active.clear();emit(r,true);
  }
  return {list,
    pause(){for(const r of runs.values())pause(r)},
    execute(a,signal){
      signal?.throwIfAborted();
      if(closed)throw problem('REVOKED','Workflow session is closed.');
      if(a.mode==='validate')return validateWorkflow(a.document);
      if(a.mode==='list')return {runs:list(),incompatible};
      if(a.mode==='start')return launch(create(a.document));
      const r=runs.get(a.id);
      if(!r)throw problem('NO_WORKFLOW','Unknown workflow run.','id','Use of_workflow list. Recovery requires identical grants.');
      switch(a.mode){
        case 'status':return {...summary(r),steps:r.document.steps.map(s=>s.id)};
        case 'result':{
          if(!r.document.steps.some(s=>s.id===a.step))throw problem('INVALID_ARGUMENT','Choose a workflow step.','step');
          const result=r.runner.result(a.step,a);
          if(!result)throw problem('NOT_READY','Step has no completed result.','step','Check workflow status.');
          return result;
        }
        case 'pause':
        case 'checkpoint':pause(r);return summary(r);
        case 'resume':
          if(r.state!=='paused')throw problem('NOT_PAUSED','Only a paused workflow can resume.','id','Wait for a safe checkpoint at the next iteration boundary.');
          return launch(r);
        case 'cancel':if(active(r)||r.state==='paused')cancel(r);return summary(r);
        case 'forget':
          if(active(r))throw problem('BUSY','Finish or cancel before forgetting this run.','id');
          runs.delete(r.id);
          return {forgotten:r.id};
        default:throw problem('INVALID_ARGUMENT','Choose a workflow operation.','mode');
      }
    },
    snapshot(){
      return {version:1,grants:scopes,runs:[...runs.values()].map(r=>({
        id:r.id,document:structuredClone(r.document),state:r.state,error:r.error,
        created:r.created,updated:r.updated,checkpoint:r.runner.snapshot()}))};
    },
    close(){
      closed=true;
      for(const r of runs.values())if(active(r))cancel(r);
      runs.clear();
    },
  };
}
