// Objectives and constraints use the same closed expression evaluator as v2
// workflows. Only typed, declared output columns and case parameters can bind.
import {read,transform} from './workflow-expressions.mjs';
import {datasetPages} from './science-data.mjs';
import {cellQuality} from './report-chunks.mjs';
import {ensure} from './science-model.mjs';

const check=(ok,m)=>ensure(ok,m,'INVALID_STUDY');
const numeric=c=>['number','scalar'].includes(c?.type??'number');
const unavailable=status=>({value:null,status:status==='excluded'?'excluded':'missing'});

export function compileMetric(d,rule,functions){
  const {statistic:stat,expression,reference,weights,unit,missing}=rule;
  const sources=new Map();
  function bind(id,col,kind){
    const port=d.outputs.find(o=>o.id===id),c=port?.columns?.find(c=>c.id===col);
    check(c&&numeric(c),'Choose a declared numeric column for '+id+'.'+col+'.');
    const key=JSON.stringify([id,col]);
    if(!sources.has(key))sources.set(key,{port,c,key,kinds:new Set()});
    const source=sources.get(key);
    source.kinds.add(kind);
    return source;
  }
  if(expression!==undefined){
    check(!['column','output','statistic','reference','weights','missing'].some(k=>Object.hasOwn(rule,k))&&
      typeof unit==='string'&&unit.trim(),'Declare the unit for an expression. Do not combine it with a direct column selector.');
    transform(expression,path=>{
      const [kind,id,col]=path.split('.');
      if(kind==='parameters')check(d.parameters.some(p=>p.id===id)&&!col,'Unknown parameter '+path);
      else{
        check(['outputs','series','quality'].includes(kind)&&col,'Use parameters.ID, outputs.PORT.COLUMN, series.PORT.COLUMN or quality.PORT.COLUMN.');
        bind(id,col,kind);
      }
    },true,()=>{},functions);
    return {port:{id:'workflow'},c:{id:'expression',unit},sources,functions};
  }
  const pair=bind(rule.output,rule.column,stat?'series':'outputs');
  if(!stat)check(!pair.port.shape||pair.port.shape.every(x=>x===1),'Choose a single-row output or a series statistic.');
  check(unit===undefined||unit===pair.c.unit,'Direct objectives preserve the column unit.');
  check(!missing||stat&&['fail','skip'].includes(missing),'Choose skip or fail for unavailable series values.');
  if(['rmse','mae','maxError'].includes(stat)){
    check(Array.isArray(reference)&&reference.length&&reference.every(Number.isFinite),'Provide a finite reference per row in the output unit.');
    check(!weights||Array.isArray(weights)&&weights.length===reference.length&&
      weights.every(w=>Number.isFinite(w)&&w>=0)&&weights.some(w=>w>0),'Use one nonnegative weight per reference, including a positive weight.');
    check(stat!=='maxError'||!weights,'Maximum error does not take weights.');
  }else check(reference===undefined&&weights===undefined&&(!stat||['sum','rms','min','max','last','mean'].includes(stat)),
    'Choose a valid statistic. Reference values require rmse, mae or maxError.');
  return {port:pair.port,c:pair.c,sources};
}

async function series(result,{port,c},signal,budget){
  const hash=result.run?.outputs.find(o=>o.id===port.id)?.digest;
  const data=result.run?result.files?.[hash]:result.outputs?.[port.id];
  if(result.run)check(data&&data.sha256===hash,'Missing snapshot of '+port.id+'.');
  check(data!==undefined,'Missing output '+port.id+'.');
  const file=!!data?.contentSha256;
  const cols=file?data.table.columns:port.columns,index=cols.findIndex(x=>x.id===c.id),field=cols[index];
  check(index>=0&&numeric(field)&&field.unit===c.unit&&field.frame===c.frame,'Mismatched units or frame on '+c.id+'.');
  const flags={...field,index,qualityIndex:cols.findIndex(x=>x.id===field.qualityColumn)};
  const values=[],quality=[];
  const one=data?.rows?data:{rows:(Array.isArray(data)?data:[data]).map(x=>[x])};
  for await(const page of file?datasetPages(data,{signal}):[one]){
    budget.used+=page.rows.length*48;
    ensure(budget.used<=budget.limit,'Study metric arrays exceed the working allowance. Reduce the series in the source first.','MEMORY');
    for(const [i,row] of page.rows.entries()){
      check(Array.isArray(row)&&row.length===cols.length,'Check series column alignment for '+port.id+'.');
      const status=cellQuality(row,page.quality?.[i],flags)??(row[index]===null?'missing':'valid');
      check(status!=='valid'||Number.isFinite(row[index]),'Expected a finite number for '+port.id+'.'+c.id+'.');
      values.push(status==='valid'?row[index]:null);quality.push(status);
    }
  }
  return {values,quality};
}

function reduceSeries({values,quality},{statistic:op,missing,reference,weights}){
  check(!reference||values.length===reference.length,'The number of model samples must match the reference exactly.');
  let total=0,weight=0,extreme,last;
  for(const [i,x] of values.entries()){
    const w=weights?.[i]??1;
    if(!w)continue;
    if(x===null){if(missing==='skip')continue;return unavailable(quality[i])}
    const v=reference?Math.abs(x-reference[i]):x;
    last=v;
    extreme=extreme===undefined?v:op==='min'?Math.min(extreme,v):Math.max(extreme,v);
    weight+=w;
    total+=w*(op==='rmse'||op==='rms'?v*v:v);
  }
  if(!weight)return unavailable();
  const value=op==='last'?last:op==='sum'?total:['min','max','maxError'].includes(op)?extreme:
    op==='rmse'||op==='rms'?Math.sqrt(total/weight):total/weight;
  check(Number.isFinite(value),'Nonfinite '+op+' result. Check units and input scales.');
  return {value,status:'valid'};
}

export async function extendedScore(result,metric,parameters,cache,signal,budget){
  const {rule,functions,sources}=metric;
  const scope={parameters,series:{},outputs:{},quality:{}};
  for(const input of sources.values()){
    if(!cache.has(input.key))cache.set(input.key,await series(result,input,signal,budget));
    const data=cache.get(input.key);
    if(rule.statistic)return reduceSeries(data,rule);
    const id=input.port.id,col=input.c.id;
    for(const kind of input.kinds){
      if(kind==='outputs')check(data.values.length===1,'Use series.'+id+'.'+col+' for multi-row output.');
      (scope[kind][id]??={})[col]=kind==='outputs'?data.values[0]:kind==='series'?data.values:data.quality;
    }
  }
  if(rule.expression===undefined){
    const {values,quality}=cache.get([...sources.keys()][0]);
    return {value:values[0],status:quality[0]};
  }
  const value=transform(rule.expression,path=>read(path,scope),true,false,functions);
  if(value===null)return unavailable();
  check(Number.isFinite(value),'A study expression must return a finite number or null.');
  return {value,status:'valid'};
}
