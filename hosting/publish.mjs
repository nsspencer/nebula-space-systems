import {createHash} from 'node:crypto';
import {appendFile} from 'node:fs/promises';
import {gzipSync,gunzipSync} from 'node:zlib';
import {collect,assemble} from './feeds.mjs';
import {validateManifest} from '../public/published-feeds.mjs';

const control='publisher/state.json',head='feeds/revision.json';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value));
const day=86400000;
const publicPath=sha=>'feeds/blobs/'+sha+'.gz';
const privatePath=sha=>'publisher/inputs/'+sha+'.gz';

async function checkedPut(store,key,bytes,match){
  await store.put(key,bytes,{match});
  const stored=await store.get(key);
  if(!stored?.body.equals(bytes))throw Error('Upload verification failed for '+key);
}

// D1 conditionally updates the single control row. A short lease also
// protects runs outside Actions. The workflow timeout is shorter than the
// lease. Every checkpoint fails closed if its writer lost ownership.
export async function publish({publicStore,privateStore,prune,now=Date.now,resume,live=null, ...options}){
  const ledger=await privateStore.get(control);
  const state=ledger?JSON.parse(ledger.body):{schema:1,next:{},changed:{},inputs:{},paused:{},previous:[]};
  if(state.schema!==1)throw Error('Unexpected publisher state');
  if(state.lockedUntil>now())throw Error('Publisher already running');
  if(!ledger&&live)throw Error('Recover the D1 ledger before updating an existing site');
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
    if(prior)validateManifest(prior);
    if(live&&(!prior||live.sequence>prior.sequence||live.sequence===prior.sequence&&
       Object.keys(prior.files).some(k=>live.files[k]?.sha256!==prior.files[k].sha256)))
      throw Error('D1 does not match the live release. Recover the publisher first.');
    if(prior && (!ledger||prior.schema!==1||!Number.isSafeInteger(prior.sequence)))
      throw Error('Restore the matching private ledger before publishing');
    if(!current && state.sequence)throw Error('Missing public revision. Restore the last publication.');
    if(prior && (prior.sequence<state.sequence||prior.publishedAt>now()))throw Error('Refusing release rollback');
    const priorPaths=Object.values(prior?.files??{}).map(item=>publicPath(item.sha256));
    const keep=new Set([...Object.values(state.inputs).map(privatePath),...priorPaths,...state.previous]);
    await prune([...keep],etag,!!state.initialized);
    if(!state.initialized){
      state.initialized=true;
      await save();
    }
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
        state.inputs[name]=id;
        state.changed[name]=now();
        await save();
      }catch(e){e.storage=true;throw e;}
    }
    const context={state,save,read,stage,now,...options};
    const {base,issues,warnings,notices,incidents}=await collect({...context,prior});
    // A bad source keeps its own last validated snapshot. An initial
    // publication cannot advertise an incomplete set of files.
    const health={issues,warnings,notices,paused:Object.keys(state.paused),checked:state.checked};
    if(!prior && issues.length)return {changed:false,...health};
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
      state.previous=priorPaths;
    }
    state.sequence=(prior?.sequence??0)+Number(changed);
    const full=assets.catalog.full.publishedAt,active=assets.catalog.active.publishedAt;
    const stale=Object.entries({active,full}).filter(([,stamp])=>now()-Date.parse(stamp)>day);
    if(stale.length===2){
      incidents.catalogs='expired';
      const message='Both orbital publications are over 24 hours old';
      if(state.alerted?.catalogs)warnings.push('Ongoing · '+message);
      else issues.push(message);
    }else if(stale.length)warnings.push(stale[0][0]+' publication is over 24 hours old. Check source freshness.');
    // Acknowledge only after verifying the complete staged revision.
    // Healthy sources disappear from this map and can alert again.
    state.alerted=incidents;
    return {changed,sequence:state.sequence,full,active,...health};
  }finally{
    state.lockedUntil=0;
    await save();
  }
}

export function refreshSummary(result){
  const status=result.issues.length?'Action required':result.warnings.length?'Degraded':'Healthy';
  const lines=['## Data refresh · '+status,'',
    result.sequence?'Revision '+result.sequence+(result.changed?' prepared for publication':' retained'):'No complete revision',
    '', 'Source | Last successful check (UTC)','--- | ---'];
  for(const key of ['active','full','space','eop','owners','classes','sites']){
    const time=result.checked?.[key];
    lines.push(key+' | '+(time?new Date(time).toISOString():'Unknown'));
  }
  if(result.active)lines.push('', 'Active published '+result.active+' · Broad catalog published '+result.full);
  for(const provider of result.paused??[]){
    lines.push('', '**'+provider+' is paused.** Review the refusal in the refresh step before using Run workflow → resume → '+provider+'.');
  }
  if(result.warnings.length||result.issues.length)
    lines.push('', 'See refresh step annotations for specific errors, retained data and ongoing incidents.');
  return lines.join('\n')+'\n';
}

if(import.meta.main){
  const env=process.env;
  if(process.argv[2]!=='--publish'||env.GITHUB_ACTIONS!=='true'||env.GITHUB_REF!=='refs/heads/main'||
     env.ORBIT_D1_FREE_CONFIRMED!=='yes'||env.ORBIT_DATA_MODE!=='scheduled'||env.ORBIT_PUBLISH!=='enabled'||env.ORBIT_DATA_REVIEWED!=='yes')
    throw Error('Remote publishing disabled. Run npm run test:publisher for local verification.');
  const {d1Stores,remoteQuery}=await import('./tools/d1.mjs');
  const {prepareDelivery}=await import('./feed-pages.mjs');
  if(!env.RUNNER_TEMP||!env.GITHUB_OUTPUT||!env.ORBIT_SITE_ORIGIN||!env.ORBIT_FEED_ORIGIN)
    throw Error('Missing Pages delivery configuration');
  const credentials=env.SPACE_TRACK_IDENTITY&&env.SPACE_TRACK_PASSWORD?
    {identity:env.SPACE_TRACK_IDENTITY,password:env.SPACE_TRACK_PASSWORD}:undefined;
  if(!credentials&&(env.SPACE_TRACK_IDENTITY||env.SPACE_TRACK_PASSWORD))throw Error('Incomplete Space-Track credentials');
  const live=env.ORBIT_CURRENT_RELEASE==='empty'?null:validateManifest(JSON.parse(env.ORBIT_CURRENT_RELEASE));
  const stores=await d1Stores(remoteQuery(env));
  const result=await publish({...stores,credentials,live,resume:env.ORBIT_RESUME});
  console.log(result);
  if(env.GITHUB_STEP_SUMMARY)await appendFile(env.GITHUB_STEP_SUMMARY,refreshSummary(result));
  for(const [level,messages] of [['notice',result.notices],['warning',result.warnings],['error',result.issues]]){
    for(const message of messages){
      const safe=message.replaceAll('%','%25').replaceAll('\r','%0D').replaceAll('\n','%0A');
      console.log('::'+level+' title=Data refresh::'+safe);
    }
  }
  await prepareDelivery(env,stores.publicStore,result,live);
  console.log('Private D1 refresh usage',stores.usage());
}
