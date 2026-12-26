// Approval is a single local user gesture. No persisted grant, remote override,
// or fallback to a background execution path when Studio cannot show a prompt.
import {scienceDigest} from './science-data.mjs';
import {pythonMemoryPlan} from './science-memory.mjs';

export function requestScienceConsent(plan,signal){
  signal.throwIfAborted();
  if(!globalThis.document?.body||typeof HTMLDialogElement==='undefined')return Promise.resolve(false);
  const {definition:d,environment:env,parameters,inputs,limits,count}=plan;
  const fingerprint=scienceDigest(JSON.parse(JSON.stringify(plan)));
  const dialog=document.createElement('dialog');
  dialog.className='science-consent';
  dialog.setAttribute('aria-label','Review custom Python execution');
  function add(parent,tag,text){
    const el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    parent.append(el);return el;
  }
  add(dialog,'small','CUSTOM ANALYSIS   /   LOCAL PYTHON');
  add(dialog,'h2','Run “'+d.name+'” in this browser?');
  add(dialog,'p','Review the source and selected data before allowing this run. Custom calculations have no independent scientific validation. Output can be read by the connected agent.');
  const main=add(dialog,'section');
  add(main,'h3','Source');
  add(main,'pre',d.source);
  if(plan.controller){
    add(main,'p','Python runs once per available controller tick. Its state persists for this run. Studio samples only the named inputs. Saved commands can drive spacecraft and instrument simulations.');
    const wrapper=add(main,'details');
    add(wrapper,'summary','Exact Python adapter and source');
    add(wrapper,'pre',limits.source);
  }
  if(d.library){
    add(main,'h3','Library · '+d.library.id+' '+d.library.version);
    if(plan.program){
      add(main,'p','Review each bundled module. Its top-level code can run when imported. One interpreter shares imports between pages of a case or rows of a vector group.');
      for(const module of d.library.modules){
        add(main,'h4','nebula_package.'+module.id);
        add(main,'pre',module.source);
      }
      const program=add(main,'details');
      add(program,'summary','Exact generated Python · '+plan.program.format);
      add(program,'pre',plan.program.source);
    }
  }
  add(main,'h3','Inputs and parameters');
  for(const input of inputs){
    add(main,'p',input.id+' · '+input.rows.toLocaleString()+' rows · '+input.columns.map(c=>[c.id,c.unit,c.frame].filter(Boolean).join(' ')).join(', '));
    if(input.axes?.length)add(main,'p','Includes coordinate values for '+input.axes.join(', '));
  }
  add(main,'pre',JSON.stringify(parameters,null,2));
  const estimate=plan.estimate??pythonMemoryPlan(plan);
  if(plan.offset)add(main,'p','Resume from '+plan.offset.toLocaleString()+' saved cases. This approval covers the remaining '+
    estimate.cases.toLocaleString()+' cases only.');
  if(d.vectorBatch){
    add(main,'p',plan.sweep?'Vector study · '+estimate.groups.toLocaleString()+' independent groups of up to '+
      d.vectorBatch.toLocaleString()+' cases. The last group can be shorter.':'Vector preview · one case. All parameters are lists of length one.');
    add(main,'p','Each call receives aligned parameter lists, zero-based __caseIndices and __caseSeeds with the same analysis seed ('+
      d.seed+') for each case. Each group uses a fresh interpreter. All rows within a group share Python state.');
  }else if(plan.sweep)add(main,'p','Cases run one at a time. Each case starts a fresh interpreter.');
  if(d.mode==='stream')add(main,'p','Successive pages in one case share Python state and the random number generator.');
  if(plan.sweep){
    if(plan.sweep.solver)add(main,'p','Adaptive optimization · Studio selects the next value within these bounds using the previous score. The case count is a maximum. Execution can finish early.');
    add(main,'p','All remaining cases share the approved time and output limits.');
    add(main,'pre',JSON.stringify(plan.sweep,null,2));
  }
  add(main,'h3','Environment and limits');
  add(main,'p','Estimated peak '+estimate.memoryMiB+' MiB · '+(limits.automaticMemory?'automatic':'requested')+
    ' reservation '+estimate.budgetMiB+' MiB. Studio checks each serialized packet against this plan. Browser heap use is estimated.');
  add(main,'p','Python '+env.python+' · '+env.id+' · '+Object.entries(env.packages).map(([n,v])=>n+' '+v).join(', '));
  add(main,'p',count+' batch'+(count===1?'':'es')+' · '+(env.downloadBytes/1048576).toFixed(1)+' MiB package set · '+limits.timeoutMs/1000+' s timeout · '+(limits.outputBytes/1048576).toFixed(2)+' MiB output · '+(limits.memoryMiB??'auto')+' MiB memory budget');
  const details=add(main,'details');
  add(details,'summary','Source bindings, checks and content hashes');
  add(details,'pre',JSON.stringify({fingerprint,environment:env.digest,inputs,bindings:d.inputs,seed:d.seed,outputs:d.outputs,checks:d.checks,
    vectorBatch:d.vectorBatch,lock:d.library?.lock,programDigest:plan.program?.digest,estimate},null,2));
  const actions=add(dialog,'footer');
  const deny=add(actions,'button','Decline'),allow=add(actions,'button','Allow this run');
  deny.autofocus=true;allow.className='sci-primary';
  return new Promise(resolve=>{
    const end=ok=>{
      signal.removeEventListener('abort',cancel);
      dialog.removeEventListener('close',cancel);
      dialog.close();dialog.remove();resolve(ok);
    };
    const cancel=()=>end(false);
    signal.addEventListener('abort',cancel,{once:true});
    dialog.addEventListener('close',cancel);
    deny.onclick=cancel;
    allow.onclick=e=>{
      if(e.isTrusted&&document.visibilityState==='visible'&&dialog.open&&!signal.aborted){
        end(fingerprint===scienceDigest(JSON.parse(JSON.stringify(plan))));
      }
    };
    try{document.body.append(dialog);dialog.showModal();deny.focus()}catch{cancel()}
  });
}
