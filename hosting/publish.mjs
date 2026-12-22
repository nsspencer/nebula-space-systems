import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {collect,assemble} from './feeds.mjs';

const control='publisher/state.json',head='feeds/revision.json';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value));
const day=86400000;
const publicPath=sha=>'feeds/blobs/'+sha+'.gz';
const privatePath=sha=>'publisher/inputs/'+sha+'.gz';

async function checkedPut(bucket,key,bytes,match){
  await bucket.put(key,bytes,{match,immutable:true});
  const stored=await bucket.get(key);
  if(!stored?.body.equals(bytes))throw Error('Upload verification failed for '+key);
}

// R2 evaluates If-Match and If-None-Match atomically. A short lease also
// protects runs outside Actions. The workflow timeout is shorter than the
// lease. Every checkpoint fails closed if its writer lost ownership.
export async function publish({publicStore,privateStore,now=Date.now,resume, ...options}){
  const ledger=await privateStore.get(control);
  const state=ledger?JSON.parse(ledger.body):{schema:1,next:{},changed:{},inputs:{},paused:{},retired:{}};
  if(state.schema!==1)throw Error('Unexpected publisher state');
  if(state.lockedUntil>now())throw Error('Publisher already running');
  if(!ledger && await publicStore.get(head))throw Error('Restore the matching private ledger before publishing');
  let etag=ledger?.etag??null;
  const save=async()=>{
    try{etag=await privateStore.put(control,json(state),{match:etag});}
    catch(e){e.storage=true;throw e;}
  };
  state.lockedUntil=now()+30*60000;
  await save();
  try{
    const current=await publicStore.get(head);
    const prior=current?JSON.parse(current.body):null;
    if(prior && (!ledger||prior.schema!==1||!Number.isSafeInteger(prior.sequence)))
      throw Error('Restore the matching private ledger before publishing');
    if(!current && state.sequence)throw Error('Missing public revision. Restore the last publication.');
    if(prior && (prior.sequence<state.sequence||prior.publishedAt>now()))throw Error('Refusing release rollback');
    if(resume){
      if(!['celestrak','spacetrack'].includes(resume))throw Error('Invalid provider');
      delete state.paused[resume];
      if(resume==='celestrak'&&state.poll)delete state.poll.paused;
      await save();
    }
    async function read(name){
      const id=state.inputs[name];
      if(!id)return null;
      try{
        const bytes=(await privateStore.get(privatePath(id)))?.body;
        if(!bytes||hash(bytes)!==id)throw Error('Missing or damaged private input '+name);
        return JSON.parse(gunzipSync(bytes,{maxOutputLength:64*1024*1024}));
      }catch(e){e.storage=true;throw e;}
    }
    async function stage(name,data){
      const bytes=gzipSync(json(data)),id=hash(bytes);
      const old=state.inputs[name];
      if(old===id)return;
      try{
        await checkedPut(privateStore,privatePath(id),bytes);
        if(old)state.retired[privatePath(old)]=now();
        state.inputs[name]=id;
        state.changed[name]=now();
        await save();
      }catch(e){e.storage=true;throw e;}
    }
    const context={state,save,read,stage,now,...options};
    const {base,issues}=await collect(context);
    // A bad source keeps its own last validated snapshot. An initial
    // publication cannot advertise an incomplete set of files.
    if(!prior && issues.length)return {changed:false,issues};
    const assets=await assemble(context,base);
    if(!assets.space||!assets.eop||!state.inputs.active||!state.inputs.full||
        !state.inputs.sites||!state.inputs.classes||!state.inputs.owners)
      throw Error('Incomplete publication. Await reserved source refreshes.');
    const files={};
    for(const [key,data] of Object.entries(assets)){
      const raw=typeof data==='string'?Buffer.from(data):json(data);
      const bytes=gzipSync(raw),sha=hash(bytes);
      if(raw.length>32*1024*1024)throw Error('Feed exceeds browser decoding budget: '+key);
      if(prior?.files[key]?.sha256!==sha){
        const path=publicPath(sha);
        const existing=await publicStore.get(path);
        if(!existing)await checkedPut(publicStore,path,bytes,null);
        else if(!existing.body.equals(bytes))await checkedPut(publicStore,path,bytes,existing.etag);
      }
      files[key]={sha256:sha,size:bytes.length,raw:raw.length};
    }
    const changed=JSON.stringify(files)!==JSON.stringify(prior?.files);
    if(changed){
      const release={schema:1,sequence:(prior?.sequence??0)+1,publishedAt:now(),files,
        active:assets.catalog.active.publishedAt,full:assets.catalog.full.publishedAt};
      const bytes=json(release);
      await save();
      await publicStore.put(head,bytes,{match:current?.etag??null});
      if(!(await publicStore.get(head))?.body.equals(bytes))throw Error('Release readback failed');
      for(const item of Object.values(prior?.files??{}))state.retired[publicPath(item.sha256)]=now();
    }
    state.sequence=(prior?.sequence??0)+Number(changed);
    const retained=new Set([...Object.values(state.inputs).map(privatePath),...Object.values(files).map(f=>publicPath(f.sha256))]);
    // Drain a backlog over several runs so cleanup cannot starve the
    // checkpoint, lease release and Pages export of storage requests.
    let deletesLeft=24;
    for(const [key,time] of Object.entries(state.retired)){
      if(!retained.has(key)){
        if(now()-time<7*day)continue;
        if(!deletesLeft)break;
        deletesLeft--;
        if(!/^(feeds\/blobs|publisher\/inputs)\/[a-f0-9]{64}\.gz$/.test(key))throw Error('Invalid retired object path');
        await (key.startsWith('feeds/')?publicStore:privateStore).remove(key);
      }
      delete state.retired[key];
    }
    return {changed,sequence:state.sequence,issues,full:assets.catalog.full.publishedAt,active:assets.catalog.active.publishedAt};
  }finally{
    state.lockedUntil=0;
    await save();
  }
}

if(import.meta.main){
  const env=process.env;
  if(process.argv[2]!=='--publish'||env.GITHUB_ACTIONS!=='true'||env.GITHUB_REF!=='refs/heads/main'||
     env.ORBIT_DATA_MODE!=='scheduled'||env.ORBIT_PUBLISH!=='enabled'||env.ORBIT_DATA_REVIEWED!=='yes')
    throw Error('Remote publishing disabled. Run npm run test:publisher for local verification.');
  const {buckets}=await import('./tools/r2.mjs');
  const {guardedStores}=await import('./tools/usage.mjs');
  const {prepareDelivery}=await import('./feed-pages.mjs');
  if(!env.RUNNER_TEMP||!env.GITHUB_OUTPUT||!env.ORBIT_SITE_ORIGIN||!env.ORBIT_FEED_ORIGIN)
    throw Error('Missing Pages delivery configuration');
  const credentials=env.SPACE_TRACK_IDENTITY&&env.SPACE_TRACK_PASSWORD?
    {identity:env.SPACE_TRACK_IDENTITY,password:env.SPACE_TRACK_PASSWORD}:undefined;
  if(!credentials&&(env.SPACE_TRACK_IDENTITY||env.SPACE_TRACK_PASSWORD))throw Error('Incomplete Space-Track credentials');
  const stores=await guardedStores(env,buckets);
  const result=await publish({...stores,credentials,resume:env.ORBIT_RESUME});
  console.log(result);
  for(const key of ['active','full']){
    if(Date.now()-Date.parse(result[key])>day)
      console.warn('::warning::'+key+' publication is over 24 hours old. Check source freshness.');
  }
  await prepareDelivery(env,stores.publicStore,result);
  console.log('Private R2 usage including conservative write reservations',stores.usage());
}
