// A streaming reduction over the same typed Report Designer pages. Raw samples
// never need to enter an agent's context. A worker owns all scratch allocations.
const text={type:'string',minLength:1},number={type:'number'},positive={...number,exclusiveMinimum:0};
const properties={job:text,allowHistorical:{type:'boolean'},estimate:{type:'boolean'},
  column:{...text,description:'Numeric ID in summary.table.columns. Use of_transform for joins, groups, filters and formulas first.'}};
export const queryFields={...properties,
  output:{type:'string',enum:['statistics','percentiles'],description:'Optionally emit a typed table for plotting, conditioning or export. Choose one statistics row or a row per requested percentile. Omit with buckets.'},
  percentiles:{type:'array',items:{type:'number',minimum:0,maximum:100},uniqueItems:true,description:'Exact linear percentiles, 0 through 100. Uses 8 bytes per input row.'},
  buckets:{type:'integer',minimum:1,description:'Return the minimum and maximum samples in each contiguous index bucket in original order.'}};
export const validationFields={...properties,unit:text,frame:text,minimum:number,maximum:number,
  output:{type:'string',enum:['checks'],description:'Also emit a typed table with one row per check. passed is 1 for pass, 0 for fail and null when unavailable.'},
  maxStepSeconds:positive,minValidFraction:{type:'number',minimum:0,maximum:1},
  sigma:{...number,minimum:0,description:'Assumed symmetric one-sigma absolute uncertainty in source units.'},
  multiplier:{...positive,description:'Number of sigma used for the lower and upper margin. Default 1.'},
  reference:{...text,description:'Aligned numeric column of the same unit and frame. Join to an external dataset using of_design or of_transform.'},
  tolerance:{...number,minimum:0,description:'Maximum absolute error against reference.'},
  referenceLabel:text};
function invalid(path,message){
  throw Object.assign(Error(message),{path,code:'INVALID_ARGUMENT',hint:'Read of_results summary.table and choose compatible numeric columns. Use of_transform for explicit unit conversion and alignment.'});
}
export function queryPlan(source,args){
  const {columns,time}=source.table;
  const numeric=id=>{
    const field=columns.find(c=>c.id===id);
    if(!field||!['number','scalar'].includes(field.type))invalid('column','Expected a numeric column, got '+id);
    return field;
  };
  const field=numeric(args.column);
  if(args.minimum>args.maximum)invalid('minimum','Minimum exceeds maximum.');
  if(args.multiplier!=null&&args.sigma==null)invalid('sigma','Specify the uncertainty to scale.');
  if(args.maxStepSeconds!=null&&!time)invalid('maxStepSeconds','A sampling test requires a clock.');
  if(args.reference){
    const ref=numeric(args.reference);
    if(ref.id===field.id||ref.unit!==field.unit||ref.frame!==field.frame)invalid('reference','Choose a distinct reference in matching units and frame.');
    if(args.tolerance==null)invalid('tolerance','Supply an absolute tolerance in source units.');
  }else if(args.tolerance!=null||args.referenceLabel)invalid('reference','Choose a reference column.');
  if(args.output&&args.buckets)invalid('output','Omit output when selecting bucket extrema.');
  if(args.output==='percentiles'&&!args.percentiles?.length)invalid('percentiles','Provide the percentiles to include in the table.');
  const buckets=Math.min(args.buckets??0,source.total);
  const maxOutputRows=args.output==='checks'?7:args.output==='statistics'?1:
    args.output==='percentiles'?args.percentiles.length:Math.min(source.total,2*buckets);
  return {field,rows:source.total,buckets,maxOutputRows,
    percentileBytes:args.percentiles?.length?source.total*8:0,passes:1};
}

function summaryTable(output,field,stats,checks){
  const text=id=>({id,type:'text'}),count=id=>({id,type:'number',unit:'1'});
  const measure=id=>({id,type:'number',unit:field.unit,frame:field.frame});
  if(output==='checks'){
    const describe=v=>typeof v==='string'?v:JSON.stringify(v);
    return {columns:[text('name'),text('state'),count('passed'),text('observed'),text('required')],
      rows:checks.map(({name,state,observed,required})=>({name,state,passed:state==='unavailable'?null:Number(state==='pass'),
        observed:describe(observed),required:describe(required)}))};
  }
  if(output==='percentiles')return {columns:[{id:'p',name:'Percentile',unit:'%',type:'number'},measure('value')],rows:stats.percentiles};
  const columns=[...['valid','missing','excluded','minIndex','maxIndex'].map(count),
    ...['min','max','mean','populationStdDev'].map(measure)];
  return {columns,rows:[Object.fromEntries(columns.map(c=>[c.id,stats[c.id]??null]))]};
}

export async function summarize({source,args,validate,compute},publish=()=>{}){
  const {readChunks,chunkFor,cellQuality,visualValue}=await import('./automation-reports.mjs');
  const plan=queryPlan(source,args),{field,buckets,rows}=plan;
  const budget=compute.scratchMiB*1048576;
  if(plan.percentileBytes>budget)invalid('percentiles','Exact percentiles require '+plan.percentileBytes+' bytes. Increase scratchMiB via of_compute or filter the table.');
  const values=plan.percentileBytes?new Float64Array(rows):null;
  const ids=source.table.columns.map(c=>c.id),clock=source.table.time;
  function indexed(id){
    const index=ids.indexOf(id),c=source.table.columns[index];
    return {...c,index,qualityIndex:ids.indexOf(c.qualityColumn)};
  }
  const column=indexed(field.id),reference=args.reference&&indexed(args.reference),timestamp=clock&&indexed(clock);
  const stats={valid:0,missing:0,excluded:0,min:null,max:null},band=(args.sigma??0)*(args.multiplier??1);
  const failures=[],checks=[],samples=[];
  let i=0,mean=0,m2=0,t0,maxStep=0,badClock=0,errors=0,worst=0,violations=0;
  let bucket=-1,low,high,count=0;
  function flush(){
    if(!low)return;
    for(const p of low===high?[low]:low.index<high.index?[low,high]:[high,low])samples.push(p);
    low=high=null;
  }
  function emit(){
    if(samples.length){
      publish({chunk:chunkFor(samples,count),progress:i/Math.max(1,rows),total:count+samples.length});
      count+=samples.length;samples.length=0;
    }
  }
  for await(const block of readChunks(source)){
    for(let j=0;j<block.rows.length;j++,i++){
      const row=block.rows[j],quality=block.quality?.[j]??{};
      const x=visualValue(row,quality,column),t=timestamp&&visualValue(row,quality,timestamp);
      if(clock){
        if(!Number.isFinite(t)||t0!=null&&t<=t0)badClock++;
        if(Number.isFinite(t)){if(t0!=null)maxStep=Math.max(maxStep,(t-t0)/1000);t0=t;}
      }
      if(!Number.isFinite(x)){
        stats[cellQuality(row,quality,column)==='excluded'?'excluded':'missing']++;continue;
      }
      if(values)values[stats.valid]=x;
      const delta=x-mean;
      mean+=delta/++stats.valid;m2+=delta*(x-mean);
      if(stats.min===null||x<stats.min){stats.min=x;stats.minIndex=i;}
      if(stats.max===null||x>stats.max){stats.max=x;stats.maxIndex=i;}
      if(args.reference){
        const ref=visualValue(row,quality,reference);
        if(Number.isFinite(ref)){
          errors++;worst=Math.max(worst,Math.abs(x-ref));
        }
      }
      if(x-band<args.minimum||x+band>args.maximum){
        violations++;
        if(failures.length<5)failures.push({index:i,time:t,value:x});
      }
      if(buckets){
        const b=Math.floor(i*buckets/rows);
        if(bucket!==b){flush();bucket=b;}
        if(!low||x<low.value||x>high.value){
          const p={index:i,...(clock&&{time:t}),value:x};
          if(!low||x<low.value)low=p;
          if(!high||x>high.value)high=p;
        }
        if(samples.length>=512)emit();
      }
    }
    publish({progress:i/Math.max(1,rows)});
  }
  if(i!==rows)invalid('job','The number of input rows does not match the declared table length.');
  flush();emit();
  stats.mean=stats.valid?mean:null;
  stats.populationStdDev=stats.valid?Math.sqrt(Math.max(0,m2/stats.valid)):null;
  if(values){
    const v=values.subarray(0,stats.valid).sort();
    stats.percentiles=args.percentiles.map(p=>{
      const k=p*(v.length-1)/100,l=Math.floor(k);
      return {p,value:v.length?v[l]+(v[Math.ceil(k)]-v[l])*(k-l):null};
    });
  }
  const check=(name,ok,observed,required)=>checks.push({name,state:ok==null?'unavailable':ok?'pass':'fail',observed,required});
  if(validate){
    const fraction=args.minValidFraction??1;
    check('completeness',stats.valid>0&&stats.valid>=fraction*rows,rows?stats.valid/rows:0,fraction);
    for(const k of ['unit','frame'])if(args[k])check(k,field[k]===args[k],field[k]??null,args[k]);
    if(clock)check('increasing UTC',rows>=2?badClock===0:null,badClock,0);
    if(args.maxStepSeconds)check('sampling interval (s)',rows>=2?maxStep<=args.maxStepSeconds&&!badClock:null,maxStep,args.maxStepSeconds);
    if(args.minimum!=null||args.maximum!=null)check('limits',violations?false:stats.valid?true:null,
      {violations,examples:failures},{lower:args.minimum,upper:args.maximum,margin:band});
    check('aligned reference',errors?worst>args.tolerance?false:errors===rows?true:null:null,
      {compared:errors,worstAbsolute:errors?worst:null,label:args.referenceLabel},args.tolerance);
  }
  let table;
  if(buckets||args.output){
    const {revisionKey}=await import('./run-manifest.mjs');
    const sourceRevision=source.table.revision??source.table.run?.revision;
    const {job,allowHistorical,estimate,...settings}=args;
    const revision=revisionKey(JSON.stringify([sourceRevision??job,settings,rows]));
    const run={revision,source:job,sourceRevision,settings,column:field.id};
    if(args.output){
      const out=summaryTable(args.output,field,stats,checks);
      count=out.rows.length;
      for(let offset=0;offset<count;offset+=512)publish({chunk:chunkFor(out.rows.slice(offset,offset+512),offset),progress:1,total:count});
      table={id:args.output,revision,epoch:source.table.epoch,columns:out.columns,run};
    }else{
      // The envelope contains only valid extrema, without the source mask column.
      const {qualityColumn,...quantity}=field;
      table={id:'envelope',revision,time:clock?'time':undefined,epoch:source.table.epoch,
        columns:[{id:'index',type:'number',unit:'1'},...(clock?[{id:'time',type:'time',unit:'ms'}]:[]),{...quantity,id:'value'}],
        run:{...run,buckets,method:'index bucket extrema'}};
    }
  }
  return {kind:validate?'validation':'statistics',total:count,column:field,stats,source:source.table.run,
    ...(validate&&{checks,limits:'Checks cover submitted samples only. An aligned column does not prove reference independence. Verify convergence and model applicability separately.'}),
    ...(table&&{table,keys:table.columns.map(c=>c.id)})};
}
