// Workers commit a spatial tile for one time block in each transaction.
// A cancelled worker never exposes a partially written tile to its successor.
import {coveragePlan,computeGrid,gridReaders,targetVectors,gridAssembler,coverageAccumulator,coverageTileSize,appendContactBlock} from './coverage.mjs';
import {tilePool,executionLabel} from './compute-engine.mjs';

const CACHE_VERSION='geometry-v2';
const DATABASE='orbital-field-coverage-tiles';
const MAX_BYTES=96*1024*1024;
const MAX_AGE=7*86400000;
const KEY_CAP=1024*1024;

// The short key is an index only. Recovery also compares both original
// signatures, so a hash collision is a cache miss, never a numerical hit.
function indexKey(s){
  let a=0x811c9dc5,b=0x9747b28c;
  for(let i=0;i<s.length;i++){
    const c=s.charCodeAt(i);
    a=Math.imul(a^c,16777619);
    b=Math.imul(b^c,0x5bd1e995);
  }
  return s.length+'-'+(a>>>0).toString(36)+'-'+(b>>>0).toString(36);
}
function database(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DATABASE,1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('rows');
      request.result.createObjectStore('metadata');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(Error('Grid checkpoint storage busy.'));
  });
}
function transact(db,mode,operation){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['rows','metadata'],mode);
    const result=operation(tx.objectStore('rows'),tx.objectStore('metadata'));
    tx.oncomplete=()=>resolve(result);
    tx.onabort=tx.onerror=()=>reject(tx.error);
  });
}
export async function clearCoverageTiles(){
  const db=await database();
  try{await transact(db,'readwrite',(rows,meta)=>{rows.clear();meta.clear();});}
  finally{db.close();}
}
// A single unrestricted asset has the same intervals at every stage. Store
// these once using exact integer offsets, reserving the object format for
// independent stage histories, instruments and non-integral timestamps.
export function compactCheckpoint(value){
  let base=Infinity,id,words=value.length;
  for(const row of value){
    if(!row)continue;
    const spans=row.intervals;
    if(row.assetId!=null||row.geometric!==spans||row.attitude!==spans||row.daylight!==spans||!spans.length)return null;
    if(id!==undefined&&id!==row.id)return null;
    id=row.id;
    base=Math.min(base,spans[0].start);
    words+=2*spans.length;
  }
  const times=new Uint32Array(words);
  let i=0;
  for(const row of value){
    times[i++]=row?.intervals.length??0;
    if(row)for(const w of row.intervals){
      const a=w.start-base,b=w.end-base;
      if(!Number.isSafeInteger(w.start)||!Number.isSafeInteger(w.end)||a<0||b<=a||b>0xffffffff)return null;
      times[i++]=a;times[i++]=b;
    }
  }
  return {base:id===undefined?0:base,id,times,count:value.length};
}
export function readCheckpoint({base,id,times,count}){
  if(!(times instanceof Uint32Array)||!Number.isSafeInteger(base)||!Number.isInteger(count)||count<1||count>4096)return null;
  const rows=new Array(count).fill(null);
  let i=0;
  for(let j=0;j<count;j++){
    const n=times[i++];
    if(!n)continue;
    if(id==null||i+2*n>times.length)return null;
    const s=[];
    for(let k=0;k<n;k++){
      const start=base+times[i++],end=base+times[i++];
      if(end<=start||start<s.at(-1)?.end)return null;
      s.push({start,end});
    }
    rows[j]={id,geometric:s,attitude:s,daylight:s,intervals:s};
  }
  return i===times.length?rows:null;
}
async function browserStore(limit=MAX_BYTES){
  if(!globalThis.indexedDB)return null;
  const db=await database();
  db.onversionchange=()=>db.close();
  const stats=await transact(db,'readonly',(_,meta)=>meta.getAll());
  const oldest=stats.result.sort((a,b)=>a.time-b.time);
  const sizes=new Map(oldest.map(s=>[s.key,s.bytes]));
  let bytes=oldest.reduce((sum,v)=>sum+v.bytes,0),first=0;
  const trim=(rows,meta)=>{
    while(first<oldest.length&&(bytes>limit||oldest[first].time<Date.now()-MAX_AGE)){
      const {key}=oldest[first++];
      if(!sizes.has(key))continue;
      rows.delete(key);meta.delete(key);
      bytes-=sizes.get(key);sizes.delete(key);
    }
  };
  await transact(db,'readwrite',trim);
  return {
    async load(keys){
      if(!keys.some(key=>sizes.has(key)))return [];
      const requests=await transact(db,'readonly',rows=>keys.map(key=>sizes.has(key)?rows.get(key):null));
      return requests.map(r=>{
        const item=r?.result;
        if(item?.compact)item.value=readCheckpoint(item.compact);
        return item;
      });
    },
    async commit(items){
      await transact(db,'readwrite',(rows,meta)=>{
        for(const item of items){
          const {key,signature,geometry,value}=item;
          if(signature.length>KEY_CAP)continue;
          const compact=compactCheckpoint(value);
          const size=(signature.length+geometry.length)*2+(compact?compact.times.byteLength+128:JSON.stringify(value).length*2);
          if(size>limit/4)continue;
          const info={key,bytes:size,time:Date.now()};
          rows.put(compact?{key,signature,geometry,compact}:item,key);meta.put(info,key);
          bytes+=size-(sizes.get(key)??0);
          sizes.set(key,size);oldest.push(info);
        }
        trim(rows,meta);
      });
    },
    close(){db.close();}
  };
}

// A grid ray depends only on the current asset and its transitive inputs.
// Ground points used for reporting, the voting rule and delivery settings
// are applied after this stage and can change without invalidating the ray.
function assetKey(orbit,{settings,start,end},records){
  const {record,member}=orbit,{sensor,grid,daylight,lighting,mask}=settings;
  const mode=grid.mode??'sampled';
  const common=[CACHE_VERSION,start,end,record,mask,daylight,lighting,mode,
    mode==='sampled'?settings.stepSeconds:null,member?.id,member?.sensorId,member?.chainId];
  if(!member?.sensorId)common.push(settings.attitude,settings.halfCone);
  if(member?.sensorId||member?.chainId){
    const nodes=new Map(sensor.nodes.map(n=>[n.id,n])),used=new Set();
    function visit(id){
      if(!id||used.has(id))return;
      used.add(id);
      const n=nodes.get(id);
      if(!n)return;
      visit(n.owner);
      for(const ref of Object.values(n.refs))visit(ref);
      if(n.device){
        visit(n.device.parent);visit(n.device.target);visit(n.device.history);visit(n.device.availability);
      }
      if(n.device||n.chain||n.relationship)for(const child of nodes.values())if(child.owner===id)visit(child.id);
    }
    visit(member.sensorId);visit(member.chainId);
    if(member.sensorId)for(const suffix of ['axis','horizontal','cone','visible'])visit(member.sensorId+'-'+suffix);
    const ordered=items=>items.filter(n=>used.has(n.id)).sort((a,b)=>a.id.localeCompare(b.id));
    const all=[...records,...sensor.records];
    common.push(sensor.start,sensor.end,sensor.epoch,ordered(sensor.nodes),
      all.filter(r=>used.has('sat:'+r[0])&&r[0]!==record[0]),all.find(r=>r[16]?.forces?.eop?.length)?.[16].forces,
      sensor.targets.filter(p=>used.has('point:'+p.id)),
      Object.entries(sensor.constraints??{}).filter(([k])=>used.has(k)));
  }
  const signature=JSON.stringify(common);
  return {signature,key:indexKey(signature)};
}

// Transfer dense plain grids one spatial tile at a time. Keep the exact
// millisecond values (including fractional endpoints) and contributor order.
// No JSON strings or structured clones of millions of interval objects.
export function packCoverageTile(tile,indices){
  let size=tile.length*10;
  for(const cell of tile){
    size+=2*cell.intervals.length;
    for(const row of cell.contributors)size+=2+2*row.intervals.length;
  }
  const data=new Float64Array(size);
  let i=0;
  function intervals(rows){
    data[i++]=rows.length;
    for(const r of rows){data[i++]=r.start;data[i++]=r.end;}
  }
  for(const cell of tile){
    data[i++]=cell.contactMs;
    data[i++]=cell.longestGapMs;
    data[i++]=cell.maxSimultaneous;
    data[i++]=cell.meanRevisitMs??-1;
    data[i++]=cell.stages.geometric;
    data[i++]=cell.stages.attitude;
    data[i++]=cell.stages.daylight;
    data[i++]=cell.anyGeometric==null?-1:Number(cell.anyGeometric);
    intervals(cell.intervals);
    data[i++]=cell.contributors.length;
    for(const row of cell.contributors){
      data[i++]=indices.get(row.id);
      intervals(row.intervals);
    }
  }
  return data;
}

async function streamGrid(job,input,storage,{onTile,onPacket,onTimeline,signal,tileSize,runtime,preview}){
  const {grid,orbits,settings,start,end,lib,progress,test}=job;
  if(grid.length<2)return computeGrid(job);
  const pack=onPacket&&!test&&!settings.delivery&&
    (grid.length>=10000||grid.length*orbits.length*(end-start)>=100000*86400000);
  const indices=pack&&new Map(input.records.map((r,i)=>[r[0],i]));
  const stats=(pack||test)&&coverageAccumulator(start,end,grid.areaKm2,!!test,pack?onTimeline:undefined);
  const read=gridReaders(orbits,settings,lib,runtime),assemble=gridAssembler(settings,start,end);
  const pool=runtime&&tilePool(input,job,runtime,read);
  const audit=runtime?.settings.verify&&gridReaders(orbits,settings,lib);
  const blocks=Math.max(...read.map(r=>r.parts));
  const cells=[],total=read.reduce((n,r)=>n+r.parts,0)*grid.length;
  const size=coverageTileSize(tileSize,orbits.length,end-start);
  // Keep the study start as the attitude epoch. End-independent inputs can
  // reuse all complete blocks after extending the end of an existing study.
  const identities=orbits.map((orbit,i)=>assetKey(orbit,{settings,start,end:read[i].range(0).end},input.records));
  let completed=0,reused=0,store=storage;
  try{for(let first=0;first<grid.length;first+=size){
    const places=grid.slice(first,first+size),count=places.length;
    const gridKey=settings.grid.polygon?JSON.stringify(places.map(c=>[c.latitude,c.longitude,c.heightKm])):
      JSON.stringify(['global-v1',settings.grid.spacing,first,count]);
    const collected=orbits.map(()=>Array(count).fill(null));
    let vectors,events;
    for(let block=0;block<blocks;block++){
      signal?.throwIfAborted();
      const last=block===blocks-1;
      const active=read.flatMap((r,i)=>r.parts>block?[i]:[]);
      const geometries=active.map(i=>block===0?gridKey:gridKey+':'+JSON.stringify(read[i].range(block)));
      const keys=active.map((i,k)=>identities[i].key+':'+indexKey(geometries[k]));
      let saved=[];
      if(store)try{saved=await store.load(keys);}catch{store=null;}
      const fresh=[],missed=[];
      events=[];
      for(const [k,i] of active.entries()){
        const previous=saved[k];
        if(previous?.signature!==identities[i].signature||previous.geometry!==geometries[k]||previous.value?.length!==count){
          missed.push(i);
          saved[k]=null;
        }
      }
      if(missed.length||audit)vectors??=places.map(c=>targetVectors(c,lib));
      const batch=pool&&missed.length?await pool.run(vectors,missed,block):null;
      let cursor=0;
      for(const [k,i] of active.entries()){
        signal?.throwIfAborted();
        const orbit=orbits[i],previous=saved[k];
        let value;
        if(previous){value=previous.value;reused+=count;}
        else{
          value=batch?batch[cursor++]:read[i].tile(vectors,block);
          if(store)fresh.push({key:keys[k],signature:identities[i].signature,geometry:geometries[k],value});
        }
        if(runtime){
          runtime.stats[previous?'cachedPairs':'pairs']+=count;
          if(audit){
            const reference=vectors.map(v=>audit[i].block(block,v));
            if(JSON.stringify(reference)!==JSON.stringify(value))
              throw Error('Exact coverage comparison failed for asset '+(i+1)+' at rows '+(first+1)+'–'+(first+count)+'. Clear the coverage checkpoints and run the JavaScript reference.');
            runtime.stats.auditPairs+=count;
          }
        }
        if(read[i].parts===1)collected[i]=value;
        else for(let j=0;j<count;j++)collected[i][j]=appendContactBlock(collected[i][j],value[j]);
        completed+=count;
        if(!test&&onTile&&((last&&preview)||k===active.length-1))events.push({first,count,total,completed,reused,assetId:orbit.member?.id??'sat:'+orbit.record[0],
          ...(blocks>1&&{block:block+1,blocks}),
          name:orbit.member?.name??settings.sensor?.name??orbit.record[1],source:previous?'cache':'compute',
          ...(runtime&&{engine:executionLabel(runtime.stats),workers:runtime.stats.workers??1})});
      }
      if(fresh.length)try{await store.commit(fresh);}catch{store=null;}
      if(!last){
        for(const event of events)onTile(event);
        progress(completed/total);
      }
    }
    const tile=places.map((p,j)=>assemble(p,collected.map(rows=>rows[j]).filter(Boolean)));
    if(stats){
      for(const cell of tile)stats.add(cell);
      if(pack)onPacket({first,count,data:packCoverageTile(tile,indices),
        ...(tile.some(cell=>cell.stageLosses)&&{losses:tile.map(cell=>cell.stageLosses)}),
        ...(settings.sensor&&{histories:tile.map(cell=>cell.assetContacts)})});
    }else cells.push(...tile);
    if(events.length){
      if(preview)events.at(-1).cells=tile.map(({latitude,longitude,coveragePct})=>({latitude,longitude,coveragePct}));
      for(const event of events)onTile(event);
    }
    progress(completed/total);
    signal?.throwIfAborted();
  }}finally{pool?.close();}
  return stats?{stats:stats.finish()}:cells;
}

export async function streamCoverage(input,lib,{onProgress,onTile,onPacket,onTimeline,signal,store,runtime,preview=true,tileSize=runtime?.settings.tileSize??512}={}){
  signal?.throwIfAborted();
  if(!Number.isInteger(tileSize)||tileSize<1||tileSize>4096)throw Error('Choose 1–4,096 cells per tile.');
  const plan=coveragePlan(input,lib,onProgress);
  let next=plan.next(),local;
  if(store===undefined&&next.value?.grid?.length>1&&runtime?.settings.cacheMiB!==0){
    try{store=local=await browserStore(runtime?runtime.settings.cacheMiB*1024*1024:MAX_BYTES);}catch{store=null;}
  }
  try{
    while(!next.done){
      const cells=await streamGrid(next.value,input,store,{onTile,onPacket,onTimeline,signal,tileSize,runtime,preview});
      signal?.throwIfAborted();
      next=plan.next(cells);
    }
    return next.value;
  }finally{local?.close();}
}
