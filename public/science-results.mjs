import {newId} from './scenario-contract.mjs';
import {decode} from './report-chunks.mjs';
import {restoreDataset,datasetPages} from './science-data.mjs';
import {outputFile,scienceStorage} from './science-model.mjs';
import {chartSpec} from './agent-camera.mjs';
import {checkArguments,definition} from './automation-tools.mjs';
import {getCompute} from './compute-settings.mjs';
import {deviceBudget} from './compute-queue.mjs';
import {reviewEvidence} from './science-evidence-editor.mjs';

const stamp=ms=>new Date(ms).toISOString().replace('T',' ').slice(0,19)+' UTC';
const show=value=>typeof value==='number'?String(+value.toPrecision(10)):String(value??'—');
async function viewTab(ctx,source,mode,options){
  const {presentResult}=await import('./agent-result.mjs');
  const {chunks,total,table}=source;
  async function page({offset,count}){
    const rows=[],quality=[];
    for(const chunk of chunks){
      if(chunk.offset>=offset+count)break;
      if(chunk.offset+chunk.count<=offset)continue;
      const data=await decode(chunk);
      for(let i=Math.max(0,offset-chunk.offset);i<chunk.count&&rows.length<count;i++){
        rows.push(data.rows[i]);quality.push(data.quality?.[i]??{});
      }
    }
    return {rows,quality,summary:{table},total,next:offset+count<total?offset+count:null};
  }
  let id='science-'+newId(),disposed=false;
  const arrange=action=>ctx.docs.windows({action,id});
  const result=await presentResult({page,mode,options,job:{type:'custom',input:{}},clock:ctx.time,seek:ctx.seek,
    guard(){if(disposed)throw Error('Result closed.')},dismiss:()=>arrange('close'),arrange});
  result.element.setAttribute('aria-label','Custom analysis results');
  result.element.querySelector('header button[aria-label="Close agent results"]')?.setAttribute('aria-label','Close result');
  id=ctx.docs.attachResult({id,title:options.title,kind:mode,element:result.element,sync:result.sync,
    visible:result.visible,dispose(){disposed=true;result.close()}});
  return id;
}

export function scienceResults(ui){
  const {ctx,body,button,field,select,row,safe,sessionCall,run,notice}=ui;
  const {el}=ctx,model=ctx.project.science;
  body.replaceChildren();
  if(model){
    const space=scienceStorage(model),bytes=v=>v.toLocaleString()+' bytes';
    const info=el(body,'details');
    el(info,'summary','Saved data · '+bytes(space.bytes)+' · '+space.files+' files');
    el(info,'p',bytes(space.historyOnlyBytes)+' used only by run history. '+bytes(space.reclaimableBytes)+' unreferenced.');
    if(space.reclaimableFiles)button(info,'Reclaim unused data',async()=>{
      const revision=ui.revision();
      const {preview}=await sessionCall({mode:'reclaim',revision});
      if(!confirm('Remove '+preview.reclaimableFiles+' unreferenced files ('+bytes(preview.reclaimableBytes)+')? Saved runs and named datasets will be kept.'))return;
      await sessionCall({mode:'reclaim',revision,commit:true},'of_custom',true);
      scienceResults(ui);notice('Unused data removed. Undo is available.');
    });
  }
  if(!model?.runs.length&&!model?.datasets.length){
    el(body,'p','Run an analysis or save a typed dataset to inspect its values here.');return;
  }
  const runs=[...model.runs].reverse(),items=[
    ...runs.map(r=>['run:'+r.id,r.definition.name+' · '+stamp(r.created)]),
    ...model.datasets.map(d=>['data:'+d.id,d.name+' · saved data'])];
  const tools=row(body);
  const picker=select(tools,'Run or dataset',items,items.some(([key])=>key===ui.selected)?ui.selected:items[0][0]);
  const panel=el(body,'div','','sci-run');
  let serial=0;
  picker.onchange=safe(render);
  safe(render)();
  async function render(){
    const seq=++serial;
    const key=ui.selected=picker.value;
    const current=runs.find(r=>'run:'+r.id===key);
    const data=model.datasets.find(d=>'data:'+d.id===key);
    const selected=!!current;
    const outputs=current?.outputs??[data];
    panel.replaceChildren();
    const upper=row(panel);
    const initial=ui.figureSource?.key===key&&outputs.find(o=>o.id===ui.figureSource.output);
    const output=select(upper,'Output',outputs.map(o=>[o.id,o.id]),(initial||outputs[0]).id);
    const base=selected?{runId:current.id,allowHistorical:true}:{id:data.id};
    const review=selected?(await sessionCall({mode:'inspect',runId:current.id})).assessment:null;
    if(seq!==serial)return;
    if(selected){
      button(upper,'Inspect source',()=>ui.load(current.definition,false,current));
      button(upper,'Replay saved inputs',()=>run({runId:current.id}));
      const checks=review.checks,passed=checks.filter(c=>c.passed).length;
      if(!review.current)el(panel,'p','Historical result · original checks','sci-note');
      if(review.rechecked)el(panel,'p','Rechecked saved values · originally '+review.archived.replaceAll('-',' '),'sci-note');
      if(review.failedDependencies.length)el(panel,'p','Upstream check failures · '+review.failedDependencies.join(', ')+
        (review.blocked?' · new calculation blocked':' · '+review.policy),review.policy==='allow'?'sci-note':'sci-warn');
      if(current.study){
        el(panel,'p',current.study.mode+' · '+current.feasible+' feasible cases · '+
          (current.best?'Best objective '+show(current.best.value)+' at '+JSON.stringify(current.best.parameters):'No feasible case'),'sci-note');
        if(current.statistics)showStudy(panel,current.statistics,el);
      }
      const validation=checks.length?passed+' of '+checks.length+' checks passed':'No numerical checks';
      el(panel,'p',current.environment.id+' · '+current.elapsedMs+' ms · '+validation+' · Custom result',
        passed===checks.length?'sci-note':'sci-warn');
      reviewEvidence(ui,panel,current,review,()=>seq===serial&&panel.isConnected!==false);
      const evidence=el(panel,'details');
      el(evidence,'summary','Parameters, dependencies and run record');
      el(evidence,'pre',JSON.stringify(current,null,2));
      if(current.log)el(panel,'pre',current.log);
      for(const warning of current.warnings??[])if(!String(warning).startsWith('Failed upstream checks in '))el(panel,'p',warning,'sci-warn');
    }
    const target=el(panel,'section');
    output.onchange=safe(showOutput);
    await showOutput();
    async function showOutput(){
      target.replaceChildren();
      const outputId=output.value,file=selected?outputFile(model,current,outputId):model.files[data.digest];
      const title=(selected?current.definition.name:data.name)+' · '+outputId;
      const {columns,time}=file.table;
      el(target,'p',file.kind+' · '+file.total.toLocaleString()+' rows · '+columns.length+' columns · '+file.sha256.slice(0,12),'sci-note');
      const actions=row(target);
      const capture=async(f=file,r=current)=>{
        const computer=getCompute();
        const maxBytes=Math.floor(Math.min(deviceBudget(computer).memoryMiB/8,computer.scratchMiB*2)*1048576);
        const input=await restoreDataset(f,{includeAxes:true,maxBytes});
        input.table.name=title;
        if(r){
          const state=r===current?review:(await sessionCall({mode:'inspect',runId:r.id})).assessment;
          input.table.run={...input.table.run,sourceType:'custom',runId:r.id,digest:r.digest,environment:r.environment.digest,
            validation:state.validation,failedDependencies:state.failedDependencies};
        }
        return input;
      };
      const numeric=columns.filter(c=>['number','scalar'].includes(c.type));
      const styleId='output/'+(current?.analysis??'dataset')+'/'+outputId;
      let settings=model.views.find(v=>v.id===styleId)?.settings??{};
      const validate=settings=>{
        checkArguments(definition('of_custom'),{mode:'style',id:styleId,settings});
        if(settings.series)chartSpec(file.table,settings);
      };
      try{validate(settings)}catch{settings={};notice('Earlier dashboard settings do not match this output. Using defaults.',true)}
      const options=()=>({title,...settings});
      const tab=async kind=>{await viewTab(ctx,await capture(),kind,kind==='table'?{title}:options());ui.minimize()};
      button(actions,'Table',()=>tab('table'));
      if(numeric.length)button(actions,'Dashboard',()=>tab('dashboard'));
      button(actions,'Scientific plots',()=>{
        ui.figureSource={key,output:outputId};
        ui.openTab('Figures');
      });
      button(actions,'Charts, maps & exports',async()=>{
        const {openReportDesigner}=await import('./report-designer.mjs');
        openReportDesigner(ctx,await capture());ui.minimize();
      });
      outputInsights(ui,{actions,target,columns,items,model,outputId,key,
        source:selected?{runId:current.id,output:outputId}:{id:data.id},
        active:()=>seq===serial&&output.value===outputId&&target.isConnected!==false});
      if(numeric.length){
        const prefs=el(target,'details');
        el(prefs,'summary','Dashboard defaults');
        const line=row(prefs),y=select(line,'Main trace',numeric.map(c=>[c.id,c.id]),settings.series?.[0]);
        const x=select(line,'Horizontal scale',[['','Automatic'],...columns.filter(c=>['time','number','scalar'].includes(c.type)).map(c=>[c.id,c.id])],settings.x??'');
        const color=field(line,'Color',settings.color??'#70e1ed','color');
        const weight=field(line,'Width (px)',settings.weight??1.6,'number');
        const stroke=select(line,'Draw as',['auto','line','step','dash','points','both'].map(v=>[v,v]),settings.stroke??'auto');
        const save=async value=>{
          validate(value);
          await sessionCall({mode:'style',id:styleId,commit:true,settings:value},'of_custom',true);
          settings=value;
          notice('Dashboard defaults saved. Open Dashboard to view this result.');
        };
        button(line,'Save defaults',async()=>{
          const {x:previous,styles,...rest}=settings;
          await save({...rest,...(x.value&&{x:x.value}),series:[y.value],weight:weight.valueAsNumber,stroke:stroke.value,color:color.value});
        });
        button(line,'Reset',async()=>{await save({});await showOutput()});
      }
      const wrap=el(target,'div','','sci-scroll'),table=el(wrap,'table');
      const header=el(table,'tr');
      for(const c of columns)el(header,'th',[c.id,c.unit,c.frame].filter(Boolean).join(' · '));
      let shown=0;
      for await(const page of datasetPages(file,{pageRows:12})){
        if(seq!==serial||outputId!==output.value)return;
        for(const [i,values] of page.rows.entries()){
          const tr=el(table,'tr');
          for(const [j,c] of columns.entries()){
            const q=page.quality[i]?.[c.id],v=values[j];
            const text=q&&q!=='valid'?q:c.type==='time'&&Number.isFinite(v)?stamp(v):show(v);
            const cell=el(tr,'td',text);
            if(c.type==='time'&&Number.isFinite(v)&&(!q||q==='valid')){
              cell.replaceChildren();button(cell,text,()=>ctx.seek(v));
            }
          }
          if(++shown===12)break;
        }
        if(shown>=12)break;
      }
      if(shown<file.total)el(target,'small','Previewing '+shown+' rows. Open Table to page through the result.');
      const others=runs.filter(r=>selected&&r.id!==current.id&&r.outputs.some(o=>o.id===outputId));
      if(others.length){
        const line=row(target);
        const which=select(line,'Compare with',others.map(r=>[r.id,r.definition.name+' · '+stamp(r.created)]));
        button(line,'Compare runs',async()=>{
          const r=others.find(v=>v.id===which.value);
          const id=await viewTab(ctx,await capture(),'dashboard',{title:title+' · '+stamp(current.created)});
          const otherId=await viewTab(ctx,await capture(outputFile(model,r,outputId),r),'dashboard',{title:r.definition.name+' · '+stamp(r.created)});
          ctx.docs.windows({action:'compare',id,otherId});ui.minimize();
        });
      }
      if(numeric.length){
        const box=el(target,'details');
        el(box,'summary','Publish a quantity to Analysis Workbench');
        el(box,'p','Frozen copies keep these samples. Live quantities follow a saved analysis and require explicit refresh when its inputs change.');
        const line=row(box);
        const binding=selected&&!current.study&&review.current?select(line,'Binding',[['frozen','Frozen copy'],['live','Live analysis output']]):null;
        const col=select(line,'Column',numeric.map(c=>[c.id,c.id+' · '+c.unit]));
        const name=field(line,'Quantity ID','custom_'+numeric[0].id.replace(/\W/g,'_'));
        const index=field(line,'Row (zero based)',time?'':0,'number');
        index.min=0;index.max=file.total-1;
        const interp=time&&select(line,'Between samples',['exact','linear','nearest','hold'].map(k=>[k,k]));
        const gap=time&&field(line,'Max gap (s)',60,'number');
        button(line,'Publish quantity',async()=>{
          const selection={column:col.value,id:name.value,
            ...(index.value!==''?{row:index.valueAsNumber}:{time,interpolation:interp?.value,gapSeconds:gap?.valueAsNumber})};
          if(binding?.value==='live'){
            const args={mode:'link',runId:current.id,output:outputId,revision:ui.revision(),...selection};
            const {preview}=await sessionCall(args);
            const failed=preview.scienceLink.failedDependencies;
            if(failed.length&&!confirm('Failed checks in '+failed.join(', ')+'. Link this result with its validation status?'))return;
            await sessionCall({...args,commit:true},'of_custom',true);
            notice('Linked '+name.value+' · inspect and refresh from Dependencies.');
            return;
          }
          const job=await ui.open({...base,...(selected&&{output:outputId})});
          try{
            const status=await sessionCall({job},'of_job');
            if(!status.current&&!confirm('This result is historical. Publish a frozen copy from the earlier inputs?'))return;
            const args={mode:'commit',job,column:col.value,id:name.value,allowHistorical:!status.current,
              ...(index.value!==''?{row:index.valueAsNumber}:{interpolation:interp.value,gapSeconds:gap.valueAsNumber})};
            await sessionCall(args,'of_publish',true);
            notice('Published '+name.value+' · use it in Analysis Workbench.');
          }finally{
            // Frozen measurements have their own data. Drop the temporary report
            // even on decline. An intervening project change closes its session.
            await sessionCall({job,action:'forget'},'of_job').catch(()=>{});
          }
        });
      }
    }
  }
}

function showStudy(parent,s,el){
  const detail=el(parent,'details');
  detail.open=true;
  const term=s.termination;
  el(detail,'summary','Study diagnostics · '+s.evaluations+' evaluations'+
    (s.paretoCount!=null?' · '+s.paretoCount+' Pareto efficient':''));
  if(term)el(detail,'p',(term.converged?'Converged':'Stopped without convergence')+
    ' · '+term.reason.replace(/([A-Z])/g,' $1').toLowerCase()+' · '+term.iterations+' iterations',term.converged?'sci-note':'sci-warn');
  const table=(header,rows)=>{
    const t=el(el(detail,'div','','sci-scroll'),'table');
    const line=el(t,'tr');
    for(const key of header)el(line,'th',key);
    for(const values of rows){
      const row=el(t,'tr');
      for(const v of values)el(row,'td',show(v));
    }
  };
  el(detail,'p',s.population+'. Quantiles describe the evaluated points. Only representative samples estimate uncertainty.','sci-note');
  table(['Objective','Unit','Valid','Mean','Sample SD','P05','Median','P95'],
    s.objective.map(c=>[c.id,c.unit,c.valid,c.mean,c.sd,c.p05,c.p50,c.p95]));
  if(s.sensitivity){
    const {valid,omitted,indices,warning}=s.sensitivity;
    el(detail,'p','Sobol sensitivity · '+valid+' complete groups · '+omitted+' omitted');
    table(['Variable','First order','Total effect'],indices.map(c=>[c.id,c.first,c.total]));
    if(warning)el(detail,'p',warning,'sci-warn');
  }else table(['Variable','Correlation with primary objective'],s.correlation.map(c=>[c.id,c.pearson]));
}

// Compare frozen samples through the same checked, paged calls used by agents.
// Merely opening Results never scans a full run or restores execution grants.
function outputInsights(ui,{actions,target,columns,items,model,outputId,key,source,active}){
  const {ctx:{el},button,select,row,sessionCall}=ui;
  const box=el(target,'div');
  const current=source.runId&&model.runs.find(r=>r.id===source.runId);
  const pairs=items.filter(([id])=>id!==key||current?.outputs.length>1);
  let serial=0;
  const close=()=>{serial++;box.replaceChildren()};
  function open(compare){
    close();
    const panel=el(box,'section','','sci-insights');
    const top=row(panel);
    el(top,'strong',compare?'Aligned differences':'Output summary','sci-source');
    button(top,'Close details',close);
    const controls=el(panel,'div'),results=el(panel,'div');
    results.setAttribute('aria-live','polite');
    let other;
    const picks=new Set();
    const reset=()=>{serial++;results.replaceChildren()};
    function bind(secondary){
      reset();controls.replaceChildren();picks.clear();
      let available=columns;
      if(secondary){
        const ids=new Set(secondary.table.columns.map(c=>c.id));
        available=columns.filter(c=>ids.has(c.id));
      }
      const pick=el(controls,'details');
      el(pick,'summary','Select columns · '+available.length+' available');
      const note=compare?'Default uses common numeric columns. Choose text or boolean columns to count changed values.':
        'Leave all unchecked for the default selection.';
      el(pick,'p',note,'sci-note');
      const checks=el(pick,'div','','sci-choices');
      for(const col of available){
        const label=el(checks,'label'),input=el(label,'input');
        input.type='checkbox';input.setAttribute('aria-label','Include '+col.id);
        el(label,'span',[col.id,col.unit,col.frame].filter(Boolean).join(' · '));
        input.onchange=()=>{if(input.checked)picks.add(col.id);else picks.delete(col.id);reset()};
      }
      button(row(controls),compare?'Calculate differences':'Refresh summary',calculate);
    }
    async function calculate(){
      reset();
      const request=serial,revision=ui.revision();
      const valid=()=>request===serial&&active()&&panel.isConnected!==false&&ui.revision()===revision;
      el(results,'p','Reading saved samples…','sci-note');
      try{
        const response=await sessionCall({mode:compare?'compare':'summary',revision,...source,...other,
          ...(picks.size&&{columns:[...picks]})});
        if(!valid())return;
        results.replaceChildren();
        const data=compare?response.comparison:response.summary;
        const body=el(results,'section','',compare?'sci-differences':'sci-statistics');
        const {time}=data;
        const span=Number.isFinite(time?.start)&&Number.isFinite(time?.end)?' · '+stamp(time.start)+' → '+stamp(time.end):'';
        el(body,'p',data.kind+' · '+data.total.toLocaleString()+' rows'+span,'sci-note');
        const references=compare?[data.left,data.right]:[data.source];
        for(const [i,ref] of references.entries()){
          if(!ref)continue;
          el(body,'p',[i?'Comparison':'Selected',ref.id??ref.runId,ref.output,
            ref.current===false?'Historical':null,ref.validation,ref.blocked?'Reuse blocked':null,ref.digest?.slice(0,12)]
            .filter(Boolean).join(' · '),ref.blocked?'sci-warn':'sci-note');
        }
        renderMeasurements(el,body,data.columns,compare);
      }catch(e){
        if(!valid())return;
        results.replaceChildren();
        el(results,'p',[e.code,e.message].filter(Boolean).join(' · '),'sci-warn');
        if(e.hint)el(results,'p',e.hint,'sci-note');
      }
    }
    if(!compare){bind();return calculate()}
    el(panel,'small','Differences use comparison − selected. Rows, times, axes, units and frames must match. Transform incompatible sources first.');
    const line=row(top);
    const previous=current&&model.runs.findLast(run=>run.id!==current.id&&run.analysis===current.analysis&&
      run.outputs.some(o=>o.id===outputId));
    const peer=select(line,'Compare to',pairs,previous?'run:'+previous.id:pairs[0][0]);
    const ports=el(line,'div');
    peer.onchange=()=>{
      ports.replaceChildren();
      const run=model.runs.find(r=>'run:'+r.id===peer.value);
      if(!run){
        const data=model.datasets.find(d=>'data:'+d.id===peer.value);
        other={otherId:data.id};bind(model.files[data.digest]);return;
      }
      const options=run.outputs.filter(o=>peer.value!==key||o.id!==outputId);
      const field=select(ports,'Comparison output',options.map(o=>[o.id,o.id]),
        options.find(o=>o.id===outputId)?.id??options[0].id);
      field.onchange=()=>{
        other={otherRunId:run.id,otherOutput:field.value};
        bind(outputFile(model,run,field.value));
      };
      field.onchange();
    };
    peer.onchange();
  }
  button(actions,'Summary',()=>open(false));
  if(pairs.length)button(actions,'Compare',()=>open(true));
}

function renderMeasurements(el,host,columns,compare){
  const coverage=c=>Number.isFinite(c.coverage)?show(100*c.coverage)+'%':'—';
  const label=c=>[c.id,c.unit,c.frame].filter(Boolean).join(' · ');
  function table(title,head,values){
    const scroll=el(host,'div','','sci-scroll');
    const table=el(scroll,'table');
    table.setAttribute('aria-label',title);
    const header=el(table,'tr');
    for(const h of head)el(header,'th',h).setAttribute('scope','col');
    for(const row of values){
      const tr=el(table,'tr');
      el(tr,'th',row[0]).setAttribute('scope','row');
      for(const v of row.slice(1))el(tr,'td',show(v));
    }
  }
  if(!compare){
    table('Quality and statistics',['Column','Valid','Missing','Excluded','Coverage','Min','Max','Mean','Sample SD','RMS'],
      columns.map(c=>[label(c),c.valid,c.missing,c.excluded,coverage(c),c.min,c.max,c.mean,c.sd,c.rms]));
    return;
  }
  table('Paired differences',['Column','Pairs','Coverage','Changed','Mask changes','Bias','MAE','RMSE','Max |Δ|'],
    columns.map(c=>[label(c),c.paired,coverage(c),c.changed,c.maskChanges,c.bias,c.mae,c.rmse,c.maxAbs]));
  const worst=columns.filter(c=>c.worst);
  if(worst.length)table('Largest absolute difference by column',['Column','Row (from 0)','UTC','Selected','Comparison','Δ'],
    worst.map(c=>[label(c),c.worst.row,Number.isFinite(c.worst.time)?new Date(c.worst.time).toISOString():null,
      c.worst.left,c.worst.right,c.worst.delta]));
  const quality=el(host,'details');
  el(quality,'summary','Quality counts by source');
  table('Quality counts by source',['Column','Source','Valid','Missing','Excluded'],columns.flatMap(c=>
    [c.left,c.right].map((q,i)=>[label(c),i?'Comparison':'Selected',q.valid,q.missing,q.excluded])));
}
