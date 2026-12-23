// The local bridge needs only the operation schema. All study execution and
// promotion use the paired browser's native engineering and scenario modules.
export function engineeringTool(){
  const text=description=>({type:'string',minLength:1,description});
  const choice=(...values)=>({type:'string',enum:values});
  return {name:'of_engineering',scope:'run',description:'[run] Inspect, estimate and run a saved @engineering design campaign. Use of_job pause, then checkpoint or resume. Read additional tables with the original completed job. Preview a design and use its token, same revision, job and design for an explicit write-granted promotion to a separate scenario.',
    inputSchema:{type:'object',required:['mode'],additionalProperties:false,properties:{
      mode:choice('inspect','estimate','run','resume','checkpoint','table','preview','promote'),
      table:choice('summary','trials','gates','convergence','sensitivity','paired','designs'),
      pauseAfter:{type:'integer',minimum:1,description:'Pause after this many additional completed trials on run or resume, unless finished.'},
      job:text('Original engineering campaign job. For resume choose either job or transfer.'),
      transfer:text('Completed engineering checkpoint upload.'),
      design:text('Exact design name in a completed campaign.'),
      revision:text('Current scenario revision. Required for preview and promote.'),
      token:text('Exact receipt from the design preview. Required for promote.'),
      query:{type:'string',description:'Filter the input paths returned by inspect.'},
      offset:{type:'integer',minimum:0},count:{type:'integer',minimum:1}
    }}};
}

const tables=engineeringTool().inputSchema.properties.table.enum;
const domains=['operations','signals','vehicle','program','qualification','avionics','fleet'];
const protectedProgram=['requirements','reviews','budgets','gates'];
const unsafe=new Set(['__proto__','constructor','prototype','length']);
const objectiveKeys=new Set(['objective','meanObjective','rankObjective','worstObjective','tailMean','objectiveSd','objectiveSE','meanDelta','deltaSE']);
function units(config,key,channelUnits){
  if(objectiveKeys.has(key))key=config.study.objective;
  if(key.startsWith('calc_'))return channelUnits(config,key);
  const suffixes={Usd:'USD',Years:'yr',Days:'d',Krad:'krad',G:'g',Mpa:'MPa',Mm:'mm',Mm2:'mm²',Mm3:'mm³',Db:'dB',Dbi:'dBi',V:'V',A:'A',Hours:'h',Rad:'rad',Sec:'s'};
  const leaf=key.split('.').at(-1);
  const unit=Object.entries(suffixes).find(([ending])=>leaf.endsWith(ending))?.[1];
  return unit??channelUnits(config,leaf);
}

export function engineeringPaths(config,channelUnits,{query='',offset=0,count=50}={}){
  const rows=[],needle=query.toLowerCase();
  let total=0;
  function visit(x,path){
    if(x&&typeof x==='object'){
      for(const [key,value] of Object.entries(x)){
        if(unsafe.has(key)||key.includes('.')||path==='program'&&protectedProgram.includes(key))continue;
        visit(value,path+'.'+key);
      }
      return;
    }
    const type=typeof x;
    if(!['number','string','boolean'].includes(type)||!path.toLowerCase().includes(needle))return;
    if(total++>=offset&&rows.length<count)rows.push({path,type,baseline:x,...(type==='number'&&{unit:units(config,path,channelUnits)})});
  }
  for(const domain of domains)visit(config[domain],domain);
  return {offset,total,rows,next:offset+rows.length<total?offset+rows.length:null};
}

// Native trials include enabled formulas, dynamic subsystem metrics and the
// draw itself. Form a union so a failed trial cannot suppress later fields.
export function engineeringTables(study,config,channelUnits,pages={}){
  const {trials,experiment}=study;
  const designs=[],seen=new Set();
  const convert=(v,type)=>type==='number'?Number(v):type==='boolean'?v==='true':v;
  for(const trial of trials){
    if(seen.has(trial.design))continue;
    seen.add(trial.design);
    const row={design:trial.design};
    for(const p of experiment.parameters){
      const key='design.'+p.id;
      row[p.id]=Object.hasOwn(trial,key)?convert(trial[key],p.type):p.baseline;
    }
    designs.push(row);
  }
  return tables.map(id=>{
    const rows=id==='designs'?designs:study[id];
    const types=pages[id]?.types??new Map([['design','text']]);
    if(!pages[id])for(const row of rows)for(const key of Object.keys(row)){
      if(!types.get(key))types.set(key,row[key]==null?null:typeof row[key]==='string'?'text':typeof row[key]);
    }
    const columns=Array.from(types,([key,kind])=>{
      const type=kind??'number';
      // Verification rows have heterogeneous metrics. Their own units field
      // travels with the raw values, limits and margins.
      return {id:key,name:key,type,...(type==='number'&&{unit:units(config,key,channelUnits)})};
    });
    return pages[id]?{id,columns,packed:pages[id].packed}:{id,columns,rows};
  });
}

function runBatch(job,{project,config,restore,createBatch,sink}){
  const {signal}=job.controller;
  signal.throwIfAborted();
  job.stage='Starting engineering workers';
  return new Promise((resolve,reject)=>{
    function progress({progress,completed,total,name}){
      Object.assign(job,{progress,completed,total,stage:'Paired trials · '+name});
      if(completed<total&&job.input.pauseAfter&&completed-(restore?.completed??0)>=job.input.pauseAfter)job.pauseTrade();
    }
    function clear(){delete job.pauseTrade;signal.removeEventListener('abort',abort)}
    function abort(){clear();batch.cancel();reject(signal.reason)}
    const batch=createBatch({project,config,restore,sink,progress,done(study){clear();resolve(study)},fail(error){clear();reject(error)}});
    job.pauseTrade=()=>{
      job.saved=batch.snapshot();
      clear();batch.cancel();job.stage='Paused at '+job.saved.completed+' completed trials';
      resolve(null);
    };
    signal.addEventListener('abort',abort,{once:true});
  });
}

const digest=(sha,data)=>sha(new TextEncoder().encode(JSON.stringify(data)));
export async function executeEngineering(a,{source,expected,signal,transfers,check,checkRevision,lookup,completed,current,begin,problem,publish}){
  const invalid=(message,path='mode',hint='Inspect the saved engineering study and its supported actions.')=>{throw problem('INVALID_ARGUMENT',message,path,hint)};
  const priorJob=paused=>{
    const prior=paused?lookup(a.job):completed(a.job);
    if(prior.type!=='engineeringCampaign'||paused&&prior.state!=='paused')
      invalid('Choose a '+(paused?'paused':'completed')+' engineering campaign.','job','Use of_job to inspect the original campaign.');
    return prior;
  };
  if(a.table&&!tables.includes(a.table))invalid('Unknown campaign table.','table');
  if(a.pauseAfter!=null&&(!Number.isSafeInteger(a.pauseAfter)||a.pauseAfter<1||!['run','resume'].includes(a.mode)))
    invalid('Use a positive pause interval for run or resume.','pauseAfter');
  if(a.mode==='table'){
    const prior=priorJob(false),{selectTable}=await import('./automation-campaign.mjs');
    signal.throwIfAborted();
    return begin('engineeringTable',prior.project,a,j=>selectTable(j,prior,a.table??'summary'),undefined,{sources:[prior],revision:prior.revision});
  }
  const {localSha256}=await import('./local-sha256.mjs');
  signal.throwIfAborted();
  if(a.mode==='checkpoint'){
    check('export');
    const prior=priorJob(true);
    const state=prior.saved;
    const {engineeringCheckpoint}=await import('./engineering-pages.mjs');
    const {file}=await engineeringCheckpoint(state,signal);
    return {name:'engineering-checkpoint.json',completed:state.completed,total:state.total,...transfers.downloadBlob(file,'checkpoint',signal)};
  }
  const config=source.workspace?.engineering;
  if(!config)invalid('This scenario has no saved mission engineering model.','source','Read of_catalog studyConfig and submit the engineering configureStudy example with of_commands.');
  const [{engineeringInputs,createBatch},{engineeringExperiment,engineeringDesign,engineeringChanges,promoteEngineeringDesign,tradeChoices},
    {channelUnits},{checkEngineering},{studyRun},{storeTables}]=await Promise.all([
    import('./engineering-batch.mjs'),import('./engineering-trades.mjs'),import('./engineering-design.mjs'),
    import('./engineering-mission.mjs'),import('./run-manifest.mjs'),import('./automation-campaign.mjs')]);
  signal.throwIfAborted();checkRevision(expected);
  const fresh=prior=>{
    if(!current(prior))throw problem('STALE','Engineering inputs have changed.','job','Restore the original mission or run a new campaign.');
  };
  if(a.mode==='preview'||a.mode==='promote'){
    checkRevision(a.revision);
    if(a.mode==='promote')check('write');
    const prior=priorJob(false);fresh(prior);
    const score=prior.scores.get(a.design);
    if(!score)invalid('Unknown design.','design','Use the exact design name from the campaign summary.');
    if(a.mode==='preview'){
      const selected=engineeringDesign(config,a.design);
      const changes=engineeringChanges(prior.campaign.run.settings.experiment,config,selected);
      const token=Array.from(crypto.getRandomValues(new Uint8Array(18)),v=>v.toString(16).padStart(2,'0')).join('');
      prior.receipt={design:a.design,revision:a.revision,token};
      return {job:a.job,...prior.receipt,changes,score,name:(source.name+' · '+a.design).slice(0,120),
        warning:score.feasible?null:'Design is not qualified. Inspect its status, convergence, trial gates and reasons before use.',
        effect:'Open as a separate scenario without prior reports or runs. Undo restores the original.'};
    }
    const receipt=prior.receipt;
    if(!receipt||receipt.token!==a.token||receipt.design!==a.design||receipt.revision!==a.revision)
      invalid('Missing or mismatched preview token.','token','Preview this design on the current scenario revision and use its latest token.');
    const scenario=await publish(promoteEngineeringDesign(source,config,a.design),a.revision,signal);
    delete prior.receipt;
    return {scenario,design:a.design,sourceJob:prior.id,score};
  }
  if(a.mode==='inspect'){
    return {source:'@engineering',spacecraft:'sat:'+config.spacecraft,study:config.study,choices:tradeChoices,tables,
      paths:engineeringPaths(config,channelUnits,a),
      edit:{action:'configureStudy',domain:'engineering',mode:'update',source:'@engineering',spec:{study:{
        draws:4,sampler:'SHA-256',alternatives:[{enabled:true,name:'Battery',path:'vehicle.battery.capacityWh',value:'240'}],
        uncertainties:[{enabled:true,path:'vehicle.battery.initialPct',distribution:'uniform',low:70,high:85,group:'',rho:0}],
        criteria:[{metric:'minBatteryPct',operator:'atLeast',limit:65}]}}},
      usage:'Group alternative edits by name. For grid or Latin hypercube supply study.variables rows {enabled,path,low,high}. See the trials table for available summary metrics.'};
  }
  if(!['run','estimate','resume'].includes(a.mode))invalid('Unknown engineering action.');
  if(a.mode!=='resume'&&(a.job||a.transfer))invalid('Use resume to continue a paused campaign.');
  checkEngineering(source,config);
  const project=engineeringInputs(source,config),experiment=engineeringExperiment(config,project),{estimate}=experiment;
  const deps=[...project.records.map(r=>'sat:'+r[0]),...project.targets.map(t=>'point:'+t.id),config.installationId];
  const {inputs,...run}=studyRun(source,'engineeringCampaign','@engineering',[project,config],deps,{
    experiment,stepSeconds:config.operations.timing.stepS,durationSeconds:config.operations.timing.durationS,
    offsetSeconds:config.operations.timing.offsetS,inputSha256:digest(localSha256,[project,config])});
  if(a.mode==='estimate')return {estimate,run,tables};
  const {createEngineeringPages,engineeringCheckpoint,readEngineeringCheckpoint}=await import('./engineering-pages.mjs');
  let restore;
  if(a.mode==='resume'){
    if(!!a.job===!!a.transfer)invalid('Supply exactly one paused campaign job or checkpoint upload.','job');
    if(a.job){
      const prior=priorJob(true);fresh(prior);
      restore=prior.saved;
      run.settings.checkpointSha256=(await engineeringCheckpoint(restore,signal,false)).sha256;
    }else{
      const {blob}=transfers.uploaded(a.transfer,'checkpoint',signal);
      try{
        const archive=await readEngineeringCheckpoint(blob,signal);
        restore=archive.restore;
        run.settings.checkpointSha256=archive.sha256;
      }catch{
        signal.throwIfAborted();
        invalid('Invalid or damaged engineering checkpoint.','transfer','Upload the unmodified engineering checkpoint JSON.');
      }
      if(restore.hash!==run.settings.inputSha256||restore.total!==estimate.evaluations)
        throw problem('STALE','The checkpoint does not match this campaign.','transfer','Restore the exact saved inputs before resuming.');
    }
    run.settings.resumedTrials=restore.completed;
  }
  signal.throwIfAborted();checkRevision(expected);
  const matches=p=>p.epoch===source.epoch&&JSON.stringify([engineeringInputs(p,p.workspace.engineering),p.workspace.engineering])===inputs;
  const completedCount=restore?.completed??0;
  return begin('engineeringCampaign',source,a,async job=>{
    const sink=createEngineeringPages(config.study,restore);
    const study=await runBatch(job,{project,config,restore,createBatch,sink});
    if(!study)return {paused:true};
    job.stage='Packing trial and verification pages';
    const {tables:pages,paging}=await sink.pack(job.controller.signal);
    run.paging=paging;
    job.scores=new Map(study.summary.map(r=>[r.design,r]));
    return storeTables(job,engineeringTables(study,config,channelUnits,pages),run);
  },estimate,{total:estimate.evaluations,completed:completedCount,progress:completedCount/estimate.evaluations,matches});
}
