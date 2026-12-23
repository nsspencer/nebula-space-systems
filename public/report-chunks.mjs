// Pure typed report pages shared by native jobs and persisted datasets.
export function chunkFor(rows,offset,quality){
  const encoded=quality?.length?{rows,quality}:rows;
  return {blob:new Blob([JSON.stringify(encoded)],{type:'application/json'}),offset,count:rows.length};
}

export async function decode(chunk){
  const value=JSON.parse(await chunk.blob.text());
  return Array.isArray(value)?{rows:value}:value;
}
export async function* readChunks(source){
  if(source.cases){
    for(let start=0;start<source.cases.length;start+=512)
      yield {rows:source.cases.slice(start,start+512).map(r=>({...r,...r.parameters}))};
    return;
  }
  for(const chunk of source.chunks)yield await decode(chunk);
}

// All visual backends share the same typed reads. A quality mask can exclude
// even a finite value. Imported pages may use either field IDs or positions.
function valueAt(row,id,index){
  if(row==null)return;
  if(Array.isArray(row)||ArrayBuffer.isView(row))return row[index];
  if(Object.hasOwn(row,id))return row[id];
}
export function cellQuality(row,flags,field){
  const flag=valueAt(flags,field.id,field.index);
  const cell=field.qualityColumn?valueAt(row,field.qualityColumn,field.qualityIndex):undefined;
  const q=flag??cell;
  if(flag!=null&&cell!=null&&flag!==cell||q!=null&&!['valid','excluded','missing'].includes(q))
    throw Object.assign(Error('Invalid or conflicting quality flags for '+field.id+'.'),{code:'INVALID_DATASET'});
  return q;
}
export function visualValue(row,flags,field){
  const q=cellQuality(row,flags,field);
  if(q==='excluded'||q==='missing')return null;
  const value=valueAt(row,field.id,field.index);
  if(field.type!=='time')return value;
  const t=typeof value==='string'?Date.parse(value):value;
  return Number.isFinite(t)&&Math.abs(t)<=8.64e15?t:null;
}
