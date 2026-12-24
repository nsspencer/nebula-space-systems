// Binary interchange for real scientific tensors. All metadata is parsed as
// data. No generic Python literals, objects, pickle or MATLAB code are loaded.
import {Inflate,Unzlib,zipSync} from './science-vendor.mjs';
import {matShape,readMat,writeMat} from './science-mat.mjs';

const utf8=new TextEncoder(),text=new TextDecoder('utf8',{fatal:true});
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const sameShape=(a,b)=>a.length===b.length&&a.every((v,i)=>b[i]===v);
const isName=x=>typeof x==='string'&&x.trim()&&!['constructor','__proto__','prototype'].includes(x);
const plain=x=>!!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
const maskName='nebula_quality',metaName='nebula_schema',schemaId='nebula.arrays.v1';
const status=['valid','missing','excluded'];
const check=(valid,message,code='INVALID_ARRAY')=>{
  if(!valid)throw Object.assign(Error(message),{code});
};
function count(shape){
  check(Array.isArray(shape)&&shape.length<=64,'Choose up to 64 array dimensions.');
  let n=1;
  for(const v of shape){
    check(Number.isSafeInteger(v)&&v>=0&&Number.isSafeInteger(n*v),'Invalid array extent.');
    n*=v;
  }
  return n;
}
function context(format,{signal,maxBytes=64*1024*1024,variable}){
  signal?.throwIfAborted();
  check(['npy','npz','mat'].includes(format),'Choose NPY, NPZ or Level 5 MAT.');
  check(Number.isSafeInteger(maxBytes)&&maxBytes>0,'Use a positive integer array byte budget.','MEMORY');
  if(variable!==undefined)check(isName(variable)&&variable!==maskName&&variable!==metaName,
    'Choose a nonreserved array name.');
  let used=0,last=performance.now();
  function charge(n){
    used+=n;
    check(Number.isSafeInteger(used)&&used<=maxBytes,'Array conversion exceeds the working byte allowance. Select a smaller array or raise the allowance.','MEMORY');
  }
  async function tick(){
    signal?.throwIfAborted();
    if(performance.now()-last>12){
      if(globalThis.scheduler?.yield)await scheduler.yield();
      else await new Promise(resolve=>setTimeout(resolve,0));
      signal?.throwIfAborted();
      last=performance.now();
    }
  }
  // Limit output as each compressed chunk expands. A forged ZIP size cannot
  // authorize a large allocation. MATLAB compressed elements lack this size.
  async function expand(src,size){
    const zlib=size===undefined,parts=[];
    if(!zlib)charge(size);
    const out=zlib?null:new Uint8Array(size);
    let offset=0;
    const stream=new (zlib?Unzlib:Inflate)(chunk=>{
      if(zlib){
        charge(2*chunk.length+64);
        if(chunk.length)parts.push(chunk);
      }else{
        check(offset+chunk.length<=size,'NPZ member expands beyond its declared length.');
        out.set(chunk,offset);
      }
      offset+=chunk.length;
    });
    check(src.length>=2,'Empty compressed array.');
    // Reserve the zlib trailer for the final push.
    for(let i=0;i<src.length;){
      const end=src.length-i>1032?i+1024:src.length;
      try{stream.push(src.subarray(i,end),end===src.length)}
      catch(e){
        if(typeof e.code==='string')throw e;
        check(false,'Invalid compressed array data.');
      }
      i=end;
      await tick();
    }
    if(out){
      check(offset===size,'Incomplete compressed NPZ member.');
      return out;
    }
    const data=new Uint8Array(offset);
    let a=1,b=0,pos=0;
    for(const chunk of parts){
      data.set(chunk,pos);pos+=chunk.length;
      for(const v of chunk){a=(a+v)%65521;b=(b+a)%65521}
    }
    check(src.length>=6&&view(src).getUint32(src.length-4,false)===(b*65536+a),'MAT compressed data checksum failed.');
    return data;
  }
  return {count,charge,tick,expand,variable};
}

function writeNpy({shape,type,bytes},ctx){
  const descriptor=(type[1]==='1'?'|':'<')+type;
  const dims=shape.join(', ')+(shape.length===1?',':'');
  const body="{'descr': '"+descriptor+"', 'fortran_order': False, 'shape': ("+dims+"), }";
  const header=Math.ceil((body.length+11)/64)*64;
  ctx.charge(header+bytes.length);
  const out=new Uint8Array(header+bytes.length);
  out.set([147,78,85,77,80,89,1,0]);
  view(out).setUint16(8,header-10,true);
  out.fill(32,10,header-1);out.set(utf8.encode(body),10);out[header-1]=10;
  out.set(bytes,header);
  return out;
}
function readNpy(bytes,name){
  check(bytes.length>=10&&[147,78,85,77,80,89].every((n,i)=>bytes[i]===n),'Expected an NPY array.');
  const version=bytes[6],n=version===1?10:12;
  check(version>=1&&version<=3&&bytes[7]===0&&bytes.length>=n,'Unsupported NPY version.');
  const len=version===1?view(bytes).getUint16(8,true):view(bytes).getUint32(8,true);
  check(len>0&&len<=16384&&n+len<=bytes.length&&bytes[n+len-1]===10,'Invalid or oversized NPY header.');
  const header=text.decode(bytes.subarray(n,n+len));
  // Strict subset of NumPy's Python-literal grammar. Fields can occur in
  // any order. Structured, object and other executable data types are denied.
  let pos=0;
  function match(re){
    re.lastIndex=pos;
    const token=re.exec(header);
    check(token,'Unsupported NPY header or dtype. Use dense real arrays without pickle.');
    pos=re.lastIndex;
    return token;
  }
  match(/\s*\{\s*/y);
  const fields=new Map();
  for(let j=0;j<3;j++){
    if(j)match(/\s*,\s*/y);
    const key=match(/(['"])(descr|fortran_order|shape)\1\s*:\s*/y)[2];
    check(!fields.has(key),'Duplicate NPY header key.');
    if(key==='descr')fields.set(key,match(/(['"])([|<>=])(f[248]|[iu][1248]|b1)\1/y));
    else if(key==='fortran_order')fields.set(key,match(/(True|False)/y)[1]==='True');
    else{
      const dims=match(/\(\s*([0-9,\s]*)\)/y)[1].trim();
      const terms=dims?dims.replace(/,$/,'').split(',').map(x=>x.trim()):[];
      check(terms.length<=64&&terms.every(v=>/^(?:0|[1-9][0-9]*)$/.test(v)),'Invalid NPY shape.');
      fields.set(key,terms.map(Number));
    }
  }
  match(/\s*(?:,\s*)?\}\s*$/y);
  const [, ,order,type]=fields.get('descr'),shape=fields.get('shape');
  const size=count(shape)*Number(type[1]);
  check((order!=='|'||type[1]==='1')&&n+len+size===bytes.length,'NPY dimensions or byte order do not match the payload.');
  const little=order==='='?new Uint8Array(new Uint16Array([1]).buffer)[0]===1:order!=='>';
  return {name,type,shape,fortran:fields.get('fortran_order'),little,bytes:bytes.subarray(n+len)};
}

const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;
  return n;
});
function crc32(bytes){
  let crc=-1;
  for(const octet of bytes)crc=crcTable[(crc^octet)&255]^(crc>>>8);
  return (~crc)>>>0;
}
function npzName(name){
  check(isName(name)&&!/[\\/\0:]/.test(name)&&name!=='.'&&name!=='..','Use flat, unique NPZ variable names without paths.');
  return name;
}
function writeNpz(arrays,ctx){
  const files={};
  let size=22;
  for(const a of arrays){
    const key=npzName(a.name)+'.npy',len=utf8.encode(key).length;
    check(len<=65535,'NPZ variable name is too long.');
    files[key]=writeNpy(a,ctx);
    size+=files[key].length+76+2*len;
  }
  ctx.charge(size);
  return zipSync(files,{level:0,mtime:new Date(2000,0,1)});
}
async function readNpz(bytes,ctx){
  const v=view(bytes),u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
  let end=bytes.length-22;
  while(end>=0&&end>=bytes.length-65557&&!(u32(end)===0x06054b50&&end+22+u16(end+20)===bytes.length))end--;
  check(end>=0&&end>=bytes.length-65557&&!u16(end+4)&&!u16(end+6)&&u16(end+8)===u16(end+10)&&
    u32(end+12)+u32(end+16)===end,'Invalid NPZ central directory. Use a single ZIP32 archive.');
  const entries=u16(end+8),first=u32(end+16),files=new Map();
  let pos=first;
  for(let i=0;i<entries;i++){
    ctx.charge(512);
    check(pos+46<=end&&u32(pos)===0x02014b50,'Incomplete NPZ member.');
    const flags=u16(pos+8),method=u16(pos+10),crc=u32(pos+16),length=u32(pos+20),size=u32(pos+24);
    const names=u16(pos+28),local=u32(pos+42);
    check(!(flags&~0x080e)&&(method===0||method===8)&&!u16(pos+34),'Use plain or DEFLATE NPZ members without encryption.');
    check(pos+46+names<=end&&local+30<=first&&u32(local)===0x04034b50&&
      u16(local+6)===flags&&u16(local+8)===method&&u16(local+26)===names,'NPZ local header mismatch.');
    const key=text.decode(bytes.subarray(pos+46,pos+46+names));
    const begin=local+30+names+u16(local+28);
    check(key.endsWith('.npy')&&text.decode(bytes.subarray(local+30,local+30+names))===key&&begin+length<=first,
      'Unexpected NPZ filename or member length.');
    const name=npzName(key.slice(0,-4));
    check(!files.has(name),'Duplicate NPZ variable.');
    files.set(name,{name,local,begin,length,method,crc,size});
    pos+=46+names+u16(pos+30)+u16(pos+32);
  }
  check(pos===end,'Unexpected NPZ directory data.');
  let last=0;
  const result=new Map();
  for(const entry of [...files.values()].sort((a,b)=>a.local-b.local)){
    const {name,local,begin,length,method,crc,size}=entry;
    check(local>=last,'Overlapping NPZ members.');
    last=begin+length;
    const raw=bytes.subarray(begin,last);
    const data=method===0?raw:await ctx.expand(raw,size);
    check(data.length===size&&crc32(data)===crc,'NPZ member checksum or length mismatch.');
    result.set(name,readNpy(data,name));
    await ctx.tick();
  }
  return result;
}

// Row-major Studio offset to the element index stored on disk.
function indexing(shape,fortran){
  if(!fortran||shape.length<2)return i=>i;
  return i=>{
    let p=0;
    for(let k=shape.length-1;k>=0;k--){
      p=p*shape[k]+i%shape[k];i=Math.floor(i/shape[k]);
    }
    return p;
  };
}
function reader({shape,bytes,type,little,fortran}){
  const index=indexing(shape,fortran),v=view(bytes),width=Number(type[1]);
  if(type==='f2')return i=>{
    const h=v.getUint16(2*index(i),little),e=(h>>10)&31,m=h&1023;
    return (h>>15?-1:1)*(e===31?(m?NaN:Infinity):e?(1024+m)*2**(e-25):m*2**-24);
  };
  if(type==='b1')return i=>bytes[index(i)]?1:0;
  const method=({f4:'getFloat32',f8:'getFloat64',i1:'getInt8',u1:'getUint8',i2:'getInt16',u2:'getUint16',
    i4:'getInt32',u4:'getUint32',i8:'getBigInt64',u8:'getBigUint64'})[type];
  return i=>{
    const n=v[method](width*index(i),little);
    if(typeof n!=='bigint')return n;
    const value=Number(n);
    check(Number.isSafeInteger(value),'64-bit integer falls outside the exact JavaScript integer range.');
    return value;
  };
}
function schema(data){
  check(plain(data)&&data.version===1&&Array.isArray(data.columns)&&data.columns.length,'Expected a version 1 typed dataset.');
  const {shape,kind,time,epoch,axes}=data;
  count(shape);
  const rank={scalar:0,vector:1,matrix:2};
  check(['scalar','vector','matrix','array','grid','series','table','event','interval'].includes(kind)&&
    (!Object.hasOwn(rank,kind)||rank[kind]===shape.length),'Invalid dataset kind or rank.');
  const ids=new Set();
  const columns=data.columns.map(field=>{
    check(plain(field)&&isName(field.id)&&!ids.has(field.id),'Each field needs a distinct ID.');
    const {id,type='number',unit,frame}=field;
    check(['number','boolean','time'].includes(type),'Select numeric, Boolean or UTC time columns. Use a tabular format for text.');
    check((unit===undefined||typeof unit==='string')&&(frame==null||typeof frame==='string')&&
      (type!=='time'||unit===undefined||unit==='ms'),'Check column units and frames. Time uses UTC milliseconds.');
    ids.add(id);
    return {id,type,...(unit!==undefined&&{unit}),...(frame!=null&&{frame})};
  });
  check(time==null||columns.some(c=>c.id===time&&c.type==='time'),'Select a time column as the alignment clock.');
  check(epoch==null||validTime(epoch),'Invalid UTC reference epoch.');
  const result={version:1,name:typeof data.name==='string'?data.name:'Array',columns,kind,shape,
    ...(time!=null&&{time}),...(epoch!=null&&{epoch})};
  if(axes!==undefined){
    check(Array.isArray(axes)&&axes.length===shape.length,'Declare one axis per array dimension.');
    result.axes=axes.map((axis,i)=>{
      if(typeof axis==='string'&&isName(axis))return axis;
      check(plain(axis)&&isName(axis.id??axis.name),'Expected an axis identifier.');
      const out={};
      for(const k of ['id','name','type','unit','frame'])if(axis[k]!=null){
        check(typeof axis[k]==='string','Axis identifiers and units must be text.');
        out[k]=axis[k];
      }
      if(axis.values!==undefined){
        check(Array.isArray(axis.values)&&axis.values.length===shape[i]&&
          axis.values.every(v=>Number.isFinite(v)||typeof v==='string'),'Invalid coordinate values.');
        out.values=axis.values;
      }
      return out;
    });
  }
  return result;
}
function validTime(v){
  return Number.isFinite(v)?Math.abs(v)<=8.64e15:typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)&&
    Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,19)===v.slice(0,19);
}
function physical(desc,mat){
  const shape=desc.columns.length===1?desc.shape:[...desc.shape,desc.columns.length];
  count(shape);
  return mat?matShape(shape):shape;
}
function typed(name,shape,type,bytes){
  return {name,shape,type,bytes,little:true,fortran:false};
}

export async function encodeArrays(format,data,options={}){
  const ctx=context(format,options),mat=format==='mat',single=format==='npy';
  const desc=schema(data),shape=physical(desc,mat),n=count(shape);
  check(Array.isArray(data.rows)&&data.rows.length===count(desc.shape),'Row count does not match the shape.');
  check(data.quality==null||Array.isArray(data.quality)&&data.quality.length<=data.rows.length,'Invalid quality row count.');
  const variable=ctx.variable??'data',ids=new Set(desc.columns.map(c=>c.id));
  const bool=desc.columns.every(c=>c.type==='boolean')&&(!single||data.rows.every((row,i)=>
    desc.columns.every(({id},j)=>row?.[j]!=null&&(!Object.hasOwn(data.quality?.[i]??{},id)||data.quality[i][id]==='valid'))));
  const index=indexing(shape,mat),size=n*(bool?1:8);
  ctx.charge(size+(single?0:n));
  const values=new Uint8Array(size),v=view(values),masks=single?null:new Uint8Array(n);
  let cell=0;
  for(let i=0;i<data.rows.length;i++){
    const row=data.rows[i],q=data.quality?.[i]??{};
    check(Array.isArray(row)&&row.length===desc.columns.length,'Unexpected row width.');
    check(plain(q)&&Object.keys(q).every(key=>ids.has(key)),'Quality flags must use declared column IDs.');
    for(let j=0;j<desc.columns.length;j++,cell++){
      if(!(cell%4096))await ctx.tick();
      const {id,type}=desc.columns[j],value=row[j],at=index(cell);
      const flag=Object.hasOwn(q,id)?status.indexOf(q[id]):value==null?1:0;
      check(flag>=0&&(flag!==0||value!=null)&&(id!==desc.time||!flag),'Invalid status or missing alignment time.');
      if(masks)masks[at]=flag;
      if(flag){
        if(!bool)v.setFloat64(at*8,NaN,true);
        continue;
      }
      check(type==='boolean'?typeof value==='boolean':type==='time'?validTime(value):Number.isFinite(value),
        'Invalid '+type+' value for '+id+'.');
      if(bool)values[at]=Number(value);
      else v.setFloat64(at*8,typeof value==='string'?Date.parse(value):Number(value),true);
    }
  }
  const primary=typed(variable,shape,bool?'b1':'f8',values);
  if(single)return writeNpy(primary,ctx);
  const json=JSON.stringify({format:schemaId,variable,descriptor:desc});
  ctx.charge(json.length*5);
  const meta=utf8.encode(json);
  const arrays=[primary,typed(maskName,shape,'u1',masks),typed(metaName,[meta.length],'u1',meta)];
  return mat?writeMat(arrays,ctx):writeNpz(arrays,ctx);
}

function choose(entries,ctx,mat){
  check(entries.size,'The file contains no real arrays.');
  let desc,primary,masks;
  const metadata=entries.get(metaName);
  if(metadata||entries.has(maskName)){
    check(metadata?.type==='u1'&&entries.size===3&&entries.has(maskName),'Incomplete Nebula array metadata.');
    ctx.charge(24*metadata.bytes.length);
    let parsed;
    try{parsed=JSON.parse(text.decode(metadata.bytes))}catch{check(false,'Malformed Nebula array metadata.')}
    check(parsed?.format===schemaId&&isName(parsed.variable)&&![metaName,maskName].includes(parsed.variable)&&
      entries.has(parsed.variable),'Unrecognized Nebula array metadata.');
    check(ctx.variable===undefined||ctx.variable===parsed.variable,'Select the archive data variable '+parsed.variable+'.');
    desc=schema(parsed.descriptor);
    primary=entries.get(parsed.variable);
    const mask=entries.get(maskName);
    check(mask.type==='u1'&&sameShape(mask.shape,primary.shape)&&sameShape(physical(desc,mat),primary.shape),
      'The stored array, quality and metadata dimensions disagree.');
    masks=reader(mask);
  }else{
    const variable=ctx.variable??(entries.size===1?entries.keys().next().value:null);
    check(variable&&entries.has(variable),'Choose a variable from '+[...entries.keys()].slice(0,12).join(', ')+'.','ARRAY_VARIABLE');
    primary=entries.get(variable);
    check(isName(variable),'Variable name cannot be used as a Studio field.');
    const {shape,type}=primary,kind=['scalar','vector','matrix'][shape.length]??'array';
    desc={version:1,name:variable,columns:[{id:variable,type:type==='b1'?'boolean':'number',unit:type==='b1'?'':'1'}],kind,shape};
  }
  return {desc,primary,masks};
}

export async function decodeArrays(format,bytes,options={}){
  const ctx=context(format,options);
  if(bytes instanceof ArrayBuffer)bytes=new Uint8Array(bytes);
  check(bytes instanceof Uint8Array,'Expected a byte array or ArrayBuffer.');
  ctx.charge(bytes.byteLength);
  const name=ctx.variable??'data';
  const arrays=format==='npy'?new Map([[name,readNpy(bytes,name)]]):
    format==='npz'?await readNpz(bytes,ctx):await readMat(bytes,ctx);
  const {desc,primary,masks}=choose(arrays,ctx,format==='mat');
  const {columns}=desc,read=reader(primary),n=count(desc.shape);
  ctx.charge(n*(160+64*columns.length));
  const rows=new Array(n),quality=new Array(n);
  let cell=0;
  for(let i=0;i<n;i++){
    const row=[],flags={};
    for(const {id,type} of columns){
      if(!(cell%4096))await ctx.tick();
      const value=read(cell),flag=masks?masks(cell):Number.isNaN(value)?1:0;
      check(flag<=2&&(id!==desc.time||!flag),'Invalid array quality mask or missing alignment clock.');
      if(flag){flags[id]=status[flag];row.push(null)}
      else{
        check(Number.isFinite(value)&&(type!=='boolean'||value===0||value===1)&&(type!=='time'||validTime(value)),
          'Expected a finite '+type+' sample. Check quality masks and units.');
        row.push(type==='boolean'?Boolean(value):value);
      }
      cell++;
    }
    rows[i]=row;quality[i]=flags;
  }
  return {...desc,rows,quality};
}
