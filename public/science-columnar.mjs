// Flat, typed columns for interoperable IPC files. External readers see
// ordinary nulls. Companion quality fields distinguish exclusion from absence.
import {ArrowType,tableFromArrays,tableToIPC,tableFromIPC,float64,bool,utf8,
  parquetReadObjects,parquetMetadata,parquetWriteBuffer} from './science-vendor.mjs';
const key='nebula.schema.v1';
const valid=id=>typeof id==='string'&&id.length>0&&!['__proto__','constructor','prototype'].includes(id);
function check(ok,message,code='FORMAT'){
  if(!ok)throw Object.assign(Error(message),{code});
}
const type=t=>t==='text'?'STRING':t==='boolean'?'BOOLEAN':'DOUBLE';
const arrow=t=>t==='STRING'?utf8():t==='BOOLEAN'?bool():float64();
function budget(n,names,max){
  check(Number.isSafeInteger(n)&&n>=0&&n*(128+64*names.length)+names.length*1024<=max,
    'The expanded table exceeds the working allowance.','MEMORY');
  check(names.length&&new Set(names).size===names.length&&names.every(valid),'Expected unique flat column names.');
}

export function encodeColumns(format,data,{maxBytes=32*1048576,signal}={}){
  const {rows,columns,quality=[],...header}=data;
  const names=columns.map(c=>c.id);
  budget(rows.length,names,maxBytes);
  const arrays=[],flags={};
  for(const [j,c] of columns.entries()){
    signal?.throwIfAborted();
    const data=[],mask=[];
    let invalid=false;
    for(let i=0;i<rows.length;i++){
      const q=quality[i]?.[c.id];
      const status=q==='excluded'?2:q==='missing'||rows[i][j]==null?1:0;
      data.push(status?null:rows[i][j]);mask.push(status);invalid||=!!status;
    }
    arrays.push({name:c.id,type:type(c.type),data});
    if(invalid){
      let name='_nebula_mask_'+j;
      while(names.includes(name))name+='_';
      flags[c.id]=name;
      arrays.push({name,type:'INT32',data:mask});
    }
  }
  const value=JSON.stringify({...header,columns,flags});
  if(format==='arrow'){
    const types=Object.fromEntries(arrays.map(c=>[c.name,arrow(c.type)]));
    const table=tableFromArrays(arrays.map(c=>[c.name,c.data]),{types});
    table.schema.metadata=new Map([[key,value]]);
    return tableToIPC(table,{format:'file'});
  }
  check(rows.length>0,'Select a nonempty dataset for Parquet.');
  return new Uint8Array(parquetWriteBuffer({columnData:arrays,kvMetadata:[{key,value}]}));
}

function ordinary(value){
  if(value==null)return null;
  if(value instanceof Date)return value.getTime();
  if(typeof value==='bigint'){
    check(Number.isSafeInteger(Number(value)),'Convert large integer columns to text before loading.');
    return Number(value);
  }
  if(typeof value==='number')return Number.isFinite(value)?value:null;
  check(typeof value==='string'||typeof value==='boolean','Use flat numeric, Boolean, timestamp or UTF-8 data.');
  return value;
}
export async function decodeColumns(format,bytes,{maxBytes=32*1048576,signal}={}){
  let raw,n,names,header;
  const declared=new Map();
  check(bytes.length<=maxBytes,'File exceeds the working budget.','MEMORY');
  if(format==='arrow'){
    const t=tableFromIPC(bytes);
    names=t.schema.fields.map(f=>f.name);
    n=t.numRows;budget(n,names,maxBytes);
    // Flechette returns fractional epoch milliseconds by default. Preserve
    // the field type without rounding to an integer through a Date object.
    for(const {name,type} of t.schema.fields){
      if([ArrowType.Timestamp,ArrowType.Date].includes(type.typeId))declared.set(name,'time');
      if([ArrowType.Utf8,ArrowType.LargeUtf8].includes(type.typeId))declared.set(name,'text');
      if(type.typeId===ArrowType.Bool)declared.set(name,'boolean');
    }
    header=t.schema.metadata?.get(key);
    const cols=names.map(k=>t.getChild(k));
    raw=i=>Object.fromEntries(cols.map((c,j)=>[names[j],c.at(i)]));
  }else{
    const file=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
    const metadata=parquetMetadata(file);
    const fields=metadata.schema.slice(1);
    check(fields.every(c=>c.type&&!c.num_children&&c.repetition_type!=='REPEATED'),'Project nested Parquet columns to a flat table first.');
    n=Number(metadata.num_rows);names=fields.map(c=>c.name);
    budget(n,names,maxBytes);
    let size=0,count=0;
    for(const group of metadata.row_groups){
      count+=Number(group.num_rows);
      for(const c of group.columns){
        const m=c.meta_data;
        check(!c.file_path&&m&&m.total_uncompressed_size>=0&&Number(m.num_values)===Number(group.num_rows),
          'Use local, self-contained flat Parquet column chunks.');
        size+=Number(m.total_uncompressed_size);
      }
    }
    check(n===count&&size<=maxBytes,'Parquet pages exceed the working allowance.','MEMORY');
    header=metadata.key_value_metadata?.find(k=>k.key===key)?.value;
    const records=await parquetReadObjects({file,metadata});
    check(records.length===n,'Incorrect record count.');
    raw=i=>records[i];
  }
  const spec=header?JSON.parse(header):{},flags=spec.flags??{};
  const columns=spec.columns??names.map(id=>({id}));
  check(Array.isArray(columns)&&columns.length&&columns.every(c=>names.includes(c.id))&&
    Object.values(flags).every(k=>names.includes(k)),'Invalid column manifest.');
  const rows=[],quality=[],types=[];
  for(let i=0;i<n;i++){
    if(!(i%512))signal?.throwIfAborted();
    const record=raw(i),q={};
    rows.push(columns.map(({id},j)=>{
      const mask=Object.hasOwn(flags,id)?record[flags[id]]:null;
      check(mask==null||[0,1,2].includes(mask),'Invalid quality flag for '+id+'.');
      const value=ordinary(record[id]);
      if(mask||value==null){q[id]=mask===2?'excluded':'missing';return null}
      types[j]??=record[id] instanceof Date?'time':typeof value==='string'?'text':typeof value;
      return value;
    }));
    quality.push(q);
  }
  const {name,kind,shape,axes,time,epoch}=spec;
  return {version:1,name:name??format,kind:kind??'table',shape:shape??[n],axes,time,epoch,rows,quality,
    columns:columns.map((c,i)=>{
      const type=c.type??declared.get(c.id)??types[i]??'number';
      return {...c,type,unit:c.unit??(type==='time'?'ms':type==='number'?'1':'')};
    })};
}
