// Data only. Opening a project must never resolve a runtime, invoke a binding,
// restore consent or execute code. All persisted references are project-local.
import {snapshot} from './scenario-contract.mjs';
import {studyModes} from './science-study-schema.mjs';
import {scienceDigest,validateDataset} from './science-data.mjs';
import {validateLibrary} from './science-package.mjs';
import {moduleFormat} from './science-modules.mjs';
import {validateRules,referenceFiles} from './science-rules.mjs';

export const kinds=['scalar','series','vector','matrix','array','event','interval','grid','table'];
export const freshScience=()=>({version:1,definitions:[],datasets:[],files:{},runs:[],views:[]});
const plain=v=>!!v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const word=v=>typeof v==='string'&&/^[A-Za-z][\w-]*$/.test(v)&&!['constructor','prototype'].includes(v);
const text=v=>typeof v==='string'&&v.trim().length>0;
export function ensure(test,message,code='INVALID_SCIENCE'){
  if(!test)throw Object.assign(Error(message),{code});
}
function only(value,names,label){
  ensure(plain(value),'Expected '+label+' object.');
  for(const key of Object.keys(value))ensure(names.includes(key),'Unknown '+label+' field '+key+'.');
}
function named(list,label){
  ensure(Array.isArray(list),'Supply a list of '+label+'.');
  const seen=new Set();
  for(const item of list){
    ensure(word(item?.id)&&!seen.has(item.id),'Choose a unique '+label+' ID starting with a letter. Check '+String(item?.id));
    seen.add(item.id);
  }
  return seen;
}
export function valuesFor(d,overrides={}){
  only(overrides,d.parameters.map(p=>p.id),'parameter');
  const values={};
  for(const p of d.parameters){
    const v=Object.hasOwn(overrides,p.id)?overrides[p.id]:p.value;
    const t=p.type??'number';
    if(t==='number'||t==='integer'){
      ensure(Number.isFinite(v)&&(t==='number'||Number.isSafeInteger(v)),'Expected a finite '+t+' for '+p.id);
      if(p.min!=null)ensure(Number.isFinite(p.min)&&v>=p.min,p.id+' is below its minimum.');
      if(p.max!=null)ensure(Number.isFinite(p.max)&&v<=p.max,p.id+' exceeds its maximum.');
    }else ensure(['string','boolean'].includes(t)&&typeof v===t,'Invalid parameter '+p.id);
    if(p.options)ensure(Array.isArray(p.options)&&p.options.includes(v),'Invalid choice for '+p.id);
    values[p.id]=v;
  }
  return values;
}
export function definitionOf(raw){
  const d=snapshot(raw);
  only(d,['version','id','name','description','engine','source','spec','packages','inputs','parameters','outputs','checks','mode','seed','failurePolicy','defaults','vectorBatch','library','rules','editor'],'analysis');
  if(d.editor!==undefined)validateEditor(d.editor);
  if(d.vectorBatch!=null)ensure(d.engine==='python'&&(d.mode??'batch')==='batch'&&Number.isSafeInteger(d.vectorBatch)&&d.vectorBatch>=2,
    'Use an integer vector width of at least two in a batch Python definition.');
  if(d.failurePolicy!==undefined)ensure(['block','warn','allow'].includes(d.failurePolicy),'Choose block, warn or allow for failed upstream checks.');
  if(d.defaults!==undefined){
    only(d.defaults,['limits','study','checkpointEvery'],'execution defaults');
    if(d.defaults.checkpointEvery!=null)ensure(Number.isSafeInteger(d.defaults.checkpointEvery)&&d.defaults.checkpointEvery>=1,
      'Choose a positive whole number of cases between checkpoints.');
    if(d.defaults.limits!==undefined){
      only(d.defaults.limits,['memoryMiB','timeoutMs','outputBytes'],'execution limits');
      for(const n of Object.values(d.defaults.limits))ensure(Number.isSafeInteger(n)&&n>0,'Execution limits must be positive whole numbers.');
    }
    if(d.defaults.study!==undefined)ensure(plain(d.defaults.study),'Specify a default study object.');
  }
  ensure(d.version===1&&word(d.id)&&text(d.name),'Enter a version 1 analysis with a name and unique ID.');
  ensure(['transform','python','external'].includes(d.engine),'Choose transform, python or external.');
  d.mode??='batch';d.seed??=0;d.packages??=[];d.parameters??=[];d.checks??=[];d.inputs??=[];
  ensure(['batch','stream'].includes(d.mode)&&Number.isInteger(d.seed)&&d.seed>=0&&d.seed<=4294967295,'Check the execution mode and unsigned seed.');
  ensure(Array.isArray(d.packages)&&d.packages.every(name=>typeof name==='string'&&/^[a-zA-Z0-9_.-]+$/.test(name)),'Expected package names, without URLs.');
  if(d.engine==='transform')ensure(plain(d.spec)&&d.spec.version===1&&d.inputs.length>0&&!d.source&&!d.packages.length,'A transform requires typed inputs and a v1 spec.');
  else ensure(text(d.source)&&!d.spec,'Enter source defining analyze(inputs, parameters).');
  named(d.parameters,'parameter');
  for(const p of d.parameters){
    only(p,['id','name','unit','type','value','min','max','options','description'],'parameter');
    ensure(p.unit===undefined||text(p.unit),'Invalid parameter unit.');
    if(p.options)ensure(Array.isArray(p.options)&&p.options.every(v=>typeof v===typeof p.value)&&new Set(p.options).size===p.options.length,
      'Parameter choices must be unique and match the declared type.');
    if(p.min!=null||p.max!=null)ensure(typeof p.value==='number','Only numeric parameters can have bounds.');
  }
  valuesFor(d);
  named(d.inputs,'input');
  for(const port of d.inputs){
    only(port,['id','dataset','analysis','output','request','columns','units','frames','includeAxes'],'input');
    ensure(port.includeAxes===undefined||typeof port.includeAxes==='boolean','Choose whether to include coordinate axes.');
    ensure([port.dataset,port.analysis,port.request].filter(v=>v!==undefined).length===1,'Bind '+port.id+' to one source.');
    if(port.dataset!==undefined)ensure(word(port.dataset),'Invalid dataset binding.');
    if(port.analysis!==undefined)ensure(word(port.analysis)&&word(port.output),'Bind a specific analysis output.');
    else ensure(port.output===undefined,'Only an analysis input can specify an output.');
    if(port.request!==undefined)ensure(plain(port.request)&&text(port.request.id),'Choose a Workbench request.');
    if(port.columns!==undefined)ensure(Array.isArray(port.columns)&&port.columns.length&&port.columns.every(text)&&
      new Set(port.columns).size===port.columns.length,'Select distinct input columns.');
    for(const k of ['units','frames'])if(port[k]!==undefined)
      ensure(plain(port[k])&&Object.values(port[k]).every(text),'Declare '+k+' by column ID.');
  }
  const ids=named(d.outputs,'output');
  ensure(ids.size&&(d.engine!=='transform'||ids.size===1),'Specify outputs. A transform produces one typed table.');
  for(const o of d.outputs){
    only(o,['id','name','kind','columns','time','shape','axes','epoch'],'output');
    o.kind??='table';
    ensure(kinds.includes(o.kind),'Unknown scientific data kind.');
    if(o.shape!=null)ensure(Array.isArray(o.shape)&&o.shape.every(n=>Number.isSafeInteger(n)&&n>=0),'Expected non-negative array extents.');
    if(d.engine!=='transform'||o.columns){
      ensure(Array.isArray(o.columns)&&o.columns.length,'Declare typed columns for '+o.id);
      const columns=new Set();
      for(const c of o.columns){
        ensure(plain(c)&&text(c.id)&&!columns.has(c.id)&&!['__proto__','constructor','prototype'].includes(c.id),'Invalid or repeated output column.');
        columns.add(c.id);
        const type=c.type??'number';
        ensure(['scalar','number','time','text','boolean'].includes(type),'Unsupported column type.');
        if(['number','scalar'].includes(type))ensure(text(c.unit),'Declare a unit or 1 for '+c.id);
      }
      if(o.time)ensure(o.columns.some(c=>c.id===o.time&&c.type==='time'),'Choose a typed output clock.');
    }
  }
  validateChecks(d,d.checks);
  validateRules(d);
  if(d.library!==undefined)validateLibrary(d,{valuesFor,validateChecks});
  return d;
}
function validateChecks(d,checks){
  const ids=new Set(d.outputs.map(o=>o.id));
  ensure(Array.isArray(checks),'Provide a list of numerical tests.');
  for(const c of checks){
    only(c,['output','column','row','expected','atol','rtol'],'validation');
    ensure(ids.has(c.output)&&text(c.column)&&Number.isSafeInteger(c.row??0)&&(c.row??0)>=0&&Number.isFinite(c.expected)&&
      [c.atol??0,c.rtol??0].every(x=>Number.isFinite(x)&&x>=0),'Check the validation cell, expected result and tolerances.');
    const declared=d.outputs.find(o=>o.id===c.output).columns;
    if(declared&&d.engine!=='transform')ensure(declared.some(col=>col.id===c.column&&['scalar','number','time'].includes(col.type??'number')),
      'A validation check must name a numeric output column.');
  }
}

function validateEditor(settings){
  only(settings,['layout','highlight','lineNumbers','completion','fontSize','breakpoints','watches','offset','count','maxEvents'],'editor');
  for(const [key,value] of Object.entries(settings)){
    const ok=key==='layout'?['below','beside'].includes(value):
      key==='fontSize'?Number.isFinite(value)&&value>=10&&value<=32:
      ['highlight','lineNumbers','completion'].includes(key)?typeof value==='boolean':
      key==='watches'?Array.isArray(value)&&value.every(x=>typeof x==='string'&&/^[_\p{ID_Start}][_\p{ID_Continue}]*$/u.test(x)&&
        !x.startsWith('__')&&!['constructor','prototype'].includes(x)):
      key==='breakpoints'?Array.isArray(value)&&value.every(x=>Number.isSafeInteger(x)&&x>=1):
      Number.isSafeInteger(value)&&value>=(key==='offset'?0:1);
    ensure(ok,'Invalid saved editor setting '+key+'.','INVALID_EDITOR');
  }
}
// Names, layout, display styles and acceptance tolerances are not numerical inputs.
export function calculationKey(d){
  const {name,description,checks,rules,parameters,outputs,defaults,failurePolicy,library,editor,...spec}=d;
  if(library){
    const {lock,modules,id,version}=library;
    spec.library={lock,modules,id,version,...(modules.length&&{moduleFormat})};
  }
  return scienceDigest({...spec,parameters:parameters.map(({id,type='number',unit,value})=>({id,type,value,...(unit&&{unit})})),
    outputs:outputs.map(({name,...o})=>o)});
}
export function orderedDefinitions(model,onlyId){
  const definitions=new Map(model.definitions.map(d=>[d.id,d]));
  const order=[],visited=new Set(),stack=new Set();
  function visit(id){
    if(visited.has(id))return;
    ensure(!stack.has(id),'Cyclic custom analysis dependency at '+id+'.','CYCLE');
    const d=definitions.get(id);
    ensure(d,'Missing custom analysis '+id+'.');
    for(const hash of referenceFiles(d))ensure(Object.hasOwn(model.files,hash),'Missing locked reference file '+hash+'.','MISSING_INPUT');
    stack.add(id);
    for(const input of d.inputs){
      if(input.dataset)ensure(model.datasets.some(f=>f.id===input.dataset),'Missing dataset '+input.dataset+'.');
      if(!input.analysis)continue;
      visit(input.analysis);
      ensure(definitions.get(input.analysis).outputs.some(o=>o.id===input.output),'Missing output '+input.analysis+'.'+input.output+'.');
    }
    stack.delete(id);visited.add(id);order.push(d);
  }
  if(onlyId)visit(onlyId);else for(const id of definitions.keys())visit(id);
  return order;
}
export function validateScience(raw,{deep=false}={}){
  const data=snapshot(raw);
  only(data,['version','definitions','files','datasets','runs','views'],'science');
  ensure(data.version===1&&plain(data.files)&&Array.isArray(data.views),'Unknown scientific workspace version.');
  named(data.definitions,'analysis');named(data.datasets,'dataset');named(data.runs,'run');
  data.definitions=data.definitions.map(definitionOf);
  for(const [hash,artifact] of Object.entries(data.files)){
    ensure(artifact?.sha256===hash,'Invalid result identity.');
    validateDataset(artifact,{deep});
  }
  for(const f of data.datasets){
    only(f,['id','name','digest'],'dataset');
    ensure(text(f.name)&&typeof f.digest==='string'&&Object.hasOwn(data.files,f.digest),'Missing dataset '+f.id+'.');
  }
  orderedDefinitions(data);
  for(const run of data.runs){
    only(run,['id','analysis','definition','created','key','environment','inputs','outputs','parameters','warnings','checks','elapsedMs','sourceRevision','seed','log','replayOf','digest','study','best','feasible','failedDependencies','statistics'],'run');
    if(run.failedDependencies)ensure(Array.isArray(run.failedDependencies)&&run.failedDependencies.every(word),'Invalid validation dependencies.');
    ensure(Array.isArray(run.checks??[])&&Array.isArray(run.warnings??[]),'Invalid saved diagnostics.');
    if(run.study)ensure(plain(run.study)&&studyModes.includes(run.study.mode)&&Array.isArray(run.study.variables),'Invalid saved study.');
    const {digest,...evidence}=run;
    ensure(scienceDigest(evidence)===digest,'Run evidence changed for '+run.id+'.');
    const d=definitionOf(run.definition);
    for(const hash of referenceFiles(d))ensure(Object.hasOwn(data.files,hash),'Missing saved reference dataset.');
    ensure(run.analysis===d.id&&run.key===calculationKey(d)&&plain(run.environment)&&Number.isFinite(run.created),'Invalid scientific run.');
    valuesFor(d,run.parameters);
    for(const key of ['inputs','outputs']){
      const names=named(run[key],key);
      const ports=key==='outputs'&&run.study?[{id:'study'}]:d[key];
      ensure(names.size===ports.length&&ports.every(p=>names.has(p.id)),'Run ports disagree with definition.');
      for(const f of run[key])ensure(typeof f.digest==='string'&&Object.hasOwn(data.files,f.digest),'Missing '+key+' for '+run.id+'.');
    }
  }
  for(const v of data.views)ensure(plain(v)&&text(v.id)&&plain(v.settings),'Invalid saved presentation.');
  return data;
}
export function putNamed(list,item){
  const index=list.findIndex(v=>v.id===item.id);
  if(index>=0)list[index]=item;else list.push(item);
}
export function withDefinition(model,raw){
  const next={...model,definitions:model.definitions.slice()};
  putNamed(next.definitions,definitionOf(raw));
  orderedDefinitions(next);
  return next;
}
// File identities include the original provenance and pagination. Two tables
// with the same numerical contents may represent different observations.
// Bindings and calculation keys are not file references.
function scienceRoots(model){
  const datasets=new Set(model.datasets.map(d=>d.digest)),reachable=new Set(datasets);
  for(const d of model.definitions)for(const hash of referenceFiles(d))reachable.add(hash);
  for(const run of model.runs){
    for(const hash of referenceFiles(run.definition))reachable.add(hash);
    for(const port of run.inputs)reachable.add(port.digest);
    for(const port of run.outputs)reachable.add(port.digest);
  }
  for(const hash of reachable)ensure(Object.hasOwn(model.files,hash),'Missing referenced scientific file.');
  return {datasets,reachable};
}

// These are decoded bytes in this revision, not a projection of process RAM
// or compressed archive size. Never decode pages to make a storage estimate.
export function scienceStorage(model){
  const usage={files:0,bytes:0,reachableFiles:0,reachableBytes:0,reclaimableFiles:0,reclaimableBytes:0,
    historyOnlyFiles:0,historyOnlyBytes:0};
  if(!model)return usage;
  const {datasets,reachable}=scienceRoots(model);
  for(const [hash,{bytes}] of Object.entries(model.files)){
    usage.files++;usage.bytes+=bytes;
    if(reachable.has(hash)){
      usage.reachableFiles++;usage.reachableBytes+=bytes;
      if(!datasets.has(hash)){usage.historyOnlyFiles++;usage.historyOnlyBytes+=bytes}
    }else{usage.reclaimableFiles++;usage.reclaimableBytes+=bytes}
  }
  return usage;
}

// Preserve all historical runs including removed definitions, replays and
// projected input snapshots. Existing revisions and queued jobs own their
// original maps. Never delete files or clear their pages in place.
export function reclaimScience(model){
  if(!model)return model;
  const {reachable}=scienceRoots(model);
  const hashes=Object.keys(model.files);
  if(hashes.length===reachable.size)return model;
  const files={};
  for(const hash of hashes)if(reachable.has(hash))files[hash]=model.files[hash];
  return {...model,files};
}
export function withDataset(model,id,name,file){
  ensure(word(id)&&text(name),'Name the dataset and choose a simple ID.');
  validateDataset(file,{deep:false});
  const next={...model,datasets:model.datasets.slice(),files:{...model.files,[file.sha256]:file}};
  putNamed(next.datasets,{id,name,digest:file.sha256});
  return reclaimScience(next);
}
export function withRun(model,{run,files}){
  const known=model.runs.find(r=>r.id===run.id);
  if(known){
    ensure(known.digest===run.digest,'A different run already uses this identity.');
    return model;
  }
  return reclaimScience({...model,runs:[...model.runs,run],files:{...model.files,...files}});
}
export function lookupDataset(model,id){
  const entry=model.datasets.find(f=>f.id===id);
  ensure(entry,'Unknown dataset '+id+'.');
  return model.files[entry.digest];
}
export function outputFile(model,run,id){
  const entry=run?.outputs.find(o=>o.id===id);
  ensure(entry,'Unknown output '+id+'.');
  return model.files[entry.digest];
}

// Resolve in dependency order. A failed match remains available as historical
// evidence but must not silently feed a fresh calculation.
export function currentRuns(model,{requestKey,environmentKey}={},onlyId,overrides){
  const current=new Map();
  for(const d of orderedDefinitions(model,onlyId)){
    const key=calculationKey(d);
    const matched=model.runs.findLast(run=>!run.study&&run.analysis===d.id&&run.key===key&&
      (!environmentKey||environmentKey(d)===run.environment.digest)&&
      scienceDigest(run.parameters)===scienceDigest(valuesFor(d,d.id===onlyId?overrides:undefined))&&
      d.inputs.every(p=>{
        const input=run.inputs.find(f=>f.id===p.id);
        if(p.request)return input.binding!=null&&requestKey?.(p.request)===input.binding;
        const key=file=>d.mode==='stream'?file.sha256:file.contentSha256;
        if(p.dataset)return input.binding===key(lookupDataset(model,p.dataset));
        const parent=current.get(p.analysis);
        return !!parent&&input.binding===key(outputFile(model,parent,p.output));
      }));
    if(matched)current.set(d.id,matched);
  }
  return current;
}
