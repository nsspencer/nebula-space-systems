import {staticSite} from './site-mode.mjs';
// Discoverable from the local bridge. Feed access, search and SGP4 comparisons
// all run in one private browser worker per paired session.
const label=description=>({type:'string',minLength:1,description});
const choice=(...values)=>({type:'string',enum:values});
const utc=description=>({type:'integer',description:description+' · Unix UTC ms'});
const hours=description=>({type:'number',minimum:0,description});
const defaultHint='Search again and use the snapshot, sat: ID and current scenario revision in a fresh preview.';
const properties={
  mode:choice('search','refresh','preview','commit','close'),
  snapshot:label('Session snapshot from search or refresh. Required for paging, preview and commit.'),
  revision:label('Current scenario revision returned by of_status. Required for preview and commit.'),
  query:{type:'string',description:'Studio name or NORAD search.'},
  page:{type:'integer',minimum:0,description:'Zero-based Studio page. Follow next with the same query, snapshot and filters.'},
  orbit:choice('LEO','MEO','GEO','HEO','unknown'),type:choice('payload','rocket-body','debris','unknown'),
  owner:label('Catalog owner code or unknown.'),purpose:label('Catalog purpose or unknown.'),
  policy:{type:'object',additionalProperties:false,description:'Pass the same policy to search and preview. All limits are inclusive.',
    properties:{asOf:utc('Reference time for element age, defaults to the snapshot capture time'),
      epochFrom:utc('Earliest permitted element epoch'),epochTo:utc('Latest permitted element epoch'),
      maxAgeHours:hours('Maximum absolute difference between asOf and the element epoch.'),
      allowFuture:{type:'boolean',description:'Allow epochs later than asOf. Default true.'},
      maxSnapshotHours:hours('Maximum age of the local capture at search, preview and commit.'),
      requireOnline:{type:'boolean',description:'Reject offline catalogs and any feed reporting a cache fallback.'}}},
  id:label('Exact satellite ID such as sat:25544 from search.'),
  replace:{type:'boolean',description:'Preview a changed record for an existing pinned satellite.'},
  allowOlder:{type:'boolean',description:'Additionally allow rollback to an older epoch during replacement preview.'},
  proposal:label('One-use preview ID. Every new preview, refresh or close invalidates previous proposals.')
};
export function satelliteCatalogTool(){
  return {name:'of_satellites',scope:'read',description:'[read, run for SGP4 differences, write for commit] Search the locally served live satellite catalog and pin an exact revision. Search captures a snapshot on first use. Refresh explicitly to fetch again. Preview with snapshot, id, policy and scenario revision. Commit with snapshot, proposal and the same revision. No automatic updates. Close to release the snapshot.',
    inputSchema:{type:'object',properties:structuredClone(properties),required:['mode'],additionalProperties:false}};
}
function insist(ok,message,path,code='INVALID_ARGUMENT',hint=defaultHint){
  if(!ok)throw Object.assign(Error(message),{path,code,hint});
}
function validateRequest(a){
  const common=['query','orbit','type','owner','purpose','policy'];
  const allowed={search:[...common,'page','snapshot'],refresh:common,
    preview:['snapshot','revision','id','policy','replace','allowOlder'],commit:['snapshot','revision','proposal'],close:[]}[a.mode];
  insist(allowed,'Unknown catalog action.','mode');
  for(const key of Object.keys(a))insist(key==='mode'||allowed.includes(key),'Remove '+key+' for '+a.mode+'.',key);
  if(a.mode==='preview'||a.mode==='commit'||a.page>0)insist(a.snapshot,'Supply an explicit catalog snapshot.','snapshot');
  if(a.mode==='preview'){
    insist(/^sat:[1-9]\d{0,8}$/.test(a.id),'Choose an exact catalog sat: ID.','id');
    insist(!a.allowOlder||a.replace,'Older epochs require an intentional replacement.','replace');
  }
  if(a.mode==='commit')insist(a.proposal,'Supply the proposal from the preview.','proposal');
  if(a.policy){
    for(const key of ['asOf','epochFrom','epochTo'])if(a.policy[key]!=null)
      insist(Number.isSafeInteger(a.policy[key])&&Number.isFinite(new Date(a.policy[key]).getTime()),'Invalid UTC milliseconds.','policy.'+key);
    const {epochFrom,epochTo}=a.policy;
    insist(!(epochFrom>epochTo),'The earliest epoch exceeds the latest.','policy.epochFrom');
  }
}

function dateFilter(epoch,p){
  return Number.isFinite(epoch)&&!(epoch<p.epochFrom||epoch>p.epochTo)
    &&(p.allowFuture||epoch<=p.asOf)&&!(Math.abs(p.asOf-epoch)/3600000>p.maxAgeHours);
}
function checkSnapshot(info,policy,now){
  const hint='Inspect a newly refreshed feed or review the requested freshness policy.';
  insist(!(policy.requireOnline&&(info.offline||info.feeds.some(x=>x.cached))),
    'This catalog is offline or includes a feed using a cached fallback.','policy.requireOnline','CATALOG_OFFLINE',hint);
  insist(!((now-info.observed)/3600000>policy.maxSnapshotHours),'This snapshot is too old.',
    'policy.maxSnapshotHours','STALE_CATALOG',hint);
}
function metadata(feed,observed,sha256,total,facets){
  const feeds=(feed.sources??[]).map(s=>{
    const publishedAt=typeof s.publishedAt==='string'?Date.parse(s.publishedAt):s.publishedAt;
    return {name:String(s.label??s.key??'').slice(0,140),cached:!!s.error||!!s.cached,publishedAt:Number.isFinite(publishedAt)?publishedAt:null};
  });
  return {origin:staticSite?(feed.origin??'/feeds/catalog.json'):'/api/catalog',observed,sha256,version:String(feed.version??''),offline:feed.offline===true,
    rejectedPushes:feed.rejectedPushes??0,feeds,total,facets};
}
async function localFeed(){
  if (staticSite) {
    const {staticCatalog}=await import('./static-catalog.mjs');
    return new TextEncoder().encode(JSON.stringify(await staticCatalog(true)));
  }
  // Do not follow redirects, send a referring URL or consult /api/config.
  const response=await fetch('/api/catalog',{method:'GET',cache:'no-store',credentials:'omit',
    referrerPolicy:'no-referrer',redirect:'error',mode:'same-origin'});
  if(!response.ok)throw Error('No catalog response.');
  return new Uint8Array(await response.arrayBuffer());
}

// The injectable byte source is for local numerical and privacy regressions.
// There is deliberately no URL, file, fetch option or custom feed on the wire.
export async function createCatalogReader(library,{load=localFeed,now=Date.now}={}){
  const [{catalogLayers,catalogPage},{catalogFacets},{catalogProposal,liveContext,elementKey},
    {validateSatelliteRecord},{newId},{localSha256}]=await Promise.all([
    import('./orbit-catalog.mjs'),import('./astro.mjs'),import('./catalog-freeze.mjs'),
    import('./scenarios.mjs'),import('./scenario-contract.mjs'),import('./local-sha256.mjs')]);
  let snapshot,layer,info;
  async function capture(){
    try{
      const bytes=await load(),feed=JSON.parse(new TextDecoder().decode(bytes));
      if(!Array.isArray(feed?.elements))throw Error('Missing elements.');
      // Live rows are TLE/OMM records. Never interpret a designed trajectory
      // from a project overlay as a public satellite.
      const allowed=r=>Array.isArray(r)&&r.length<=16&&typeof r[0]==='string'&&/^[1-9]\d{0,8}$/.test(r[0]);
      const next=catalogLayers(library);
      const fallbacks=Object.fromEntries(Object.entries(feed.pushFallbacks??{}).filter(([,r])=>!r||allowed(r)));
      const live=next.refresh({elements:feed.elements.filter(allowed),objects:feed.objects??{},pushFallbacks:fallbacks,
        version:feed.version,offline:feed.offline,sources:feed.sources});
      const details=metadata(next.metadata,now(),localSha256(bytes),live.size,catalogFacets(live));
      const id=newId();
      layer=next;info=details;snapshot=id;
    }catch{
      insist(false,'Cannot read the local satellite feed.','snapshot','CATALOG_UNAVAILABLE',
        'Check the local catalog status and retry refresh. The existing project is unchanged.');
    }
  }
  function describe(id,policy){
    const satellite=layer.live.get(id),record=layer.record(id,true);
    const {name,epoch,type,orbit,owner,purposes}=satellite;
    return {id:'sat:'+id,norad:id,name,epoch,ageHours:(policy.asOf-epoch)/3600000,
      type,orbit,owner:owner||'unknown',purposes,format:typeof record[3]==='string'?'TLE':'OMM',revision:elementKey(record)};
  }
  return async(a,project)=>{
    validateRequest(a);
    insist(['search','refresh','preview'].includes(a.mode),'Unexpected worker request.','mode');
    if(a.snapshot)insist(a.snapshot===snapshot,'The catalog snapshot is no longer active.','snapshot','STALE_CATALOG');
    if(!snapshot||a.mode==='refresh')await capture();
    const policy={asOf:info.observed,allowFuture:true,requireOnline:false,...a.policy};
    checkSnapshot(info,policy,now());
    const header={snapshot,catalog:info,policy};
    if(a.mode==='preview'){
      const id=a.id.slice(4),row=layer.record(id,true);
      insist(row,'Satellite is absent from this catalog.','id','UNKNOWN_SATELLITE');
      insist(dateFilter(row[2],policy),'Element epoch falls outside the requested freshness policy.','policy','STALE_ELEMENTS');
      const record=validateSatelliteRecord(row);
      const metadata={version:info.version,offline:info.offline,
        sources:info.feeds.map(f=>({label:f.name,error:f.cached,publishedAt:f.publishedAt}))};
      const context=liveContext({observed:info.observed});
      const candidate=catalogProposal(project,{record,metadata,context},project.propagate===false?undefined:library);
      return {...header,item:describe(id,policy),candidate};
    }
    let candidates=layer.live;
    if(a.owner||a.purpose||a.policy){
      candidates=new Map();
      for(const [id,o] of layer.live){
        if(a.owner&&a.owner!==(o.owner||'unknown'))continue;
        if(a.purpose&&!(o.purposes.length?o.purposes:['unknown']).includes(a.purpose))continue;
        if(dateFilter(o.epoch,policy))candidates.set(id,o);
      }
    }
    const result=catalogPage(candidates,a);
    const items=result.items.map(({id})=>describe(id,policy));
    return {...header,...result,items,next:result.first+items.length<result.total?result.page+1:null};
  };
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope&&self.location.href===import.meta.url){
  let reader;
  self.onmessage=async({data})=>{
    try{
      reader??=await createCatalogReader(await import('/assets/satellite.mjs'));
      const result=await reader(data.request,data.project);
      self.postMessage({result});
    }catch(e){
      self.postMessage({error:{code:e.code??'CATALOG_ERROR',message:e.message,path:e.path??'id',hint:e.hint??defaultHint}});
    }
  };
}

const states=new WeakMap();
function clear(state){
  state.worker?.terminate();
  state.worker=null;
  state.preview=null;
}
async function ask(state,request,project,signal){
  const {budgetWorker}=await import('./compute-settings.mjs');
  signal.throwIfAborted();
  const worker=state.worker??=budgetWorker('/automation-catalog.mjs','Satellite snapshot',{interactive:true,workerMiB:96});
  return new Promise((resolve,reject)=>{
    function finish(callback,value){
      signal.removeEventListener('abort',abort);
      worker.onmessage=worker.onerror=worker.onmessageerror=null;
      callback(value);
    }
    function abort(){
      clear(state);
      finish(reject,signal.reason);
    }
    signal.addEventListener('abort',abort,{once:true});
    worker.onmessage=({data})=>{
      if(data.error)finish(reject,Object.assign(Error(data.error.message),data.error));
      else finish(resolve,data.result);
    };
    worker.onerror=worker.onmessageerror=e=>{
      e.preventDefault();
      clear(state);
      finish(reject,Error('Catalog worker unavailable. Run a new search.'));
    };
    try{worker.postMessage({request,project});}
    catch(e){clear(state);finish(reject,e);}
  });
}

export async function executeSatelliteCatalog(a,{source,expected,signal,lifetime,check,checkRevision,publish,problem}){
  check('read');signal.throwIfAborted();validateRequest(a);
  if(a.mode==='commit')check('write');
  if(a.mode==='preview'||a.mode==='commit')checkRevision(a.revision);
  let state=states.get(check);
  if(!state){
    state={busy:false};states.set(check,state);
    lifetime.addEventListener('abort',()=>clear(state),{once:true});
  }
  if(state.busy)throw problem('BUSY','A catalog request is already running.','','Retry when the current catalog request completes.');
  state.busy=true;
  try{
    if(a.mode==='close'){clear(state);return {closed:true};}
    if(a.mode==='commit'){
      const pending=state.preview;
      insist(pending&&pending.token===a.proposal&&pending.snapshot===a.snapshot&&pending.revision===expected,
        'The proposal was replaced, already consumed or belongs to a different revision.','proposal','STALE_PROPOSAL');
      const {pinProposal}=await import('./catalog-freeze.mjs');
      signal.throwIfAborted();check('write');checkRevision(expected);
      checkSnapshot(pending.catalog,pending.policy,Date.now());
      const updated=pinProposal(source,pending.candidate);
      const scenario=await publish(updated,expected,signal);
      state.preview=null;
      const {record,evidence,state:change}=pending.candidate;
      return {committed:true,scenario,id:'sat:'+record[0],change,snapshot:pending.snapshot,
        catalogSha256:pending.catalog.sha256,policy:pending.policy,evidence};
    }
    if(a.mode==='preview'||a.mode==='refresh')state.preview=null;
    let project;
    if(a.mode==='preview'){
      let propagate=true;
      try{check('run');}catch(e){if(e.code!=='DENIED')throw e;propagate=false;}
      project={id:source.id,start:source.start,end:source.end,time:source.time,propagate,
        records:source.records.filter(r=>'sat:'+r[0]===a.id)};
    }
    const result=await ask(state,a,project,signal);
    signal.throwIfAborted();check('read');
    if(a.mode!=='preview')return result;
    const {newId}=await import('./scenario-contract.mjs');
    signal.throwIfAborted();checkRevision(expected);
    const {candidate,...header}=result;
    const {state:change,evidence,record,comparisons}=candidate;
    const needsReplace=change!=='new'&&!a.replace;
    const needsOlder=change==='older'&&!a.allowOlder;
    const requirements=[...(needsReplace?['replace']:[]),...(needsOlder?['allowOlder']:[])];
    const token=requirements.length?null:newId();
    if(token)state.preview={token,revision:expected,...result};
    return {...header,change,record,evidence,comparisons,propagationAllowed:project.propagate,requirements,proposal:token,
      hint:token?'Use commit with this proposal, snapshot and scenario revision.':
        'Review the difference. To proceed, preview again with '+requirements.join(' and ')+' set to true.'};
  }finally{state.busy=false;}
}
