// Immutable, transportable input description. Never consult a live editor at export time.
// Fingerprints identify revisions in the UI. Exact strings, not fingerprints, drive invalidation.
export function revisionKey(...parts){
  let a=2166136261,b=0x9e3779b9;
  for(const text of parts){
    for(let i=0;i<text.length;i++){
      const c=text.charCodeAt(i);
      a=Math.imul(a^c,16777619);
      b=Math.imul(b^c,2246822519);
    }
    a=Math.imul(a^text.length,16777619);
  }
  return [a,b].map(n=>(n>>>0).toString(16).padStart(8,'0')).join('');
}

export function captureRun(project,graph,id,settings,signature=graph.signature(id,0)){
  const {epoch,start,end}=project;
  const dependencies=[...graph.walk(id)].map(key=>{
    const n=graph.items.get(key);
    return {id:key,name:n.name,type:n.type};
  });
  const publications={},pins={};
  for(const {id} of dependencies){
    const sat=graph.items.get(id)?.record?.[0];
    if(sat&&project.catalogPins?.[sat])pins[sat]=project.catalogPins[sat];
    const key=graph.items.get(id)?.origin?.revision;
    if(key&&graph.lab?.publications?.[key])publications[key]=graph.lab.publications[key];
  }
  const descriptor=JSON.stringify({source:id,epoch,start,end,settings,dependencies,
    ...(Object.keys(pins).length&&{catalogPins:pins}),
    ...(Object.keys(publications).length&&{publications})});
  return {schema:'orbital-field/run/1',scenario:project.name,timeScale:'UTC',timeUnit:'Unix ms',
    ...JSON.parse(descriptor),revision:revisionKey(signature,descriptor),inputs:signature,
    capturedUTC:new Date().toISOString()};
}

// Freeze the actual solver request. Do not rebuild it from current controls at
// export time. Several published channels can share one copy of these inputs.
export function studyRun(project,domain,source,request,dependencies,settings={}){
  const inputs=JSON.stringify(request);
  const descriptor=JSON.stringify({source,domain,epoch:project.epoch??project.start,start:project.start,end:project.end,
    settings,dependencies:[...new Set([source,...dependencies].filter(Boolean))].map(id=>({id}))});
  return {schema:'orbital-field/run/1',scenario:project.name,timeScale:'UTC',timeUnit:'Unix ms',
    ...JSON.parse(descriptor),inputs,revision:revisionKey(inputs,descriptor),capturedUTC:new Date().toISOString()};
}
export function publishChannel(lab,node,run,quantity){
  if(run){
    lab.publications??={};
    lab.publications[run.revision]??=run;
    node.origin={source:run.source,domain:run.domain,revision:run.revision,quantity,
      fingerprint:channelKey(node)};
  }
  lab.nodes.push(node);
  return node;
}
export const channelKey=node=>revisionKey(JSON.stringify([node.op,node.params,node.refs]));

export function runExport(run,state='current',extra={}){
  if(!['current','stale','frozen','unavailable'].includes(state))throw Error('Unknown result state.');
  return {...extra,run:{...run,state}};
}

export function savedRun(snapshot){
  return {...(snapshot.run??{schema:'orbital-field/snapshot/1',source:snapshot.source,
    revision:snapshot.revision,epoch:snapshot.epoch,settings:{eventStep:snapshot.searchSeconds,
      boundaryMs:snapshot.boundaryMs,sampleSeconds:snapshot.raw.stepSeconds,models:snapshot.provenance}}),
    inputs:snapshot.inputs,frozenUTC:new Date(snapshot.created).toISOString()};
}

// One machine-readable line, including for zero data rows. JSON escapes embedded CR/LF.
export const metadataLine=metadata=>'# Nebula Space Systems '+JSON.stringify(metadata);
