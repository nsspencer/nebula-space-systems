// Data-only discovery on Node. No access to browser files, saved project
// libraries, or workers until a granted browser session executes a command.
const string=description=>({type:'string',minLength:1,description});
const choice=(...values)=>({type:'string',enum:values});
const utc={type:'integer',description:'UTC Unix milliseconds.'};
const pageFields={offset:{type:'integer',minimum:0},count:{type:'integer',minimum:1}};
const revision=string('Current of_status revision. Required for edits.');
const transfer=string('Verified upload ID from of_transfer finish.');
const tool=(name,scope,description,properties,required)=>({name,scope,description:'['+scope+'] '+description,
  inputSchema:{type:'object',additionalProperties:false,properties,required}});
const versionActions={
  versions:['offset','count','label'],save:['revision','label'],copy:['revision','label','scenarioName'],
  reopen:['revision','versionId'],importVersion:['revision','transfer'],
  exportVersion:['versionId','private'],removeVersion:['revision','versionId']
};

export function artifactTools(){
  return structuredClone([
    tool('of_portable','read','Save immutable full Studio versions in this session only. Use versions to list. With write and revision, save the current project, copy to save and activate a new project, importVersion from a project upload, reopen a version as a fresh project or removeVersion. Use exportVersion with export for .ofstudio.json. For OFP1 pack with run and export. Both downloads default to orbit-only. Use private:true for full data and checkpoint:true with pack to include a current study. For an OFP1 upload (write), inspect the index or page parts, verify the payload, then open with revision and inspected indexSha256. Set restoreCheckpoint:true with run to resume a packaged study. History lists OFP1 opens. Disconnect discards session versions.',{
      action:choice('pack','previewResults','inspect','parts','verify','open','history',...Object.keys(versionActions)),revision,transfer,
      previewSha256:string('For pack with shared axes only. Review the most recent previewResults result in this session and provide its digest with the identical ordered selection.'),
      label:{type:'string',maxLength:100,description:'Studio version label for save or copy. Optional exact filter for versions.'},
      versionId:string('Immutable ID from versions. Required for reopen, removeVersion and exportVersion.'),
      scenarioName:{...string('Optional project name for copy. Default appends " copy".'),maxLength:120},
      private:{type:'boolean'},checkpoint:{type:'boolean'},restoreCheckpoint:{type:'boolean'},
      results:{type:'array',minItems:1,description:'Pack only these Custom Analysis outputs as independent datasets in a blank project. Shares values, field IDs, units, frames and times. Omits scripts, inputs and run metadata. Incompatible with private and checkpoint.',
        items:{type:'object',additionalProperties:false,required:['run','output'],
          properties:{run:string('Saved analysis run ID.'),output:string('Output port ID from this run.'),
            includeAxes:{type:'boolean',description:'Off by default. Shares all coordinate values, including text, locations and times even at masked data points. Use previewResults with run and export, review ranges, then pack with previewSha256.'}}}},
      indexSha256:string('Index digest from inspect. Required for open.'),
      expandedBytes:{type:'integer',minimum:0,description:'Optional expected expanded byte count from inspect.'},...pageFields
    },['action']),
    tool('of_arc','run','Estimate or start a browser trajectory export with run and export grants. Use an existing sat: ID. Provide objectId for OEM. CZML uses ITRF. Default interval is the available scenario and trajectory intersection. Start returns a job. Poll of_job, then download of_results.summary.file with of_transfer. The same summary includes frame, timing and source provenance.',{
      action:choice('estimate','start'),id:string('Studio satellite ID such as sat:3000000701.'),
      format:choice('OEM','CZML'),revision,frame:choice('TEME','GCRF','EME2000','ITRF','ECEF'),
      objectId:string('Exchange identifier. Required for OEM.'),
      start:utc,end:utc,created:{...utc,description:'OEM file creation time. Supply a fixed timestamp for byte-identical replay.'},
      stepSeconds:{type:'number',minimum:.001,description:'Maximum requested spacing, rounded to milliseconds. Default 60.'},
      forces:{type:'object',description:'Optional normalized frame conversion settings including Earth orientation. Propagation always uses the source trajectory.'}
    },['action','id','format']),
    tool('of_templates','read','Named scenario templates in this paired session only. List pages, save the current full scenario, import a project upload, instantiate an independent copy, remove or export. Mutations require write and revision. Exports require export and default to orbit-only. Save your own private export to reuse across sessions.',{
      action:choice('list','save','import','instantiate','remove','export'),revision,transfer,
      name:string('Template name in this paired session.'),scenarioName:string('Optional scenario name for a new instance.'),
      private:{type:'boolean'},priorSha256:string('Expected current template digest. Required to overwrite.'),...pageFields
    },['action'])
  ]);
}
export function artifactEdit(name,args){
  return name==='of_portable'&&(args.action==='open'||Object.hasOwn(versionActions,args.action)&&versionActions[args.action].includes('revision'))||
    name==='of_templates'&&['save','import','instantiate','remove'].includes(args.action);
}
function failure(code,message,path,hint){
  return Object.assign(Error(message),{code,path,hint});
}
function requireArgument(ok,path,message){
  if(!ok)throw failure('INVALID_ARGUMENT',message,path,'Inspect of_catalog section tools, then retry with the fields for this action.');
}
function fields(args,allowed){
  const accepted=['action',...allowed];
  for(const key of Object.keys(args))requireArgument(accepted.includes(key),key,'Remove '+key+' for '+args.action+'.');
}
function page(entries,{offset=0,count=50}){
  const rows=structuredClone(entries.slice(offset,offset+count));
  return {rows,offset,total:entries.length,next:offset+rows.length<entries.length?offset+rows.length:null};
}
function validName(s){
  requireArgument(typeof s==='string'&&s.trim()&&s.trim().length<=80&&!/[\x00-\x1f]/.test(s),'name','Give the template a name of 1 to 80 printable characters.');
  return s.trim();
}
async function runWorker(data,signal,progress){
  const {budgetWorker,getCompute}=await import('./compute-settings.mjs');
  let workerMiB;
  if(data.type==='portable'){
    const {portableInput,portableWorkerMiB,portableBudget}=await import('./portable-project.mjs');
    const {deviceBudget}=await import('./compute-queue.mjs');
    data={...data,limits:portableBudget(deviceBudget(getCompute()).memoryMiB)};
    if(data.action==='pack'){
      const {private:includePrivate,results}=data.options;
      data={...data,source:portableInput(data.source,{includePrivate,results})};
      workerMiB=portableWorkerMiB(data.source,0,data.limits);
    }else if(data.action==='verify'||data.action==='open'){
      const {inspectProject}=await import('./portable-index.mjs');
      const {manifest}=await inspectProject(data.blob,data.limits);
      workerMiB=portableWorkerMiB(null,manifest.expandedBytes);
    }
  }
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=budgetWorker('/automation-artifact-worker.mjs','Automation · '+data.type,{workerMiB});
    const finish=(fn,value)=>{signal.removeEventListener('abort',abort);worker.terminate();fn(value);};
    const abort=()=>finish(reject,signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    worker.onmessage=({data})=>{
      if('progress' in data)return progress?.(data);
      if(data.failure)return finish(reject,failure(data.failure.code??'ARTIFACT_INVALID',data.failure.message,'',
        'Check the source, requested interval, frame or package contents. A failed operation does not replace the session project.'));
      finish(resolve,data.result);
    };
    worker.onerror=e=>finish(reject,Error(e.message||'Artifact worker failed.'));
    worker.onmessageerror=()=>finish(reject,Error('The browser could not read the artifact worker output.'));
    try{worker.postMessage(data);}catch(e){finish(reject,e);}
  });
}

export function createArtifacts({check,transfers,checkpoint,restoreCheckpoint}){
  const templates=new Map(),history=[];
  let reviewedCoordinates;
  const versions=new Map(),parents=new Map();
  let closed=false;
  function active(signal){
    signal.throwIfAborted();
    if(closed)throw failure('REVOKED','Artifact session ended.','','Pair again and upload a new copy.');
    check('read');
  }

  async function version(a,{source,expected,signal,checkRevision,publish,makeProject}){
    fields(a,versionActions[a.action]);
    if(a.label!=null)requireArgument(a.label.length<=100&&!/[\x00-\x1f]/.test(a.label),'label','Use up to 100 printable characters.');
    if(a.action==='versions'){
      const rows=[...versions.values()].map(v=>v.info).filter(v=>a.label==null||v.label===a.label.trim());
      return page(rows,a);
    }
    if(a.action==='exportVersion')check('export');
    if(versionActions[a.action].includes('versionId')){
      requireArgument(a.versionId,'versionId','Choose a version ID from versions.');
      const saved=versions.get(a.versionId);
      if(!saved)throw failure('NO_VERSION','No such version in this session.','versionId',
        'List session versions, or import a Studio version file.');
      if(a.action==='removeVersion'){
        versions.delete(a.versionId);
        return {versionId:a.versionId,removed:true};
      }
      const input={type:'version',blob:saved.file.blob};
      if(a.action==='reopen'){
        const {project}=await runWorker({...input,action:'reopen'},signal);
        active(signal);
        // Orbit-only versions need an empty workspace and calculation graph.
        const scenario=await publish(makeProject(project),expected,signal);
        parents.set(scenario.id,a.versionId);
        return {scenario,version:structuredClone(saved.info)};
      }
      const output=a.private?saved:await runWorker({...input,action:'redact'},signal);
      active(signal);
      return {...transfers.downloadBlob(output.file,'project',signal),name:output.name,version:structuredClone(output.info)};
    }
    const importing=a.action==='importVersion';
    if(importing)requireArgument(a.transfer,'transfer','Finish a project upload of the Studio version file first.');
    const input=importing?{blob:transfers.uploaded(a.transfer,'project',signal).blob}:
      {source,options:{label:a.label,scenarioName:a.scenarioName,parent:parents.get(source.id)??null}};
    const {project,...saved}=await runWorker({type:'version',action:a.action,...input},signal);
    active(signal);checkRevision(expected);
    const id=saved.info.versionId;
    if(versions.has(id))throw failure('DUPLICATE_VERSION','That version ID is already in this session.','transfer',
      'List versions and compare SHA-256 digests. A second upload cannot overwrite a saved version.');
    const scenario=project?await publish(project,expected,signal):undefined;
    versions.set(id,saved);
    if(!importing)parents.set(scenario?.id??source.id,id);
    return {version:structuredClone(saved.info),...(scenario&&{scenario})};
  }

  async function portable(a,{source,expected,signal,checkRevision,publish,makeProject}){
    if(a.action==='history'){
      fields(a,['offset','count']);
      return page(history,a);
    }
    if(a.action==='pack'||a.action==='previewResults'){
      const previewing=a.action==='previewResults';
      fields(a,previewing?['revision','results']:['revision','private','checkpoint','results','previewSha256']);
      check('run');check('export');
      requireArgument(!previewing&&a.results===undefined||Array.isArray(a.results)&&a.results.length&&!a.private&&!a.checkpoint,
        'results','Select outputs for results-only packing. Leave private and checkpoint off.');
      const coordinates=a.results?.some(item=>item?.includeAxes);
      requireArgument(coordinates||a.previewSha256===undefined,'previewSha256','Remove the digest when omitting coordinate axes.');
      if(previewing||coordinates){
        const {previewResults,portableBudget}=await import('./portable-project.mjs');
        const {deviceBudget}=await import('./compute-queue.mjs');
        const {getCompute}=await import('./compute-settings.mjs');
        active(signal);
        const preview=previewResults(source,a.results,{signal,...portableBudget(deviceBudget(getCompute()).memoryMiB)});
        if(previewing){
          reviewedCoordinates=preview.previewSha256;
          return preview;
        }
        if(a.previewSha256!==preview.previewSha256||a.previewSha256!==reviewedCoordinates)
          throw failure('PREVIEW_REQUIRED','Review this exact coordinate disclosure before packing.','previewSha256',
            'Use previewResults on the same selection. Review all shared axes and pass its previewSha256 to pack.');
      }
      requireArgument(!a.checkpoint||a.private,'checkpoint','Use private:true to include a study checkpoint.');
      const saved=a.checkpoint?await checkpoint(source):undefined;
      if(a.checkpoint&&(!saved||saved.stale))throw failure('NO_CHECKPOINT','No matching study checkpoint.','checkpoint',
        'Pause a resumable study for this exact mission or omit checkpoint.');
      const {info,file}=await runWorker({type:'portable',action:'pack',source,checkpoint:saved,options:a},signal);
      active(signal);
      return {...transfers.downloadBlob(file,'portable',signal),name:'mission-'+info.scope+'.ofp',revision:expected,manifest:info};
    }
    const accepted={inspect:[],parts:['offset','count'],verify:['indexSha256','expandedBytes'],
      open:['revision','indexSha256','expandedBytes','restoreCheckpoint']};
    requireArgument(Object.hasOwn(accepted,a.action),'action','Choose a portable project operation.');
    fields(a,['transfer',...accepted[a.action]]);
    check('write');
    requireArgument(a.transfer,'transfer','Upload a portable OFP1 archive and finish the transfer first.');
    if(a.action==='open'){
      requireArgument(/^[a-f0-9]{64}$/.test(a.indexSha256),'indexSha256','Supply the indexSha256 returned by inspect.');
      if(a.restoreCheckpoint)check('run');
    }
    const {blob,sha256}=transfers.uploaded(a.transfer,'portable',signal);
    const result=await runWorker({type:'portable',action:a.action,blob,options:a},signal);
    active(signal);
    if(a.action!=='open')return {...result,sha256};
    checkRevision(expected);
    const project=makeProject(result.project);
    if(a.restoreCheckpoint){
      requireArgument(result.checkpoint,'restoreCheckpoint','The archive has no study checkpoint.');
      // The GUI validator checks the actual project against the archived study
      // and writes only under the new random ID, never the file's embedded ID.
      await restoreCheckpoint(project,result.checkpoint);
      active(signal);
    }
    const scenario=await publish(project,expected,signal);
    const entry={version:history.length+1,openedUTC:new Date().toISOString(),scenario,sha256,
      manifest:result.info,checkpointRestored:!!a.restoreCheckpoint};
    history.push(entry);
    return structuredClone(entry);
  }

  async function template(a,{source,expected,signal,checkRevision,publish,makeProject}){
    if(a.action==='list'){
      fields(a,['offset','count']);
      return page([...templates.values()].map(t=>t.info),a);
    }
    const options={save:['revision','priorSha256'],import:['revision','priorSha256','transfer'],
      instantiate:['revision','scenarioName','priorSha256'],remove:['revision','priorSha256'],export:['private','priorSha256']};
    requireArgument(Object.hasOwn(options,a.action),'action','Choose a template operation.');
    fields(a,['name',...options[a.action]]);
    const name=validName(a.name),old=templates.get(name);
    const save=a.action==='save'||a.action==='import';
    if((a.priorSha256!=null&&a.priorSha256!==old?.info.sha256)||(save&&old&&!a.priorSha256))
      throw failure('STALE_TEMPLATE','Template is missing or has changed.','priorSha256',
        'List session templates. Use the current digest to replace an existing template or supply a new name.');
    if(save){
      const content=a.action==='import'?await transfers.text(a.transfer,'project',signal):undefined;
      const result=await runWorker({type:'template',action:'save',name,content,
        source:a.action==='save'?source:undefined},signal);
      active(signal);checkRevision(expected);
      result.info.createdUTC=new Date().toISOString();
      if(a.action==='save')result.info.revision=expected;
      templates.set(name,result);
      return structuredClone(result.info);
    }
    if(!old)throw failure('NO_TEMPLATE','No such template in this session.','name','Save or import the template before using it.');
    if(a.action==='remove'){
      templates.delete(name);
      return {name,removed:true};
    }
    if(a.action==='instantiate'){
      const {project}=await runWorker({type:'template',action:'instantiate',name:a.scenarioName??name,content:old.content},signal);
      active(signal);
      return {scenario:await publish(makeProject(project),expected,signal),template:structuredClone(old.info)};
    }
    check('export');
    const content=a.private?old.content:(await runWorker({type:'template',action:'redact',content:old.content},signal)).content;
    return {...await transfers.download(content,'project',signal),name:'template.json',private:!!a.private};
  }

  async function arc(a,{source,expected,signal,checkRevision,begin}){
    check('run');check('export');
    requireArgument(a.format!=='OEM'||typeof a.objectId==='string'&&a.objectId.trim()&&a.objectId.length<=128&&!/[\x00-\x1f=]/.test(a.objectId),
      'objectId','Supply the correct short, single-line object ID for OEM.');
    requireArgument(a.format!=='CZML'||!a.frame||a.frame==='ITRF','frame','CZML uses Earth-fixed ITRF coordinates.');
    requireArgument(a.format!=='CZML'||a.created==null,'created','Only OEM has a creation timestamp.');
    requireArgument(a.created==null||Number.isFinite(new Date(a.created).getTime()),'created','Supply a valid creation time in UTC milliseconds.');
    const options={...a,...(a.format==='OEM'&&{created:a.created??Date.now()})};
    const record=source.records.find(r=>'sat:'+r[0]===a.id);
    requireArgument(record,'id','Choose an active satellite from of_catalog objects.');
    // The solver needs one trajectory and its time bounds. Avoid structured
    // cloning a constellation for an export of a single vehicle.
    const input={start:source.start,end:source.end,epoch:source.epoch,records:[record]};
    const estimate=await runWorker({type:'arc',source:input,options:{...options,action:'estimate'}},signal);
    if(a.action==='estimate')return estimate;
    active(signal);checkRevision(expected);
    const matches=project=>project.epoch===source.epoch&&project.start===source.start&&project.end===source.end&&
      JSON.stringify(project.records.find(r=>r[0]===record[0]))===JSON.stringify(record);
    return begin('artifact',source,options,async job=>{
      const stop=job.controller.signal;
      const result=await runWorker({type:'arc',source:input,options},stop,update=>{
        job.completed=update.completed;job.progress=update.progress;job.stage='Sampling '+a.format;
      });
      active(stop);
      const kind=a.format.toLowerCase();
      const file={...transfers.downloadBlob(result.file,kind,stop),name:'trajectory.'+kind};
      return {kind:'trajectory',total:0,samples:result.estimate.samples,metadata:result.metadata,file};
    },estimate,{matches,total:estimate.samples,stage:'Preparing '+a.format});
  }
  async function execute(name,args,context){
    active(context.signal);
    if(artifactEdit(name,args))check('write');
    if(artifactEdit(name,args)||args.revision!=null)context.checkRevision(args.revision);
    if(name==='of_portable')return Object.hasOwn(versionActions,args.action)?version(args,context):portable(args,context);
    if(name==='of_templates')return template(args,context);
    if(name==='of_arc')return arc(args,context);
    throw failure('UNKNOWN_TOOL','Unknown artifact operation.','name','Inspect tools/list.');
  }
  return {execute,close(){closed=true;history.length=0;templates.clear();versions.clear();parents.clear();}};
}
