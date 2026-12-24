// Use the original numeric rows. Display rounding or a renamed export header
// must never change a Workbench value or silently change its physical units.
import {studyRun,publishChannel,revisionKey} from './run-manifest.mjs';
import {makeNode} from './studio-script.mjs';
import {newId} from './scenario-contract.mjs';
import {validateScenario} from './scenarios.mjs';
import {readChunks,cellQuality,visualValue} from './report-chunks.mjs';

const check=(ok,message)=>{if(!ok)throw Error(message);};
const number=v=>(typeof v==='number'||typeof v==='string'&&v.trim())&&Number.isFinite(+v)?+v:NaN;
function timestamp(value,scale,start){
  if(scale==='utc'){
    if(value instanceof Date)return value.getTime();
    const s=String(value).trim();
    if(!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?Z?$/i.test(s))return NaN;
    const ms=Date.parse(s.replace(' ','T').replace(/z$/i,'')+'Z');
    return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===s.slice(0,10)?ms:NaN;
  }
  return scale==='ms'?number(value):start+Math.round(1000*number(value));
}
const scales={utc:'UTC date and time',ms:'Unix milliseconds',seconds:'Seconds from run start',constant:'One row as a constant'};
const methods={exact:'Exact times only',linear:'Linear',hold:'Previous value',nearest:'Nearest'};

// Cell masks can override even finite values. Keep the quality separate
// until the final conversion to the Workbench time series format.
export async function publishTypedColumn(project,data,replaceLink=false){
  const {args:a,source,origin,historical}=data,{table}=source;
  const fields=table.columns,scalar=a.row!=null;
  const col=fields.findIndex(f=>f.id===a.column),time=fields.findIndex(f=>f.id===(a.time??table.time));
  if(!['number','scalar'].includes(fields[col]?.type)||!fields[col].unit)throw Error('Select a numeric column with known units.');
  if(!scalar&&fields[time]?.type!=='time')throw Error('Choose a typed time column, or supply a row to publish a constant.');
  if(scalar&&(a.interpolation||a.gapSeconds!=null||a.time))throw Error('Remove time and interpolation options when selecting a constant.');
  const quantity={...fields[col],index:col,qualityIndex:fields.findIndex(c=>c.id===fields[col].qualityColumn)};
  const clock=scalar?null:{...fields[time],index:time,qualityIndex:fields.findIndex(c=>c.id===fields[time].qualityColumn)};
  const rowAt=[],header=[fields[time]?.id??'Clock',fields[col].id];
  let index=0,scale=scalar?'constant':null;
  for await(const page of readChunks(source)){
    for(const [i,row] of page.rows.entries()){
      const quality=page.quality?.[i];
      if(scalar&&index+i!==a.row)continue;
      const stamp=scalar?null:Array.isArray(row)?row[time]:row[clock.id];
      if(!scalar){
        if(['missing','excluded'].includes(cellQuality(row,quality,clock)))throw Error('Unavailable clock at row '+(index+i+1)+'. Filter invalid timestamps first.');
        const next=typeof stamp==='number'?'ms':'utc';
        if(scale&&scale!==next)throw Error('Clock format changed within the source column.');
        scale=next;
      }
      // Retain an explicit gap. Dropping a flagged row could interpolate
      // an apparently valid value straight through the exclusion.
      const value=visualValue(row,quality,quantity);
      rowAt.push([stamp,value,cellQuality(row,quality,quantity)]);
    }
    index+=page.rows.length;
    if(scalar&&rowAt.length)break;
  }
  if(!rowAt.length)throw Error('No data at the selected rows.');
  const run={...table.run,scenarioRevision:origin,revision:table.revision,tableColumn:a.column,sourceRow:a.row,...(historical?{historical:true}:{}),
    source:table.run?.source??'@table'};
  const output=publishResultColumn(project,{title:fields[col].name??a.column,metadata:{run},
    frames:[null,quantity.frame??quantity.provenance?.frame??table.frame],
    data:{header,count:rowAt.length,rowAt:i=>rowAt[i],qualityAt:(i,c)=>c===1?rowAt[i][2]:null},units:['',fields[col].unit]},
    {name:a.name,id:a.id,column:1,scale,interpolation:a.interpolation??'exact',gapSeconds:a.gapSeconds??0},replaceLink);
  return {id:a.id,project:output.project,rows:rowAt.length,unit:fields[col].unit,revision:output.manifest.revision,sourceRevision:origin};
}

export function publishResultColumn(project,{title='Table',metadata,data,units=[],frames=[]},options,replaceLink=false){
  if(Array.isArray(data)){
    const rows=data;
    data={header:rows[0],count:rows.length-1,rowAt:i=>rows[i+1]};
  }
  const run=metadata?.run,prior=run?.revision,source=run?.source??'@table';
  const {column,time=0,scale='utc',row=0,interpolation='exact',gapSeconds=0,id='column-'+newId()}=options;
  const {header,count}=data;
  const index=i=>Number.isInteger(i)&&i>=0&&i<header.length;
  const scalar=scale==='constant';
  check(count>0&&index(column)&&Object.hasOwn(scales,scale),'Select a value column and time convention.');
  check(scalar?Number.isInteger(row)&&row>=0&&row<count:index(time)&&time!==column,'Choose a valid row or distinct time and value columns.');
  check(Object.hasOwn(methods,interpolation)&&Number.isFinite(gapSeconds)&&gapSeconds>=0,'Check interpolation and maximum gap.');
  const name=(options.name??String(header[column])).trim(),unit=(options.unit??units[column]??'').trim();
  check(unit&&name,'Enter a quantity name and unit. Use 1 for a dimensionless number.');
  check(!units[column]||unit===units[column],'Publish the original unit and convert in Workbench.');
  const frame=frames[column],settings={title,column,label:String(header[column]),unit,scale,referenceOrbit:run?.settings?.referenceOrbit,
    ...(frame?{frame}:{}),
    ...(scalar?{row}:{time,clock:String(header[time]),interpolation,gapSeconds})};
  function sample(i,cell){
    const q=data.qualityAt?.(i,column);
    check(q==null||['excluded','missing','valid'].includes(q),'Invalid quality at row '+(i+1)+'.');
    if(q==='excluded')return 'EXCLUDED';
    if(q==='missing')return null;
    const v=cell==null||cell==='NA'||cell==='—'||typeof cell==='string'&&!cell.trim()||Number.isNaN(cell)?null:number(cell);
    check(q!=='valid'&&v===null||Number.isFinite(v),'Non-numeric data at row '+(i+1)+'.');
    return v;
  }
  let node;
  if(scalar){
    const value=sample(row,data.rowAt(row)[column]);
    check(Number.isFinite(value),'The chosen cell has no numeric value.');
    node=makeNode(id,'constant',{name,params:{unit,value}});
  }else{
    const samples=new Map();
    let valid=0;
    for(let i=0;i<count;i++){
      const values=data.rowAt(i),t=timestamp(values[time],scale,run?.start??project.start);
      check(Number.isSafeInteger(t)&&Number.isFinite(new Date(t).getTime()),'Invalid time at row '+(i+1)+'. Check the time convention.');
      const clockQuality=data.qualityAt?.(i,time);
      check(clockQuality==null||clockQuality==='valid','Unavailable clock at row '+(i+1)+'.');
      const v=sample(i,values[column]);
      check(!samples.has(t)||samples.get(t)===v,'Conflicting values at '+new Date(t).toISOString()+'. Filter to one series first.');
      if(Number.isFinite(v))valid++;
      samples.set(t,v);
    }
    check(valid,'No finite samples to publish.');
    const csv=[...samples.keys()].sort((a,b)=>a-b).map(t=>new Date(t).toISOString()+','+(samples.get(t)??'NA')).join('\n');
    settings.samples=samples.size;
    node=makeNode(id,'measurements',{name,params:{unit,csv,gapSeconds,interpolation,outside:'missing',...(frame?{frame}:{}),
      source:title.slice(0,60)+' · '+(prior??'unverified input')}});
  }
  const fingerprint=revisionKey(JSON.stringify(node.params));
  const manifest=studyRun(project,'table',source,{run:run??null,fingerprint,selection:settings},
    (run?.dependencies??[]).map(d=>d.id),settings);
  const next={...project,lab:structuredClone(project.lab??{nodes:[]})};
  if(replaceLink){
    const index=next.lab.nodes.findIndex(n=>n.id===id&&n.scienceLink);
    check(index>=0,'Only an existing live quantity can be refreshed.');
    const old=next.lab.nodes[index];
    check(old.op===node.op&&old.params.unit===node.params.unit&&old.params.frame===node.params.frame,
      'The linked quantity changed type, unit or frame. Publish a new quantity instead.');
    next.lab.nodes.splice(index,1);
  }
  publishChannel(next.lab,node,manifest,settings.label);
  return {id,project:validateScenario(next),manifest};
}

export function openColumn(ctx,source){
  const {data,units,metadata,title}=source,{graph,el,input,select,btn}=ctx;
  const w=ctx.windowFor('publish-column','Publish column'),body=w.body;
  el(body,'h3',title);
  el(body,'p',data.count.toLocaleString()+' original rows before export sorting, rounding or filters. This creates a frozen copy. '+(metadata?.run?
    'Source revision '+metadata.run.revision+' · '+metadata.run.state:'No source run attached. Check the units and origin independently.'),'sd-source');
  const labels=Object.fromEntries(data.header.map((h,i)=>[i,(i+1)+' · '+h]));
  const first=data.rowAt(0),clock=data.header.findIndex((h,i)=>Number.isFinite(timestamp(first[i],'utc')));
  const value=data.header.findIndex((h,i)=>i!==clock&&Number.isFinite(number(first[i])));
  const column=select(body,'Value column','column',labels,String(value>=0?value:clock===0&&data.header.length>1?1:0));
  const name=input(body,'Quantity name','name','','text',{maxLength:100});
  const unit=input(body,'Source unit','unit','','text',{placeholder:'1 for dimensionless'});
  const scale=select(body,'Interpret as','scale',scales,clock>=0?'utc':'constant');
  const time=select(body,'Time column','time',labels,String(Math.max(clock,0)));
  const row=input(body,'Row number · first data row is 1','row',1,'number',{min:1,max:data.count});
  row.step='1';
  const method=select(body,'Between samples','interpolation',methods,'exact');
  const gap=input(body,'Maximum gap in seconds · 0 allows any duration','gap',0,'number',{min:0});
  const info=el(body,'p','','sd-source');
  function update(){
    const scalar=scale.value==='constant';
    time.parentElement.hidden=method.parentElement.hidden=scalar;
    gap.parentElement.hidden=scalar||method.value==='exact';
    row.parentElement.hidden=!scalar;
    const i=scalar?row.valueAsNumber-1:0;
    const preview=Number.isInteger(i)&&i>=0&&i<data.count?data.rowAt(i):[];
    info.textContent=scalar?'Value throughout scenario · '+(preview[column.value]??'missing'):
      'First row · '+preview[time.value]+' → '+(preview[column.value]??'missing')+'. Missing values break interpolation. Outside the series the quantity is missing.';
  }
  column.onchange=()=>{
    const i=+column.value;
    name.value=String(data.header[i]).slice(0,100);
    unit.value=units[i]??'';unit.readOnly=!!units[i];update();
  };
  row.oninput=method.onchange=time.onchange=scale.onchange=update;
  column.onchange();
  btn(w.foot??body,'Publish to Workbench',async()=>{
    try{
      check(ctx.graph===graph,'Scenario changed. Reopen the table.');
      const result=publishResultColumn(ctx.snapshot(),source,{column:+column.value,scale:scale.value,time:+time.value,
        row:row.valueAsNumber-1,name:name.value,unit:unit.value,interpolation:method.value,gapSeconds:gap.parentElement.hidden?0:gap.valueAsNumber});
      await ctx.change(result.project,result.id,'Published '+name.value);
      w.close();ctx.pick(result.id);await ctx.command('explore');
    }catch(e){w.notice.textContent=e.message;}
  },'primary');
}
