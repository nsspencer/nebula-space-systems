// MATLAB Level 5 dense real matrices. The caller owns type conversion,
// expansion limits and the shared NPZ / MAT scientific metadata contract.
const codes={i1:[1,8],u1:[2,9],i2:[3,10],u2:[4,11],i4:[5,12],u4:[6,13],
  f4:[7,7],f8:[9,6],i8:[12,14],u8:[13,15]};
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const pad=n=>Math.ceil(n/8)*8;
const text=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
function check(ok,message){
  if(!ok)throw Object.assign(Error(message),{code:'INVALID_MAT'});
}
export const matShape=shape=>shape.length>=2?shape:shape.length?[shape[0],1]:[1,1];

export function writeMat(arrays,ctx){
  const parts=arrays.map(({name,shape,type,bytes})=>{
    check(/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(name),'Use a MATLAB identifier starting with a letter (up to 63 characters).');
    const dims=matShape(shape);
    check(dims.every(n=>n<=2147483647),'MAT dimensions exceed the signed 32-bit range.');
    const size=16+8+pad(4*dims.length)+8+pad(name.length)+8+pad(bytes.length);
    check(size<=4294967295,'Matrix is too large for MAT Level 5.');
    return {size,dims,name,type,bytes};
  });
  const length=parts.reduce((n,p)=>n+p.size+8,128);
  ctx.charge(length);
  const out=new Uint8Array(length),v=view(out);
  out.fill(32,0,116);
  out.set(text.encode('MATLAB 5.0 MAT-file, Platform: Nebula Studio, dense scientific arrays'));
  v.setUint16(124,256,true);out[126]=73;out[127]=77;
  let offset=128;
  const u32=n=>{v.setUint32(offset,n,true);offset+=4};
  for(const {size,dims,name,type,bytes} of parts){
    const [storage,klass]=codes[type==='b1'?'u1':type];
    u32(14);u32(size);
    u32(6);u32(8);u32(klass|(type==='b1'?512:0));u32(0);
    u32(5);u32(4*dims.length);
    for(const n of dims)u32(n);
    if(dims.length%2)u32(0);
    u32(1);u32(name.length);out.set(text.encode(name),offset);offset+=pad(name.length);
    u32(storage);u32(bytes.length);out.set(bytes,offset);offset+=pad(bytes.length);
  }
  return out;
}

function record(bytes,offset,le){
  const v=view(bytes);
  check(offset+8<=bytes.length,'Truncated MAT tag.');
  const tag=v.getUint32(offset,le),small=tag>>>16;
  check(small<=4,'Invalid small MAT element.');
  const type=tag&65535,size=small||v.getUint32(offset+4,le),at=offset+(small?4:8);
  // SciPy writes consecutive compressed blocks with no eight-byte padding.
  const next=small?offset+8:at+(type===15?size:pad(size));
  check(next<=bytes.length,'Truncated MAT data element.');
  return {type,data:bytes.subarray(at,at+size),next};
}
function matrix(data,le,ctx){
  let position=0;
  function field(){
    const item=record(data,position,le);
    position=item.next;
    return item;
  }
  const flags=field(),dims=field(),label=field();
  check(flags.type===6&&flags.data.length===8,'Invalid MAT array flags.');
  const mode=view(flags.data).getUint32(0,le),klass=mode&255,logical=!!(mode&512);
  check(!(mode&2048)&&klass>=6&&klass<=15,'Use real dense numeric MATLAB arrays. Complex, sparse, structs, cells and objects are unsupported.');
  check(dims.type===5&&dims.data.length>=8&&dims.data.length<=256&&dims.data.length%4===0,'Invalid MAT dimensions.');
  const dv=view(dims.data),shape=[];
  for(let i=0;i<dims.data.length;i+=4)shape.push(dv.getInt32(i,le));
  const count=ctx.count(shape);
  check(label.type===1&&label.data.length>0&&label.data.length<=252,'Missing or invalid MAT variable name.');
  const name=decoder.decode(label.data),values=field();
  const type=Object.keys(codes).find(t=>codes[t][0]===values.type);
  check(type&&(!logical||type==='u1')&&values.data.length===count*Number(type[1])&&position===data.length,
    'Unrecognized MATLAB number encoding or incomplete matrix.');
  return {name,shape,type:logical?'b1':type,bytes:values.data,little:le,fortran:true};
}

export async function readMat(bytes,ctx){
  check(bytes.length>=128,'Choose a MATLAB Level 5 MAT-file.');
  const little=bytes[126]===73&&bytes[127]===77;
  check((little||bytes[126]===77&&bytes[127]===73)&&view(bytes).getUint16(124,little)===256,
    'Choose a MATLAB Level 5 MAT-file (MATLAB 5 through 7.2). Use HDF5 for v7.3.');
  const result=new Map();
  for(let offset=128;offset<bytes.length;){
    ctx.charge(256);
    await ctx.tick();
    let item=record(bytes,offset,little);
    offset=item.next;
    if(item.type===15){
      const expanded=await ctx.expand(item.data);
      item=record(expanded,0,little);
      check(item.next===expanded.length,'Expected one matrix in each compressed element.');
    }
    check(item.type===14,'Expected a MATLAB matrix.');
    const entry=matrix(item.data,little,ctx);
    check(!result.has(entry.name),'Duplicate MATLAB variable.');
    result.set(entry.name,entry);
  }
  return result;
}
