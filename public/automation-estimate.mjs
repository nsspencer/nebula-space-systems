// Only this descriptor is needed in the bridge. Analysis modules load in the paired browser.
const fitGroups=['state','drag','srp','ecom'];
const tables=['summary','residuals','parameters','covariance','history'];
export function estimateTool(){
  const text=description=>({type:'string',minLength:1,description});
  const choice=(...values)=>({type:'string',enum:values});
  const epoch={type:'integer',description:'Unix milliseconds UTC.'};
  return {name:'of_estimate',scope:'run',description:'[run] Studio Single orbit. Inspect a sat: trial, then run against a second sat: reference or an uploaded OEM/SP3 file. Choose fit groups and an interior cutoff for held-out prediction. Empty fit compares only. Table and proposal take the original completed job. Review the proposed new satellite with of_commands preview, then commit at the returned revision.',
    inputSchema:{type:'object',required:['mode'],additionalProperties:false,properties:{
      mode:choice('inspect','run','table','proposal'),id:text('Trial sat: ID.'),reference:text('Reference sat: ID. Omit with file.'),
      file:{type:'object',additionalProperties:false,required:['name'],properties:{
        name:text('Local reference filename, no path.'),text:text('Inline UTF-8 contents.'),transfer:text('Completed reference upload.'),
        segment:{type:'integer',minimum:0,description:'Zero-based segment. Required if a file has multiple arcs.'}},
        oneOf:[{required:['text']},{required:['transfer']}]},
      fit:{type:'array',items:choice(...fitGroups),uniqueItems:true,description:'Fit state, drag area, solar area or seven empirical solar terms. Choose at most one of srp or ecom.'},
      start:epoch,end:epoch,cutoff:epoch,sigmaM:{type:'number',minimum:1e-9,description:'Position sigma per axis in m, default 1.'},
      stepSeconds:{type:'number',minimum:.001,description:'Default 60 s. Imported ephemerides use native epochs.'},
      job:text('Original completed estimation job.'),table:choice(...tables)}}};
}

const n=(id,unit='1')=>({id,name:id,type:'number',unit});
const text=id=>({id,name:id,type:'text'});
const time=id=>({id,name:id,type:'time',unit:'ms'});
const table=(id,columns,rows)=>({id,columns,rows});
const at=(p,id)=>p.records.find(r=>'sat:'+r[0]===id);
const key=(p,id,reference)=>JSON.stringify([p.epoch??p.start,p.start,p.end,at(p,id),reference&&at(p,reference)]);

export function estimationTables(result){
  const {samples,training,prediction,fit,fitCount}=result;
  const axes=['3d','Radial','Along','Normal'];
  const names=prefix=>axes.slice(prefix==='sigma'?1:0).map(axis=>prefix+axis+'M');
  const channels=['initial',...(fit?['solution','sigma']:[])];
  const residualKeys=channels.map(names);
  function* residuals(){
    for(const [i,s] of samples.entries()){
      const row={time:s.t,arc:i<fitCount?'training':fit?'prediction':'comparison'};
      channels.forEach((id,k)=>residualKeys[k].forEach((key,j)=>{row[key]=s[id][j]}));
      yield row;
    }
  }
  const summary=(arc,value)=>({arc,count:value.count,initialRmsM:value.initial,solutionRmsM:value.solution??null});
  const parameters=fit?.parameters??[];
  return [table('summary',[text('arc'),n('count'),n('initialRmsM','m'),n('solutionRmsM','m')],
      fit?[summary('training',training),summary('prediction',prediction)]:[summary('comparison',prediction)]),
    {...table('residuals',[time('time'),text('arc'),...residualKeys.flat().map(k=>n(k,'m'))],residuals()),time:'time'},
    table('parameters',[text('name'),text('unit'),n('initial'),n('value'),n('sigma'),n('prior')],
      parameters.map(({name,unit,initial,value,sigma,prior})=>({name,unit,initial,value,sigma,prior:prior??null}))),
    table('covariance',[text('row'),text('column'),text('rowUnit'),text('columnUnit'),n('value')],
      parameters.flatMap((r,i)=>parameters.map((c,j)=>({row:r.name,column:c.name,rowUnit:r.unit,columnUnit:c.unit,value:fit.covariance[i][j]})))),
    table('history',[n('iteration'),n('rmsM','m')],(fit?.history??[]).map((rmsM,iteration)=>({iteration,rmsM})))];
}

async function solve(job,{trial,reference,file,segment,problem}){
  const [{nativeWorker,storeTables},{estimatedOrbitRecord}]=await Promise.all([
    import('./automation-campaign.mjs'),import('./orbit-estimation.mjs')]);
  const {name,start,end,epoch}=job.project,context={name,start,end,epoch};
  const {sigmaM,stepSeconds,fit}=job.input;
  function worker(action,payload){
    job.stage=action==='read'?'Reading reference arc':'Evaluating reference positions';
    return nativeWorker(job,'estimation-worker.mjs',{action,context,...payload},stage=>{
      job.stage=stage;
      job.progress=stage.startsWith('Propagating')?.82:Math.min(.75,job.progress+.06);
    },(code,message)=>problem('ESTIMATE_FAILED',message,action==='read'?'file':'fit',
      'Check overlap, cutoff, reference frame, fit parameters, and availability of later prediction epochs.'));
  }
  let arc;
  if(file){
    const {result:arcs}=await worker('read',{file});
    if(segment==null&&arcs.length!==1)throw problem('INVALID_ARGUMENT','The file has '+arcs.length+' arcs.','file.segment','Choose the zero-based segment index.');
    arc=arcs[segment??0];
    if(!arc||arc.type==='AEM')throw problem('INVALID_ARGUMENT','Select an orbit arc.','file.segment','Use a valid OEM or SP3 segment.');
  }
  // Match Studio's default file interval. When a reference is wholly outside
  // the scenario it still permits an independently dated validation arc.
  const overlap=arc&&arc.end>start&&arc.start<end;
  const request={trial,reference,arc,fileName:file?.name,
    start:job.input.start??(overlap?Math.max(start,arc.start):arc.start),
    end:job.input.end??(overlap?Math.min(end,arc.end):arc.end),
    stepSeconds,fit,cutoff:job.input.cutoff,sigmaM};
  const {manifest,result}=await worker('compare',{request});
  const {inputs,...run}=manifest;
  const {trial:trialInput,reference:refInput,...settings}=JSON.parse(inputs);
  const flags=arc?.windows?.filter(([a,b])=>b>=result.samples[0].t&&a<=result.samples.at(-1).t)??[];
  Object.assign(run,{state:'frozen',settings:{...run.settings,...settings},
    frames:result.frames,stop:result.fit?.stop,parameterEpoch:result.fit?.epoch,
    trial:result.initialName,reference:result.referenceName,flags,warnings:[
      ...(flags.length?['Flagged maneuver windows overlap the comparison. The estimator does not model those changes.']:[]),
      ...(result.fit&&result.prediction.solution>result.prediction.initial?['The fit worsened prediction on the held-out arc.']:[])]});
  const proposal=result.fit?estimatedOrbitRecord(result):undefined;
  return storeTables(job,estimationTables(result),run,proposal);
}

export async function executeEstimate(a,ctx){
  const {source,expected,signal,checkRevision,completed,current,begin,problem}=ctx;
  const {mode,id,reference}=a;
  const invalid=(message,path,hint='Inspect a trial by sat: ID and choose a different reference or OEM/SP3 file.')=>{
    throw problem('INVALID_ARGUMENT',message,path,hint);
  };
  const inputs={inspect:['id','reference'],run:['id','reference','file','start','end','stepSeconds','fit','cutoff','sigmaM','table'],
    table:['job','table'],proposal:['job']};
  if(!Object.hasOwn(inputs,mode))invalid('Choose a supported mode.','mode');
  for(const k of Object.keys(a))if(k!=='mode'&&!inputs[mode].includes(k))invalid('Remove '+k+' for '+mode+'.',k);
  if(a.table!=null&&!tables.includes(a.table))invalid('Unknown orbit estimate table.','table',tables.join(', '));
  if(mode==='table'||mode==='proposal'){
    const owner=completed(a.job);
    if(owner.type!=='orbitEstimate')invalid('Use the original completed estimation job.','job');
    if(mode==='table'){
      const {selectTable}=await import('./automation-campaign.mjs');
      signal.throwIfAborted();
      return begin('estimateTable',owner.project,a,j=>selectTable(j,owner,a.table??'summary'),undefined,{sources:[owner],revision:owner.revision});
    }
    checkRevision(expected);
    if(!current(owner))throw problem('STALE','The trial, reference or scenario interval changed.','job','Fit the current records before proposing an insertion.');
    const record=owner.campaign.proposal;
    if(!record)throw problem('NO_SOLUTION','This job compared trajectories without a fit.','job','Choose at least one supported fit group and a cutoff before the last epoch.');
    let local=owner.insertId;
    while(!local||at(source,'sat:'+local))local=String(3000000000+crypto.getRandomValues(new Uint32Array(1))[0]%1000000000);
    owner.insertId=local;
    const after=structuredClone(record);
    after[0]=local;
    const {run}=owner.campaign;
    return {revision:expected,job:a.job,run:run.revision,id:'sat:'+local,name:after[1],warnings:run.warnings,
      document:{version:1,commands:[{action:'replayEdit',changes:[{scope:'records',id:local,before:null,after}]}]},
      next:'Review of_commands preview and commit at this revision. A new orbit is inserted. The trial and reference stay unchanged.'};
  }
  const trial=at(source,id),ref=reference&&at(source,reference);
  if(!trial)invalid('Select the trial satellite.','id');
  if(reference&&(!ref||reference===id))invalid('Use a second satellite as the reference.','reference');
  const [{availableEstimates},{trajectoryBounds},{campaignFiles}]=await Promise.all([
    import('./orbit-estimation.mjs'),import('./trajectory.mjs'),import('./automation-campaign.mjs')]);
  signal.throwIfAborted();checkRevision(expected);
  const allowed=availableEstimates(trial);
  const bounds=[trial,ref].filter(Boolean).map(trajectoryBounds);
  const from=Math.max(source.start,...bounds.map(b=>b.analysisStart)),to=Math.min(source.end,...bounds.map(b=>b.end));
  const defaults={start:from,end:to,stepSeconds:60,sigmaM:1,cutoff:Math.round(from+Math.min(86400000,(to-from)/2))};
  if(mode==='inspect')return {id,name:trial[1],reference,available:allowed,defaults,tables,
    positionFit:trial[16]?.positionFit??null,
    usage:'Use fit: [] for comparison or a subset of available groups. Never combine srp and ecom. Fitted outputs include formal covariance. Use proposal on a completed fit to insert the estimate.'};
  if(!!ref===!!a.file)invalid('Supply exactly one reference or file.','reference');
  const fit=a.fit??[];
  if(!Array.isArray(fit)||fit.some(k=>!allowed.includes(k))||new Set(fit).size!==fit.length||fit.includes('srp')&&fit.includes('ecom'))
    invalid('Choose distinct compatible fit groups from inspect.','fit');
  const {start=a.file?undefined:from,end=a.file?undefined:to,stepSeconds=60,sigmaM=1,cutoff}=a;
  if(start!=null&&!Number.isSafeInteger(start)||end!=null&&!Number.isSafeInteger(end)||end<=start)
    invalid('Choose an increasing interval in UTC milliseconds.','end');
  if(!(stepSeconds>=.001))invalid('Supply a step of at least 0.001 seconds.','stepSeconds');
  if(!(sigmaM>=1e-9))invalid('Supply a positive uncertainty.','sigmaM');
  if(fit.length&&(!Number.isSafeInteger(cutoff)||cutoff<=start||cutoff>=end||cutoff<trial[2]))
    invalid('A fit needs an interior cutoff at or after the trial epoch.','cutoff','Keep later reference epochs for held-out prediction.');
  const file=a.file?campaignFiles([a.file],'reference',ctx)[0]:undefined;
  const segment=a.file?.segment;
  const input={mode,id,reference,fit,start,end,cutoff,sigmaM,stepSeconds,table:a.table,
    ...(file&&{file:{name:file.name,bytes:file.size,segment}})};
  const signature=key(source,id,reference);
  return begin('orbitEstimate',source,input,j=>solve(j,{trial,reference:ref,file,segment,problem}),undefined,
    {matches:p=>key(p,id,reference)===signature});
}
