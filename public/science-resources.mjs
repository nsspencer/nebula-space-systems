// Local execution controls use the same revisioned commands as the SDK.
// Displaying estimates, retained results and checkpoint metadata is passive.
const size=n=>{
  if(!Number.isFinite(n)||n<0)return 'Unknown';
  if(n<1024)return n+' B';
  const unit=Math.min(3,Math.floor(Math.log2(n)/10));
  const amount=n/1024**unit;
  return amount.toLocaleString(undefined,{maximumFractionDigits:amount<10?2:1})+' '+['B','KiB','MiB','GiB'][unit];
};
const number=n=>Number.isFinite(n)?n.toLocaleString():'Unknown';
const stamp=ms=>Number.isFinite(ms)?new Date(ms).toISOString().slice(0,19).replace('T',' ')+' UTC':'Unknown';
const plural=(n,unit)=>number(n)+' '+unit+(n===1?'':'s');

function metrics(el,host,values){
  const list=el(host,'dl','','sci-metrics');
  for(const [label,value] of values){
    const item=el(list,'div');
    el(item,'dt',label);el(item,'dd',String(value));
  }
}

export function showEstimate(el,host,estimate){
  host.replaceChildren();
  const {peakBytes,limitBytes}=estimate;
  const over=Number.isFinite(peakBytes)&&Number.isFinite(limitBytes)&&peakBytes>limitBytes;
  const stats=el(host,'section','','sci-estimate');
  el(stats,'strong','Estimated peak '+size(peakBytes)+' · budget '+size(limitBytes),over?'sci-warn':'');
  if(Number.isFinite(peakBytes)&&Number.isFinite(limitBytes)&&limitBytes>0){
    const gauge=el(stats,'progress');
    gauge.max=limitBytes;gauge.value=Math.min(peakBytes,limitBytes);
    gauge.setAttribute('aria-label','Estimated share of memory budget');
  }
  const items=[['Input',size(estimate.inputBytes)],['Expanded',size(estimate.expandedBytes)],['Output',size(estimate.outputBytes)]];
  if(estimate.cases>1)items.push(['Cases',number(estimate.cases)]);
  if(estimate.batches>1)items.push(['Batches',number(estimate.batches)]);
  metrics(el,stats,items);
  if(estimate.reusable)el(stats,'p','A saved result matches these inputs. Use Execution to inspect it without running code.','sci-note');
  if(over)el(stats,'p','Estimate exceeds this budget. Select fewer columns, use smaller batches or review Resource limits.','sci-warn');
  for(const message of estimate.warnings??[])el(stats,'p',message,'sci-warn');
  el(stats,'small','Planning estimate. Actual allocations depend on the calculation and browser.');
}

export function scienceResources(ui){
  const {body,ctx:{el},row,button,select,safe,sessionCall,notice}=ui;
  const root=el(body,'div','','sci-resources');
  let closed=false,version=0;
  async function load(){
    const ticket=++version,revision=ui.revision();
    const current=()=>!closed&&ticket===version&&ui.revision()===revision;
    const guard=()=>{if(!current())throw Error('The scenario changed. Review execution details again.')};
    root.replaceChildren();
    el(root,'p','Reading saved results and local checkpoints…','sci-note');
    const catalog=await sessionCall({mode:'list',revision});
    if(!current())return;
    root.replaceChildren();
    const plan=el(root,'section');
    el(plan,'h3','Saved calculations');
    if(!catalog.definitions.length)el(plan,'p','Save a definition to estimate memory or reuse a result.','sci-note');
    else{
      el(plan,'p','Uses the saved definition and its default parameters. Unsaved edits stay in Definition.','sci-note');
      const byId=new Map(catalog.definitions.map(d=>[d.id,d]));
      const picker=select(plan,'Saved analysis',catalog.definitions.map(d=>[d.id,d.name+' · '+d.id]),
        byId.has(ui.executionId)?ui.executionId:catalog.definitions[0].id);
      const panel=el(plan,'div');
      let selection=0;
      const draw=()=>{
        const serial=++selection;
        panel.replaceChildren();
        const id=ui.executionId=picker.value,d=byId.get(id);
        const retained=catalog.runs.find(r=>r.id===d.current);
        const info=retained?'Matching run · '+stamp(retained.created)+' · '+retained.validation.replaceAll('-',' '):
          'No matching retained result for these settings.';
        el(panel,'p',info,retained?.blocked?'sci-warn':'sci-note');
        if(retained?.blocked)el(panel,'p','An upstream validation rule blocks reuse. Review the checks before running.','sci-warn');
        const line=row(panel);
        if(retained)button(line,'View saved result',()=>{guard();ui.viewRun(retained.id)});
        if(d.engine==='external'){
          el(panel,'p','Use the trusted local SDK to run this external analysis.','sci-note');
          return;
        }
        const estimateHost=el(panel,'div');
        const estimate=async study=>{
          guard();
          const reply=await sessionCall({mode:'estimate',id,revision,...(study&&{useDefaultStudy:true})});
          if(current()&&selection===serial)showEstimate(el,estimateHost,reply.estimate);
        };
        button(line,'Estimate run',()=>estimate(false));
        if(d.defaults?.study)button(line,'Estimate saved study',()=>estimate(true));
        button(line,'Run with reuse',async()=>{
          guard();
          if(!retained&&!confirm('Run '+d.name+' with the saved defaults? Studio will refresh the required live links and reuse matching inputs. Python still needs separate approval.'))return;
          await ui.run({mode:'run',id,refresh:true,revision});
        },'sci-primary').disabled=!!retained?.blocked;
        el(panel,'small','Reuse checks saved values before computing a single result. Choose Save & run on Definition for a fresh calculation.');
      };
      picker.onchange=draw;draw();
    }
    const cache=el(root,'section');
    el(cache,'h3','Browser storage');
    const reload=row(cache);
    button(reload,'Refresh storage',load);
    const {storage,checkpoints}=await sessionCall({mode:'storage',revision});
    if(!current())return;
    const list=[...checkpoints].sort((a,b)=>(b.updated??0)-(a.updated??0));
    el(cache,'p',storage.persistent?'Available on this device for this scenario. Browser data can be cleared or evicted.':
      'Persistent browser storage is unavailable. Keep this page open and save finished results.',storage.persistent?'sci-note':'sci-warn');
    metrics(el,cache,[['Local data',size(storage.bytes)],['Entries',number(storage.entries)],['Pages',number(storage.pages)],['Checkpoints',list.length]]);
    async function purge(item){
      guard();
      const args={mode:'purge',revision,...(item?{id:item.id}:{all:true})};
      const {preview}=await sessionCall(args);
      guard();
      const subject=item?'checkpoint '+item.id:'all local caches and '+plural(list.length,'checkpoint')+' for this scenario';
      if(!confirm('Delete '+subject+' ('+size(preview?.bytes??item?.bytes??storage.bytes)+')? This cannot be undone. Saved project results stay intact.'))return;
      guard();
      await sessionCall({...args,commit:true},'of_custom',true);
      notice(item?'Checkpoint removed.':'Local cache cleared.');
      if(!closed)await load();
    }
    button(reload,'Clear local cache',()=>purge()).disabled=!storage.bytes&&!storage.entries&&!list.length;
    el(cache,'h3','Study checkpoints');
    if(!list.length){
      el(cache,'p','No checkpoints here. To keep completed cases during a run, set Checkpoint every in Trade & uncertainty studies.','sci-note');
      return;
    }
    const choose=select(cache,'Checkpoint',list.map(c=>[c.id,(c.name||c.analysis)+' · '+stamp(c.updated)]),list[0].id);
    const detail=el(cache,'div');
    choose.onchange=()=>{
      detail.replaceChildren();
      const checkpoint=list.find(c=>c.id===choose.value);
      const {id,completed,total,reason,compatible}=checkpoint;
      el(detail,'p',number(completed)+' of '+plural(total,'case')+' complete · '+size(checkpoint.bytes));
      if(total>0){
        const progress=el(detail,'progress');progress.max=total;progress.value=completed;
        progress.setAttribute('aria-label','Completed checkpoint cases');
      }
      el(detail,'small',[checkpoint.analysis,id,checkpoint.created&&'started '+stamp(checkpoint.created)].filter(Boolean).join(' · '));
      el(detail,'p',reason||(compatible?'Compatible with the saved inputs. Python requires new approval.':
        'The saved inputs or environment no longer match this checkpoint.'),compatible?'sci-note':'sci-warn');
      if(checkpoint.study){
        const details=el(detail,'details');
        el(details,'summary','Saved study settings and environment');
        el(details,'pre',JSON.stringify({study:checkpoint.study,environment:checkpoint.environment},null,2));
      }
      const line=row(detail);
      button(line,'Resume study',async()=>{
        guard();
        if(!compatible||!confirm('Resume '+(checkpoint.name||checkpoint.analysis)+' from '+number(completed)+' completed cases? Studio will check the saved inputs again.'))return;
        guard();
        await ui.run({mode:'resume',id,revision});
      },'sci-primary').disabled=!compatible;
      button(line,'Delete checkpoint',()=>purge(checkpoint));
    };
    choose.onchange();
  }
  safe(load)();
  return ()=>{closed=true};
}
