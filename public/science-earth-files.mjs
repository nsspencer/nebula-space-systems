// Numeric Earth-science interchange in a disposable science worker.
// No URLs or external file paths. See docs/SCIENCE-EARTH-FILES.md.
import {encodeClassic,decodeClassic} from './science-netcdf.mjs';

const utf8=new TextEncoder(),text=new TextDecoder('utf-8',{fatal:true});
const statuses=['valid','missing','excluded'],schemaId='nebula_schema';
const qualityId=i=>'nebula_q_'+i;
const fields=['units','frame','_FillValue','missing_value','scale_factor','add_offset','calendar','_Unsigned'];
const types=['number','time','boolean'];
const kinds=['table','series','scalar','vector','matrix','grid','array','event','interval'];
const clockUnit='milliseconds since 1970-01-01 00:00:00 UTC';
const signature=[137,72,68,70,13,10,26,10];
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,255}$/.test(id)&&
  !id.includes('..')&&!['prototype','constructor','__proto__'].includes(id);
const record=x=>x&&typeof x==='object'&&!Array.isArray(x);
function check(ok,message,code='INVALID_FILE'){
  if(!ok)throw Object.assign(new Error(message),{code});
}
function context(format,{signal,maxBytes=64*1024*1024,variable}){
  signal?.throwIfAborted();
  check(format==='hdf5'||format==='netcdf','Choose hdf5 or netcdf.');
  check(Number.isSafeInteger(maxBytes)&&maxBytes>0,'Supply a positive byte budget.');
  check(variable===undefined||validId(variable),'Choose a root variable by ID, without a path.');
  let cost=0;
  return {variable,abort:()=>signal?.throwIfAborted(),charge(n){
    cost+=n;
    check(Number.isSafeInteger(cost)&&cost<=maxBytes,
      'File and projected working data exceed '+maxBytes+' bytes. Select a smaller variable or increase the buffer allowance.','DATASET_BUDGET');
  }};
}
function product(shape){
  check(Array.isArray(shape),'Missing shape.');
  let n=1;
  for(const v of shape){
    check(Number.isSafeInteger(v)&&v>0&&Number.isSafeInteger(n*=v),'Expected positive, addressable dimensions.');
  }
  return n;
}
function equal(a,b){return a.length===b.length&&a.every((x,i)=>x===b[i])}
function stamp(value){
  if(typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)){
    const ms=Date.parse(value);
    check(Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,19)===value.slice(0,19),'Invalid UTC date.');
    return ms;
  }
  check(Number.isFinite(value)&&Math.abs(value)<=8640000000000000,'Expected UTC milliseconds or an ISO timestamp ending in Z.');
  return value;
}
function label(s){
  check(typeof s==='string'&&!s.includes('\0'),'Expected a text label.');
  return s;
}
function checkedMetadata(d,ctx){
  check(record(d)&&d.version===1&&Array.isArray(d.columns)&&d.columns.length,'Expected a version 1 typed dataset.');
  const shape=d.shape,kind=d.kind,n=product(shape),seen=new Set();
  check(kinds.includes(kind)&&({scalar:0,vector:1,matrix:2}[kind]??shape.length)===shape.length,'Invalid dataset kind or shape.');
  ctx.charge(384*d.columns.length);
  const columns=d.columns.map(c=>{
    check(record(c)&&validId(c.id)&&!seen.has(c.id)&&!/^nebula_(schema$|q_\d+$|dim_\d+$)/.test(c.id),
      'Use distinct, non-reserved column IDs with letters, digits, periods, hyphens and underscores.');
    seen.add(c.id);
    check(types.includes(c.type),'HDF5 and NetCDF support numeric, UTC time and boolean columns. Project out text columns.');
    check(c.type!=='time'||c.unit===undefined||c.unit==='ms','Use UTC milliseconds for time fields.');
    return {id:c.id,type:c.type,...(c.name!=null&&{name:label(c.name)}),...(c.unit!=null&&{unit:label(c.unit)}),
      ...(c.frame!=null&&{frame:label(c.frame)})};
  });
  const out={version:1,name:label(d.name),columns,kind,shape};
  if(d.epoch!=null){stamp(d.epoch);out.epoch=d.epoch}
  if(d.time!=null){
    check(columns.some(c=>c.id===d.time&&c.type==='time'),'The time field must be a declared clock.');
    out.time=d.time;
  }
  if(d.axes!=null){
    check(Array.isArray(d.axes)&&d.axes.length===shape.length,'Expected one axis per dimension.');
    out.axes=d.axes.map((a,i)=>{
      if(typeof a==='string'){check(a.trim(),'Missing axis name.');return label(a)}
      check(record(a)&&label(a.id??a.name).trim(),'Missing axis name.');
      const axis={};
      for(const k of ['id','name','unit','frame','type'])if(a[k]!=null)axis[k]=label(a[k]);
      if(a.values!=null){
        check(Array.isArray(a.values)&&a.values.length===shape[i],'Mismatched coordinate axis length.');
        ctx.charge(a.values.length*32);
        for(const x of a.values)check(Number.isFinite(x)||typeof x==='string','Invalid axis coordinate.');
        axis.values=a.values;
      }
      return axis;
    });
  }
  return {metadata:out,count:n};
}
function pack(data,ctx){
  check(Array.isArray(data?.rows),'Expected rows.');
  const kind=data.kind??'table';
  const {metadata,count}=checkedMetadata({...data,kind,shape:data.shape??(kind==='scalar'?[]:[data.rows.length])},ctx);
  const {columns,shape,axes,time}=metadata;
  check(data.rows.length===count&&(!data.quality||Array.isArray(data.quality)&&data.quality.length===count),
    'Rows, quality and shape do not align.');
  const reserved=new Set(columns.map(c=>c.id));
  const variables=[],dimensions=shape.map((size,j)=>{
    const a=axes?.[j],id=typeof a==='string'?a:a?.id??a?.name;
    const name=validId(id)&&!reserved.has(id)&&!id.startsWith('nebula_')?id:'nebula_dim_'+j;
    reserved.add(name);
    if(Array.isArray(a?.values)&&a.values.every(Number.isFinite)){
      const attrs=a.type==='time'?{units:clockUnit}:a.unit?{units:a.unit}:{};
      variables.push({name,dims:[name],shape:[size],data:new Float64Array(a.values),attrs});
    }
    return {name,size};
  });
  const dims=dimensions.map(d=>d.name);
  ctx.charge(count*(144+56*columns.length)+columns.length*1024);
  const columnsOut=columns.map((c,j)=>{
    const values=new Float64Array(count),flags=new Int8Array(count),mask=qualityId(j);
    const attrs={ancillary_variables:mask};
    if(c.unit||c.type==='time')attrs.units=c.type==='time'?clockUnit:c.unit;
    if(c.frame)attrs.frame=c.frame;
    variables.push({name:c.id,dims,shape,data:values,attrs},
      {name:mask,dims,shape,data:flags,attrs:{flag_meanings:statuses.join(' ')}});
    return {values,flags};
  });
  const ids=new Set(columns.map(c=>c.id));
  for(let i=0;i<count;i++){
    if(!(i%4096))ctx.abort();
    const row=data.rows[i],q=data.quality?.[i];
    check(Array.isArray(row)&&row.length===columns.length&&
      (q==null||record(q)&&Object.keys(q).every(key=>ids.has(key))),'Invalid row or quality fields at '+i+'.');
    for(let j=0;j<columns.length;j++){
      const c=columns[j],x=row[j],status=q&&Object.hasOwn(q,c.id)?q[c.id]:x===null?'missing':'valid';
      const flag=statuses.indexOf(status);
      check(flag>=0&&(!flag||c.id!==time)&&(x!==null||flag),'Invalid quality for '+c.id+'.');
      if(x!==null&&c.type!=='time')check(c.type==='boolean'?typeof x==='boolean':Number.isFinite(x),'Invalid '+c.type+' value for '+c.id+'.');
      columnsOut[j].values[i]=x===null?NaN:c.type==='time'?stamp(x):Number(x);
      columnsOut[j].flags[i]=flag;
    }
  }
  const schema=JSON.stringify(metadata);
  ctx.charge(6*schema.length);
  return {schema,dimensions,variables};
}

function number(x){
  if(typeof x==='bigint')check(Number.isSafeInteger(Number(x)),'64-bit integer is outside the exact JavaScript range.');
  check(typeof x==='bigint'||typeof x==='number','Expected a real numeric value.');
  return Number(x);
}
function externalValues(variable){
  const a=variable.attrs,raw=variable.read();
  check(String(a._Unsigned).toLowerCase()!=='true','Packed unsigned values require an explicit conversion.');
  for(const key of ['missing_value','_FillValue'])if(a[key]!==undefined)number(a[key]);
  const scale=number(a.scale_factor??1),offset=number(a.add_offset??0);
  check(Number.isFinite(scale)&&Number.isFinite(offset),'Invalid scale or offset.');
  return i=>{
    const x=raw(i);
    if(x===a._FillValue||x===a.missing_value||Number.isNaN(x))return null;
    const value=number(x)*scale+offset;
    check(Number.isFinite(value),'Nonfinite decoded value in '+variable.name+'.');
    return value;
  };
}
function coordinate(id,attrs,values){
  const units=label(attrs.units??'').trim();
  if(/^degrees?_?(north|east|n|e)$/i.test(units))return {id,values,unit:'deg'};
  const clock=/^(milliseconds?|ms|seconds?|s|minutes?|hours?|days?)\s+since\s+(.+)$/i.exec(units);
  if(!clock)return {id,values,...(units&&{unit:units})};
  check(['standard','gregorian','proleptic_gregorian'].includes(attrs.calendar??'standard'),
    'Convert non-Gregorian coordinates to an explicit UTC axis first.');
  const duration={milli:1,ms:1,s:1000,minut:60000,h:3600000,d:86400000};
  const unit=clock[1].toLowerCase(),step=duration[unit.slice(0,5)]??duration[unit[0]];
  const origin=/^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d)(:\d\d(?:\.\d{1,3})?)?)?\s*(?:Z|UTC|[+-]00:?00)?$/i.exec(clock[2]);
  check(origin,'Supply a UTC time origin, for example hours since 2000-01-01 00:00:00.');
  const base=stamp(origin[1]+'T'+(origin[2]??'00:00')+(origin[3]??':00')+'Z');
  for(let i=0;i<values.length;i++)values[i]=stamp(base+step*values[i]);
  return {id,type:'time',unit:'ms',values};
}
function externalSchema(v,variables,ctx){
  const {shape,dims,attrs}=v;
  const c={id:v.name,type:'number',unit:label(attrs.units??''),...(attrs.frame!=null&&{frame:label(attrs.frame)})};
  const kind=['scalar','vector','matrix'][shape.length]??'array';
  const d={version:1,name:v.name,columns:[c],shape,kind};
  if(dims?.length){
    d.axes=dims.map((id,j)=>{
      const coord=variables.get(id);
      if(!coord?.coordinate||!coord.numeric||coord===v)return id;
      ctx.charge(32*shape[j]);
      const read=externalValues(coord),values=new Array(shape[j]);
      for(let i=0;i<shape[j];i++){
        values[i]=read(i);
        check(Number.isFinite(values[i]),'Missing coordinate in '+id+'.');
      }
      return coordinate(id,coord.attrs,values);
    });
  }
  return d;
}
function unpack({variables,schema},ctx){
  const selected=ctx.variable;
  let d;
  if(schema!==undefined){
    check(typeof schema==='string','Invalid Nebula schema.');
    ctx.charge(8*schema.length);
    d=JSON.parse(schema);
  }else{
    const all=[...variables.values()].filter(v=>v.numeric),data=all.filter(v=>!v.coordinate);
    const v=selected?variables.get(selected):data.length===1?data[0]:all.length===1?all[0]:null;
    check(v?.numeric,'Select one numeric root variable. Available: '+all.map(v=>v.name).join(', ')+'.');
    d=externalSchema(v,variables,ctx);
  }
  const {metadata,count}=checkedMetadata(d,ctx),shape=metadata.shape;
  const indices=metadata.columns.flatMap((c,i)=>selected===undefined||c.id===selected?[i]:[]);
  check(indices.length,'Unknown variable '+selected+'.');
  ctx.charge(count*(144+56*indices.length));
  const reads=indices.map(j=>{
    const c=metadata.columns[j],v=variables.get(c.id);
    check(v?.numeric&&equal(v.shape,shape),'Expected a numeric variable matching the declared shape for '+c.id+'.');
    if(schema===undefined){
      const read=externalValues(v);
      return i=>{const value=read(i);return [value,value===null?1:0]};
    }
    const q=variables.get(qualityId(j));
    check(q?.numeric&&equal(q.shape,shape),'Missing or invalid quality mask for '+c.id+'.');
    const read=v.read(),mask=q.read();
    return i=>{
      const x=number(read(i)),flag=number(mask(i));
      check(Number.isInteger(flag)&&flag>=0&&flag<=2&&(!flag||c.id!==metadata.time),'Invalid cell mask.');
      if(Number.isNaN(x)&&flag)return [null,flag];
      check(Number.isFinite(x)&&(c.type!=='boolean'||x===0||x===1),'Invalid '+c.type+' data for '+c.id+'.');
      return [c.type==='boolean'?!!x:c.type==='time'?stamp(x):x,flag];
    };
  });
  metadata.columns=indices.map(i=>metadata.columns[i]);
  if(selected!==undefined&&metadata.time!==selected)delete metadata.time;
  const rows=new Array(count),quality=new Array(count);
  for(let i=0;i<count;i++){
    if(!(i%4096))ctx.abort();
    const row=rows[i]=new Array(reads.length),flags=quality[i]={};
    for(let j=0;j<reads.length;j++){
      const [x,flag]=reads[j](i);row[j]=x;
      if(flag)flags[metadata.columns[j].id]=statuses[flag];
    }
  }
  return {...metadata,rows,quality};
}

function writeHdf(file,{variables,schema},ctx){
  const raw=utf8.encode(schema);
  ctx.charge(4096*(variables.length+2)+3*(raw.length+variables.reduce((s,v)=>s+v.data.byteLength,0)));
  file.create_dataset({name:schemaId,data:raw,shape:[raw.length]});
  for(const {name,data,shape,attrs} of variables){
    ctx.abort();
    const d=file.create_dataset({name,data,shape});
    for(const [key,value] of Object.entries(attrs))d.create_attribute(key,value);
  }
}
function hdfAttrs(d,ctx){
  const attrs=d.attrs,out={};
  for(const key of fields){
    if(!Object.hasOwn(attrs,key))continue;
    const attr=attrs[key],m=attr.metadata;
    check(m.total_size===1&&(m.type===3||!m.vlen&&[0,1].includes(m.type)),'Expected a simple scalar '+key+' attribute.');
    ctx.charge(4*m.size);
    let value=attr.value;
    if(Array.isArray(value)||ArrayBuffer.isView(value))value=value[0];
    if(typeof value==='string')ctx.charge(2*value.length);
    out[key]=value;
  }
  return out;
}
function readHdf(file,Module,ctx){
  const variables=new Map();
  let schema;
  for(const name of file.keys()){
    ctx.abort();
    ctx.charge(512+name.length*2);
    check(validId(name),'Unsafe or unsupported HDF5 root name.');
    const path='/'+name;
    check(file.get_link(path)===null&&!Object.hasOwn(file.get_external_link(path),'filename'),
      'HDF5 links and external files are not allowed.');
    if(file.get_type(path)!==Module.H5G_DATASET)continue;
    const d=file.get(name),m=d.metadata,shape=m.shape;
    check(!m.virtual_sources,'Virtual HDF5 arrays are not supported.');
    const numeric=!m.vlen&&((m.type===0&&[1,2,4,8].includes(m.size))||(m.type===1&&[4,8].includes(m.size)));
    function values(){
      const n=product(shape);
      check(n===m.total_size&&numeric,'Unsupported HDF5 storage.');
      ctx.charge(3*n*m.size+(m.chunks?3*product(m.chunks)*m.size:0));
      const x=d.value;
      check(shape.length?ArrayBuffer.isView(x)&&x.length===n:x!=null,'Incorrect HDF5 payload length.');
      return x;
    }
    if(name===schemaId){
      check(numeric&&shape.length===1&&m.size===1,'Invalid schema data.');
      schema=text.decode(values());
    }else variables.set(name,{name,shape,numeric,get attrs(){return hdfAttrs(d,ctx)},read(){
      const a=values();
      return shape.length?i=>a[i]:()=>a;
    }});
  }
  return unpack({schema,variables},ctx);
}
let serial=0;
async function hdf(ctx,bytes,model){
  // Both branches use the browser build. The Node-specific build mounts the host
  // filesystem, which is inappropriate for untrusted scientific files.
  const lib=typeof process!=='undefined'&&process.versions?.node?
    await import('h5wasm'):await import('/vendor/h5/hdf5_hl.js');
  const h5=lib.default,Module=await h5.ready,{FS}=Module;
  ctx.abort();
  check(FS.root?.mount?.type&&FS.root.mount.type===FS.filesystems?.MEMFS,'Expected a private HDF5 memory filesystem.');
  const path='/nebula-'+(++serial)+'.h5',open=FS.open,write=FS.write;
  let denied=false,failed=false,file;
  // All access after startup is synchronous through one private file. In
  // particular raw external storage cannot open another MEMFS file or device.
  FS.open=function(target,...args){
    if(target!==path&&target?.path!==path){denied=true;throw new FS.ErrnoError(44)}
    return open.call(FS,target,...args);
  };
  FS.write=function(stream,...args){
    if(stream.fd===2){failed=true;return args[2]}
    return write.call(FS,stream,...args);
  };
  try{
    if(bytes)FS.writeFile(path,bytes);
    file=new h5.File(path,bytes?'r':'w');
    check(!failed&&file.file_id>=0,'HDF5 could not open the file.');
    const result=bytes?readHdf(file,Module,ctx):writeHdf(file,model,ctx);
    file.close();file=null;
    check(!denied,'External HDF5 storage is not allowed.');
    check(!failed,'HDF5 reported a file or filter error.');
    if(bytes)return result;
    ctx.charge(FS.stat(path).size);
    return FS.readFile(path);
  }catch(e){
    check(!denied,'External HDF5 storage is not allowed.');
    if(e?.code||e?.name==='AbortError')throw e;
    throw Object.assign(new Error('Invalid or unsupported HDF5 data.'),{code:'INVALID_FILE'});
  }finally{
    try{file?.close()}finally{
      FS.open=open;FS.write=write;
      if(FS.analyzePath(path).exists)FS.unlink(path);
    }
  }
}

export async function encodeEarthFile(format,data,options={}){
  const ctx=context(format,options);
  check(!ctx.variable,'Project columns before encoding. Variable selection applies to imports.');
  const model=pack(data,ctx);
  return format==='hdf5'?hdf(ctx,null,model):encodeClassic(model,ctx);
}
export async function decodeEarthFile(format,bytes,options={}){
  const ctx=context(format,options);
  if(bytes instanceof ArrayBuffer)bytes=new Uint8Array(bytes);
  check(bytes instanceof Uint8Array&&bytes.length,'Expected file bytes.');
  ctx.charge(bytes.length*(format==='hdf5'?2:1));
  if(format==='netcdf')return unpack(decodeClassic(bytes,ctx),ctx);
  check(signature.every((b,i)=>bytes[i]===b),'Expected the HDF5 signature at byte zero.');
  return hdf(ctx,bytes);
}
