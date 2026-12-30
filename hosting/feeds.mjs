import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {readSeeds,fetchAbove} from '../server.mjs';
import {refreshBroad} from './broad-catalog.mjs';
import {celestrakGet} from './provider-fetch.mjs';
import {feedHealth} from './feed-health.mjs';
import {catalogElements} from '../elements.mjs';
import {pollActive,publicActive,checkedCelestrak} from './active.mjs';
import {catalogSources,ownerNames,satelliteLabels,catalogMissions,combineLabels} from '../build-metadata.mjs';
import {sources as launchSources,parseTable,buildSites} from '../build-spaceports.mjs';

const hour=3600000,day=24*hour;
const interval={full:2*hour,space:3*hour,eop:day,owners:day,classes:7*day,sites:30*day};
const iso=ms=>new Date(ms).toISOString();
const at=s=>Date.parse(s?.publishedAt);
const csvBase='https://celestrak.org/spacedata/';
const tables={space:'SW-Last5Years.csv',eop:'EOP-Last5Years.csv'};
const agent='NebulaSpaceSystems/1.0 (+https://www.nebulaspacesystems.com)';
const celestrakFiles=new Map([
  [csvBase+tables.space,'Space weather'],[csvBase+tables.eop,'Earth orientation'],
  [catalogSources.satcat[1],'SATCAT'],[catalogSources.owners[1],'Owner codes']
]);

function validateElements(source,previous){
  if(!source?.elements?.length||!Number.isFinite(at(source))||at(source)<at(previous))
    throw Error('Missing catalog or regressed publication time');
  const prior=previous?.elements?.length??0;
  const ids=new Set(source.elements.map(r=>r[0]));
  if(ids.size<prior*.9||ids.size<source.elements.length*.99)throw Error('Catalog lost over 10% of objects or contains excessive duplicates');
}

export function validateTable(body,key){
  const rows=body.trim().split(/\r?\n/);
  const header=rows.shift().split(',');
  const indices=(key==='space'?['F10.7_OBS','F10.7_OBS_CENTER81','AP_AVG','F10.7_DATA_TYPE']:['UT1-UTC','X','Y','DATA_TYPE']).map(c=>header.indexOf(c));
  if(body.length>8*1024*1024||header[0]!=='DATE'||indices.includes(-1))throw Error('Unexpected '+key+' columns');
  let valid=0,last=0;
  for(const row of rows){
    const cells=row.split(','),date=Date.parse(cells[0]);
    if(!/^\d{4}-\d\d-\d\d$/.test(cells[0])||!(date>last))throw Error('Invalid or unordered '+key+' dates');
    last=date;
    if(indices.slice(0,3).every(i=>cells[i]?.trim()&&Number.isFinite(+cells[i])))valid++;
  }
  if(valid<365)throw Error('Incomplete '+key+' table');
  return last;
}

export async function bundled(){
  const {active,full}=await readSeeds('data');
  return {active,full,labels:JSON.parse(gunzipSync(await readFile('data/catalog-labels.json.gz'))),
    manifest:JSON.parse(await readFile('data/aboveus-manifest.json')),
    sites:JSON.parse(await readFile('public/orbit-assets/spaceports/sites.geojson'))};
}

// Send credentials only to Space-Track's fixed HTTPS login endpoint. Never
// forward redirects, store cookies, log an upstream response or expose GP_IDs
// and account fields. Only allowlisted orbital and SATCAT identity fields are serialized.
async function directGP(credentials,load,now,previous){
  const query='https://www.space-track.org/basicspacedata/query/class/gp/decay_date/null-val/epoch/%3Enow-10/orderby/NORAD_CAT_ID/format/csv';
  const response=await load('https://www.space-track.org/ajaxauth/login',{
    method:'POST',body:new URLSearchParams({identity:credentials.identity,password:credentials.password,query})});
  const bytes=await response.text();
  if(!/^"?(CCSDS_OMM_VERS|OBJECT_NAME|NORAD_CAT_ID)"?,/.test(bytes.trimStart()))
    throw Object.assign(Error('Unexpected Space-Track GP response. Check account and access.'),{refused:true});
  const version=createHash('sha256').update(bytes).digest('hex');
  if(previous?.version===version)return null;
  const fetchedAt=iso(now());
  const {elements,identities}=catalogElements(bytes);
  return {elements:elements.map(row=>row.slice(0,12)),...(identities&&{identities}),version,fetchedAt,publishedAt:fetchedAt,provider:'space-track',
    manifest:{version,origin:'USSPACECOM / Space-Track.org',query,fetchedAt,epochWindowDays:10}};
}

// The state store commits a reservation BEFORE network I/O. If acquisition
// succeeds but the public upload fails, the next run reuses the private inputs.
export async function collect({state,save,read,stage,now,load=fetch,credentials,baseline,prior,sleep}){
  const base=baseline??await bundled();
  const notices=[],attempted=new Set(),deferred=[];
  let unreachable=false;
  state.failures??={};
  state.transient??={};
  state.checked??={};
  if(state.spaceChecked)state.checked.space??=state.spaceChecked;
  state.validators??={};
  const request=async(url,options={})=>{
    const label=celestrakFiles.get(url);
    const init={...options,signal:AbortSignal.timeout(100000),redirect:'manual',
      headers:{'User-Agent':label?agent:'OrbitalField/1.0',...options.headers}};
    const response=label?
      await celestrakGet(load,url,init,label,notices,sleep):
      await load(url,init);
    if(response.status!==200&&response.status!==304){
      if(url.startsWith('https://celestrak.org/')){
        try{await checkedCelestrak(response,label??'catalog');}
        catch(error){state.paused.celestrak=error.message;throw error;}
      }
      if(url.startsWith('https://www.space-track.org/'))state.paused.spacetrack='HTTP '+response.status;
      throw Object.assign(Error('HTTP '+response.status+' from '+new URL(url).hostname),
        {temporaryNetwork:response.status>=500&&!url.startsWith('https://www.space-track.org/')});
    }
    return response;
  };
  const text=async url=>(await request(url)).text();
  async function run(key,provider,acquire,extra=false){
    if(state.paused[provider])return;
    if(!extra&&((state.next[key]??0)>now()||key==='active'&&state.poll?.next>now()))return;
    // Two failed connections to this host are enough for this runner.
    // Don't consume other files' daily reservations without a request.
    if(provider==='celestrak'&&unreachable){deferred.push(key);return;}
    if(interval[key]&&!extra){
      state.next[key]=now()+interval[key];
      await save();
    }
    try{
      attempted.add(key);
      const data=await acquire();
      if(data)await stage(key,data);
      state.checked[key]=now(); // Includes unchanged files and HTTP 304.
      if(key==='space')state.spaceChecked=state.checked[key];
      delete state.failures[key];
      delete state.transient[key];
    }catch(error){
      if(error.storage)throw error;
      if(provider==='celestrak'&&error.unreachable)unreachable=true;
      if(error.refused)state.paused[provider]='Unexpected response';
      if(error.temporaryNetwork)state.transient[key]=(state.transient[key]??(state.failures[key]?1:0))+1;
      else delete state.transient[key];
      // Parser errors may echo upstream fields. Never persist account data.
      state.failures[key]=provider==='spacetrack'?'Check GP access and catalog integrity':error.message.slice(0,240);
    }
    await save();
  }
  await run('active','celestrak',async()=>{
    const previous=await read('active')??base.active;
    try{
      const {source}=await pollActive(previous,state.poll,url=>celestrakGet(load,url,
        {redirect:'manual',signal:AbortSignal.timeout(90000),headers:{'User-Agent':agent}},
        url.endsWith('jsonDir.php')?'GP directory':'Active CSV',notices,sleep),
        async(key,data)=>{
          if(key==='active-poll'){
            state.poll=data;
            if(data.paused)state.paused.celestrak=data.paused;
            await save();
          }else{
            validateElements(data,previous);
            const snapshot=publicActive(data);
            await stage('active',snapshot);
          }
        },now);
      if(!state.inputs.active)await stage('active',publicActive(source));
    }catch(e){
      if(e.paused)state.paused.celestrak=e.message;
      throw e;
    }
  });
  // A new mirror has its own reservation. Do not contact the primary
  // twice on upgrades, retries, or manual workflow dispatches.
  const primaryDue=(state.next.full??0)<=now();
  const firstMirror=!credentials&&!primaryDue&&state.next.mirror===undefined&&!!state.inputs.full;
  await run('full',credentials?'spacetrack':'above',async()=>{
    const previous=await read('full')??base.full;
    const loadBroad=(url,headers)=>request(url,{headers});
    const mirrorDue=!credentials&&(state.next.mirror??0)<=now();
    if(mirrorDue){
      state.next.mirror=now()+interval.full;
      await save();
    }
    const source=credentials?await directGP(credentials,request,now,previous):
      !mirrorDue?await fetchAbove(previous,loadBroad):
      await refreshBroad(previous,primaryDue?fetchAbove:async()=>null,loadBroad,now());
    if(!source)return state.inputs.full?null:{...previous,manifest:base.manifest};
    validateElements(source,previous);
    return source;
  },firstMirror);
  for(const [key,file] of Object.entries(tables)){
    await run(key,'celestrak',async()=>{
      const response=await request(csvBase+file,{headers:state.validators[key]});
      if(response.status===304&&state.inputs[key])return;
      const body=await response.text();
      const end=validateTable(body,key);
      const old=await read(key);
      if(old && end<validateTable(old,key))throw Error('Regressed daily table');
      await stage(key,body);
      const tag=response.headers.get('etag'),modified=response.headers.get('last-modified');
      state.validators[key]=tag?{'If-None-Match':tag}:modified?{'If-Modified-Since':modified}:{};
    });
  }
  await run('owners','celestrak',async()=>{
    const old=await read('owners');
    const validators={};
    const fields={};
    for(const [field,key,parse] of [['rows','satcat',satelliteLabels],['names','owners',ownerNames]]){
      const response=await request(catalogSources[key][1],{headers:state.validators[key]});
      if(response.status===304&&old)fields[field]=old[field];
      else fields[field]=parse(await response.text());
      const tag=response.headers.get('etag'),modified=response.headers.get('last-modified');
      validators[key]=tag?{'If-None-Match':tag}:modified?{'If-Modified-Since':modified}:state.validators[key];
    }
    const priorCount=Object.keys(old?.rows??base.labels.objects).length;
    if(Object.keys(fields.rows).length<priorCount*.9)throw Error('Incomplete SATCAT metadata');
    await stage('owners',fields);
    Object.assign(state.validators,validators);
  });
  await run('classes','gcat',async()=>{
    const payloads=catalogMissions(await text(catalogSources.payloads[1]));
    const active=catalogMissions(await text(catalogSources.active[1]));
    const combined=new Map([...payloads,...active]);
    const prior=await read('classes');
    const count=prior?Object.keys(prior).length:Object.values(base.labels.objects).filter(row=>row[2]).length;
    if(combined.size<count*.9)throw Error('Incomplete GCAT classifications');
    return Object.fromEntries(combined);
  });
  await run('sites','gcat',async()=>{
    const catalog=buildSites(parseTable(await text(launchSources.sites)),parseTable(await text(launchSources.history)));
    const models=new Set(base.sites.features.map(f=>f.properties.model));
    const previous=await read('sites')??base.sites;
    const launches=s=>s.features.reduce((n,f)=>n+f.properties.attempts,0);
    if(!catalog.updated||launches(catalog)<launches(previous)||catalog.features.some(f=>!models.has(f.properties.model)))
      throw Error('Launch history incomplete or missing models');
    return catalog;
  });
  return {base,notices,...feedHealth({state,prior,attempted,deferred,now:now()})};
}

export async function assemble({read,state},base){
  const active=await read('active')??base.active;
  const raw=await read('full')??base.full;
  const {manifest=base.manifest,etag,...full}=raw;
  const owners=await read('owners'), classes=await read('classes');
  let labels=base.labels;
  if(owners||classes){
    const mappings=classes?Object.entries(classes):Object.entries(base.labels.objects).filter(([,r])=>r[2]).map(([id,r])=>[id,r[2]]);
    const objects=combineLabels(owners?.rows??base.labels.objects,mappings);
    labels={generatedAt:iso(Math.max(state.changed.owners??0,state.changed.classes??0)),owners:owners?.names??labels.owners,objects};
  }
  const catalog={full,active,labels,version:Math.max(at(full),at(active))};
  const files={catalog,provenance:manifest,sites:await read('sites')??base.sites};
  for(const key of Object.keys(tables)){
    const body=await read(key);
    if(body)files[key]=body;
  }
  return files;
}
