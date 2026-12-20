// The designer, browser jobs and scripts use the same evaluator. Validation is
// metadata-only. Input row iterators are opened once, when iteration starts.
import {compileScalar} from './component-math.mjs';
import {checkFormula,scaledFormula,conversionFactor,coordinateContext} from './studio-units.mjs';
import {revisionKey} from './run-manifest.mjs';
import {transformSchema} from './report-transform-schema.mjs';
import {sortRows} from './report-transform-sort.mjs';

function requireValue(condition,message){
  if(!condition)throw Object.assign(new Error(message),{code:'INVALID_REPORT_TRANSFORM'});
}
const isObject=x=>x!=null&&typeof x==='object'&&!Array.isArray(x);
function id(value,kind='column'){
  requireValue(typeof value==='string'&&value.trim()&&!['__proto__','prototype','constructor'].includes(value),'Invalid '+kind+' ID. Use a nonempty, nonreserved string.');
  return value;
}
function put(map,column){
  requireValue(!map.has(id(column.id)),'Duplicate output column '+column.id+'. Give it a distinct ID.');
  map.set(column.id,column);
}
function get(map,key){
  requireValue(map.has(key),'Unknown column '+String(key)+'. Available columns are '+[...map.keys()].join(', ')+'.');
  return map.get(key);
}

// Enforce the same shape advertised in discovery. Cross-field rules, units and
// resolved column references are checked by the planner below.
function validate(value,schema,path='transform'){
  const kind=Array.isArray(value)?'array':typeof value;
  requireValue((schema.type==='integer'?Number.isSafeInteger(value):[schema.type].flat().includes(kind))
    &&value!=null&&(kind!=='number'||Number.isFinite(value)),path+' must be '+schema.type+'.');
  if(schema.const!==undefined)requireValue(value===schema.const,path+' must be '+schema.const+'.');
  if(schema.enum)requireValue(schema.enum.includes(value),path+' must be one of '+schema.enum.join(', ')+'.');
  if(schema.minimum!=null)requireValue(value>=schema.minimum,path+' must be at least '+schema.minimum+'.');
  if(schema.minLength)requireValue(value.trim().length>=schema.minLength,path+' is empty.');
  if(kind==='array'){
    requireValue(value.length>=schema.minItems,path+' requires at least '+schema.minItems+' items.');
    if(schema.uniqueItems)requireValue(new Set(value).size===value.length,path+' has duplicate items.');
    for(let i=0;i<value.length;i++)validate(value[i],schema.items,path+'['+i+']');
  }
  if(kind==='object'){
    requireValue(Object.getPrototypeOf(value)===Object.prototype,path+' must be a plain JSON object.');
    for(const key of schema.required??[])requireValue(Object.hasOwn(value,key),path+' requires '+key+'.');
    for(const [key,property] of Object.entries(value)){
      const rule=Object.hasOwn(schema.properties??{},key)?schema.properties[key]:schema.additionalProperties;
      requireValue(rule,'Unknown property '+path+'.'+key+'.');
      validate(property,rule,path+'.'+key);
    }
  }
}

function utc(value,label){
  if(typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)){
    const time=Date.parse(value);
    if(Number.isFinite(time)&&new Date(time).toISOString().slice(0,19)===value.slice(0,19))return time;
  }
  requireValue(Number.isFinite(value)&&Math.abs(value)<=8.64e15,label+' requires UTC Unix milliseconds or ISO 8601 with Z.');
  return value;
}
function typed(value,column,label=column.id){
  if(column.type==='time')return utc(value,label);
  requireValue(column.type==='number'?Number.isFinite(value):typeof value===(column.type==='text'?'string':'boolean'),
    label+' expects '+column.type+'. Mark unavailable data as missing or excluded.');
  return value;
}

function sourcePlan(source,index,registry,joined){
  requireValue(isObject(source),'Expected a tabular source.');
  const {name,frame,time,run}=source,key=id(source.id,'source'),prefix=index?key+'.':'';
  const revision=source.revision??run?.revision;
  requireValue(typeof revision==='string'&&revision.trim(),key+' needs a source revision.');
  requireValue(Array.isArray(source.columns)&&source.columns.length,key+' has no columns.');
  requireValue(!joined||time!=null,key+' needs a time column for alignment.');
  const columns=source.columns.map(c=>{
    requireValue(isObject(c),'Expected column metadata in '+key+'.');
    const type=c.type==='scalar'?'number':c.type??(c.id===time?'time':'number');
    requireValue(['number','text','time','boolean'].includes(type),key+'.'+c.id+' has an unsupported type.');
    requireValue(c.id!==time||type==='time',key+'.'+time+' must be a time column.');
    const unit=c.unit??(type==='number'?'1':type==='time'?'ms':'');
    requireValue(typeof unit==='string'&&(type!=='time'||unit==='ms'),key+'.'+c.id+' needs a valid unit. UTC timestamps use ms.');
    const column=structuredClone({...c,id:id(c.id),name:c.name??c.id,type,unit,frame:c.frame??frame});
    put(registry,{...column,id:prefix+column.id,source:key,sourceColumn:column.id,
      ...(column.qualityColumn?{qualityColumn:prefix+column.qualityColumn}:{})});
    return column;
  });
  const indices=new Map(columns.map(({id},i)=>[id,i]));
  if(time!=null)requireValue(indices.has(time),key+' is missing its time column '+time+'.');
  for(const column of columns)if(column.qualityColumn!=null){
    requireValue(column.type==='number'&&columns[indices.get(column.qualityColumn)]?.type==='text',
      key+'.'+column.id+' needs a declared text qualityColumn.');
  }
  const epoch=source.epoch??run?.epoch;
  const info={id:key,revision,columns,...(name!=null&&{name}),...(time!=null&&{time}),
    ...(epoch!=null&&{epoch:utc(epoch,key+' epoch')}),...(run!=null&&{run:structuredClone(run)})};
  return {source,prefix,indices,info,fields:columns.map(c=>({...c,key:prefix+c.id}))};
}

function derivePlan(d,registry,primary){
  const refs=Object.entries(d.refs??{}),frames=new Set(),units={};
  const timed=/\bt\b/.test(d.formula);
  if(timed)requireValue(primary.time&&primary.epoch!=null,'Using t requires a time column and an explicit primary source epoch.');
  for(const [variable,key] of refs){
    const c=get(registry,key);
    requireValue(c.type==='number','Formula input '+key+' must be numeric.');
    const frame=coordinateContext(c.frame)??c.frame;
    if(frame&&frame!=='Scalar')frames.add(frame);
    Object.defineProperty(units,variable,{value:c.unit,enumerable:true});
  }
  requireValue(frames.size<=1,'Coordinate frames differ ('+[...frames].join(', ')+'). Resolve the inputs in a common frame.');
  const checked=checkFormula(d.formula,units,d.unit),fn=scaledFormula(compileScalar(d.formula,Object.keys(units)),checked);
  put(registry,{...d,name:d.name??d.id,unit:checked.unit,type:'number',...(frames.size&&{frame:[...frames][0]})});
  return ({row,quality})=>{
    const scope=timed?{t:(row[primary.time]-primary.epoch)/1000}:{};
    let excluded=false;
    for(const [variable,key] of refs){
      scope[variable]=row[key]??NaN;
      if(quality[key]==='excluded')excluded=true;
    }
    row[d.id]=fn(scope);
    if(row[d.id]==null)quality[d.id]=excluded?'excluded':'missing';
  };
}
function filterPlan(filter,registry){
  const {column,op,unit}=filter,c=get(registry,column);
  if(['missing','excluded','present'].includes(op)){
    requireValue(filter.value==null&&unit==null,op+' checks quality only. Remove the comparison value and unit.');
    return ({row,quality})=>op==='present'?row[column]!=null:quality[column]===op;
  }
  requireValue(Object.hasOwn(filter,'value'),op+' needs a comparison value.');
  requireValue(!unit||c.type==='number','Only numeric comparisons can use a unit.');
  requireValue(c.type!=='boolean'||['eq','ne'].includes(op),'Use eq or ne for a boolean.');
  let value=typed(filter.value,c,'Comparison with '+column);
  if(unit&&unit!==c.unit)value=typed(value*conversionFactor(unit,c.unit),c);
  const compare={eq:x=>x===value,ne:x=>x!==value,lt:x=>x<value,le:x=>x<=value,gt:x=>x>value,ge:x=>x>=value}[op];
  return ({row})=>row[column]!=null&&compare(row[column]);
}
const counts=new Set(['count','valid','missing','excluded']);
function aggregatePlan(aggregates,groups,input){
  const output=new Map(groups.map(key=>[key,get(input,key)]));
  for(const entry of aggregates){
    const {id,op,column,name}=entry;
    requireValue((op==='count')===(column==null),'count counts rows without a column. Every other aggregate needs a column.');
    requireValue(!entry.missing||!counts.has(op),'Count operations have explicit quality rules. Omit missing policy.');
    const c=column?get(input,column):null;
    if(['sum','mean','stddev','rms'].includes(op))requireValue(c.type==='number',op+' requires a numeric column.');
    const value=counts.has(op)?{type:'number',unit:'1'}:{type:c.type,unit:c.unit,frame:c.frame};
    put(output,{id,name:name??id,...value,aggregate:entry});
  }
  return output;
}
function orderPlan(keys,registry){
  const sort=new Map();
  for(const {column,direction} of keys){
    get(registry,column);
    requireValue(!sort.has(column),'Duplicate sort column '+column+'.');
    sort.set(column,direction==='desc'?-1:1);
  }
  return (a,b)=>{
    for(const [key,direction] of sort){
      const x=a.row[key],y=b.row[key];
      if(x==null||y==null){
        if(x!==y)return x==null?1:-1;
        if(a.quality[key]!==b.quality[key])return a.quality[key]==='missing'?-1:1;
      }else if(x!==y)return (x<y?-1:1)*direction;
    }
    return 0;
  };
}
function projection(select,registry){
  const columns=new Map();
  const mappings=(select??Array.from(registry.keys(),column=>({column}))).map(({column,name,as,unit})=>{
    const c=get(registry,column),id=as??c.id;
    requireValue(!unit||c.type==='number','Only numeric output columns can change units.');
    const factor=unit&&unit!==c.unit?conversionFactor(c.unit,unit):1;
    const result={...c,id,name:name??c.name,unit:unit??c.unit};
    // Quality is now an explicit output channel. A raw qualityColumn may be
    // hidden, renamed or resampled and must not override that channel.
    delete result.qualityColumn;
    put(columns,result);
    return {column,id,factor};
  });
  return {columns:[...columns.values()],project:({row,quality})=>{
    const out={},status={};
    for(const {column,id,factor} of mappings){
      const value=row[column];
      if(value==null){out[id]=null;status[id]=quality[column];}
      else if(factor===1)out[id]=value;
      else out[id]=typed(value*factor,columns.get(id));
    }
    return {row:out,quality:status};
  }};
}

function plan(sources,spec){
  requireValue(Array.isArray(sources)&&sources.length,'Supply at least one tabular source.');
  validate(spec,transformSchema());
  spec=structuredClone(spec);
  const {align,derive=[],filters=[],aggregates=[],groupBy=[],sort=[],select}=spec;
  requireValue((sources.length>1)===!!align,'Supply an explicit align policy for multiple sources only.');
  requireValue(!align||align.mode==='exact'||align.maxGapMs!=null,'Choose maxGapMs for non-exact alignment.');
  requireValue(!groupBy.length||aggregates.length,'Grouping needs aggregates. Use count to count rows per group.');
  const input=new Map();
  const plans=sources.map((source,i)=>sourcePlan(source,i,input,!!align));
  requireValue(new Set(plans.map(p=>p.info.id)).size===plans.length,'Duplicate source IDs.');
  const expressions=derive.map(d=>derivePlan(d,input,plans[0].info));
  const checks=filters.map(f=>filterPlan(f,input));
  const groupOrder=groupBy.length?orderPlan(groupBy.map(column=>({column})),input):null;
  const view=aggregates.length?aggregatePlan(aggregates,groupBy,input):input;
  const order=sort.length?orderPlan(sort,view):null;
  const {project,columns}=projection(select,view);
  const provenance={schema:'orbital-field/report-transform/1',timeScale:'UTC',timeUnit:'Unix ms',sources:plans.map(p=>p.info),spec};
  // Preserve acquisition timestamps in the evidence while excluding the
  // act of recapturing an identical run from the result revision.
  const stable=provenance.sources.map(s=>s.run?{...s,run:{...s.run,capturedUTC:undefined}}:s);
  const revision=revisionKey(JSON.stringify({...provenance,sources:stable}));
  return {plans,align,expressions,checks,groupOrder,groupBy,aggregates,order,project,description:{columns,revision,provenance}};
}

export function describeTransform(sources,spec){
  return plan(sources,spec).description;
}

function valueOf(object,key,index){
  if(object==null)return undefined;
  if(Array.isArray(object)||ArrayBuffer.isView(object))return object[index];
  return Object.hasOwn(object,key)?object[key]:undefined;
}
function parseRow({info,fields,indices},values,status,index){
  requireValue(values!=null&&typeof values==='object',info.id+' row '+index+' is not an object or array.');
  const row={},quality={};
  for(let i=0;i<fields.length;i++){
    const c=fields[i],{key,id,qualityColumn}=c;
    const raw=valueOf(values,id,i),flag=valueOf(status,id,i);
    const cell=qualityColumn?valueOf(values,qualityColumn,indices.get(qualityColumn)):undefined;
    requireValue(cell==null||flag==null||cell===flag,key+' has conflicting quality flags at row '+index+'.');
    const q=flag??cell;
    requireValue(q==null||q==='valid'||q==='excluded'||q==='missing',key+' quality at row '+index+' must be valid, missing or excluded.');
    if(q==='missing'||q==='excluded'||raw==null){
      requireValue(id!==info.time,key+' alignment time cannot be null at row '+index+'.');
      requireValue(q!=='valid',key+' has no value for a valid cell at row '+index+'.');
      row[key]=null;
      quality[key]=q??'missing';
    }else row[key]=typed(raw,c,key+' at row '+index);
  }
  return {row,quality};
}
function iterable(value,label){
  if(typeof value==='function')value=value();
  requireValue(value!=null&&typeof value!=='string'&&(value[Symbol.iterator]||value[Symbol.asyncIterator]),label+' must be an iterable.');
  return value;
}
async function* readSource(plan,options,joined){
  const {source,info,prefix}=plan;
  const {signal,onProgress}=options;
  signal?.throwIfAborted();
  requireValue((source.rows!=null)!==(source.pages!=null),info.id+' requires exactly one of rows or pages.');
  const pages=source.pages??[{rows:source.rows,quality:source.quality}];
  let count=0,previous=-Infinity,started=performance.now();
  for await(const page of iterable(pages,info.id+' pages')){
    let index=0;
    for await(const values of iterable(page.rows,info.id+' rows')){
      signal?.throwIfAborted();
      const current=parseRow(plan,values,page.quality?.[index++],count++);
      if(joined){
        const time=current.row[prefix+info.time];
        requireValue(time>previous,info.id+' requires unique, increasing UTC times. Check row '+(count-1)+'.');
        previous=time;
      }
      yield current;
      if(!(count%128)&&performance.now()-started>=25){
        onProgress?.({stage:'read',source:info.id,rows:count});
        if(globalThis.scheduler?.yield)await scheduler.yield();
        else await new Promise(resolve=>setTimeout(resolve,0));
        signal?.throwIfAborted();
        started=performance.now();
      }
    }
  }
  onProgress?.({stage:'read',source:info.id,rows:count});
}

function interpolation(p,left,right,time){
  const key=p.prefix+p.info.time,a=left.row[key],b=right.row[key],f=(time-a)/(b-a);
  const row={},quality={};
  for(const field of p.fields){
    const k=field.key,x=left.row[k],y=right.row[k];
    if(k===key)row[k]=time;
    else if(field.interpolation==='exact')row[k]=null;
    else if(field.interpolation==='hold'||field.interpolation==='previous')row[k]=x;
    else if(field.interpolation==='nearest')row[k]=f<=.5?x:y;
    else if(x==null||y==null)row[k]=null;
    else if(field.type==='number')row[k]=x*(1-f)+y*f;
    else row[k]=x===y?x:null;
    if(row[k]==null){
      const excluded=left.quality[k]==='excluded'||right.quality[k]==='excluded';
      quality[k]=excluded?'excluded':'missing';
    }
  }
  return {row,quality};
}
function cursor(p,policy,options){
  const {mode,maxGapMs}=policy,key=p.prefix+p.info.time;
  const rows=readSource(p,options,true);
  const blank={row:{},quality:{}};
  for(const {key} of p.fields){blank.row[key]=null;blank.quality[key]='missing';}
  let left,right,done=false;
  async function match(time){
    while(!done&&(!right||right.row[key]<time)){
      left=right;
      const next=await rows.next();
      right=next.value;
      done=next.done;
    }
    if(right?.row[key]===time)return right;
    if(!left||!right||mode==='exact')return null;
    const a=left.row[key],b=right.row[key];
    if(mode==='previous')return time-a<=maxGapMs?left:null;
    if(mode==='nearest')return Math.min(time-a,b-time)>maxGapMs?null:time-a<=b-time?left:right;
    return b-a<=maxGapMs?interpolation(p,left,right,time):null;
  }
  return {match,blank,close:()=>rows.return()};
}

async function* samples(p,options){
  const {plans,align,expressions,checks}=p;
  const others=plans.slice(1).map(s=>cursor(s,align,options));
  try{
    primary:for await(const sample of readSource(plans[0],options,!!align)){
      for(const cursor of others){
        const result=await cursor.match(sample.row[plans[0].info.time]);
        if(!result&&align.join==='inner')continue primary;
        const extra=result??cursor.blank;
        Object.assign(sample.row,extra.row);
        Object.assign(sample.quality,extra.quality);
      }
      for(const expression of expressions)expression(sample);
      for(const check of checks)if(!check(sample))continue primary;
      yield sample;
    }
  }finally{
    await Promise.all(others.map(c=>c.close()));
  }
}

// Compensated total, Welford population variance and scaled sum of squares.
// No lists of observations are retained, even for a single global group.
function accumulator({id,column,op,missing='skip'}){
  let n=0,absent=0,excluded=0,total=0,compensation=0,mean=0,m2=0,scale=0,squares=0,value;
  function add(sample){
    if(op==='count'){n++;return;}
    const x=sample.row[column];
    if(x==null){if(sample.quality[column]==='excluded')excluded++;else absent++;return;}
    n++;
    if(op==='first'&&n===1||op==='last'||op==='min'&&(n===1||x<value)||op==='max'&&(n===1||x>value))value=x;
    if(op==='sum'||op==='mean'){
      const next=total+x;
      compensation+=Math.abs(total)>=Math.abs(x)?(total-next)+x:(x-next)+total;
      total=next;
    }else if(op==='stddev'){
      const delta=x-mean;
      mean+=delta/n;
      m2+=delta*(x-mean);
    }else if(op==='rms'&&x!==0){
      if(Math.abs(x)>scale){
        squares=1+squares*(scale/x)**2;
        scale=Math.abs(x);
      }else squares+=(x/scale)**2;
    }
  }
  function finish({row,quality}){
    if(op==='valid'||op==='count')value=n;
    else if(op==='missing')value=absent;
    else if(op==='excluded')value=excluded;
    else if(!n||missing==='propagate'&&(absent||excluded)){
      row[id]=null;
      quality[id]=excluded?'excluded':'missing';
      return;
    }else if(op==='sum')value=total+compensation;
    else if(op==='mean')value=(total+compensation)/n;
    else if(op==='stddev')value=Math.sqrt(Math.max(0,m2/n));
    else if(op==='rms')value=scale*Math.sqrt(squares/n);
    requireValue(typeof value!=='number'||Number.isFinite(value),'Numeric overflow in '+id+'. Choose a smaller input scale.');
    row[id]=value;
  }
  return {add,finish};
}
async function* summarize(input,{groupBy,groupOrder,aggregates}){
  let first=null,states=aggregates.map(accumulator);
  function finish(){
    const out={row:{},quality:{}};
    for(const key of groupBy){
      out.row[key]=first.row[key];
      if(out.row[key]==null)out.quality[key]=first.quality[key];
    }
    for(const state of states)state.finish(out);
    return out;
  }
  for await(const sample of input){
    if(groupOrder&&first&&groupOrder(first,sample)!==0){
      yield finish();
      first=null;
      states=aggregates.map(accumulator);
    }
    first??=sample;
    for(const state of states)state.add(sample);
  }
  if(first||!groupBy.length)yield finish();
}

export async function* transformReport(sources,spec,{pageSize=512,runRows=4096,signal,onProgress}={}){
  for(const [key,n] of Object.entries({pageSize,runRows}))requireValue(Number.isSafeInteger(n)&&n>0,key+' must be a positive integer.');
  signal?.throwIfAborted();
  const p=plan(sources,spec),options={signal,onProgress,runRows};
  let stream=samples(p,options);
  if(p.groupOrder)stream=sortRows(stream,p.groupOrder,options,'group');
  if(p.aggregates.length)stream=summarize(stream,p);
  if(p.order)stream=sortRows(stream,p.order,options,'sort');
  let rows=[],quality=[],offset=0;
  const page=last=>({...p.description,rows,quality,offset,next:last?null:offset+rows.length,total:last?offset+rows.length:null});
  for await(const sample of stream){
    signal?.throwIfAborted();
    if(rows.length===pageSize){
      onProgress?.({stage:'emit',rows:offset+rows.length});
      signal?.throwIfAborted();
      yield page(false);
      signal?.throwIfAborted();
      offset+=rows.length;
      rows=[];quality=[];
    }
    const result=p.project(sample);
    rows.push(result.row);
    quality.push(result.quality);
  }
  signal?.throwIfAborted();
  onProgress?.({stage:'complete',rows:offset+rows.length});
  signal?.throwIfAborted();
  yield page(true);
}

// Lazy adaptation preserves exact Workbench epoch values, vector components
// and the excluded-index runs which a CSV round-trip would erase.
export function reportSource(result,{id:sourceId=result?.id,run=result?.run,revision=run?.revision}={}){
  requireValue(result?.kind==='report'||result?.kind==='grid','Expected a sampled Workbench report or spatial grid.');
  const grid=result.kind==='grid',columns=[],parts=[];
  const epoch=run?.epoch??result.epoch??result.start??result.times?.[0];
  if(grid){
    columns.push({id:'latitude',type:'number',unit:'deg'},{id:'longitude',type:'number',unit:'deg'},
      {id:'heightKm',type:'number',unit:'km'},{id:result.id,name:result.name??result.id,type:'number',unit:result.unit});
  }else{
    columns.push({id:'time',name:'UTC',type:'time',unit:'ms'});
    for(const series of result.series){
      const event=['condition','interval','intervals','event'].includes(series.type);
      const keys=[];
      for(const suffix of series.type==='vector'?['x','y','z']:['']){
        const key=series.id+(suffix?'.'+suffix:'');
        columns.push({id:key,name:(series.name??series.id)+(suffix?' '+suffix.toUpperCase():''),
          type:'number',unit:event?'1':series.unit,frame:series.frame??series.provenance?.frame,
          interpolation:event?'hold':series.interpolation,provenance:series.provenance,channel:series.id,channelType:series.type});
        keys.push(key);
      }
      parts.push({series,keys});
    }
  }
  const length=grid?result.sites.length:result.times.length;
  if(!revision){
    // A standalone report without a captured run still receives a data-bound
    // fingerprint. Reduce samples incrementally instead of cloning all rows.
    revision=revisionKey(JSON.stringify(columns));
    for(const page of pages())revision=revisionKey(revision,JSON.stringify(page));
  }
  function* pages(){
    const pointers=new Map();
    let rows=[],quality=[];
    for(let i=0;i<length;i++){
      const row={},status={};
      if(grid){
        const site=result.sites[i];
        Object.assign(row,{latitude:site.latitude,longitude:site.longitude,heightKm:site.heightKm,[result.id]:site.value??null});
        if(site.value==null)status[result.id]=site.quality??'missing';
      }else{
        row.time=result.times[i];
        for(const {series,keys} of parts){
          let position=pointers.get(series)??0;
          while(series.excluded?.[position]?.[1]<=i)position++;
          pointers.set(series,position);
          const excluded=series.excluded?.[position]?.[0]<=i;
          const sample=series.values[i];
          for(let j=0;j<keys.length;j++){
            const key=keys[j],value=keys.length===1?sample:sample?.[j];
            row[key]=excluded?null:typeof value==='boolean'?+value:value??null;
            if(row[key]==null)status[key]=excluded?'excluded':'missing';
          }
        }
      }
      rows.push(row);quality.push(status);
      if(rows.length===512){yield {rows,quality};rows=[];quality=[];}
    }
    if(rows.length)yield {rows,quality};
  }
  return {id:sourceId,revision,columns,run,epoch,...(!grid&&{time:'time'}),pages:{[Symbol.iterator]:pages}};
}
