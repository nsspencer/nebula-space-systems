import {automationTools} from './automation-tools.mjs';
import {createAutomationSession} from './automation-session.mjs';
import {validateWorkflow,workflowRunner} from './automation-workflow.mjs';
import {commandCatalog} from './command-catalog.mjs';
import {newId} from './scenarios.mjs';

function example(sweep=false){
  const {examples,exampleScenario}=commandCatalog();
  const {document}=examples.find(e=>e.title==='Look angle report');
  const ref=$ref=>({$ref});
  const setup=[
    {id:'start',tool:'of_status'},
    {id:'create',tool:'of_new',args:{...exampleScenario,name:'Look angle study',revision:ref('start.revision')}},
    {id:'build',tool:'of_commands',args:{mode:'commit',revision:ref('create.revision'),document:{version:1,commands:document.commands}}},
  ];
  if(sweep)return {version:2,name:'Compare sampling resolutions',concurrency:2,parameters:{seconds:[10,20,30]},steps:[
    ...setup,
    {id:'catalog',tool:'of_catalog',after:['build'],args:{section:'objects',count:3}},
    {id:'samples',after:['build'],sweep:{seconds:ref('parameters.seconds')},body:[
      {id:'report',tool:'of_run',wait:true,args:{request:{id:document.request.id,mode:'run',stepSeconds:ref('point.seconds')}}},
      {id:'page',tool:'of_results',args:{job:ref('local.report.data.id'),count:1}},
    ],assert:{$op:'gt',args:[ref('response.data.total'),0]},message:'Empty look-angle report.',
      select:{job:ref('local.report.data.id'),samples:ref('response.data.total')}},
    {id:'finest',after:['samples'],tool:'of_results',args:{job:ref('samples.data.rows.0.response.data.job'),count:10}},
  ]};
  return {version:1,name:'Ground station look angles',parameters:{sampleSeconds:10},steps:[
    ...setup,
    {id:'report',tool:'of_run',args:{request:{id:document.request.id,mode:'run',stepSeconds:ref('parameters.sampleSeconds')}},
      wait:true},
    {id:'samples',tool:'of_results',args:{job:ref('report.data.id'),count:10}},
    {id:'file',tool:'of_export',args:{kind:'csv',job:ref('report.data.id'),count:500}}
  ]};
}
function download(name,text){
  const a=document.createElement('a');
  a.download=name;a.href=URL.createObjectURL(new Blob([text],{type:'application/octet-stream'}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
export function createWorkflowPanel({scenario,openProject,openReport}){
  const dialog=document.createElement('dialog');
  dialog.id='of-workflow';
  dialog.setAttribute('aria-labelledby','of-flow-heading');
  dialog.innerHTML=`
    <header><div><small>NEBULA SPACE SYSTEMS &nbsp; / &nbsp; AUTOMATION</small><h2 id="of-flow-heading">Run a workflow</h2></div>
      <button data-hide aria-label="Close workflow">×</button></header>
    <p>Run a JSON script locally in a separate workspace. Review it first. Open a copy to keep your changes. Closing stops jobs and clears results.</p>
    <div class="wf-bar">
      <select data-source aria-label="Starting workspace"><option value="empty">Empty workspace</option><option value="copy">Copy open scenario</option></select>
      <input type="file" data-file accept=".json" hidden><button data-load>Load JSON</button>
      <button data-example>Try sampling sweep</button><button data-save>Save workflow</button><button data-check>Check</button>
      <button data-step>Step</button><button data-run>Run</button><button data-pause disabled>Pause</button><button data-stop disabled>Stop</button>
    </div>
    <p data-status role="status"></p>
    <div class="wf-body">
      <div><label for="wf-edit">Workflow · JSON</label>
        <textarea data-edit id="wf-edit" autocapitalize="none" spellcheck="false" wrap="off"></textarea>
      </div>
      <div><div class="wf-bar"><select aria-label="Step output or tool reference" data-select></select>
        <button data-result disabled>Download</button><button data-artifact hidden>Download file</button></div>
        <div data-verification role="status" hidden></div>
        <pre data-output tabindex="0"></pre>
      </div>
    </div>
    <footer><span>Select a step to see its output or choose a tool for its input schema.</span>
      <button data-design hidden title="Open a new Studio copy and inspect this entire result as frozen evidence">Open in Report Designer</button>
      <button data-open disabled>Open copy in Studio</button></footer>`;
  document.body.append(dialog);
  const q=key=>dialog.querySelector('[data-'+key+']'),tools=automationTools();
  const edit=q('edit'),select=q('select'),status=q('status'),source=q('source'),file=q('file');
  let session,runner,results=[],selected,active=false,seq=0,script,plan,failed=false,verifying=false;
  const say=(state,message)=>{status.dataset.state=state;status.textContent=message};
  function selectedJob(){
    const data=selected?.response?.data;
    return data?.job?.state==='complete'&&data.summary?.table?data.job.id:
      data?.state==='complete'&&data.typedTable&&data.id?data.id:null;
  }
  function selectedFile(){
    const data=selected?.response?.data;
    return [data,data?.summary?.file].find(v=>v?.direction==='download'&&v.ready&&v.transfer);
  }
  function fileControls(){
    const item=selectedFile();
    q('result').textContent=item?'Descriptor JSON':'Download';
    q('artifact').hidden=!item;
    q('artifact').disabled=active||verifying||failed;
    q('artifact').title=item?'Check SHA-256 and download '+(item.name??item.kind)+' · '+item.bytes+' bytes':'';
  }
  function controls(){
    for(const key of ['run','step','load','check','source','example'])q(key).disabled=active;
    q('pause').disabled=!active;
    edit.readOnly=active;
    q('stop').disabled=!active;
    q('open').disabled=active||!runner?.done||failed;
    q('design').hidden=!openReport||q('open').disabled||!selectedJob();
    q('run').textContent=runner?.done?'Run again':runner&&!failed?'Continue':'Run';
    fileControls();
  }
  function view(){
    const key=select.value;
    selected=key.startsWith('r')?results[Number(key.slice(1))]:null;
    const tool=tools.find(t=>t.name===key);
    const result=selected?.response??selected?.error;
    q('result').disabled=!result;
    q('verification').hidden=true;
    fileControls();
    q('design').hidden=!openReport||active||!runner?.done||failed||!selectedJob();
    const value=key==='plan'?plan:tool??result??{state:selected?.state,job:selected?.job};
    // Keep the inspector small for large tables. Download always uses original data.
    const text=JSON.stringify(value,(_,v)=>typeof v==='string'&&v.length>5000?v.slice(0,5000)+'… [preview]':
      Array.isArray(v)&&v.length>200?[...v.slice(0,200),'… [preview]']:v,2);
    q('output').textContent=text.length>50000?text.slice(0,50000)+'\n… preview shortened':text;
  }
  function list(){
    select.replaceChildren();
    const group=(label)=>{const g=document.createElement('optgroup');g.label=label;select.append(g);return g};
    if(script?.steps?.length){
      const runs=group('Steps');
      script.steps.forEach((s,i)=>runs.append(new Option((i+1)+' · '+s.id+' · '+(results[i]?.state??'ready'),'r'+i)));
      if(plan)runs.append(new Option('Dependency plan','plan'));
    }
    const docs=group('Tool reference');
    for(const t of tools)docs.append(new Option(t.name+' · '+t.scope,t.name));
    select.value=script?.steps?.length?'r0':'of_status';view();
  }
  function reset(){
    verifying=false;
    ++seq;runner?.cancel();session?.close();runner=null;session=null;script=null;plan=null;results=[];active=false;failed=false;
    list();controls();
  }
  function change(){
    if(runner||script)reset();
    say('edited','Check the workflow, run one step or run all steps.');
  }
  function inspect(){
    const doc=JSON.parse(edit.value),info=validateWorkflow(doc);
    return {doc,info};
  }
  function notify(event){
    results[event.index]=event;
    const item=select.options[event.index];
    item.textContent=(event.index+1)+' · '+event.id+' · '+event.state;
    select.selectedIndex=event.index;view();
    const suffix=(event.total>1?' · Case '+event.point+' / '+event.total:'')+
      (event.iteration>1?' · Iteration '+event.iteration:'')+
      (event.job?' · '+(event.job.stage??'Running')+' '+Math.round(100*event.job.progress)+'%':'');
    say('running','Step '+(event.index+1)+' of '+script.steps.length+' · '+event.tool+suffix);
  }
  async function start(single){
    if(active)return;
    if(failed||runner?.done)reset();
    const token=seq;
    active=true;controls();
    try{
      if(!runner){
        const {doc,info}=inspect();script=doc;plan=info.plan;list();
        const initial=source.value==='copy'?scenario():undefined;
        if(source.value==='copy'&&!initial)throw Error('Open a scenario first or select Empty workspace.');
        session=createAutomationSession({initial,grants:['read','write','run','export']});
        runner=workflowRunner(script,session,event=>{if(seq===token)notify(event)});
      }
      if(single)await runner.step();else await runner.run();
      if(token!==seq)return;
      const done=runner.done;
      say(done?'complete':'stepped',runner.index+' of '+script.steps.length+' steps complete. '+(done?'Review the outputs below.':'Paused here · Next '+runner.next+' · Continue to resume.'));
    }catch(e){
      if(token!==seq)return;
      failed=true;session?.close();say('failed',e.message);
    }finally{if(token===seq){active=false;controls()}}
  }
  edit.value=JSON.stringify(example(),null,2);
  edit.oninput=source.onchange=change;
  select.onchange=view;
  q('check').onclick=()=>{
    try{
      const {doc,info}=inspect();
      if(!runner){script=doc;plan=info.plan;list()}
      if(plan){select.value='plan';view()}
      say('checked',info.steps+' steps · '+info.tools.length+' tools. '+(plan?'Dependency order shown. Requested concurrency '+(doc.concurrency??1)+' within device budget. ':'')+'Dynamic inputs checked at runtime.');
    }catch(e){say('failed',e.message)}
  };
  q('load').onclick=()=>file.click();
  q('example').onclick=()=>{
    const basic=JSON.stringify(example(),null,2),sweep=JSON.stringify(example(true),null,2);
    if(edit.value!==basic&&edit.value!==sweep&&!confirm('Replace your current workflow and clear results?'))return;
    reset();source.value='empty';edit.value=edit.value===sweep?basic:sweep;
    q('example').textContent=edit.value===sweep?'Try ordered example':'Try sampling sweep';
    edit.scrollTop=0;q('check').click();
  };
  file.onchange=async()=>{
    const f=file.files[0];if(!f)return;
    file.value='';
    const token=seq;
    try{
      const text=await f.text();
      if(token!==seq||active)return;
      reset();edit.value=text;edit.scrollTop=0;source.value='empty';q('check').click();
    }catch(e){say('failed',e.message)}
  };
  q('save').onclick=()=>download('workflow.json',edit.value);
  q('result').onclick=()=>{
    const value=selected?.response?.data;
    if(typeof value?.text==='string'&&value?.name)download(value.name,value.text);
    else download('step-'+selected.id+'.json',JSON.stringify(selected.response??selected.error,null,2));
  };
  q('artifact').onclick=async()=>{
    const item=selectedFile(),token=seq,notice=q('verification');
    if(!item||verifying||active||failed)return;
    const message=text=>{
      if(token===seq&&selectedFile()===item){notice.textContent=text;notice.hidden=false}
    };
    verifying=true;fileControls();
    message('Checking file size and SHA-256…');
    try{
      const blob=await session.download(item);
      if(token!==seq||!dialog.open)return;
      const ext={project:'json',checkpoint:'json',audit:'json',portable:'ofp',csv:'csv',json:'json',oem:'oem',czml:'czml'};
      download(item.name??'workflow.'+(ext[item.kind]??'bin'),blob);
      message('SHA-256 verified · '+item.bytes+' bytes');
    }catch(e){message(e.message)}
    finally{if(token===seq){verifying=false;fileControls()}}
  };
  q('run').onclick=()=>start(false);q('step').onclick=()=>start(true);
  q('pause').onclick=()=>{
    runner?.pause();q('pause').disabled=true;
    say('pausing','Finishing active calls. The next step or iteration will wait.');
  };
  q('stop').onclick=()=>{reset();say('cancelled','Stopped. The open mission is unchanged.')};
  const open=async design=>{
    const token=seq;
    try{
      q('open').disabled=q('design').disabled=true;
      const input=design?await session.capture(selectedJob()):null;
      if(token!==seq)return;
      const copy=design?session.reportProject(selectedJob()):session.snapshot();copy.id=newId();delete copy.updatedAt;
      await openProject(copy,true);
      if(input)await openReport(input);
      dialog.close();
    }catch(e){if(token===seq){say('failed',e.message);controls()}}
    finally{q('design').disabled=false}
  };
  q('open').onclick=()=>open(false);
  q('design').onclick=()=>open(true);
  q('hide').onclick=()=>dialog.close();
  dialog.onclose=reset;
  function disconnect(){reset();dialog.close()}
  window.addEventListener('pagehide',disconnect);
  function display(){
    source.options[1].disabled=!scenario();
    source.value='empty';
    reset();change();dialog.showModal();
  }
  return {display,disconnect};
}
