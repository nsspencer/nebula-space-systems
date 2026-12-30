// One publisher per public egress. Coordinate the Node service and the
// optional static publisher through the same durable, public-only GP cache.
import {promises as fs} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {catalogElements} from '../elements.mjs';

const hour=3600000;
const base='https://celestrak.org/NORAD/elements/';
const publication=value=>Date.parse(value?.replace(' ','T').replace(' UTC','Z'));

async function read(path) {
  try {return JSON.parse(await fs.readFile(path,'utf8'));}
  catch(error){if(error.code!=='ENOENT')throw error;}
}

// Never expose request headers, IP addresses, error pages or private
// catalog overlays to the web build.
export function publicActive(source){
  if(!Number.isFinite(Date.parse(source.publishedAt))||!Number.isFinite(Date.parse(source.fetchedAt))||
      !Array.isArray(source.elements)||!source.elements.length)throw Error('Invalid Active snapshot');
  const identities=Object.create(null);
  const elements=source.elements.map(row=>{
    if(!Array.isArray(row)||row.length!==12||!/^\d{1,9}$/.test(row[0])||
       typeof row[1]!=='string'||!row.slice(2).every(Number.isFinite))throw Error('Invalid Active GP row');
    // Keep only the published international designator, never arbitrary
    // overlay text or extra fields from a local cached snapshot.
    const code=source.identities?.[row[0]];
    if(typeof code==='string'&&/^\d{4}-\d{3}[A-Z0-9]{0,4}\|\|\|$/.test(code))identities[row[0]]=code;
    return row;
  });
  return {elements,...(Object.keys(identities).length&&{identities}),publishedAt:new Date(source.publishedAt).toISOString(),fetchedAt:new Date(source.fetchedAt).toISOString(),
    version:new Date(source.publishedAt).toISOString().slice(0,19).replace('T',' ')+' UTC'};
}

export async function checkedCelestrak(response,label){
  if(response.status===200)return response;
  // The duplicate response includes the time of the previous download.
  // Extract this known message only, never log the raw body.
  const reader=response.body?.getReader();
  let snippet='';
  if(reader)try{
    const {value}=await reader.read();
    snippet=new TextDecoder().decode(value?.subarray(0,4096)).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
  }catch{}finally{await reader.cancel().catch(()=>{});}
  const duplicate=response.status===403 && /GP data has not updated since your last successful download of GROUP=active/i.test(snippet);
  const stamp=duplicate && snippet.match(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC/)?.[0];
  // Only emit fixed diagnostic categories. Block pages can include the
  // runner address, other users' requests and arbitrary HTML.
  let reason='';
  if(duplicate)reason=' · publication already downloaded'+(stamp?' at '+stamp:'');
  else if(response.status===403){
    if(/temporar(?:y|ily) (?:blocked|block)|blocked (?:for|until)/i.test(snippet))reason=' · temporary block indicated';
    else if(/rate limit|too many requests|exceeded .*limit/i.test(snippet))reason=' · request limit indicated';
    else reason=' · unclassified refusal';
  }
  const after=response.headers?.get('retry-after');
  if(/^\d{1,7}$/.test(after??''))reason+=' · Retry-After '+after+' s';
  throw Object.assign(Error('CelesTrak '+label+' returned HTTP '+response.status+reason),{status:response.status});
}

export async function refreshActive(cache,seed,request,{now=Date.now,store}={}){
  await fs.mkdir(cache,{recursive:true});
  const path=key=>join(cache,key+'.json');
  store??=async(key,value)=>{
    const temp=path(key)+'.'+randomUUID()+'.part';
    await fs.writeFile(temp,JSON.stringify(value));
    // On Windows scanners may briefly hold a just-written file open. Retry
    // only the atomic replacement, keeping the lock and the prior snapshot.
    for(let n=0;;n++){
      try{await fs.rename(temp,path(key));return;}
      catch(e){
        if(process.platform!=='win32'||n===5||!['EPERM','EACCES','EBUSY'].includes(e.code)){
          await fs.unlink(temp).catch(()=>{});
          throw e;
        }
        await new Promise(resolve=>setTimeout(resolve,25*2**n));
      }
    }
  };
  const lock=join(cache,'active-publisher.lock');
  let handle;
  try{handle=await fs.open(lock,'wx');}
  catch(error){
    if(error.code!=='EEXIST')throw error;
    throw Object.assign(Error('Active publisher busy. Check for an interrupted publisher before removing its lock.'),{busy:true});
  }
  try{
    const poll=await read(path('active-poll'));
    const disk=await read(path('active'));
    const previous=disk && (!seed?.elements?.length || Date.parse(disk.publishedAt)>=Date.parse(seed.publishedAt)) ? disk : seed;
    return await pollActive(previous,poll,request,store,now);
  }finally{
    await handle.close();
    await fs.unlink(lock);
  }
}

// The D1 publisher uses the same reservation and refusal rules, with a
// database lease instead of the LAN file lock.
export async function pollActive(previous,poll,request,store,now=Date.now){
  if(poll?.paused)throw Object.assign(Error(poll.paused),{paused:true});
  let next=Math.max(poll?.next||0,previous?.next||0,(Date.parse(previous?.fetchedAt)||0)+2*hour);
  if(next>now())return {source:previous,next};
  next=now()+hour;
  await store('active-poll',{next});
  try{
    const directory=await checkedCelestrak(await request(base+'jsonDir.php'),'GP directory');
    const version=(await directory.json()).find(row=>row.FILE_NAME==='gp-data.csv')?.FILE_MTIME;
    const stamp=publication(version);
    if(!Number.isFinite(stamp))throw Error('Missing CelesTrak GP publication time');
    if(version===previous?.version || stamp<=Date.parse(previous?.publishedAt))return {source:previous,next};
    // Reserve the full interval before reading the CSV, including if the
    // process exits after the provider counted the download.
    next=now()+2*hour;
    await store('active-poll',{next});
    const response=await checkedCelestrak(await request(base+'gp.php?GROUP=active&FORMAT=csv'),'Active');
    const records=catalogElements(await response.text());
    const fetched=now();
    next=fetched+2*hour;
    const source={...records,version,publishedAt:new Date(stamp).toISOString(),fetchedAt:new Date(fetched).toISOString(),next};
    await store('active',source);
    return {source,next};
  }catch(error){
    if(error.status){
      error.paused=true;
      await store('active-poll',{next,paused:error.message});
    }
    throw error;
  }
}
