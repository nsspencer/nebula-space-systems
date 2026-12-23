// Shared column metadata and paged serialization for the interactive designer
// and the browser session. Keep original CSV labels and sparse quality flags.
import {describeTransform,transformReport,reportSource} from './report-transform.mjs';
import {reportRows} from './lab-engine.mjs';
import {revisionKey} from './run-manifest.mjs';
import {measureUnit} from './lab-trade.mjs';

export function tableLayout(result,run){
  const {pages,...table}=reportSource(result,{id:'base',run});
  if(result.kind==='grid'&&result.coverageBasis)table.columns.push({id:'coverageBasis',type:'text'});
  if(result.kind==='report'&&result.selection)table.columns.splice(1,0,
    {id:'selection',type:'text'},{id:'pass',type:'number',unit:'1'},
    {id:'passStart',type:'time',unit:'ms'},{id:'passEnd',type:'time',unit:'ms'});
  // Per-block statistics are not statistics over the entire data source.
  for(const column of table.columns)if(column.provenance){
    const {start,end,valid,missing,excluded,revision,...meta}=column.provenance;
    column.provenance=meta;
  }
  const used=new Set();
  for(const c of table.columns){
    const base=c.id;
    let i=1;
    while(used.has(c.id))c.id=base+'_'+(++i);
    used.add(c.id);
  }
  return table;
}

export function sampleBlock(result,table){
  const [columns,...rows]=reportRows(result);
  const quality=[];
  const offset=result.kind==='grid'?3:result.selection?5:1;
  let cursor=offset;
  for(const channel of result.series??[]){
    const width=channel.type==='vector'?3:1;
    for(const [lo,hi] of channel.excluded??[])for(let i=lo;i<hi;i++){
      for(let j=cursor;j<cursor+width;j++)if(rows[i][j]==null)
        (quality[i]??={})[table.columns[j].id]='excluded';
    }
    cursor+=width;
  }
  return {columns,rows,quality};
}

export function studyTable({start,end,titles,recipe},catalog,run){
  const columns=[{id:'index',name:'Case index',type:'number',unit:'1'},
    {id:'rank',type:'number',unit:'1'},{id:'front',type:'number',unit:'1'},
    {id:'feasible',type:'boolean'},{id:'pareto',type:'boolean'},{id:'partial',type:'boolean'}];
  const input=d=>catalog.inputs.find(x=>x.node===d.node&&x.key===d.key);
  for(const [i,d] of recipe.dimensions.entries()){
    const f=input(d),id='p'+i;
    columns.push({id,name:titles[id],type:f?.type==='select'?'text':'number',unit:f?.unit||'1'});
  }
  for(const [i,m] of recipe.metrics.entries()){
    const id='m'+i,f=catalog.outputs.find(x=>x.node===m.node);
    const unit=m.stat==='parameter'?input(m)?.unit:measureUnit(f,m.stat);
    columns.push({id,name:titles[id],type:m.stat==='parameter'&&input(m)?.type==='select'?'text':'number',unit:unit||'1'});
  }
  return {columns,epoch:run.epoch,revision:revisionKey(run.revision,JSON.stringify(recipe)),run:{...run,start,end,recipe}};
}
export function chunkFor(rows,offset,quality){
  const encoded=quality?.length?{rows,quality}:rows;
  return {blob:new Blob([JSON.stringify(encoded)],{type:'application/json'}),offset,count:rows.length};
}

export async function decode(chunk){
  const value=JSON.parse(await chunk.blob.text());
  return Array.isArray(value)?{rows:value}:value;
}
export async function* readChunks(source){
  if(source.cases){
    for(let start=0;start<source.cases.length;start+=512)
      yield {rows:source.cases.slice(start,start+512).map(r=>({...r,...r.parameters}))};
    return;
  }
  for(const chunk of source.chunks)yield await decode(chunk);
}

// All visual backends share the same typed reads. A quality mask can exclude
// even a finite value. Imported pages may use either field IDs or positions.
export function cellQuality(row,flags,field){
  const flag=Array.isArray(flags)?flags[field.index]:flags?.[field.id];
  const cell=field.qualityColumn?(Array.isArray(row)?row[field.qualityIndex]:row[field.qualityColumn]):undefined;
  const q=flag??cell;
  if(flag!=null&&cell!=null&&flag!==cell||q!=null&&!['valid','excluded','missing'].includes(q))
    throw Object.assign(Error('Invalid or conflicting quality flags for '+field.id+'.'),{code:'INVALID_DATASET'});
  return q;
}
export function visualValue(row,flags,field){
  const q=cellQuality(row,flags,field);
  if(q==='excluded'||q==='missing')return null;
  const value=Array.isArray(row)?row[field.index]:row[field.id];
  if(field.type!=='time')return value;
  const t=typeof value==='string'?Date.parse(value):value;
  return Number.isFinite(t)&&Math.abs(t)<=8.64e15?t:null;
}

export function previewTables(sources,spec){
  return describeTransform(sources.map(s=>s.table),spec);
}
export async function analyzeTables({sources,spec},publish){
  const inputs=sources.map(s=>({...s.table,pages:readChunks(s)}));
  const {columns,revision,provenance}=describeTransform(inputs,spec);
  const totalIn=sources.reduce((n,s)=>n+s.total,0);
  const counts=new Map();
  let total=0,progress=0;
  const onProgress=p=>{
    if(p.stage!=='read')return;
    counts.set(p.source,p.rows);
    progress=Math.max(progress,.85*[...counts.values()].reduce((a,b)=>a+b,0)/Math.max(1,totalIn));
    publish({progress});
  };
  for await(const page of transformReport(inputs,spec,{onProgress})){
    total+=page.rows.length;
    if(page.rows.length)publish({progress,chunk:chunkFor(page.rows,page.offset,page.quality),total:page.total});
  }
  const time=columns.find(c=>c.type==='time'&&(c.sourceColumn??c.id)===inputs[0].time)?.id;
  const table={columns,revision,epoch:inputs[0].epoch,time,run:{revision,provenance}};
  return {kind:'table',total,revision,keys:columns.map(c=>c.id),table};
}

export async function executeReports(a,ctx){
  const {source,expected,signal,check,checkRevision,completed,current,begin,publish,problem,worker,receive}=ctx;
  const desk=source.workspace?.desk??{},frozen=desk.frozen??[],styles=desk.styles??[];
  const snap=frozen.find(s=>s.id===a.id),style=styles.find(s=>s.id===a.id);
  const detail=s=>({id:s.id,name:s.name,source:s.source,epoch:s.epoch,revision:s.revision,created:s.created,count:s.raw.times.length,block:s.raw.block});
  const unknown=()=>problem('UNKNOWN_REPORT','Unknown style or frozen report.','id','List reports first.');
  if(a.action==='list'){
    if(a.id){
      if(snap)return {...detail(snap),provenance:snap.provenance,run:snap.run,definition:snap.definition};
      if(style)return structuredClone(style);
      throw unknown();
    }
    const rows=[...styles.map(({id,name,roles})=>({kind:'style',id,name,roles})),...frozen.map(s=>({kind:'snapshot',...detail(s)}))];
    const start=a.offset??0,end=Math.min(rows.length,start+(a.count??50));
    return {rows:rows.slice(start,end),total:rows.length,next:end<rows.length?end:null};
  }
  if(a.action==='read'){
    if(!snap)throw unknown();
    return begin('evidence',source,{id:snap.id,revision:snap.revision},job=>worker({type:'readReport',snapshot:snap},
      job.controller.signal,data=>receive(job,data)),undefined,{matches:p=>p.workspace?.desk?.frozen?.some(s=>s.id===snap.id&&s.revision===snap.revision)});
  }
  check('write');checkRevision(a.revision);
  if(!a.mode)throw problem('INVALID_ARGUMENT','Specify preview or commit.','mode');
  const next={...source,workspace:{...source.workspace,desk:{...desk}}},target=next.workspace.desk;
  let change;
  if(a.action==='saveStyle'||a.action==='bindStyle'){
    const {reportStyle,bindStyle}=await import('./studio-catalog.mjs');
    if(a.action==='saveStyle'){
      const item=reportStyle(source,a.report,a.name);
      target.styles=[item,...styles];
      change={id:item.id,name:item.name,roles:item.roles};
    }else{
      if(!style)throw unknown();
      const bindings=Object.fromEntries(style.roles.map(r=>[r.id,r.id]));
      for(const [id,target] of Object.entries(a.bindings??{})){
        if(!Object.hasOwn(bindings,id))throw problem('INVALID_ARGUMENT','Unknown style role '+id,'bindings');
        bindings[id]=target;
      }
      const bound=bindStyle(source,style,bindings,a.name);
      next.lab=bound.lab;
      change={id:bound.id,report:bound.lab.reports.find(r=>r.id===bound.id),bindings};
    }
  }else if(a.action==='freeze'){
    check('run');
    const prior=completed(a.job);
    if(prior.type!=='run'||prior.output.kind!=='report')throw problem('INVALID_ARGUMENT','Choose an of_run report.','job');
    if(!current(prior))throw problem('STALE','The report inputs changed.','job','Run the report again before freezing.');
    const offset=a.offset??0,count=Math.min(a.count??prior.total,prior.total-offset);
    if(count<=0)throw problem('INVALID_ARGUMENT','Choose a range containing at least one sample.','offset');
    const item=await worker({type:'freezeReport',project:prior.project,request:prior.input.request,block:{offset,count},
      name:a.name,compute:prior.compute,chunks:prior.chunks.filter(p=>p.offset+p.count>offset&&p.offset<offset+count)},signal);
    item.sourceRevision=prior.revision;
    target.frozen=[...frozen,item];
    change=detail(item);
  }else if(a.action==='remove'){
    if(!snap&&!style)throw unknown();
    if(style)target.styles=styles.filter(s=>s.id!==a.id);
    else{
      target.frozen=frozen.filter(s=>s.id!==a.id);
      target.open=(desk.open??[]).filter(item=>item.snapshot!==a.id);
      for(const k of ['active','second'])if(desk[k]===a.id)delete target[k];
    }
    change={removed:a.id};
  }else throw Error('Unknown report action.');
  signal.throwIfAborted();checkRevision(expected);
  if(a.mode==='commit')await publish(next,expected,signal,{report:a.action!=='bindStyle'});
  return {committed:a.mode==='commit',...change};
}
