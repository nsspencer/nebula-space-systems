// Durable typed report snapshots. Only a page is decoded at a time. The
// source manifest carries provenance. Sandboxed runtimes receive a projection
// of declared fields, scalar data and quality statuses, never the manifest.
import {incrementalSha256,localSha256} from './local-sha256.mjs';
import {scienceDigest} from './science-digest.mjs';
import {chunkFor,readChunks,cellQuality} from './report-chunks.mjs';
export {scienceDigest};
export {encode as encodeDatasetPage,decode as decodeDatasetPage};

const utf8=new TextEncoder(),text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const kinds=new Set(['scalar','series','vector','matrix','array','interval','event','grid','table']);
const types=new Set(['number','text','time','boolean']);
const statuses=['valid','missing','excluded'];
const safeName=x=>typeof x==='string'&&x.trim()&&!['constructor','__proto__','prototype'].includes(x);
const record=x=>x&&typeof x==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const digits=x=>Number.isSafeInteger(x)&&x>=0;
const sha=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const MAX_PAGE=1024*1024,MAX_ROWS=4096;
const check=(condition,message,code='INVALID_DATASET')=>{
  if(!condition)throw Object.assign(Error(message),{code});
};
function budget(size,maxBytes=Infinity){
  check((maxBytes===Infinity||digits(maxBytes))&&size<=maxBytes,
    'Binary data exceeds the working byte allowance. Project fewer columns or increase the allowance.','DATASET_BUDGET');
}
function freeze(x){
  if(x&&typeof x==='object'&&!Object.isFrozen(x)){
    for(const v of Object.values(x))freeze(v);
    Object.freeze(x);
  }
  return x;
}
function copy(obj){
  // Runs may contain optional undefined fields, which are omitted in JSON.
  // Reject NaN and non-JSON state before serialization can change their meaning.
  scienceDigest(obj);
  return JSON.parse(JSON.stringify(obj));
}
function encode(bytes){
  if(bytes.toBase64)return bytes.toBase64();
  let raw='';
  for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(raw);
}
function decode(page){
  const {bytes,data,sha256}=page;
  let raw;
  try{
    raw=Uint8Array.fromBase64?Uint8Array.fromBase64(data,{lastChunkHandling:'strict'}):
      Uint8Array.from(atob(data),x=>x.charCodeAt(0));
  }catch{check(false,'Invalid binary page encoding.')}
  check(raw.byteLength===bytes&&encode(raw)===data&&localSha256(raw)===sha256,
    'Incorrect length, noncanonical encoding or checksum mismatch in a dataset page.','DATASET_INTEGRITY');
  return raw;
}
function timestamp(v){
  if(typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)){
    const ms=Date.parse(v);
    if(Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,19)===v.slice(0,19))return ms;
  }
  check(Number.isFinite(v)&&Math.abs(v)<=8.64e15,'Use UTC milliseconds or an ISO UTC timestamp ending in Z.');
  return v;
}
function layout({kind,shape,axes,total}){
  check(kinds.has(kind)&&digits(total),'Unsupported dataset kind or row count.');
  check(Array.isArray(shape)&&shape.every(digits),'Invalid row-major shape.');
  const rank={scalar:0,vector:1,matrix:2}[kind];
  check(rank==null||shape.length===rank,'Wrong rank for '+kind+'.');
  let size=1;
  for(const extent of shape){
    size*=extent;
    check(digits(size),'Array shape exceeds the addressable range.');
  }
  check(total===size,'Product of the array dimensions must match the row count.');
  if(axes!==undefined){
    check(Array.isArray(axes)&&axes.length===shape.length,'Supply one axis per dimension.');
    for(const [i,axis] of axes.entries()){
      check(safeName(axis)||record(axis)&&safeName(axis.id??axis.name),'Each axis needs a name.');
      if(axis.values!=null)check(Array.isArray(axis.values)&&axis.values.length===shape[i]&&
        axis.values.every(x=>typeof x==='string'||Number.isFinite(x)),'Axis values must match the corresponding dimension.');
    }
  }
}
function checkTable(table){
  check(record(table)&&Array.isArray(table.columns)&&table.columns.length,'Missing dataset schema.');
  check(sha(table.revision)||typeof table.revision==='string'&&table.revision.trim(),'Missing table revision.');
  if(table.epoch!=null)check(Number.isFinite(timestamp(table.epoch)),'Invalid table epoch.');
  const fields=new Map();
  for(const c of table.columns){
    check(record(c)&&safeName(c.id)&&!fields.has(c.id),'Invalid or duplicate column ID.');
    check(types.has(c.type)&&typeof c.unit==='string'&&(c.type!=='time'||c.unit==='ms'),'Invalid type or clock unit for '+c.id+'.');
    check(c.frame==null||typeof c.frame==='string','Frame labels must be text.');
    fields.set(c.id,c);
  }
  if(table.time!=null)check(fields.get(table.time)?.type==='time','The clock must be a declared time field.');
  for(const c of fields.values())if(c.qualityColumn!=null)
    check(c.type==='number'&&fields.get(c.qualityColumn)?.type==='text','Invalid quality column for '+c.id+'.');
}
function projection(table,columns){
  if(columns===undefined)return table.columns.map((_,i)=>i);
  check(Array.isArray(columns)&&columns.length&&new Set(columns).size===columns.length,
    'Choose at least one distinct field for projection.');
  const indices=new Map(table.columns.map((c,i)=>[c.id,i]));
  return columns.map(id=>{
    check(indices.has(id),'Unknown input field '+String(id)+'.');
    return indices.get(id);
  });
}
function projectedTable(table,pick){
  const columns=pick.map(i=>({...table.columns[i]})),ids=new Set(columns.map(c=>c.id));
  for(const c of columns)if(!ids.has(c.qualityColumn))delete c.qualityColumn;
  const result={...table,columns};
  if(!ids.has(result.time))delete result.time;
  return result;
}
function port({id,type,unit,frame}){
  return {id,type,unit,...(frame!=null&&{frame})};
}
// Value identity is independent of row page boundaries, job IDs, display
// names, capture timestamps and other presentation or provenance metadata.
function contentKey({table,kind,total,shape,axes},binary){
  const columns=table.columns.map(c=>({...port(c),interpolation:c.interpolation}));
  return scienceDigest({version:1,kind,total,shape,axes,columns,time:table.time,epoch:table.epoch,binary});
}
function manifestKey({version,kind,total,shape,axes,table,bytes,contentSha256,pages}){
  return scienceDigest({version,kind,total,shape,axes,table,bytes,contentSha256,
    pages:pages.map(({offset,count,bytes,sha256})=>({offset,count,bytes,sha256}))});
}

// Each row stores one status byte per cell. Bit 2 marks the presence of
// a raw value even when a measured sample was later excluded. Payloads are
// little-endian float64, one boolean byte, or uint32-prefixed UTF-8.
function writer(count,maxBytes){
  const raw=new Uint8Array(Math.min(MAX_PAGE,maxBytes??MAX_PAGE));
  const view=new DataView(raw.buffer),tags=new Uint8Array(count),values=new Array(count);
  let pos=0;
  return {
    prepare(row,quality,fields,cellQuality,clock){
      let bytes=fields.length;
      for(let i=0;i<fields.length;i++){
        const field=fields[i],{id,index,type}=field;
        const q=cellQuality(row,quality,field);
        const value=Array.isArray(row)||ArrayBuffer.isView(row)?row[index]:Object.hasOwn(row,id)?row[id]:null;
        const status=q??(value==null?'missing':'valid');
        check(value!=null||status!=='valid','Empty cell marked valid in '+id+'.');
        check(id!==clock||status==='valid','A declared alignment clock cannot be missing or excluded.');
        tags[i]=statuses.indexOf(status);
        if(value==null)continue;
        tags[i]|=4;
        if(type==='time'){values[i]=timestamp(value);bytes+=8}
        else if(type==='number'){
          check(Number.isFinite(value),'Expected a finite value in '+id+'.');
          values[i]=value;bytes+=8;
        }else if(type==='boolean'){
          check(typeof value==='boolean','Expected a boolean in '+id+'.');
          values[i]=value;bytes++;
        }else{
          check(typeof value==='string'&&value.length<=MAX_PAGE,'Expected text fitting one data page in '+id+'.');
          values[i]=utf8.encode(value);bytes+=4+values[i].length;
        }
        check(bytes<=MAX_PAGE,'One row exceeds the 1 MiB binary page. Split wide or long fields.');
      }
      check(bytes<=MAX_PAGE,'One row exceeds the 1 MiB binary page.');
      return bytes;
    },
    get fitsBytes(){return raw.length-pos},
    get size(){return pos},
    append(fields){
      for(let i=0;i<fields.length;i++){
        raw[pos++]=tags[i];
        if(!(tags[i]&4))continue;
        const val=values[i],type=fields[i].type;
        if(type==='text'){
          view.setUint32(pos,val.length,true);pos+=4;
          raw.set(val,pos);pos+=val.length;
        }else if(type==='boolean')raw[pos++]=Number(val);
        else {view.setFloat64(pos,val,true);pos+=8}
      }
    },
    flush(){const bytes=raw.subarray(0,pos);pos=0;return bytes}
  };
}
function parse(raw,page,table,pick,script=false){
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  const rows=[],quality=[],fields=table.columns;
  const indices=new Map(pick.map((i,j)=>[i,j]));
  const byId=new Map(fields.map((c,i)=>[c.id,i]));
  const checks=fields.map(c=>c.qualityColumn?byId.get(c.qualityColumn):-1);
  const haveChecks=checks.some(i=>i!==-1);
  let pos=0;
  for(let n=0;n<page.count;n++){
    const row=[],flags={};
    const cols=haveChecks?[]:null,masks=haveChecks?[]:null;
    for(let i=0;i<fields.length;i++){
      const tag=raw[pos++],status=statuses[tag&3],present=tag&4;
      const {id,type}=fields[i];
      check(tag<=6&&status&&(present||status!=='valid')&&(id!==table.time||status==='valid'),'Invalid cell mask.');
      let val=null;
      if(present){
        if(type==='text'){
          check(pos+4<=raw.length,'Truncated text size.');
          const len=view.getUint32(pos,true);pos+=4;
          check(pos+len<=raw.length,'Truncated text value.');
          val=text.decode(raw.subarray(pos,pos+len));pos+=len;
        }else if(type==='boolean'){
          check(raw[pos]===0||raw[pos]===1,'Invalid boolean encoding.');
          val=!!raw[pos++];
        }else{
          check(pos+8<=raw.length,'Truncated numeric value.');
          val=view.getFloat64(pos,true);pos+=8;
          check(Number.isFinite(val),'Non-finite encoded value.');
          if(type==='time')timestamp(val);
        }
      }
      if(haveChecks){cols.push(val);masks.push(status)}
      const target=indices.get(i);
      if(target===undefined)continue;
      row[target]=script&&status!=='valid'?null:val;
      if(script||status!=='valid')flags[id]=status;
    }
    if(haveChecks)for(let i=0;i<checks.length;i++)if(checks[i]!==-1){
      const q=cols[checks[i]];
      check(q==null||q===masks[i],'Conflicting quality column and binary mask.');
    }
    if(pick.length){rows.push(row);quality.push(flags)}
  }
  check(pos===raw.byteLength,'Unexpected bytes at the end of a dataset page.');
  return {offset:page.offset,rows,quality};
}

function validatePage(page,offset,width){
  check(record(page)&&Object.keys(page).every(k=>['offset','count','bytes','sha256','data'].includes(k))&&
    page.offset===offset&&digits(page.count)&&page.count>0&&page.count<=MAX_ROWS&&
    digits(page.bytes)&&page.bytes>=page.count*width&&page.bytes<=MAX_PAGE&&
    typeof page.data==='string'&&page.data.length===Math.ceil(page.bytes/3)*4&&sha(page.sha256),
    'Invalid page count, byte length or offset.');
}
function verifyContent(snapshot,hash){
  check(contentKey(snapshot,hash.digest())===snapshot.contentSha256,
    'Scientific values or schema do not match the saved content digest.','DATASET_INTEGRITY');
}
// Shallow validation is suitable for previously verified project data. Imports
// should use deep validation. All readers also verify the individual pages.
export function validateDataset(snapshot,{deep=true,maxBytes,signal}={}){
  signal?.throwIfAborted();
  check(record(snapshot)&&Object.keys(snapshot).every(k=>['version','kind','shape','axes','total','table','pages','bytes','sha256','contentSha256'].includes(k))&&
    snapshot.version===1&&Array.isArray(snapshot.pages)&&
    digits(snapshot.bytes)&&sha(snapshot.sha256)&&sha(snapshot.contentSha256),'Invalid scientific dataset manifest.');
  budget(snapshot.bytes,maxBytes);
  checkTable(snapshot.table);
  layout(snapshot);
  let count=0,bytes=0;
  for(const page of snapshot.pages){
    validatePage(page,count,snapshot.table.columns.length);
    bytes+=page.bytes;
    count+=page.count;
    check(bytes<=snapshot.bytes&&count<=snapshot.total,'Data exceeds the manifest totals.');
  }
  check(bytes===snapshot.bytes&&count===snapshot.total,'Incomplete dataset.');
  check(manifestKey(snapshot)===snapshot.sha256,'Scientific manifest checksum mismatch.','DATASET_INTEGRITY');
  if(deep){
    const hash=incrementalSha256();
    for(const page of snapshot.pages){
      signal?.throwIfAborted();
      const raw=decode(page);
      hash.update(raw);
      parse(raw,page,snapshot.table,[]);
    }
    verifyContent(snapshot,hash);
  }
  return snapshot;
}

function rowLimit(pageRows=1024){
  check(digits(pageRows)&&pageRows>0,'Choose a positive page length.');
  return Math.min(MAX_ROWS,pageRows);
}
function yielding(signal,progress){
  let last=performance.now();
  return async (count,total)=>{
    signal?.throwIfAborted();
    if(total!=null)progress?.(total?count/total:1);
    if(performance.now()-last>=20){
      if(globalThis.scheduler?.yield)await scheduler.yield();
      else await new Promise(resolve=>setTimeout(resolve,0));
      last=performance.now();
    }
    signal?.throwIfAborted();
  };
}
async function* incoming(source,{signal,store,onStorageWarning}){
  if(source.contentSha256){
    yield* datasetPages(source,{signal,store,onStorageWarning});
  }else if(source.rows){
    yield {rows:source.rows,quality:source.quality};
  }else if(source.pages){
    yield* typeof source.pages==='function'?source.pages():source.pages;
  }else if(source.cases){
    yield* readChunks(source);
  }else{
    check(Array.isArray(source.chunks),'Missing typed data pages.');
    let offset=0;
    for(const chunk of source.chunks){
      signal?.throwIfAborted();
      check(chunk.offset===offset&&digits(chunk.count),'Report chunks are incomplete or out of order.');
      for await(const part of readChunks({chunks:[chunk]})){
        check(part.rows?.length===chunk.count,'Report chunk length differs from its descriptor.');
        yield part;
      }
      offset+=chunk.count;
    }
  }
}
function prepareSchema(source,describeTransform,columns){
  const {name,time,epoch,frame,metadata}=source;
  const original=source.table??{name,time,epoch,frame,columns:source.columns,run:{evidence:true,metadata}};
  const table=copy({...original,id:original.id??'input',revision:original.revision??original.run?.revision??'capture'});
  const {provenance}=describeTransform([table],{version:1});
  const info=provenance.sources[0];
  table.columns=copy(info.columns);
  if(info.epoch!=null)table.epoch=info.epoch;
  checkTable(table);
  const indices=new Map(table.columns.map(({id},i)=>[id,i]));
  const pick=projection(table,columns);
  const fields=pick.map(index=>{
    const field=table.columns[index];
    return {...field,index,qualityIndex:indices.get(field.qualityColumn)};
  });
  return {indices,fields,output:projectedTable(table,pick)};
}
function checkRow(row,quality,indices,strict){
  const array=Array.isArray(row)||ArrayBuffer.isView(row);
  check(array?row.length===indices.size:record(row)&&(!strict||Object.keys(row).every(k=>indices.has(k))),
    'Data row differs from its column declaration.');
  if(quality!=null)check(Array.isArray(quality)?quality.length<=indices.size:
    record(quality)&&Object.keys(quality).every(k=>indices.has(k)),
    'Quality flags must use a declared column.');
}

// The portable page is authoritative. Cache hits must agree with the
// project bytes too, otherwise a warm cache could conceal a corrupt import.
function pageCache({store,signal,onStorageWarning}){
  if(!store)return null;
  let enabled=true;
  function unavailable(e){
    signal?.throwIfAborted();
    if(e?.name==='AbortError'||e?.code==='DATASET_INTEGRITY')throw e;
    enabled=false;
    onStorageWarning?.(e?.message??'Page cache unavailable. Data remains in the project.');
  }
  return {
    async write(page,raw){
      if(!enabled)return;
      let ok;
      try{ok=await store.putPage(page.sha256,raw,{signal})}
      catch(e){unavailable(e);return}
      signal?.throwIfAborted();
      if(ok===false)unavailable();
    },
    async read(page){
      if(enabled){
        let raw;
        try{raw=await store.getPage(page.sha256,{signal})}
        catch(e){unavailable(e)}
        signal?.throwIfAborted();
        if(raw instanceof Uint8Array&&raw.length===page.bytes&&encode(raw)===page.data&&localSha256(raw)===page.sha256)
          return raw;
      }
      return decode(page);
    }
  };
}

// Accept v1 inline datasets, captureJob() reports, iterable pages or an
// existing snapshot to project. The caller owns authorization and selection.
export async function freezeDataset(source,options={}){
  const {maxBytes,signal,progress,columns}=options;
  signal?.throwIfAborted();
  budget(0,maxBytes);
  const limit=rowLimit(options.pageRows);
  const {describeTransform}=await import('./report-transform.mjs');
  check(record(source)&&(!Object.hasOwn(source,'version')||source.version===1),'Expected a version 1 dataset.');
  const {indices,fields,output:table}=prepareSchema(source,describeTransform,columns);
  const expected=source.total??source.rows?.length??source.cases?.length;
  check(expected==null||digits(expected),'Invalid source length.');
  const kind=options.kind??source.kind??'table';
  const axes=options.axes??source.axes,shape=options.shape??source.shape;
  const pages=[],hash=incrementalSha256(),out=writer(fields.length,maxBytes),tick=yielding(signal,progress);
  const cache=pageCache(options);
  let total=0,bytes=0,buffered=0;
  async function flush(){
    if(!buffered)return;
    const raw=out.flush();
    hash.update(raw);
    const page={offset:total-buffered,count:buffered,bytes:raw.length,sha256:localSha256(raw),data:encode(raw)};
    if(cache)await cache.write(page,raw);
    pages.push(page);
    bytes+=raw.length;
    buffered=0;
  }
  for await(const part of incoming(source,options)){
    signal?.throwIfAborted();
    check(Array.isArray(part?.rows)&&(!('offset' in part)||part.offset===total),'Incomplete or out of sequence data page.');
    if(part.quality!=null)check(Array.isArray(part.quality)&&(source.table?
      part.quality.length<=part.rows.length:part.quality.length===part.rows.length),'Quality rows do not align with data rows.');
    for(const [index,row] of part.rows.entries()){
      const quality=part.quality?.[index];
      checkRow(row,quality,indices,!source.table);
      const size=out.prepare(row,quality,fields,cellQuality,table.time);
      budget(bytes+out.size+size,maxBytes);
      if(size>out.fitsBytes)await flush();
      out.append(fields);
      total++;buffered++;
      if(buffered>=limit||!out.fitsBytes)await flush();
      if(total%256===0)await tick(total,expected);
    }
  }
  check(expected==null||total===expected,'Input page count differs from expected rows.');
  await flush();
  const snapshot={version:1,kind,total,shape:copy(shape??(kind==='scalar'?[]:[total])),
    ...(axes!=null&&{axes:copy(axes)}),table,bytes,pages};
  layout(snapshot);
  snapshot.contentSha256=contentKey(snapshot,hash.digest());
  if(table.revision==='capture'||columns)table.revision=snapshot.contentSha256;
  if(table.run?.evidence&&!table.run.revision)table.run.revision=table.revision;
  snapshot.sha256=manifestKey(snapshot);
  await tick(total,total);
  return freeze(snapshot);
}

export function datasetPageCount(snapshot,options={}){
  validateDataset(snapshot,{...options,deep:false});
  const limit=rowLimit(options.pageRows??Number.MAX_SAFE_INTEGER);
  return snapshot.pages.reduce((sum,p)=>sum+Math.ceil(p.count/limit),0);
}
async function* batches(snapshot,options,script){
  const {columns,signal,progress}=options;
  validateDataset(snapshot,{...options,deep:false});
  const tick=yielding(signal,progress),hash=incrementalSha256();
  const pick=projection(snapshot.table,columns),limit=rowLimit(options.pageRows??Number.MAX_SAFE_INTEGER);
  const cache=pageCache(options);
  let count=0;
  for(const page of snapshot.pages){
    signal?.throwIfAborted();
    validatePage(page,count,snapshot.table.columns.length);
    const raw=cache?await cache.read(page):decode(page);
    hash.update(raw);
    const {offset,rows,quality}=parse(raw,page,snapshot.table,pick,script);
    count+=page.count;
    if(count===snapshot.total)verifyContent(snapshot,hash);
    for(let i=0;i<rows.length;i+=limit){
      signal?.throwIfAborted();
      yield {offset:offset+i,rows:rows.slice(i,i+limit),quality:quality.slice(i,i+limit)};
    }
    await tick(count,snapshot.total);
  }
  if(!count){verifyContent(snapshot,hash);await tick(0,0)}
}
export function datasetPages(snapshot,options={}){
  return batches(snapshot,options,false);
}
// Expand explicitly supplied coordinates for reports and native Earth layers.
// Preserve measurement IDs and order. An existing field wins over an axis
// of the same name. Never infer geodetic positions from shape alone.
export function coordinateFields(snapshot,table){
  const used=new Set(table.columns.map(c=>c.id)),extra=[];
  let stride=snapshot.total;
  for(const [i,axis] of (snapshot.axes??[]).entries()){
    const size=snapshot.shape[i];
    stride=size?stride/size:0;
    if(!record(axis)||!size||!Array.isArray(axis.values))continue;
    const id=axis.id??axis.name;
    if(used.has(id))continue;
    const time=axis.type==='time',numbers=axis.values.every(Number.isFinite);
    if(!numbers&&!time)continue;
    const unit=time?'ms':typeof axis.unit==='string'?axis.unit:'1';
    if(time){
      check(axis.unit===undefined||axis.unit==='ms','Use UTC milliseconds for the '+id+' time axis.');
      for(const v of axis.values)timestamp(v);
    }
    const column={id,name:typeof axis.name==='string'?axis.name:id,type:time?'time':'number',unit,
      ...(typeof axis.frame==='string'&&{frame:axis.frame})};
    extra.push({column,stride,values:axis.values,time});
    used.add(id);
  }
  return extra;
}
export async function restoreDataset(snapshot,options={}){
  validateDataset(snapshot,{...options,deep:false});
  const table=projectedTable(snapshot.table,projection(snapshot.table,options.columns));
  const coordinates=options.includeAxes?coordinateFields(snapshot,table):[];
  if(coordinates.length)budget(snapshot.bytes+snapshot.total*coordinates.length*24,options.maxBytes);
  const chunks=[];
  for await(const {offset,rows,quality} of datasetPages(snapshot,options)){
    if(coordinates.length)for(const [index,row] of rows.entries()){
      for(const {stride,values,time} of coordinates){
        const value=values[Math.floor((offset+index)/stride)%values.length];
        row.push(time?timestamp(value):value);
      }
    }
    chunks.push(chunkFor(rows,offset,quality.some(row=>Object.keys(row).length)?quality:undefined));
  }
  for(const {column} of coordinates)table.columns.push(column);
  if(options.columns||coordinates.length)table.revision=scienceDigest({source:snapshot.contentSha256,columns:options.columns,
    axes:coordinates.length?coordinates.map(c=>c.column):undefined});
  return {table:structuredClone(table),total:snapshot.total,chunks};
}

// Explicit opt-in. Coordinate arrays are part of the numerical input. They
// may be shared by stream batches, so detach and freeze them once. Count the
// exact serialized field incrementally, before allocating an unbounded copy.
export function scriptAxes(snapshot,{includeAxes=false,maxAxisBytes=MAX_PAGE,signal}={}){
  signal?.throwIfAborted();
  check(typeof includeAxes==='boolean','Select coordinate transfer with a boolean.');
  if(!includeAxes||snapshot.axes===undefined)return {bytes:0};
  check(digits(maxAxisBytes),'Choose a finite byte limit for script coordinate axes.');
  layout(snapshot);
  const axes=[];
  let bytes=0;
  function charge(size){
    bytes+=size;
    check(bytes<=maxAxisBytes,'Coordinate axes exceed the script byte allowance. Select fewer coordinates or increase the allowance.',
      'DATASET_BUDGET');
  }
  // A field added after the rest of a JSON object: ,"axes":[...]
  charge(10);
  for(const [i,item] of snapshot.axes.entries()){
    signal?.throwIfAborted();
    const axis=record(item)?item:{},values=axis.values;
    const id=axis.id??'axis'+(i+1);
    const type=axis.type==='scalar'?'number':axis.type??(typeof values?.[0]==='string'?'text':'number');
    check(['text','number','time'].includes(type),'Use numeric, text or UTC time coordinates for '+id+'.');
    const unit=axis.unit??(type==='time'?'ms':type==='number'?'1':'');
    check(typeof unit==='string'&&(type!=='time'||unit==='ms')&&(axis.frame==null||typeof axis.frame==='string'),
      'Invalid coordinate unit or frame for '+id+'.');
    const field=port({id,type,unit,frame:axis.frame});
    // Reject oversized strings before serializing them. JSON punctuation,
    // escaping and UTF-8 can only increase this lower bound.
    budget(bytes+id.length+unit.length+(field.frame?.length??0),maxAxisBytes);
    charge((i?1:0)+utf8.encode(JSON.stringify(field)).length);
    if(values!=null){
      charge(12); // ,"values":[]
      budget(bytes+Math.max(0,values.length*2-1),maxAxisBytes);
      field.values=[];
      for(const [j,raw] of values.entries()){
        if(!(j%1024))signal?.throwIfAborted();
        const value=type==='time'?timestamp(raw):raw;
        check(type==='text'?typeof value==='string':Number.isFinite(value),'Inconsistent coordinate values for '+id+'.');
        if(typeof value==='string')budget(bytes+value.length,maxAxisBytes);
        charge((j?1:0)+(typeof value==='string'?utf8.encode(JSON.stringify(value)).length:String(value).length));
        field.values.push(value);
      }
      Object.freeze(field.values);
    }
    axes.push(field);
  }
  return {axes:freeze(axes),bytes};
}
function scriptSchema(snapshot,options,coordinates){
  const selected=projectedTable(snapshot.table,projection(snapshot.table,options.columns));
  const {columns,time,epoch}=selected;
  return {kind:snapshot.kind,shape:snapshot.shape.slice(),columns:columns.map(port),
    ...(coordinates&&{axes:coordinates}),
    ...(time!=null&&{time}),...(epoch!=null&&{epoch})};
}
export async function* scriptPages(snapshot,options={}){
  const {axes,bytes}=scriptAxes(snapshot,options);
  if(bytes)budget(snapshot.bytes+bytes,options.maxBytes);
  for await(const {offset,rows,quality} of batches(snapshot,options,true))
    yield {...scriptSchema(snapshot,options,axes),offset,rows,quality};
}
// Use a fresh schema and re-encode the rows. Removing only the report run
// would leave labels, axis annotations and excluded measurements in the file.
export async function sharedDataset(snapshot,{onTime,includeAxes=false,maxAxisBytes}={}){
  validateDataset(snapshot,{deep:false});
  const {axes}=scriptAxes(snapshot,{includeAxes,maxAxisBytes});
  if(includeAxes)check(axes?.some(axis=>axis.values?.length),'This output has no coordinate values to share.');
  const schema=scriptSchema(snapshot,{},axes);
  if(onTime&&axes)for(const axis of axes)if(axis.type==='time')for(const value of axis.values??[])onTime(value);
  const clocks=onTime?schema.columns.flatMap((c,i)=>c.type==='time'?[i]:[]):[];
  async function* visiblePages(){
    for await(const page of scriptPages(snapshot)){
      // Only the same values that leave the project may set shared bounds.
      // scriptPages has already nulled missing or excluded raw timestamps.
      if(clocks.length)for(const row of page.rows)for(const index of clocks)
        if(Number.isFinite(row[index]))onTime(row[index]);
      yield page;
    }
  }
  return freezeDataset({...schema,total:snapshot.total,pages:visiblePages()});
}
export async function scriptDataset(snapshot,options={}){
  const {axes,bytes}=scriptAxes(snapshot,options);
  if(bytes)budget(snapshot.bytes+bytes,options.maxBytes);
  const rows=[],quality=[];
  for await(const page of batches(snapshot,options,true)){
    for(const row of page.rows)rows.push(row);
    for(const flags of page.quality)quality.push(flags);
  }
  return {...scriptSchema(snapshot,options,axes),rows,quality};
}
