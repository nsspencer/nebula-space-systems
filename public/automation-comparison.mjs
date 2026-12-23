// Only tool discovery runs outside the paired browser.
export function comparisonTool(){
  const choice=(...values)=>({type:'string',enum:values});
  const text=description=>({type:'string',minLength:1,description});
  const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
  const file=object({name:text('File name only'),text:text('Inline product'),transfer:text('Completed UTF-8 reference upload')},['name']);
  file.oneOf=[{required:['text']},{required:['transfer']}];
  const number={type:'number'};
  return {name:'of_compare',scope:'run',
    description:'[run] Run a saved radiation, pnt or spacecraft-systems study with comparison tables. Pair reads native AE9 and AP9 files on a spacecraft. Proposal returns a settings document after a successful pair check. Decks prepares an IRENE input ZIP in the browser. Use download with the deck job and export grant. Use table with the original job to read another frozen dataset.',
    inputSchema:object({mode:choice('run','table','pair','proposal','decks','download'),
      domain:choice('radiation','pnt','spacecraft-systems'),
      source:text('Saved study source ID. Pair and decks use @radiation:<numeric spacecraft ID>.'),
      sources:{type:'array',minItems:1,items:text('Additional study source ID in the same domain.')},
      refine:{type:'boolean',description:'Also solve at half step for eligible sampled radiation or spacecraft systems.'},
      signals:choice('none','links','measurements','both'),
      files:{type:'array',minItems:2,maxItems:2,items:file},
      toleranceKm:{type:'number',minimum:0,description:'Maximum position mismatch for paired ephemerides.'},
      allowUnbound:{type:'boolean',description:'Allow legacy files lacking Nebula Space Systems trajectory metadata. Their provenance stays unverified.'},
      arc:object({step:number,offset:number,duration:number}),
      job:text('Original completed comparison, pair or deck job ID.'),table:text('Table ID from the job inventory.')
    },['mode'])};
}

const allowed=(o,keys)=>{for(const k of Object.keys(o))if(!keys.includes(k))throw Error('Unexpected '+k+'. Use '+keys.join(', ')+'.');};
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const num=(id,unit='1',name=id)=>({id,name,type:'number',unit:unit||'1'});
const text=id=>({id,name:id,type:'text'});
const bool=id=>({id,name:id,type:'boolean'});
const time=id=>({id,name:id,type:'time',unit:'ms'});
const table=(id,columns,rows)=>({id,columns,rows});
const values=(row,columns)=>Object.fromEntries(columns.map(c=>[c.id,row[c.id]??null]));
const cols=units=>Object.entries(units).map(([id,unit])=>num(id,unit));
const perMeV='1/cm²/MeV';
const spectraColumns=[text('species'),num('energy','MeV'),num('fluence',perMeV)];
function* fluence(spectra){
  for(const [species,curve] of Object.entries(spectra))if(curve?.energy&&curve?.fluence){
    for(const [i,energy] of curve.energy.entries())yield {species,energy,fluence:curve.fluence[i]};
  }
}
const sourceKey=(p,source)=>{
  const id=source?.match(/^@radiation:([0-9]{1,10})$/)?.[1];
  const record=id&&p.records.find(r=>r[0]===id);
  check(record,'Use a radiation source such as @radiation:3000000701 for a spacecraft in this scenario.');
  return {record,settings:p.workspace?.radiation?.[id],epoch:p.epoch??p.start,start:p.start,end:p.end};
};
function filesFor(files,{transfers,signal}){
  check(files?.length===2,'Provide both AE9 and AP9 files.');
  return files.map(({name,text,transfer})=>{
    check((text==null)!==(transfer==null),'Provide either inline text or a completed reference upload per file.');
    check(name.trim()&&!/[\\/\r\n]/.test(name),'Choose a file name without directory paths.');
    return new File([transfer?transfers.uploaded(transfer,'reference',signal).blob:text],name);
  });
}
function choice(ids,id,problem){
  if(!ids.includes(id))throw problem('INVALID_ARGUMENT','Unknown comparison table '+id+'.','table','Choose '+ids.join(', ')+'.');
}
async function exchange(job,name,payload,problem,options={}){
  const {budgetWorker}=await import('./compute-settings.mjs');
  const {signal}=job.controller;
  signal.throwIfAborted();
  const worker=budgetWorker(new URL('./'+name,import.meta.url),job.stage,{workerMiB:96,
    final:d=>!!(d.result||d.spectrum||d.archive||d.done||d.error)});
  let abort;
  function send(input,chunk){
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal.addEventListener('abort',abort,{once:true});
      worker.onerror=worker.onmessageerror=e=>reject(Error(e.message||'Comparison worker unavailable.'));
      worker.onmessage=({data})=>{
        try{
          if(data.error)throw problem('COMPARISON_FAILED',data.error,'source',
            job.type==='irenePair'?'Check both products, model versions, exposure, trajectory and spacecraft.':'Inspect saved settings and data validity before retrying.');
          if(data.chunk)chunk(data.chunk);
          if(data.done||data.result||data.archive||data.spectrum)return resolve(data);
          if(data.label)job.stage=data.label;
          if(data.comparison)job.stage='Comparing '+data.comparison;
          const progress=data.progress??(data.count?data.i/data.count:0);
          job.progress=Math.max(job.progress,((options.index??0)+progress)*.9/(options.total??1));
        }catch(error){reject(error);}
      };
      worker.postMessage(input);
    }).finally(()=>signal.removeEventListener('abort',abort));
  }
  try{
    const response=await send(payload);
    for(const stream of options.streams??[]){
      job.stage='Reading '+stream.id;
      await send({signals:stream.id},stream.append);
    }
    return response;
  }finally{worker.terminate();}
}

async function digest(blob,signal){
  const {incrementalSha256}=await import('./local-sha256.mjs');
  const hash=incrementalSha256();
  for(let offset=0;offset<blob.size;offset+=1024*1024){
    signal.throwIfAborted();
    hash.update(new Uint8Array(await blob.slice(offset,offset+1024*1024).arrayBuffer()));
  }
  return hash.digest();
}

export function pairSettings(prior,data,toleranceKm,normalize){
  const {binding:old,...defaults}=prior??{};
  return normalize({...defaults,model:'import',compare:[],source:data.source,electron:data.electron,proton:data.proton,
    life:data.id&&data.seconds>0?Number((data.seconds/31557600).toPrecision(12)):0,toleranceKm,
    ...(data.binding&&{binding:data.binding})});
}
async function irene(job,source,files,problem,store){
  const [{normalizeRadiation,radiationInterval,spectrum,shieldPlan},{studyRun},{checkBinding}]=await Promise.all([
    import('./radiation-settings.mjs'),import('./run-manifest.mjs'),import('./radiation-pedigree.mjs')]);
  const {record,settings:prior,start,end}=source;
  const {signal}=job.controller;
  const {input:a,project:p}=job;
  const payload={project:{start,end},records:[record]};
  const makeRun=definition=>{
    const {inputs,...run}=studyRun(p,'radiation',a.source,definition,['sat:'+record[0]],{operation:a.mode});
    return run;
  };
  if(a.mode==='decks'){
    const settings=normalizeRadiation({model:'worst',step:prior?.step,offset:prior?.offset,duration:prior?.duration,...a.arc});
    const interval=radiationInterval(p,settings);
    job.stage='Preparing IRENE input files';
    const {archive}=await exchange(job,'radiation-worker.mjs',{...payload,settings,exportOrbit:true},problem);
    const sha256=await digest(archive.blob,signal);
    job.archive={blob:archive.blob,sha256,name:archive.filename};
    const run=makeRun({record,settings,interval,sha256});
    return store(job,[table('summary',[text('name'),text('sha256'),num('bytes'),num('samples'),time('start'),time('end'),num('stepS','s')],
      [{name:archive.filename,sha256,bytes:archive.blob.size,samples:archive.count,start:interval.start,end:interval.end,stepS:settings.step}])],run);
  }
  job.stage='Checking AE9 and AP9 against the trajectory';
  const toleranceKm=a.toleranceKm??prior?.toleranceKm??.1;
  const {spectrum:data}=await exchange(job,'radiation-worker.mjs',{...payload,settings:{toleranceKm},pair:files},problem);
  if(!data.binding&&!a.allowUnbound)throw problem('UNBOUND_PAIR','No Nebula Space Systems trajectory metadata in these products.','files',
    'Choose the matching Nebula Space Systems output files. For a deliberate unverified spectrum study, set allowUnbound to true.');
  const spec=pairSettings(prior,data,toleranceKm,normalizeRadiation);
  if(spec.binding)checkBinding(p,record,spec);
  radiationInterval(p,spec);shieldPlan(spec);
  const curves={electron:spectrum(spec.electron,'Electron'),proton:spectrum(spec.proton,'Proton')};
  const identities=[];
  for(const f of files)identities.push({name:f.name,bytes:f.size,sha256:await digest(f,signal)});
  const run=makeRun({record,spec,identities});
  run.files=identities;
  run.binding=spec.binding??null;
  run.verification=spec.binding?'Trajectory positions checked against imported samples':'Unverified external spectra';
  const b=spec.binding;
  const summary={source:spec.source,bound:!!b,matchedName:b?.matchedName??false,count:b?.count??0,
    maxErrorKm:b?.maxErrorKm??null,toleranceKm,start:b?.start??null,end:b?.end??null,exposureS:data.seconds??null};
  const proposal={action:'configureStudy',domain:'radiation',source:a.source,mode:prior?'replace':'create',spec};
  return store(job,[
    table('summary',[text('source'),bool('bound'),bool('matchedName'),num('count'),num('maxErrorKm','km'),num('toleranceKm','km'),
      time('start'),time('end'),num('exposureS','s')],[summary]),table('spectra',spectraColumns,fluence(curves))
  ],run,proposal);
}

const identity=[text('source'),text('vehicle'),text('name'),text('model')];
const doseColumns=[...cols({depth:'mm',total:'rad(Si)',electron:'rad(Si)',proton:'rad(Si)',brems:'rad(Si)',solar:'rad(Si)',
  requiredKrad:'krad(Si)',ratio:'1',headroomKrad:'krad(Si)',mass:'kg',areal:'g/cm²',lifeYears:'yr'}),bool('meets'),
  ...cols({ddd:'MeV/g',neq:'1/cm²',events:'1',probability:'1'})];
function dose(row){
  const data={...row,...row.effects};
  if(row.meanDepth!=null)data.depth=row.meanDepth;
  return values(data,doseColumns);
}
export function doseTables(results){
  const summary=[],shielding=[],sectors=[],spectra=[],comparison=[],reference=[],warnings=[];
  for(const {source,result} of results)for(const r of result.runs){
    const fields={source,vehicle:'sat:'+r.id,name:r.name,model:r.model};
    summary.push({...fields,...dose(r.focus),environment:r.source,geometry:result.settings.geometry,
      firstMeets:r.firstMeets,arcDose:r.arcDose,foldError:r.foldError,step:result.settings.model==='import'?null:result.settings.step,
      halfStep:r.refined?.step??null,refinedTotal:r.refined?.total??null,delta:r.refined?.delta??null,
      percent:r.refined?.percent??null,trappedPercent:r.refined?.trappedPercent??null});
    for(const d of r.curve)shielding.push({...fields,...dose(d)});
    if(r.sector)sectors.push({...fields,...dose(r.sector)});
    for(const d of fluence(r.spectra))spectra.push({...fields,...d});
    for(const d of r.comparisons)comparison.push({...fields,...d});
    for(const d of r.reference)reference.push({...fields,...d,geometry:r.refGeometry,comparable:r.comparable});
    for(const message of r.warnings)warnings.push({...fields,message});
  }
  return [
    table('summary',[...identity,...doseColumns,text('environment'),text('geometry'),...cols({firstMeets:'mm',arcDose:'rad(Si)',foldError:'1',
      step:'s',halfStep:'s',refinedTotal:'rad(Si)',delta:'rad(Si)',percent:'%',trappedPercent:'%'})],summary),
    table('shielding',[...identity,...doseColumns],shielding),table('sectors',[...identity,...doseColumns],sectors),
    table('spectra',[...identity,...spectraColumns],spectra),
    table('spectralResiduals',[...identity,text('species'),...cols({energy:'MeV',value:perMeV,expected:perMeV,residual:perMeV,percent:'%'}),text('method')],comparison),
    table('doseResiduals',[...identity,...cols({depth:'mm',ref:'krad(Si)',estimate:'krad(Si)',study:'krad(Si)',percent:'%'}),
      text('geometry'),bool('comparable')],reference),
    table('warnings',[...identity,text('message')],warnings)
  ];
}

export function systemsTables(results,{headline,systemsOutputs}){
  const summaries=[],deltas=[],integrated=[];
  const fields=Object.entries({...headline,initialWh:['Initial stored','Wh'],initialMass:['Initial mass','kg'],
    initialDeltaV:['Initial delta-v','m/s']}).map(([id,[name,unit]])=>num(id,unit,name));
  const states=Object.entries(systemsOutputs).map(([id,[name,unit]])=>num(id,unit,name));
  for(const {source,title,result,finer} of results){
    const base=result.summary;
    for(const [index,item] of [result,finer].entries()){
      if(!item)continue;
      const {summary:s}=item,{stepS,orbitS}=item.settings??item;
      const common={source,refined:index===1,stepS,orbitS};
      summaries.push({...common,name:title,...values(s,fields)});
      for(const [metric,wh] of Object.entries(s.integratedWh))integrated.push({...common,metric,wh});
    }
    if(finer)for(const {id,unit} of fields){
      const coarse=base[id],fine=finer.summary[id];
      if(![coarse,fine].every(Number.isFinite))continue;
      deltas.push({source,metric:id,unit,base:coarse,fine,delta:fine-coarse,percent:fine===0?null:100*(fine-coarse)/fine});
    }
  }
  function* series(){
    for(const {source,result} of results)for(const row of result.rows)yield {source,time:row.time,...values(row,states)};
  }
  const settings=[text('source'),bool('refined'),num('stepS','s'),num('orbitS','s')];
  return [
    table('summary',[...settings,text('name'),...fields],summaries),
    table('refinement',[text('source'),text('metric'),text('unit'),num('base'),num('fine'),num('delta'),num('percent','%')],deltas),
    table('energy',[...settings,text('metric'),num('wh','Wh')],integrated),
    {...table('states',[text('source'),time('time'),...states],series()),...(results.length===1&&{time:'time'})}
  ];
}

const signalKeys={
  links:'signal time antenna selected state reason cn0DbHz marginDb offDeg azDeg gainDbi polarizationDb txOffDeg txEirpDbw receivedDbw elevationDeg azimuthDeg',
  measurements:'signal time azDeg elDeg pseudorangeM dopplerHz codeResidualM rateResidualMps codeSigmaM rateSigmaMps rangeM rangeRateMps measuredRateMps lightTimeS txClockErrorS txDriftError x y z vx vy vz receiverX receiverY receiverZ receiverVx receiverVy receiverVz receiverBiasS receiverFractional solution antenna state cn0DbHz offDeg gainDbi txOffDeg txEirpDbw receivedDbw polarizationDb leverRangeM leverRateMps codeBiasM pcvM pcvRateMps appliedCodeM appliedRateMps ox oy oz ovx ovy ovz'
};
export function signalStream(id,header){
  const keys=signalKeys[id].split(' ');
  check(keys.length===header.length,'PNT export columns changed. Review the signal table contract.');
  const columns=keys.map((key,i)=>{
    const [label,unit]=header[i].split(' · ');
    if(key==='time')return time(key);
    if(key==='selected')return bool(key);
    if(['signal','antenna','state','reason','solution'].includes(key))return text(key);
    return num(key,unit,label);
  });
  const packed={chunks:[],total:0};
  return {id,columns,packed,append(data){
    if(!data.length)return;
    const page=data.map(vals=>{
      check(vals.length===keys.length,'Unexpected navigation measurement width.');
      const row={};
      for(const [i,c] of columns.entries()){
        const v=vals[i];
        row[c.id]=v==null?null:c.type==='time'?Date.parse(v):c.type==='text'?String(v):c.type==='boolean'?v==='Yes':v;
      }
      return row;
    });
    const blob=new Blob([JSON.stringify(page)],{type:'application/json'});
    packed.chunks.push({offset:packed.total,count:page.length,blob});packed.total+=page.length;
  }};
}
export function navigationTables(result,streams){
  const cases=[],outages=[];
  for(const {gaps,...c} of result.comparisons){
    cases.push(c);
    for(const [startS,endS] of gaps)outages.push({id:c.id,startS,endS,durationS:endS-startS});
  }
  const units={epochs:'1',fixes:'1',availability:'%',longest:'s',geometric:'1',tracked:'1',position:'m',velocity:'m/s',
    pdop:'1',clock:'ns',duration:'s',cn0:'dB-Hz'};
  return [
    table('summary',[text('id'),text('name'),...cols(units)],cases),
    table('gaps',[text('id'),...cols({startS:'s',endS:'s',durationS:'s'})],outages),
    table('ensemble',[...cols({trial:'1',seed:'1',localSeed:'1',referenceSeed:'1',linkSeed:'1',fixes:'1',availability:'%',usable:'%',
      timingAvailability:'%',position:'m',velocity:'m/s',timing:'ns',peak:'ns',frequency:'ppb',pointing:'arcsec'}),bool('pass'),text('failures')],
      result.ensemble.map(r=>({...r,failures:r.failures.join(', ')}))),
    ...streams
  ];
}

function selectedPlans(p,a,model){
  const {domain,source}=a;
  check(['pnt','spacecraft-systems','radiation'].includes(domain),'Choose radiation, pnt or spacecraft-systems.');
  const ids=[source,...(a.sources??[])];
  check(new Set(ids).size===ids.length,'Use distinct study IDs in source and sources.');
  const g=model.buildGraph(p);
  return ids.map(source=>{
    const plan=model.specialistPlan(p,g,{id:domain,source});
    for(const entry of plan.run.dependencies){
      const n=g.items.get(entry.id);
      check(!n?.specialist||n.specialistState==='current','Refresh '+n?.name+' before comparing results.');
    }
    return plan;
  });
}
const unique=(rows,fn)=>[...new Map(rows.map(r=>[fn(r),r])).values()];
function navigationInput(plans){
  const data=plans.map(p=>p.input);
  const {start,end}=data[0].project;
  const keys=r=>r.id;
  const project={start,end,targets:unique(data.flatMap(d=>d.project.targets),keys),
    records:unique(data.flatMap(d=>d.project.records),r=>r[0]),
    lab:{nodes:unique(data.flatMap(d=>d.project.lab?.nodes??[]),keys)}};
  const workspace={version:1,active:data[0].workspace.active,clocks:unique(data.flatMap(d=>d.workspace.clocks),keys),
    studies:data.flatMap(d=>d.workspace.studies)};
  return {project,workspace,compare:true};
}
async function compare(job,plans,problem,store){
  const {domain,refine=false,source,signals='none'}=job.input;
  const {studyRun}=await import('./run-manifest.mjs');
  const settings={sources:plans.map(p=>p.source),refine,signals};
  const {inputs,...run}=studyRun(job.project,domain,source,plans.map(p=>p.run.inputs),
    plans.flatMap(p=>p.run.dependencies.map(d=>d.id)),settings);
  run.studies=plans.map(p=>({source:p.source,name:p.title,revision:p.run.revision,settings:p.run.settings}));
  job.stage='Comparing saved studies';
  if(domain==='pnt'){
    const {receptionHeader,measurementHeader}=await import('./pnt-model.mjs');
    const streams=[];
    if(['links','both'].includes(signals))streams.push(signalStream('links',receptionHeader));
    if(['measurements','both'].includes(signals))streams.push(signalStream('measurements',measurementHeader));
    const {result}=await exchange(job,'pnt-worker.mjs',navigationInput(plans),problem,{streams});
    return store(job,navigationTables(result,streams),run);
  }
  const items=[];
  for(const [index,plan] of plans.entries()){
    job.stage='Solving '+plan.title;
    const name=domain==='radiation'?'radiation-worker.mjs':'vehicle-systems-worker.mjs';
    const answer=await exchange(job,name,{...plan.input,refine},problem,{index,total:plans.length});
    items.push({source:plan.source,title:plan.title,...answer});
  }
  if(domain==='radiation'){
    run.pedigree=items.flatMap(item=>item.result.runs.map(r=>r.pedigree));
    return store(job,doseTables(items),run);
  }
  const [{headline},{systemsOutputs}]=await Promise.all([import('./specialist-fields.mjs'),import('./systems-schema.mjs')]);
  return store(job,systemsTables(items,{headline,systemsOutputs}),run);
}

export async function executeComparison(a,ctx){
  const {source:p,expected,signal,transfers,check:authorize,checkRevision,completed,current,begin,problem}=ctx;
  authorize('run');
  const {mode,domain,job}=a;
  if(mode==='decks'||mode==='download')authorize('export');
  const {storeTables,selectTable}=await import('./automation-campaign.mjs');
  signal.throwIfAborted();
  try{
    if(['table','proposal','download'].includes(mode)){
      allowed(a,mode==='table'?['mode','job','table']:['mode','job']);
      check(job,'Select a completed original comparison, deck or pair job.');
      const prior=completed(job);
      check(['comparison','irenePair','ireneDecks'].includes(prior.type),'Select a completed original comparison, deck or pair job.');
      if(mode==='download'){
        check(prior.type==='ireneDecks','Use the original IRENE decks job.');
        return {name:prior.archive.name,...transfers.downloadBlob(prior.archive,'irene',signal)};
      }
      if(mode==='proposal'){
        check(prior.type==='irenePair','Use the original matched pair job.');
        checkRevision(expected);
        if(!current(prior))throw problem('STALE','Pair inputs changed.','job','Read the pair again against the current spacecraft and configuration.');
        return {revision:expected,document:{version:1,commands:[prior.campaign.proposal]},verification:prior.campaign.run.verification};
      }
      choice(prior.campaign.saved.map(t=>t.id),a.table,problem);
      return begin('comparisonTable',prior.project,a,j=>selectTable(j,prior,a.table),undefined,{sources:[prior],revision:prior.revision});
    }
    check(a.source,'Choose a saved study source ID or @radiation:<record ID> for deck or pair.');
    if(mode==='pair'||mode==='decks'){
      allowed(a,mode==='pair'?['mode','source','files','toleranceKm','allowUnbound','table']:['mode','source','arc','table']);
      const isPair=mode==='pair',source=sourceKey(p,a.source);
      const files=isPair?filesFor(a.files,ctx):undefined;
      if(a.table)choice(isPair?['summary','spectra']:['summary'],a.table,problem);
      const metadata={...a,files:files?.map(f=>({name:f.name,bytes:f.size}))};
      const key=JSON.stringify(source);
      checkRevision(expected);
      return begin(isPair?'irenePair':'ireneDecks',p,metadata,j=>irene(j,source,files,problem,storeTables),
        {source:a.source,bytes:files?.reduce((sum,f)=>sum+f.size,0)},{matches:q=>key===JSON.stringify(sourceKey(q,a.source))});
    }
    allowed(a,['mode','domain','source','sources','table',domain==='pnt'?'signals':'refine']);
    const [{buildGraph},{specialistPlan}]=await Promise.all([import('./lab-engine.mjs'),import('./specialist-state.mjs')]);
    signal.throwIfAborted();checkRevision(expected);
    const resolve=q=>selectedPlans(q,a,{buildGraph,specialistPlan});
    const plans=resolve(p);
    const ids=domain==='radiation'?['summary','shielding','sectors','spectra','spectralResiduals','doseResiduals','warnings']:
      domain==='pnt'?['summary','gaps','ensemble',...(a.signals==='both'?['links','measurements']:a.signals&&a.signals!=='none'?[a.signals]:[])]:
      ['summary','refinement','energy','states'];
    if(a.table)choice(ids,a.table,problem);
    const matches=q=>resolve(q).every(({run},i)=>run.inputs===plans[i].run.inputs&&run.revision===plans[i].run.revision);
    return begin('comparison',p,a,j=>compare(j,plans,problem,storeTables),{studies:plans.length,tables:ids},{matches});
  }catch(error){
    if(error.code||error.name==='AbortError')throw error;
    throw problem('INVALID_COMPARISON',error.message,'source','Review the saved specialist settings, source IDs and requested mode.');
  }
}
