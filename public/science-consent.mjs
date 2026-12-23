// Approval is a single local user gesture. No persisted grant, remote override,
// or fallback to a background execution path when Studio cannot show a prompt.
import {scienceDigest} from './science-data.mjs';
import {estimatePython} from './science-python.mjs';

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
  add(main,'h3','Inputs and parameters');
  for(const input of inputs){
    add(main,'p',input.id+' · '+input.rows.toLocaleString()+' rows · '+input.columns.map(c=>[c.id,c.unit,c.frame].filter(Boolean).join(' ')).join(', '));
    if(input.axes?.length)add(main,'p','Includes coordinate values for '+input.axes.join(', '));
  }
  add(main,'pre',JSON.stringify(parameters,null,2));
  if(plan.sweep)add(main,'pre',JSON.stringify(plan.sweep,null,2));
  add(main,'h3','Environment and limits');
  const estimate=estimatePython({source:d.source,packages:d.packages,seed:d.seed,parameters,count,cases:plan.sweep?.count,
    inputBytes:plan.inputBytes,...limits});
  if(plan.sweep)add(main,'p','Cases run one at a time. Each case starts a fresh interpreter and shares the study time and output limits.');
  add(main,'p','Estimated working memory '+estimate.memoryMiB+' MiB · '+(limits.automaticMemory?'automatic':'requested')+
    ' reservation '+estimate.budgetMiB+' MiB. Studio checks the actual serialized input size before launch.');
  add(main,'p','Python '+env.python+' · '+env.id+' · '+Object.entries(env.packages).map(([n,v])=>n+' '+v).join(', '));
  add(main,'p',count+' batch'+(count===1?'':'es')+' · '+(env.downloadBytes/1048576).toFixed(1)+' MiB package set · '+limits.timeoutMs/1000+' s timeout · '+(limits.outputBytes/1048576).toFixed(2)+' MiB output · '+(limits.memoryMiB??'auto')+' MiB memory budget');
  const details=add(main,'details');
  add(details,'summary','Source bindings, checks and content hashes');
  add(details,'pre',JSON.stringify({fingerprint,environment:env.digest,inputs,bindings:d.inputs,seed:d.seed,outputs:d.outputs,checks:d.checks},null,2));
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
