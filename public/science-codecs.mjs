// Isolated import / export codecs. A decoded artifact is inert data only.
// Notebook text is never evaluated and cannot create a science definition.
import {freezeDataset,scriptDataset} from './science-data.mjs';
import {localSha256} from './local-sha256.mjs';
const text=new TextEncoder(),reader=new TextDecoder('utf-8',{fatal:true});
function check(valid,message,code='FORMAT'){
  if(!valid)throw Object.assign(Error(message),{code});
}
function arcFields(kind,frame){
  const rotation=kind==='aem';
  return [{id:'time',type:'time',unit:'ms'},...(rotation?['qx','qy','qz','qw']:['x','y','z','vx','vy','vz'])
    .map((id,i)=>({id,type:'number',unit:rotation?'1':i<3?'km':'km/s',frame}))];
}
async function writeArc(format,data,{objectId}){
  const {writeOrbitFile}=await import('./orbit-exchange.mjs');
  const frame=data.columns.find(c=>c.id===(format==='aem'?'qx':'x'))?.frame;
  check(frame&&objectId,'Choose an object ID and declare a common reference frame.');
  const indices=arcFields(format,frame).map(({id,unit})=>{
    const i=data.columns.findIndex(c=>c.id===(id==='time'?data.time??id:id)),c=data.columns[i];
    check(c&&c.unit===unit&&(id==='time'?c.type==='time':c.frame===frame&&c.type==='number'),
      'Expected '+id+' in '+unit+' with a compatible frame.');
    return i;
  });
  const rows=data.rows.map(row=>indices.map(i=>row[i]));
  return text.encode(writeOrbitFile([{type:format.toUpperCase(),frame,name:data.name,rows,objectId}]));
}
async function readArc(format,bytes,{arc}){
  const {selectedArc}=await import('./orbit-exchange.mjs');
  const a=selectedArc(reader.decode(bytes),arc);
  check(a.type===format.toUpperCase(),'Select the matching CCSDS format.');
  return {version:1,kind:'series',time:'time',name:a.name??a.objectId??'Arc',
    columns:arcFields(format,a.frame??a.basis),rows:a.rows};
}
const mime='application/vnd.nebula.table+json';
function notebook(data,program){
  const cells=[
    {id:'header',cell_type:'markdown',metadata:{},source:['# Nebula Space Systems\n','Typed results. Review all code before running.']},
    {id:'data',cell_type:'code',metadata:{},execution_count:null,
      source:['import json\n','data = json.loads('+JSON.stringify(JSON.stringify(data))+')\n','rows = data["rows"]\n','len(rows)'],
      outputs:[{output_type:'display_data',metadata:{},data:{[mime]:data,'text/plain':[data.rows.length+' rows']}}]}
  ];
  if(program)cells.push({id:'source',cell_type:'code',metadata:{},execution_count:null,
    source:['# Source for inspection. Requires original Studio inputs and helper functions.\n',program],outputs:[]});
  return text.encode(JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{kernelspec:{display_name:'Python 3',language:'python',name:'python3'}},cells}));
}
function readNotebook(bytes){
  const note=JSON.parse(reader.decode(bytes));
  check(note?.nbformat===4&&Array.isArray(note.cells),'Expected a version 4 Jupyter notebook.');
  for(const cell of note.cells)for(const out of cell?.outputs??[]){
    const d=out?.data?.[mime]??out?.data?.['application/json'];
    if(Array.isArray(d?.columns)&&Array.isArray(d.rows))return d;
  }
  throw Error('Save a typed table in a JSON display output. Notebook code is never run on import.');
}

async function codec(format,data,bytes,options){
  if(['arrow','parquet'].includes(format)){
    const c=await import('./science-columnar.mjs');
    return bytes?c.decodeColumns(format,bytes,options):c.encodeColumns(format,data,options);
  }
  if(['npy','npz','mat'].includes(format)){
    const c=await import('./science-arrays.mjs');
    return bytes?c.decodeArrays(format,bytes,options):c.encodeArrays(format,data,options);
  }
  if(['hdf5','netcdf'].includes(format)){
    const c=await import('./science-earth-files.mjs');
    return bytes?c.decodeEarthFile(format,bytes,options):c.encodeEarthFile(format,data,options);
  }
  if(['oem','aem'].includes(format))return bytes?readArc(format,bytes,options):writeArc(format,data,options);
  if(format==='ipynb')return bytes?readNotebook(bytes):notebook(data,options.program);
  throw Error('Unsupported scientific format.');
}

export async function exchangeTask(input,progress=()=>{}){
  const {blob,file,format,options}=input,{maxBytes,signal}=options;
  signal?.throwIfAborted();
  progress(.1);
  if(blob){
    check(blob.size>0&&blob.size*(format==='ipynb'?8:2)<=maxBytes,'Import exceeds the active byte allowance or is empty.','MEMORY');
    const bytes=new Uint8Array(await blob.arrayBuffer());
    progress(.25);
    const d=await codec(format,null,bytes,options);
    check(Array.isArray(d.rows)&&Array.isArray(d.columns)&&d.rows.length*(112+40*d.columns.length)<=maxBytes,
      'Expanded table exceeds the current working allowance.','MEMORY');
    progress(.75);
    const {name,kind,time,epoch,columns,shape,axes,rows,quality}=d;
    // No notebook paths, source, execution flags or arbitrary metadata.
    return {file:await freezeDataset({version:1,name:options.name??name??format,columns,time,epoch,rows,quality,shape,kind,axes,
      metadata:{sourceType:'science-import',format,sha256:localSha256(bytes)}},{signal,maxBytes})};
  }
  const data={version:1,name:options.name??file.table.name??'Observation',
    ...await scriptDataset(file,{columns:options.columns,signal,maxBytes,maxAxisBytes:maxBytes,includeAxes:options.includeAxes})};
  progress(.4);
  if(format==='data')return {data};
  const bytes=await codec(format,data,null,options);
  check(bytes instanceof Uint8Array&&bytes.byteLength<=maxBytes,'Encoded result exceeds the current allowance.','MEMORY');
  progress(.92);
  return {blob:new Blob([bytes]),sha256:localSha256(bytes)};
}
