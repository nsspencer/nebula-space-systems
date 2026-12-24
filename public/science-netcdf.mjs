// NetCDF classic. All offsets and numeric values use network (big-endian) byte order.
// See Unidata's CDF-1/CDF-2 format spec. No HDF5, URLs or server requests here.
const utf8=new TextEncoder(),text=new TextDecoder('utf-8',{fatal:true});
const widths=[0,1,1,2,4,4,8],getters=['','getInt8','getUint8','getInt16','getInt32','getFloat32','getFloat64'];
const pad=n=>Math.ceil(n/4)*4;
function check(ok,reason){if(!ok)throw Object.assign(new Error('NetCDF: '+reason),{code:'INVALID_FILE'})}

export function encodeClassic({schema,dimensions,variables},ctx){
  // Do a sizing pass before allocating the file. Payloads remain typed until write.
  const dimIds=new Map(dimensions.map(({name},i)=>[name,i]));
  const offsets=[],sizes=variables.map(v=>pad(v.data.byteLength));
  function header(view){
    let p=0;
    function uint(n){if(view)view.setUint32(p,n);p+=4}
    function name(s){
      const raw=utf8.encode(s);
      uint(raw.length);
      if(view)new Uint8Array(view.buffer,p,raw.length).set(raw);
      p+=pad(raw.length);
    }
    function list(tag,a,write){uint(a.length?tag:0);uint(a.length);a.forEach(write)}
    function attrs(dict){
      list(12,Object.entries(dict),([key,value])=>{name(key);uint(2);name(value)});
    }
    uint(0x43444601);uint(0);
    list(10,dimensions,d=>{name(d.name);uint(d.size)});
    attrs({nebula_schema:schema});
    list(11,variables,(v,i)=>{
      name(v.name);uint(v.dims.length);
      for(const dim of v.dims)uint(dimIds.get(dim));
      attrs(v.attrs);uint(v.data.BYTES_PER_ELEMENT===1?1:6);uint(sizes[i]);uint(offsets[i]);
    });
    return p;
  }
  let size=header();
  for(const n of sizes){offsets.push(size);size+=n}
  check(size<=0x7fffffff,'output exceeds portable CDF-1 size. Select fewer rows.');
  ctx.charge(size);
  const bytes=new Uint8Array(size),view=new DataView(bytes.buffer);
  header(view);
  variables.forEach(({data},i)=>{
    ctx.abort();
    if(data.BYTES_PER_ELEMENT===1)bytes.set(data,offsets[i]);
    else for(let j=0,p=offsets[i];j<data.length;j++,p+=8)view.setFloat64(p,data[j]);
  });
  return bytes;
}

export function decodeClassic(bytes,ctx){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let p=0;
  function take(n){
    check(Number.isSafeInteger(n)&&n>=0&&n<=bytes.length-p,'truncated file.');
    p+=n;return p-n;
  }
  function uint(){return view.getUint32(take(4))}
  const magic=uint();
  check(magic===0x43444601||magic===0x43444602,'expected CDF-1 or CDF-2 classic data.');
  check(!uint(),'record variables are unsupported. Export fixed dimensions.');
  function word(){
    const n=uint(),i=take(pad(n));
    ctx.charge(n*2);
    const s=text.decode(bytes.subarray(i,i+n));
    check(s&&!s.includes('\0')&&!s.includes('/'),'invalid name.');
    return s;
  }
  function list(tag,read){
    const type=uint(),count=uint();
    check(type===tag||!type&&!count,'invalid header tag.');
    ctx.charge(192*count);
    const names=new Set(),items=[];
    for(let j=0;j<count;j++){
      const name=word();
      check(!names.has(name),'duplicate '+name+'.');
      names.add(name);items.push(read(name));
    }
    return items;
  }
  function attrs(){
    return Object.fromEntries(list(12,name=>{
      const type=uint(),n=uint();
      check(widths[type],'unsupported attribute type.');
      const i=take(pad(widths[type]*n));
      let value;
      if(type===2){
        ctx.charge(n*2);value=text.decode(bytes.subarray(i,i+n)).replace(/\0+$/,'');
      }else if(n===1)value=view[getters[type]](i);
      else if(['_FillValue','missing_value','scale_factor','add_offset','units'].includes(name)){
        check(false,'expected a scalar attribute for '+name+'.');
      }
      return [name,value];
    }));
  }
  const dimensions=list(10,name=>{
    const size=uint();
    check(size>0&&size<=0x7fffffff,'expected a fixed positive dimension.');
    return {name,size};
  });
  const schema=attrs().nebula_schema;
  const all=list(11,name=>{
    const rank=uint(),dims=[],shape=[];
    ctx.charge(32*rank);
    let count=1;
    for(let j=0;j<rank;j++){
      const d=dimensions[uint()];
      check(d,'unknown dimension.');
      dims.push(d.name);shape.push(d.size);count*=d.size;
    }
    const attributes=attrs(),type=uint(),size=uint();
    const start=magic===0x43444601?uint():Number(view.getBigUint64(take(8)));
    const step=widths[type],length=count*step;
    check(step&&Number.isSafeInteger(length)&&size===pad(length)&&start%4===0&&
      start+length<=bytes.length,'invalid size or offset for '+name+'.');
    // Lazy values avoid copying unrelated variables or allocating a whole array.
    return {name,dims,shape,attrs:attributes,start,size,coordinate:rank===1&&dims[0]===name,
      numeric:type!==2,read:()=>i=>view[getters[type]](start+i*step)};
  });
  let end=p;
  for(const variable of all.slice().sort((a,b)=>a.start-b.start)){
    check(variable.start>=end,'overlapping variables or header.');
    end=variable.start+variable.size;
  }
  return {schema,variables:new Map(all.map(v=>[v.name,v]))};
}
