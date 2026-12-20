// Schema generation must stay browser-free. Resolve models, graphs and worker
// contracts only inside the user's paired browser.
const operationNumerics=('step channels spanMHz tuneLow tuneHigh retune acquire recover energyWh loadW storageMB recordMbps '+
  'sampleS periodS dutyPct detectPct falsePct missingPct clockUs driftPpm offsetHz driftHzS delaySigma frequencySigma angleSigma '+
  'commonPct fitCount iqCount iqRate iqTone seed draws requirement lossDb sharedSigma pathSigma noiseSigma fadeSigma fadeSeconds '+
  'pointingSigma attitudeSigma weatherSigma oscillatorSigma driftSigma').split(' ');
const spectrumKeys='id centerMHz spanMHz rbwKHz seconds rows scale top range units filter sources'.split(' ');
const studyKeys='id start end step draws seed signalSigma noiseSigma axis levels'.split(' ');
const operationsKeys=[...operationNumerics,'ids','start','end','pool','gate','legConstraints','overloadScope','axis','levels','oscillator','observationMode'];
const fields={pass:['id','start','end','index','profile'],study:studyKeys,spectrum:spectrumKeys,operations:operationsKeys,campaign:operationsKeys,validation:['stepSeconds']};
const scope={study:'rfStudy',spectrum:'spectrum',operations:'rfOperations',campaign:'rfOperations'};
export function rfTool(){
  const choice=(...values)=>({type:'string',enum:values});
  const string=description=>({type:'string',description,minLength:1});
  const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
  const text={type:'string',minLength:1},number={type:'number'},int={type:'integer'},flag={type:'boolean'};
  const numbers={type:'array',items:number},ids={type:'array',items:text};
  const operation=Object.fromEntries(operationNumerics.map(k=>[k,['channels','fitCount','iqCount','draws','seed'].includes(k)?int:number]));
  const settings=object({...operation,id:string('Resolved RF path ID returned by inspect.'),ids:{...ids,minItems:1},
    start:int,end:int,axis:text,levels:numbers,signalSigma:number,stepSeconds:number,gate:{type:'string'},
    index:{type:'integer',minimum:0,description:'Zero-based geometric pass within the selected interval.'},
    profile:{type:'object',description:'Pass-only overrides on the resolved RF profile. See inspect.passControls. Nested settings replace their whole group.'},
    legConstraints:flag,pool:choice('path','receiver','platform'),overloadScope:choice('path','pool'),
    oscillator:{type:'object',description:'Saved PNT clock snapshot with name and oscillator coefficients.'},
    observationMode:choice('all','none','single'),centerMHz:number,rbwKHz:number,seconds:number,rows:int,
    scale:choice('auto','manual'),top:number,range:number,units:choice('dBm','dBW','density'),filter:choice('input','band'),sources:ids});
  const map=object({id:string('New grid object ID.'),path:string('Resolved RF path with one ground endpoint.'),
    name:text,component:text,stat:choice('instant','min','max','mean','coverage','duration','count','longestGap'),
    south:number,north:number,west:number,east:number,heightKm:number,spacing:number,stepSeconds:number,
    colorRange:{...numbers,minItems:2,maxItems:2}},['id','path']);
  return {name:'of_rf',scope:'run',
    description:'[run] Inspect resolved paths and settings. Configure returns a guarded settings document. Map returns a grid document for of_commands and of_run. Estimate or run a pass budget with signal and quality detail, spectrum, link study, receiver operations, paired campaign or native validation job. Request table with the original job ID. Review proposals before committing them.',
    inputSchema:object({mode:choice('inspect','configure','estimate','run','map','table'),domain:choice(...Object.keys(fields)),
      settings,reset:{type:'boolean',description:'Use defaults instead of saved settings before applying overrides.'},
      time:{type:'integer',description:'Spectrum UTC in Unix milliseconds.'},seek:{type:'boolean',description:'Seek a sampled visible carrier before the spectrum frame.'},
      offset:{type:'integer',minimum:0},count:{type:'integer',minimum:1},
      map,table:string('Table ID from the original run inventory.'),job:string('Original completed RF job.')},['mode'])};
}

const tableNames={
  pass:['summary','passes','segments','qualified','quality','signals','manual'],
  spectrum:['summary','bins','waterfall','contributors'],
  study:['summary','draws'],
  operations:['summary','schedule','locks','reasons','observations','accuracy','differences','windows'],
  validation:['summary']
};
tableNames.campaign=[...tableNames.operations,'cases','byPath','draws','drivers'];
const check=(v,message)=>{if(!v)throw Error(message)};
const allowed=(value,keys)=>{
  for(const k of Object.keys(value))check(keys.includes(k),'Unexpected '+k+'. Choose from '+keys.join(', ')+'.');
};
const choice=(all,id)=>{const p=all.find(x=>x.id===id);check(p,'Choose a resolved RF path from inspect.');return p;};
const intervalRequest=(id,c)=>({id,mode:'intervals',stepSeconds:Math.max(.1,c.step)});
function eventRequests(paths,c,key){
  const gate=c.gate?intervalRequest(c.gate,c):null;
  const legs=c.legConstraints?paths.map(p=>{
    const root=p.id.slice(0,-4);
    const request=intervalRequest(root+'constraint',c);
    return key(request)?request:intervalRequest(root+'geometry',c);
  }):[];
  for(const request of [gate,...legs])if(request)check(key(request),'Missing RF availability object '+request.id+'.');
  return {gate,legs};
}
async function contracts(){
  const [paths,study,spectrum,operations,link,manifest]=await Promise.all([import('./rf-paths.mjs'),import('./rf-study.mjs'),
    import('./rf-spectrum.mjs'),import('./rf-operations-model.mjs'),import('./studio-link-budget.mjs'),import('./run-manifest.mjs')]);
  return {...paths,...study,...spectrum,...operations,...link,revisionKey:manifest.revisionKey};
}

function prepare(p,a,m,key){
  const {domain,settings:patch={},reset=false}=a;
  check(Object.hasOwn(fields,domain),'Choose an RF domain.');
  allowed(patch,fields[domain]);
  if(domain==='validation'){
    const stepSeconds=patch.stepSeconds??30;
    check(stepSeconds>=.1&&stepSeconds<=60,'Use a reference step between 0.1 and 60 seconds.');
    return {domain,settings:{stepSeconds},paths:[],estimate:{reference:'rf-reference.json'}};
  }
  const all=m.rfPaths(p);
  const saved=reset?null:p.workspace?.[scope[domain]];
  const period={start:p.start,end:p.end};
  let settings,paths,estimate,events,axis,time;
  if(domain==='operations'||domain==='campaign'){
    const ids=patch.ids??saved?.ids??(all.length===1?[all[0].id]:null);
    check(ids,'Select one or more resolved paths with settings.ids from inspect.');
    settings=m.normalizeRFOperations({...period,...saved,...patch,ids});
    paths=settings.ids.map(id=>choice(all,id));
    events=eventRequests(paths,settings,key);
    estimate=m.rfOperationsCost(paths,settings,domain==='campaign');
  }else{
    const id=patch.id??saved?.id??(all.length===1?all[0].id:null);
    const path=choice(all,id),prior=saved?.id===id?saved:null;
    if(domain==='pass'){
      check(!reset,'Pass studies always start from the resolved profile. Omit reset.');
      allowed(patch.profile??{},passKeys(m));
      const profile=m.normalizeLink({...path.profile,...patch.profile});
      const {start=p.start,end=p.end,index=0}=patch;
      check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&end>start,'Choose increasing UTC pass times.');
      check(Number.isSafeInteger(index)&&index>=0,'Choose a zero-based pass index.');
      settings={id,start,end,index,profile};
      paths=[path];
      const samples=Math.ceil(2*(end-start)/(1000*profile.stepSeconds));
      estimate={samples,manualSignals:profile.signals.length,manualChecks:samples*profile.signals.length,
        note:'Assumes continuous visibility before event refinement. Only the selected geometric pass receives detailed analysis.'};
    }else if(domain==='spectrum'){
      settings=m.normalizeSpectrum({...m.receiverDefaults(id,path.profile),...prior,...patch,id});
      paths=[path,...settings.sources.map(k=>choice(all,k))];
      check(paths.every(x=>x.to===path.to),'All spectrum sources must share one receiving platform.');
      time=a.time??p.time??p.start;
      check(Number.isSafeInteger(time)&&time>=p.start&&time<=p.end,'Choose an epoch inside the scenario.');
      axis=m.spectrumAxis(settings);
      const rows=m.spectrumTimes(settings,p.start,p.end,time).length;
      estimate={bins:axis.bins,rows,storageBytes:4*rows*axis.bins+8*rows,actualRbwKHz:axis.width*1000};
    }else{
      settings=m.normalizeRFStudy({...period,...prior,...patch,id});
      check(m.sweepAxes(path).includes(settings.axis),'Choose an axis supported by this path. See inspect.');
      paths=[path];
      estimate=m.rfStudyCost(path,settings);
    }
  }
  if(domain!=='spectrum')check(settings.start>=p.start&&settings.end<=p.end,'Use a study window inside the scenario.');
  return {domain,settings,paths,time,axis,events,estimate};
}

function signature(p,plan,key){
  const requests=plan.events?[plan.events.gate,...plan.events.legs].filter(Boolean):[];
  return JSON.stringify([p.epoch??p.start,p.start,p.end,plan.settings,plan.time,plan.paths,requests.map(key)]);
}
const stats={event:['coverage','instant','duration','count','longestGap'],field:['instant','max','min','mean']};
function components(path,g,m){
  const base=path.id.slice(0,-4);
  const values=[{id:path.route??path.owner,name:'Route available',stats:stats.event}];
  for(const [key,[name,unit]] of Object.entries(m.radioObservables)){
    if(g.items.has(base+key))values.push({id:base+key,name,unit,stats:stats.field});
  }
  if(path.profile.service!=='passive')values.push({id:path.id,name:'Usable rate',unit:'Mbit/s',stats:stats.field});
  return values;
}
const passKeys=m=>[...Object.keys(m.radioFields),...Object.keys(m.radioMenus),'signals','start','end','atmosphere','electronics',
  'rfEnvironment','txAntenna','rxAntenna','txPattern','rxPattern'];
function inspect(p,{offset=0,count=10},m,g){
  const all=m.rfPaths(p);
  const paths=all.slice(offset,offset+count).map(path=>{
    const {id,name,from,to,owner,route}=path;
    const period={start:p.start,end:p.end};
    const axes=m.sweepAxes(path).map(key=>{
      const [name,unit,,min,max]=m.radioFields[key];
      return {key,name,unit,min,max,value:path.profile[key]};
    });
    const existing=components(path,g,m);
    const carriers=m.carrierOptions(g.objects.get(id),g.objects);
    const live={refs:{rate:id},carriers,existing,behavior:'live',domain:'RF',clock:path.profile.clock,...period,
      revision:m.revisionKey(g.signature(id,'rf-live')),availability:'Requires valid endpoint states. Unavailable measurements are null.'};
    return {id,name,from,to,owner,route,service:path.profile.service,clock:path.profile.clock,axes,live,
      map:path.station?existing:[],defaults:{pass:{id,...period,index:0},spectrum:m.receiverDefaults(id,path.profile),
        study:m.normalizeRFStudy({id,...period}),operations:m.normalizeRFOperations({ids:[id],...period})}};
  });
  const saved=Object.fromEntries(Object.entries(scope).map(([d,k])=>[d,p.workspace?.[k]??null]));
  const operationFields=Object.entries(m.operationFields).map(([key,[label,value,min,max,integer]])=>({
    key,label,default:value,min,max,type:integer?'integer':'number'}));
  return {total:all.length,offset,next:offset+paths.length<all.length?offset+paths.length:null,paths,saved,operationFields,
    liveQuantities:{rfPathValue:m.pathQuantities,rfCarrierValue:m.carrierQuantities},
    settings:fields,tradeAxes:m.tradeAxes,tableNames,passControls:{keys:passKeys(m),fields:m.radioFields,menus:m.radioMenus,
      signal:['name','frequencyMHz','widthMHz','powerDbw','start','end'],profile:'Preview-only overrides. To persist changes edit the link or its bound equipment.'}};
}

function gridDocument(p,map,m,g,gridLayout,buildGraph){
  check(map,'Supply a map with a new grid ID and path from inspect.');
  const path=choice(m.rfPaths(p),map.path),site=path.station;
  check(site,'RF coverage grids require a ground endpoint.');
  check(!g.items.has(map.id),'Choose an unused grid ID.');
  const options=components(path,g,m);
  const component=options.find(c=>c.id===(map.component??options[0].id));
  check(component,'Select a map component available on this RF path.');
  const stat=map.stat??component.stats[0];
  check(component.stats.includes(stat),'Supported statistics for '+component.name+' are '+component.stats.join(', ')+'.');
  const wrap=v=>v>180?v-360:v< -180?v+360:v;
  const spec={name:map.name??('RF · '+component.name).slice(0,100),component:component.id,stat,
    pointId:path.uplink?path.from:path.to,heights:[map.heightKm??site.heightKm??0],
    south:map.south??Math.max(-90,site.latitude-6),north:map.north??Math.min(90,site.latitude+6),
    west:map.west??wrap(site.longitude-8),east:map.east??wrap(site.longitude+8),spacing:map.spacing??1,
    stepSeconds:map.stepSeconds??Math.max(10,Math.ceil((p.end-p.start)/4000000)),
    ...(map.colorRange&&{colorRange:map.colorRange})};
  const definition={id:map.id,...spec};
  buildGraph({...p,lab:{...p.lab,grids:[...(p.lab?.grids??[]),definition]}});
  const sites=gridLayout(definition).length;
  return {document:{version:1,commands:[{action:'insert',kind:'grid',id:map.id,spec}]},request:{id:map.id},
    estimate:{sites,samples:sites*(stat==='instant'?1:1+Math.ceil((p.end-p.start)/1000/spec.stepSeconds))}};
}
async function windows(job,events,worker){
  const signal=job.controller.signal,cache=new Map();
  const read=async request=>{
    if(cache.has(request.id))return cache.get(request.id);
    job.stage='Evaluating '+request.id;
    const chunks=[];
    const result=await worker({type:'run',project:job.project,request,blockSize:2048},signal,
      data=>{if(data.chunk)chunks.push(data.chunk);});
    check(result.kind==='intervals','RF availability must be a condition or interval.');
    const yes=[];
    for(const chunk of chunks){
      signal.throwIfAborted();
      const page=JSON.parse(await chunk.blob.text());
      for(const {set,start,end} of page.rows??page)if(set==='yes')yes.push({start,end});
    }
    cache.set(request.id,yes);
    return yes;
  };
  const gate=events.gate?await read(events.gate):null,legWindows=events.legs.length?[]:null;
  for(const r of events.legs)legWindows.push(await read(r));
  return {gate,legWindows};
}

async function solve(job,plan,worker,problem){
  const [{budgetWorker},{radioRun}]=await Promise.all([import('./compute-settings.mjs'),import('./rf-export.mjs')]);
  const {domain,settings,paths,estimate,events}=plan;
  const {signal}=job.controller;
  signal.throwIfAborted();
  let name,request;
  if(domain==='pass'){
    name='studio-link-pass.mjs?inspect';
    const {record,station,uplink,peer,interferers,upstream}=paths[0];
    const {profile,index,start,end}=settings;
    request={profile,context:{record,station,start,end,uplink,peer,interferers,upstream},index};
  }else if(domain==='spectrum'){
    name='rf-spectrum-worker.mjs';
    request={task:'init',config:settings,start:job.project.start,end:job.project.end,time:plan.time,paths};
  }else if(domain==='validation'||domain==='study'){
    name='rf-study-worker.mjs';
    request=domain==='validation'?{validate:settings}:{path:paths[0],settings};
  }else{
    name='rf-operations-worker.mjs';
    request={paths,settings,trades:domain==='campaign',...await windows(job,events,worker)};
  }
  signal.throwIfAborted();
  const service=budgetWorker(new URL('./'+name,import.meta.url),'RF '+domain,{workerMiB:estimate.memoryMiB??48});
  let abort;
  function send(message){
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal.addEventListener('abort',abort,{once:true});
      service.onerror=service.onmessageerror=e=>reject(Error(e.message||'RF worker unavailable.'));
      service.onmessage=({data})=>{
        if(data.error)return reject(problem('RF_FAILED',data.error,'settings','Inspect paths and available measurement times, then retry.'));
        if(data.progress!=null){job.progress=.9*data.progress;return;}
        resolve(data);
      };
      service.postMessage(message);
    }).finally(()=>signal.removeEventListener('abort',abort));
  }
  try{
    job.stage='Computing RF '+domain;
    let answer=await send(request);
    if(domain==='spectrum'&&job.input.seek){
      job.stage='Seeking a visible carrier';
      const {seek}=await send({task:'seek',time:plan.time});
      request.time=seek;
      answer=await send({task:'slice',time:seek});
    }
    signal.throwIfAborted();
    const {inputs,...run}=radioRun(job.project,domain==='campaign'?'operations':domain==='pass'?'pass-budget':domain,request,paths,
      [events?.gate,...(events?.legs??[])].filter(Boolean).map(r=>r.id));
    run.mode=domain;
    run.config=settings;
    if(domain==='pass'){
      if(settings.index>0&&answer.result.index!==settings.index)throw problem('INVALID_RF','Pass index exceeds the '+answer.result.access.length+
        ' available passes.','settings.index','Use index 0 and read the passes table first.');
      run.settings.stepSeconds=settings.profile.stepSeconds;
    }
    run.paths=paths.map(({id,name,from,to,owner,route})=>({id,name,from,to,owner,route}));
    if(domain==='spectrum')Object.assign(run,{time:request.time,axis:plan.axis,seek:!!job.input.seek});
    if(domain==='validation')Object.assign(run,{checks:answer.result.checks,failed:answer.result.failed});
    return {result:answer.result??answer,run,request};
  }finally{service.terminate();}
}

const number=(id,unit='1',name=id)=>({id,name,unit:unit||'1',type:'number'});
const time=id=>({id,name:id,type:'time',unit:'ms'});
const text=id=>({id,name:id,type:'text'});
const flag=id=>({id,name:id,type:'boolean'});
const table=(id,columns,rows,time)=>({id,columns,rows,time});
const finite=n=>Number.isFinite(n)?n:null;
const columns=units=>Object.entries(units).map(([id,u])=>number(id,u));
const take=(row,keys)=>Object.fromEntries(keys.map(k=>[k,row[k]??null]));

function spectrumTables({row,grid},{settings,paths,axis},m){
  const {bins,min,width}=axis;
  const unit=m.powerUnits[settings.units];
  const frequency=j=>min+(j+.5)*width;
  function* samples(){
    for(let i=0;i<bins;i++)yield {bin:i,frequencyMHz:frequency(i),value:finite(row.values[i]),baseline:finite(row.base[i]),
      response:finite(row.responseBins?.[i])};
  }
  function* frames(){
    for(const [i,time] of grid.times.entries()){
      const frame={time};
      for(let j=0;j<bins;j++)frame['bin_'+j]=finite(grid.data[i*bins+j]);
      yield frame;
    }
  }
  const levels=Array.from({length:bins},(_,i)=>({...number('bin_'+i,unit,frequency(i)+' MHz'),interpolation:'nearest'}));
  const metrics={count:'1',dopplerHz:'Hz',integratedDbm:'dBm',peak:unit,peakBin:'1',peakMHz:'MHz',missingFrames:'1'};
  return [
    table('summary',[time('time'),flag('active'),flag('missing'),text('reason'),...columns(metrics)],[{
      time:row.time,active:row.active??null,missing:!!row.missing,reason:row.reason??null,count:row.count??null,
      dopplerHz:finite(row.dopplerHz),integratedDbm:finite(row.integratedDbm),peak:finite(row.peak),
      peakBin:row.peakBin>=0?row.peakBin:null,peakMHz:row.peakBin>=0?frequency(row.peakBin):null,missingFrames:grid.missing
    }],'time'),
    table('bins',columns({bin:'1',frequencyMHz:'MHz',value:unit,baseline:unit,response:'1'}),samples()),
    table('waterfall',[time('time'),...levels],frames(),'time'),
    table('contributors',[text('label'),text('path'),...columns({centerMHz:'MHz',widthMHz:'MHz',low:'MHz',high:'MHz',level:'dBm'})],
      (row.contributions??[]).map(c=>{
        const source=typeof c.label==='number'?paths[c.label]:null;
        return {...c,label:source?.name??String(c.label),path:source?.id??null};
      }))
  ];
}
function studyTables(r,{settings:s},m){
  const axis=number('value',m.radioFields[s.axis][1],s.axis);
  const service={nominalS:'s',nominalMB:'MB',minMargin:'dB',p05:'s',p50:'s',p95:'s',medianMB:'MB',lowMargin:'dB',
    successPct:'%',availableS:'s',visibleS:'s',windowS:'s'};
  function* draws(){
    for(const [value,draw,signalDb,thermalDb,serviceS,marginDb,volumeMB] of r.runs)
      yield {value,seed:s.seed,draw,signalDb,thermalDb,serviceS,marginDb,volumeMB};
  }
  return [
    table('summary',[axis,number('seed'),number('draws'),...columns(service)],
      r.rows.map(x=>({value:x.value,seed:s.seed,draws:s.draws,nominalS:x.nominal.seconds,nominalMB:r.passive?null:x.nominal.mb,
        minMargin:x.nominal.minMargin,p05:x.p05,p50:x.p50,p95:x.p95,medianMB:r.passive?null:x.medianMB,
        lowMargin:x.lowMargin,successPct:x.successPct,availableS:r.available,visibleS:r.visible,windowS:r.seconds}))),
    table('draws',[axis,...columns({seed:'1',draw:'1',signalDb:'dB',thermalDb:'dB',serviceS:'s',marginDb:'dB',volumeMB:'MB'})],draws())
  ];
}
const channels={delay:'µs',frequency:'Hz',azimuth:'°'};
const observables=Object.keys(channels);
const derived=prefixes=>prefixes.flatMap(prefix=>Object.entries(channels).map(([id,u])=>number(prefix+'_'+id,prefix==='slope'?u+'/s':u)));
function observations(o,paths){
  function* records(){
    for(const [i,s] of (o?.series??[]).entries())for(const row of s.records){
      const data={path:paths[i].id,time:row.time,status:row.status,window:row.window,sinrDb:row.snrDb,
        receiverTimeNs:row.receiverTimeNs??null,receiverRatePpb:row.receiverRatePpb??null};
      for(const [k,id] of observables.entries()){
        data['truth_'+id]=finite(row.truth?.[k]);data['observed_'+id]=finite(row.observed?.[k]);
        const fit=row.fit?.[k];
        data['estimate_'+id]=finite(fit?.value);data['half95_'+id]=finite(fit?.half95);data['slope_'+id]=finite(fit?.slope);
      }
      yield data;
    }
  }
  function* accuracy(){
    for(const [i,s] of (o?.series??[]).entries())for(const [k,x] of s.metrics.entries()){
      const key=observables[k];
      yield {path:paths[i].id,key,unit:channels[key],...s.counts,...x};
    }
  }
  function* differences(){
    for(const {i,j,matches,sigma} of o?.pairs??[])for(const match of matches){
      const row={a:paths[i].id,b:paths[j].id,time:match.time};
      for(const [k,id] of observables.entries()){
        row['truth_'+id]=finite(match.truth[k]);row['observed_'+id]=finite(match.observed[k]);
        row['error_'+id]=finite(match.err[k]);row['sigma_'+id]=finite(sigma[k]);
      }
      yield row;
    }
  }
  return [
    table('observations',[text('path'),time('time'),text('status'),number('window'),number('sinrDb','dB'),
      number('receiverTimeNs','ns'),number('receiverRatePpb','ppb'),...derived(['truth','observed','estimate','half95','slope'])],
      records(),paths.length===1?'time':undefined),
    table('accuracy',[text('path'),text('key'),text('unit'),
      ...['detected','missed','quiet','falseAlarm','missing','bias','rms','fitRms','within','fitted'].map(k=>number(k))],accuracy()),
    table('differences',[text('a'),text('b'),time('time'),...derived(['truth','observed','error','sigma'])],differences())
  ];
}

function paired({trade,settings:c},{paths},m){
  const {axis,rows,factors}=trade;
  const unit={channels:'1',spanMHz:'MHz',retune:'s',acquire:'s',recover:'s',lossDb:'dB',storageMB:'MB',loadW:'W',energyWh:'Wh'};
  const value=number('value',unit[axis],axis);
  const factorUnits={pct:'%',Hz_per_s:'Hz/s',deg:'°'};
  const factorColumns=Object.entries(m.operationFactors).map(([id,[name,u]])=>number('factor_'+id,factorUnits[u]??u,name));
  const lockColumns=paths.map((p,i)=>number('lock_'+i,'s',p.name+' · locked'));
  function* draws(){
    for(const r of rows)for(const [i,shortestS] of r.shortest.entries()){
      const draw={value:r.value,seed:c.seed,draw:i+1,shortestS,success:shortestS+1e-9>=c.requirement};
      for(const [key,x] of Object.entries(factors[i]))draw['factor_'+key]=x;
      for(const [j,data] of r.seconds.entries())draw['lock_'+j]=data[i];
      yield draw;
    }
  }
  function* details(){
    for(const r of rows)for(const [i,p] of r.perPath.entries())yield {
      value:r.value,path:paths[i].id,nominalS:r.nominal[i],medianS:p.median,successPct:100*p.probability};
  }
  function* drivers(){
    for(const row of rows)for(const d of row.drivers)yield {value:row.value,factor:d.name,correlation:d.r};
  }
  return [
    table('cases',[value,...columns({seed:'1',draws:'1',requiredS:'s',jointPct:'%',low95Pct:'%',high95Pct:'%',p05:'s',median:'s',p95:'s',winPct:'%'})],
      rows.map(r=>({value:r.value,seed:c.seed,draws:c.draws,requiredS:c.requirement,jointPct:100*r.probability,low95Pct:100*r.ci[0],
        high95Pct:100*r.ci[1],p05:r.p05,median:r.median,p95:r.p95,winPct:100*r.winShare}))),
    table('byPath',[value,text('path'),...columns({nominalS:'s',medianS:'s',successPct:'%'})],details()),
    table('draws',[value,number('seed'),number('draw'),number('shortestS','s'),flag('success'),...factorColumns,...lockColumns],draws()),
    table('drivers',[value,text('factor'),number('correlation')],drivers())
  ];
}

function operationTables(result,plan,m,request){
  const {allocation:a,observations:o,trade}=result;
  const {paths}=plan;
  const units={visibleS:'s',qualifiedS:'s',occupiedS:'s',allocatedS:'s',recordedMB:'MB',deliveredMB:'MB',energyWh:'Wh'};
  function* bookings(list){
    for(const [i,items] of list.entries())for(const row of items)yield {
      path:paths[i].id,start:row.start,end:row.end,durationS:(row.end-row.start)/1000,channel:row.channel,
      code:row.code,reason:row.reason,dataMB:row.dataMB,energyWh:row.energyWh};
  }
  function* availability(){
    for(const {start,end} of request.gate??[])yield {path:null,gate:plan.events.gate.id,start,end};
    for(const [i,windows] of (request.legWindows??[]).entries())for(const {start,end} of windows)
      yield {path:paths[i].id,gate:plan.events.legs[i].id,start,end};
  }
  const schedule=[text('path'),time('start'),time('end'),number('durationS','s'),number('channel'),text('code'),
    text('reason'),number('dataMB','MB'),number('energyWh','Wh')];
  return [
    table('summary',[text('id'),text('name'),text('pool'),...columns(units),number('unionS','s'),number('shortestS','s')],
      a.stats.map(r=>({...take(r,['id','name','pool',...Object.keys(units)]),unionS:a.unionS,shortestS:a.shortestS}))),
    table('schedule',schedule,bookings(a.bookings)),
    table('locks',schedule,bookings(a.byPath)),
    table('reasons',[text('path'),text('reason'),number('seconds','s')],
      a.stats.flatMap(r=>Object.entries(r.reason).map(([reason,seconds])=>({path:r.id,reason,seconds})))),
    ...observations(o,paths),
    table('windows',[text('path'),text('gate'),time('start'),time('end')],availability()),
    ...(trade?paired(result,plan,m):[])
  ];
}
function passTables(result,{settings:{profile},paths:[path]},m){
  const {rows,access,index=null,usableS,volumeMB,grossMB=0}=result;
  const current=access[index],durationS=current?(current.end-current.start)/1000:0;
  const pass=number('index'),segment=number('segment'),bounds=[time('start'),time('end')];
  const selected={index,start:current?.start??null,end:current?.end??null,durationS};
  const summary=table('summary',[text('id'),number('passes'),pass,...bounds,number('durationS','s'),
    number('peakElevation','°'),number('segments'),number('usableS','s'),number('usablePct','%'),
    number('grossMB','MB'),number('volumeMB','MB'),flag('passive'),flag('crosslink')],
    [{id:path.id,passes:access.length,...selected,peakElevation:current?.peakElevation??null,segments:rows.length,
      usableS,usablePct:durationS?100*usableS/durationS:null,grossMB,volumeMB,passive:profile.service==='passive',crosslink:!!path.peer}]);
  const passes=table('passes',[pass,...bounds,number('durationS','s'),number('peakElevation','°'),flag('selected')],
    access.map((r,i)=>({index:i,start:r.start,end:r.end,durationS:(r.end-r.start)/1000,
      peakElevation:r.peakElevation??null,selected:i===index})));
  const base=[pass,segment,...bounds,time('time'),number('durationS','s')];
  const quality=[...base,text('mode'),text('reason'),flag('qualified'),flag('visible'),flag('active'),
    flag('blocked'),flag('limited'),flag('calibrationClamped'),number('signalCount'),
    ...columns({marginDb:'dB',bitErrorRate:'1',packetErrorRate:'1',snrDb:'dB',sinrDb:'dB',rateMbps:'Mbit/s',
      goodputMbps:'Mbit/s',meanGoodputMbps:'Mbit/s',upstreamQualified:'1',upstreamSinrDb:'dB',upstreamGoodputMbps:'Mbit/s'})];
  const details=[...quality,time('transmitTime'),time('receiveTime'),...columns({rangeKm:'km',elevation:'°',delayS:'s',
    txAz:'°',txOff:'°',rxAz:'°',rxOff:'°',clearanceKm:'km',radialKmS:'km/s',sourceProjectionKmS:'km/s',
    groundAz:'°',latitudeDeg:'°',longitudeDeg:'°',heightKm:'km',backgroundDbw:'dBW',totalInputDbw:'dBW',relayedNoiseDbw:'dBW'})];
  for(const [k,[name,unit]] of Object.entries(m.radioObservables))if(!details.some(c=>c.id===k))details.push(number(k,unit,name));
  const span=(r,i)=>({index,segment:i,start:r.start,end:r.end,time:r.time??null,durationS:(r.end-r.start)/1000});
  function* budgets(cols,only=false){
    const keys=cols.map(c=>c.id);
    for(const [i,r] of rows.entries()){
      if(only&&!r.qualified)continue;
      yield take({...r,...span(r,i),qualified:r.qualified==null?null:!!r.qualified,delayMs:r.delayS==null?null:1000*r.delayS,
        signalCount:r.carriers?.length??0,upstreamQualified:r.upstream?.qualified,upstreamSinrDb:r.upstream?.sinrDb,
        upstreamGoodputMbps:r.upstream?.goodputMbps},keys);
    }
  }
  const carrier=[text('id'),text('name'),...columns({frequencyMHz:'MHz',widthMHz:'MHz',powerDbw:'dBW'})];
  function* signals(){
    for(const [i,r] of rows.entries())for(const s of r.carriers??[])yield {...span(r,i),
      ...take(s,['id','name','frequencyMHz','widthMHz','powerDbw','inputDbw','overlap','filteredDbw']),
      carrier:m.carrierKey(s),manual:!!s.local};
  }
  return [summary,passes,table('segments',details,budgets(details),'time'),table('qualified',details,budgets(details,true),'time'),
    table('quality',quality,budgets(quality),'time'),
    table('signals',[...base,...carrier,...columns({inputDbw:'dBW',overlap:'1',filteredDbw:'dBW'}),text('carrier'),flag('manual')],signals()),
    table('manual',[...carrier,...bounds],profile.signals.map((s,i)=>({id:'local:'+i,...s})))];
}
export function rfTables(result,plan,m,request){
  if(plan.domain==='pass')return passTables(result,plan,m);
  if(plan.domain==='spectrum')return spectrumTables(result,plan,m);
  if(plan.domain==='study')return studyTables(result,plan,m);
  if(plan.domain==='validation')return [table('summary',[text('name'),text('unit'),number('limit'),number('count'),
    number('failed'),number('worst')],result.rows)];
  return operationTables(result,plan,m,request);
}

function tableChoice(ids,id,problem){
  if(!ids.includes(id))throw problem('INVALID_ARGUMENT','Unknown RF table '+id+'.','table','Choose '+ids.join(', ')+'.');
}
export async function executeRF(a,{source,expected,signal,check:authorize,checkRevision,completed,begin,problem,worker,runKey}){
  authorize('run');
  signal.throwIfAborted();
  const {mode,domain}=a;
  const {storeTables,selectTable}=await import('./automation-campaign.mjs');
  signal.throwIfAborted();
  if(mode==='table'){
    if(!a.job||!a.table||Object.keys(a).some(k=>!['mode','job','table'].includes(k)))
      throw problem('INVALID_ARGUMENT','Supply mode, original RF job and table only.','job');
    const owner=completed(a.job);
    if(owner.type!=='rf')throw problem('INVALID_ARGUMENT','Choose the original RF job.','job');
    tableChoice(owner.campaign.saved.map(t=>t.id),a.table,problem);
    return begin('rfTable',owner.project,a,j=>selectTable(j,owner,a.table),undefined,{sources:[owner],revision:owner.revision});
  }
  const m=await contracts();
  signal.throwIfAborted();
  checkRevision(expected);
  try{
    if(mode==='inspect'||mode==='map'){
      allowed(a,mode==='inspect'?['mode','offset','count']:['mode','map']);
      const [{buildGraph},{gridLayout}]=await Promise.all([import('./lab-engine.mjs'),import('./lab-model.mjs')]);
      signal.throwIfAborted();
      checkRevision(expected);
      const g=buildGraph(source);
      if(mode==='inspect')return inspect(source,a,m,g);
      return {revision:expected,...gridDocument(source,a.map,m,g,gridLayout,buildGraph)};
    }
    allowed(a,['mode','domain','settings','reset',...(domain==='spectrum'&&mode!=='configure'?['seek','time']:[]),
      ...(mode==='run'?['table']:[])]);
    const resolve=p=>prepare(p,a,m,r=>runKey(p,r));
    const plan=resolve(source);
    if(mode==='configure'){
      check(scope[domain],'Use run for a preview. To save pass changes, edit the link or its bound equipment.');
      const {recordedDigest}=await import('./script-program.mjs');
      signal.throwIfAborted();
      checkRevision(expected);
      const id=scope[domain],before=recordedDigest(source.workspace?.[id]);
      const changes=[{scope:'study',id,before,after:plan.settings}];
      return {revision:expected,settings:plan.settings,document:{version:1,commands:[{action:'replayEdit',changes}]}};
    }
    if(mode==='estimate')return {domain,settings:plan.settings,...plan.estimate};
    if(a.table)tableChoice(tableNames[domain],a.table,problem);
    const key=(p,plan)=>signature(p,plan,r=>runKey(p,r)),initial=key(source,plan);
    return begin('rf',source,a,async job=>{
      const {result,run,request}=await solve(job,plan,worker,problem);
      return storeTables(job,rfTables(result,plan,m,request),run);
    },plan.estimate,{matches:p=>domain==='validation'||key(p,resolve(p))===initial});
  }catch(error){
    if(error.code||error.name==='AbortError')throw error;
    throw problem('INVALID_RF',error.message,mode==='map'?'map':'settings','Use mode inspect to list resolved paths, allowed axes, defaults and saved settings.');
  }
}
