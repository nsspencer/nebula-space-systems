import {newId} from './scenario-contract.mjs';
import {decode} from './report-chunks.mjs';
import {restoreDataset,datasetPages} from './science-data.mjs';
import {outputFile} from './science-model.mjs';
import {chartSpec} from './agent-camera.mjs';
import {checkArguments,definition} from './automation-tools.mjs';
import {getCompute} from './compute-settings.mjs';
import {deviceBudget} from './compute-queue.mjs';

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
    const output=select(upper,'Output',outputs.map(o=>[o.id,o.id]),outputs[0].id);
    const base=selected?{runId:current.id,allowHistorical:true}:{id:data.id};
    if(selected){
      button(upper,'Inspect source',()=>ui.load(current.definition,false,current));
      button(upper,'Replay saved inputs',()=>run({runId:current.id}));
      const checks=current.checks??[],passed=checks.filter(c=>c.passed).length;
      if(current.study){
        el(panel,'p',current.study.mode+' · '+current.feasible+' feasible cases · '+
          (current.best?'Best objective '+show(current.best.value)+' at '+JSON.stringify(current.best.parameters):'No feasible case'),'sci-note');
      }
      const validation=checks.length?passed+' of '+checks.length+' checks passed':'No numerical checks';
      el(panel,'p',current.environment.id+' · '+current.elapsedMs+' ms · '+validation+' · Custom result',
        passed===checks.length?'sci-note':'sci-warn');
      for(const c of checks)el(panel,'p',c.output+'.'+c.column+' = '+show(c.actual)+' · expected '+show(c.expected)+(c.passed?' ✓':' ✕'));
      const evidence=el(panel,'details');
      el(evidence,'summary','Parameters, dependencies and run record');
      el(evidence,'pre',JSON.stringify(current,null,2));
      if(current.log)el(panel,'pre',current.log);
      for(const warning of current.warnings??[])el(panel,'p',warning,'sci-warn');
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
        if(r)input.table.run={...input.table.run,sourceType:'custom',runId:r.id,digest:r.digest,environment:r.environment.digest};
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
      button(actions,'Charts, maps & exports',async()=>{
        const {openReportDesigner}=await import('./report-designer.mjs');
        openReportDesigner(ctx,await capture());ui.minimize();
      });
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
        el(box,'p','Creates a frozen input for conditions, coverage, formulas or studies. The original run stays unchanged.');
        const line=row(box);
        const col=select(line,'Column',numeric.map(c=>[c.id,c.id+' · '+c.unit]));
        const name=field(line,'Quantity ID','custom_'+numeric[0].id.replace(/\W/g,'_'));
        const index=field(line,'Row (zero based)',time?'':0,'number');
        index.min=0;index.max=file.total-1;
        const interp=time&&select(line,'Between samples',['exact','linear','nearest','hold'].map(k=>[k,k]));
        const gap=time&&field(line,'Max gap (s)',60,'number');
        button(line,'Publish quantity',async()=>{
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
