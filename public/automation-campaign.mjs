// Only the schema loads in the bridge. Numerical modules run in browser workers.
export function campaignTool(){
  const string=description=>({type:'string',minLength:1,description});
  const choice=(...values)=>({type:'string',enum:values});
  const list=(items,minItems=1)=>({type:'array',items,minItems});
  const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
  const number={type:'number'},positive={type:'integer',minimum:1};
  const inputFile=object({name:string('Local file name with extension'),text:string('Inline UTF-8 contents'),
    transfer:string('A completed project or reference upload. Supply either transfer or text.')},['name']);
  inputFile.oneOf=[{required:['text']},{required:['transfer']}];
  const key=string('Use a key from inspect.');
  const profile=object({
    name:string('Profile name'),referenceId:string('Local spacecraft ID without sat:'),iterations:positive,
    controls:list(object({key,min:number,max:number,step:number},['key','min','max','step'])),
    goals:list(object({key,target:number,tolerance:number,uid:positive},['key','target','tolerance'])),
    paths:list(object({key,limit:number,tolerance:number,stepSeconds:number,relation:choice('min','max'),uid:positive},
      ['key','limit','tolerance','stepSeconds','relation']),0),
    shooting:object({uids:list(positive),positionKm:number,velocityKmS:number},['uids'])
  },['controls','goals']);
  return {name:'of_campaign',scope:'run',
    description:'[run] Inspect a sat: ID for controls, goals and saved profile. Supply reference for a rendezvous template. Start targeting with id and optional profile, or forecast with OEM/SP3 references and optional exported scenarios (default current). Use table + original job for other frozen tables. Proposal returns a guarded document for a successful current correction. Review with of_commands preview before commit.',
    inputSchema:object({mode:choice('inspect','targeting','forecast','table','proposal'),id:string('Spacecraft object ID with sat: prefix'),
      reference:string('Optional sat: ID of the rendezvous target for inspect.'),profile,scenarios:list(inputFile),references:list(inputFile),
      aliases:{type:'string',description:'Pairs spacecraft name = reference name separated by commas or newlines.'},
      recovery:choice('none','fit25','end9'),job:string('Original completed targeting or forecast job.'),
      table:choice('summary','goals','controls','history','paths','continuity','checks','issues','gaps')
    },['mode'])};
}

const number=(id,unit='1',name=id)=>({id,name,type:'number',unit:unit||'1'});
const time=id=>({id,name:id,type:'time',unit:'ms'});
const text=id=>({id,name:id,type:'text'});
const flag=id=>({id,name:id,type:'boolean'});
const table=(id,columns,rows)=>({id,columns,rows});
const massUnits={initialKg:'kg',finalKg:'kg',remainingKg:'kg',consumedKg:'kg',deltaVMps:'m/s',
  balanceErrorKg:'kg',rocketEquationErrorKg:'kg'};
const normalized=(keys,row)=>Object.fromEntries(keys.map(k=>[k,row[k]??null]));

export function correctionTables(result,{profile,controls,measures}){
  const unit=field=>measures.find(m=>m.key===field.key).unit;
  const controlUnit=c=>controls.find(other=>other.key===c.key).unit;
  const massKeys=Object.keys(massUnits);
  const summary=[flag('success'),text('reason'),number('iterations'),number('evaluations'),number('rank'),
    number('searchNorm'),...massKeys.map(k=>number(k,massUnits[k]))];
  const info={success:result.success,reason:result.reason,iterations:result.history.length-1,evaluations:result.evaluations,
    rank:result.rank,searchNorm:result.norm,...normalized(massKeys,result.mass)};
  // A multiple-shooting search history includes temporary independent states.
  // The goals below come from replay through the unbroken physical trajectory.
  const goals=profile.goals.map((g,i)=>({index:i,key:g.key,unit:unit(g),uid:g.uid??null,target:g.target,tolerance:g.tolerance,
    measured:result.measured[i],residual:result.residuals[i],scaled:result.scaled[i],pass:Math.abs(result.scaled[i])<=1}));
  const settings=profile.controls.map((c,i)=>{
    const d=result.diagnostics[i];
    return {index:i,key:c.key,unit:controlUnit(c),min:c.min,max:c.max,step:c.step,initial:result.history[0].x[i],
      solved:result.x[i],sensitivity:d?.sensitivity??null,independent:d?.independent??null,response:d?.response??null};
  });
  const history=[number('iteration'),number('norm'),number('worstScaled')];
  const derived=[];
  const series=(array,i,name,unit,key,final)=>{
    const id=name+'_'+i;
    const column=number(id,unit,name+' '+key+' ['+i+']');
    derived.push({array,i,id});history.push(column);summary.push(column);info[id]=final;
  };
  for(const c of settings)series('x',c.index,'control',c.unit,c.key,c.solved);
  for(const g of goals){
    series('measured',g.index,'measured',g.unit,g.key,g.measured);
    series('residuals',g.index,'residual',g.unit,g.key,g.residual);
  }
  function* iterations(){
    for(const [iteration,state] of result.history.entries()){
      const row={iteration,norm:state.norm,worstScaled:state.worstScaled};
      for(const {array,i,id} of derived)row[id]=state[array][i];
      yield row;
    }
  }
  const components=['dx','dy','dz','dvx','dvy','dvz'];
  return [
    table('summary',summary,[info]),
    table('goals',[number('index'),text('key'),text('unit'),number('uid'),number('target'),number('tolerance'),number('measured'),
      number('residual'),number('scaled'),flag('pass')],goals),
    table('controls',[number('index'),text('key'),text('unit'),number('min'),number('max'),number('step'),number('initial'),
      number('solved'),number('sensitivity'),flag('independent'),number('response')],settings),
    table('history',history,iterations()),
    table('paths',[text('key'),text('unit'),number('uid'),text('relation'),number('limit'),number('tolerance'),number('stepSeconds','s'),
      time('time'),number('samples'),number('value'),number('excess'),number('violation'),number('scaled'),flag('pass')],
      result.paths.map(p=>({...p,unit:unit(p),uid:p.uid??null}))),
    table('continuity',[number('uid'),time('time'),number('positionKm','km'),number('velocityKmS','km/s'),flag('pass'),
      ...components.map((k,i)=>number(k,i<3?'km':'km/s'))],result.continuity.map(({defect,...node})=>({
        ...node,...Object.fromEntries(components.map((k,i)=>[k,defect[i]]))})))
  ];
}

export function forecastTables({rows,issues}){
  const identity=[text('file'),text('scenario'),text('id'),text('name'),text('reference'),text('provider'),time('start')];
  const common=r=>({file:r.file,scenario:r.scenario,id:'sat:'+r.id,name:r.name,reference:r.reference,provider:r.provider,start:r.start});
  const dates=[1,3,7];
  function* summaries(){
    for(const r of rows){
      const d=r.diagnostics;
      const item={...common(r),missingStart:d.missingStart,overlap:d.overlap,gaps:d.gaps.length,recovery:d.recovery,
        scored:r.checks.filter(c=>Number.isFinite(c.metres)).length};
      for(const day of dates)item['day'+day+'M']=r.checks.find(c=>c.day===day)?.metres??null;
      yield item;
    }
  }
  function* checks(){
    for(const r of rows)for(const c of r.checks){
      const q=c.recovered;
      yield {...common(r),day:c.day,time:c.t,metres:c.metres??null,product:c.file??null,flags:c.flags,gaps:c.gaps,
        error:c.error??null,cutoff:q?.cutoff??null,method:q?.method??null,seconds:q?.seconds??null,recoveredM:q?.metres??null,
        recoveryError:c.recoveryError??null,count:q?.count??null,firstTime:q?.firstTime??null,rmsM:q?.rmsM??null,
        peakM:q?.peakM??null,peakTime:q?.peakTime??null};
    }
  }
  function* gaps(){
    for(const r of rows)for(const g of r.diagnostics.gaps){
      yield {...common(r),...normalized(['before','after','from','to','spanSeconds','beforeM','afterM','error',
        'preStart','bridgeM','bridgeError','recoveryError'],g),method:g.recovery?.method??null,
        samples:g.recovery?.samples??null,cutoff:g.recovery?.time??null};
    }
  }
  return [
    table('summary',[...identity,flag('missingStart'),flag('overlap'),number('gaps'),text('recovery'),number('scored'),
      ...dates.map(d=>number('day'+d+'M','m'))],summaries()),
    table('checks',[...identity,number('day','d'),time('time'),number('metres','m'),text('product'),number('flags'),number('gaps'),
      text('error'),time('cutoff'),text('method'),number('seconds','s'),number('recoveredM','m'),text('recoveryError'),
      number('count'),time('firstTime'),number('rmsM','m'),number('peakM','m'),time('peakTime')],checks()),
    table('gaps',[...identity,time('before'),time('after'),text('from'),text('to'),number('spanSeconds','s'),number('beforeM','m'),
      number('afterM','m'),text('error'),time('preStart'),number('bridgeM','m'),text('bridgeError'),text('recoveryError'),
      text('method'),number('samples'),time('cutoff')],gaps()),
    table('issues',[text('file'),text('name'),text('error')],issues.map(row=>normalized(['file','name','error'],row)))
  ];
}

async function store(job,tables,run,proposal){
  const {revisionKey}=await import('./run-manifest.mjs');
  const saved=[];
  let tick=performance.now();
  job.stage='Preparing result tables';
  for(const {id,columns,rows,time,packed} of tables){
    if(packed){
      saved.push({id,columns,time,total:packed.total,chunks:packed.chunks,revision:revisionKey(run.revision,id)});
      continue;
    }
    const chunks=[];
    const pageSize=Math.max(1,Math.min(512,Math.floor(16384/columns.length)));
    let total=0,page=[];
    function flush(){
      if(!page.length)return;
      chunks.push({offset:total,count:page.length,blob:new Blob([JSON.stringify(page)],{type:'application/json'})});
      total+=page.length;page=[];
    }
    for(const row of rows){
      job.controller.signal.throwIfAborted();
      page.push(row);
      if(page.length===pageSize)flush();
      if(performance.now()-tick>12){
        await new Promise(resolve=>setTimeout(resolve,0));
        tick=performance.now();
      }
    }
    flush();
    saved.push({id,total,columns,chunks,time,revision:revisionKey(run.revision,id)});
  }
  job.campaign={run,saved,proposal};
  job.stage='Result tables ready';
  return select(job,job,job.input.table??'summary');
}
function select(job,owner,id){
  const {run,saved}=owner.campaign;
  const {columns,chunks,total,revision,time}=saved.find(t=>t.id===id);
  job.chunks=chunks;
  return {kind:owner.type,selected:id,total,keys:columns.map(c=>c.id),run,
    tables:saved.map(({id,total})=>({id,total})),table:{columns,epoch:run.epoch,run,revision,...(time&&{time})}};
}

const targetTables=['summary','goals','controls','history','paths','continuity'];
const replayTables=['summary','checks','gaps','issues'];
function tableChoice(id,mode,problem){
  const choices=mode==='targeting'?targetTables:replayTables;
  if(!choices.includes(id))throw problem('INVALID_ARGUMENT','A '+mode+' run has no '+id+' table.','table',
    'Choose '+choices.join(', ')+'.');
}

async function nativeWorker(job,name,input,progress,problem){
  const {budgetWorker}=await import('./compute-settings.mjs');
  const {signal}=job.controller;
  signal.throwIfAborted();
  const worker=budgetWorker(new URL('./'+name,import.meta.url),'Campaign · '+job.type,{workerMiB:96,final:d=>!!(d.result||d.error)});
  let abort;
  try{
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal.addEventListener('abort',abort,{once:true});
      worker.onerror=worker.onmessageerror=e=>reject(Error(e.message||'Failed to read campaign results.'));
      worker.onmessage=({data})=>{
        if(data.error)return reject(problem('CAMPAIGN_FAILED',data.error,job.type==='targeting'?'profile':'references',
          job.type==='targeting'?'Check the controls, bounds, sequence and reference in inspect.':'Check names, frames, dates and aliases. Use a plain SP3 or KVN OEM file.'));
        if(data.result)return resolve(data);
        progress(data.progress);
      };
      worker.postMessage(input);
    });
  }finally{
    signal.removeEventListener('abort',abort);
    worker.terminate();
  }
}

const context=p=>({name:p.name,epoch:p.epoch??p.start,start:p.start,end:p.end});
const locate=(p,id)=>p.records.find(record=>'sat:'+record[0]===id);
const currentKey=(p,id,ref)=>JSON.stringify([p.epoch??p.start,p.start,p.end,locate(p,id),ref&&locate(p,ref)]);
const replayKey=p=>JSON.stringify([p.epoch??p.start,p.start,p.end,p.records]);
const fileInfo=f=>({name:f.name,bytes:f.size});

function files(entries,kind,{transfers,signal,problem}){
  const names=new Set(),path=kind==='project'?'scenarios':'references';
  if(!entries?.length)throw problem('INVALID_ARGUMENT','Choose at least one '+kind+' file.',path,
    'Supply an array of {name,text} or {name,transfer} entries.');
  return entries.map((entry,i)=>{
    const {name,text,transfer}=entry,field=path+'['+i+']';
    if((text==null)===(transfer==null))throw problem('INVALID_ARGUMENT','Supply exactly one of text and transfer.',field);
    if(!name.trim()||/[\\/\r\n]/.test(name)||/\.gz$/i.test(name)||names.has(name))
      throw problem('INVALID_ARGUMENT','Use distinct uncompressed file names without directory paths.',field+'.name',
        'Supply a short file name and UTF-8 text. Decompress gzip before upload.');
    names.add(name);
    const contents=transfer?transfers.uploaded(transfer,kind,signal).blob:text;
    return new File([contents],name,{type:'text/plain'});
  });
}
async function forecastJob(job,request,problem){
  if(!request.scenarios){
    const {exportScenario}=await import('./scenarios.mjs');
    job.controller.signal.throwIfAborted();
    // The file remains local to this paired browser. The response carries only digests and metadata.
    const data=exportScenario(job.project,{includePrivate:true});
    request.scenarios=[new File([data],'active.json',{type:'application/json'})];
  }
  const count=request.references.length,scenarios=request.scenarios.length;
  let read=0;
  job.stage='Hashing forecast inputs';
  const {manifest,result}=await nativeWorker(job,'estimation-worker.mjs',{action:'replay',context:context(job.project),request},stage=>{
    job.stage=stage;
    const match=/^Scenario (\d+)/.exec(stage);
    const progress=match?.[1] ? .25+.7*(Number(match[1])-1)/scenarios : .25*Math.min(++read/count,1);
    job.progress=Math.max(job.progress,progress);
  },problem);
  const {inputs,...run}=manifest;
  run.files=JSON.parse(inputs);
  run.origin=job.input.scenarios?'uploaded':'active';
  run.issues=result.issues.length;
  run.cases=result.rows.length;
  run.scored=result.rows.reduce((sum,r)=>sum+r.checks.filter(c=>Number.isFinite(c.metres)).length,0);
  run.horizonsDays=[1,3,7];
  return store(job,forecastTables(result),run);
}
async function targetingJob(job,plan,problem){
  const {studyRun}=await import('./run-manifest.mjs');
  const {record,reference,profile}=plan;
  const request={record,profile,reference};
  const {inputs,...run}=studyRun(job.project,'sequence','@mission:correction',request,
    ['sat:'+record[0],reference&&'sat:'+reference[0]],{frame:'TEME',epoch:record[2],referenceEpoch:reference?.[2]});
  run.profile=profile;
  job.stage='Starting differential correction';
  const {result}=await nativeWorker(job,'mission-target-editor.mjs',request,step=>{
    job.progress=.95*step.iteration/profile.iterations;
    job.stage='Correction '+step.iteration+' · '+step.evaluations+' evaluations';
  },problem);
  Object.assign(run,{success:result.success,reason:result.reason,bounds:result.bounds,reference:result.reference,
    validation:'Goals and sampled paths evaluated by continuous replay. Shooting defects are tested per component.'});
  return store(job,correctionTables(result,plan),run,result.success?result.record:undefined);
}
async function proposal(owner,{current,source,checkRevision,expected,signal,problem}){
  const {recordedDigest}=await import('./script-program.mjs');
  signal.throwIfAborted();
  checkRevision(expected);
  if(!current(owner))throw problem('STALE','The correction inputs changed.','job','Rerun targeting on the current spacecraft.');
  const record=owner.campaign?.proposal;
  if(!record)throw problem('NO_SOLUTION','A successful correction is required.','job',
    'Review goals, paths, shooting defects and control bounds. Rerun targeting before requesting a proposal.');
  const id=record[0],before=recordedDigest(locate(source,'sat:'+id));
  const edit={action:'replayEdit',changes:[{scope:'records',id,before,after:record}]};
  return {revision:expected,job:owner.id,run:owner.campaign.run.revision,
    document:{version:1,commands:[edit]},next:'Review this document with of_commands preview before commit. The original job remains frozen.'};
}

export async function executeCampaign(a,ctx){
  const {source,expected,signal,check,checkRevision,completed,begin,problem}=ctx;
  check('run');
  signal.throwIfAborted();
  const {mode,id,table,job}=a;
  const inputs={inspect:['id','reference'],targeting:['id','profile','table'],forecast:['references','scenarios','aliases','recovery','table'],
    table:['job','table'],proposal:['job']};
  for(const k of Object.keys(a))if(k!=='mode'&&!inputs[mode].includes(k))
    throw problem('INVALID_ARGUMENT','Remove '+k+' for '+mode+'.',k,'Use mode and '+inputs[mode].join(', ')+'.');
  if(mode==='table'||mode==='proposal'){
    if(!job)throw problem('INVALID_ARGUMENT','Supply the original campaign job ID.','job');
    const owner=completed(job);
    if(!['targeting','forecast'].includes(owner.type))throw problem('INVALID_ARGUMENT','Use the original targeting or forecast job.','job');
    if(mode==='proposal')return proposal(owner,ctx);
    tableChoice(table,owner.type,problem);
    return begin('campaignTable',owner.project,a,j=>select(j,owner,table),undefined,{sources:[owner],revision:owner.revision});
  }
  if(mode==='forecast'){
    tableChoice(table??'summary',mode,problem);
    const references=files(a.references,'reference',ctx);
    const scenarios=a.scenarios&&files(a.scenarios,'project',ctx);
    const {aliases='',recovery='none'}=a;
    const metadata={mode,table,aliases,recovery,references:references.map(fileInfo),scenarios:scenarios?.map(fileInfo)};
    const estimate={scenarioFiles:scenarios?.length??1,referenceFiles:references.length,
      uploadedBytes:[...references,...(scenarios??[])].reduce((sum,f)=>sum+f.size,0)};
    const key=scenarios?null:replayKey(source);
    checkRevision(expected);
    return begin(mode,source,metadata,j=>forecastJob(j,{references,scenarios,aliases,recovery},problem),estimate,
      {matches:p=>key===null||key===replayKey(p)});
  }
  const record=locate(source,id);
  if(!record?.[16]?.sequence?.segments?.length)throw problem('NO_SEQUENCE','Choose a satellite with a mission sequence.','id',
    'Insert an ideal vehicle with sequence.segments or use the mission editor. Include the sat: prefix.');
  const [{targetControls,rendezvousProfile,correctionSize},{goalFields,normalizeTargeting,linkedKey}]=await Promise.all([
    import('./mission-targeting.mjs'),import('./mission-stops.mjs')]);
  signal.throwIfAborted();
  checkRevision(expected);
  const {segments,targeting:saved}=record[16].sequence;
  const controls=targetControls(record).map(f=>normalized(['key','title','unit','value','min','max','step','frame'],f));
  const measures=Object.entries(goalFields).map(([key,[name,unit,tolerance,period]])=>({key,name,unit,tolerance,period,
    path:!period,requiresReference:linkedKey(key)}));
  if(mode==='inspect'){
    const info={id,name:record[1],profile:saved??null,controls,measures,segments:segments.map(s=>normalized(['uid','name','type'],s))};
    if(a.reference){
      const ref=locate(source,a.reference);
      if(!ref||ref===record)throw problem('INVALID_ARGUMENT','Select a different spacecraft with its sat: ID.','reference');
      try{info.rendezvous=rendezvousProfile(record,ref[0]);}
      catch(error){throw problem('INVALID_PROFILE',error.message,'reference','Inspect the sequence and add two impulses with an intervening coast.');}
    }
    return info;
  }
  tableChoice(table??'summary',mode,problem);
  let profile;
  const supplied=a.profile??saved;
  if(!supplied)throw problem('NO_PROFILE','This design has no saved targeting profile.','profile','Use inspect and submit controls and goals.');
  try{profile=normalizeTargeting(supplied);}
  catch(error){throw problem('INVALID_PROFILE',error.message,'profile','Use inspect for the available controls, measures, units and segment UIDs.');}
  const ref=profile.referenceId?'sat:'+profile.referenceId:null;
  const reference=ref?locate(source,ref):undefined;
  if(ref&&(!reference||reference===record))throw problem('INVALID_PROFILE','Choose a different reference spacecraft.','profile.referenceId',
    'Use the local ID without the sat: prefix.');
  const key=currentKey(source,id,ref);
  return begin(mode,source,a,j=>targetingJob(j,{record,reference,controls,measures,profile},problem),correctionSize(profile),
    {matches:p=>key===currentKey(p,id,ref)});
}

export {store as storeTables,select as selectTable,nativeWorker,files as campaignFiles};
