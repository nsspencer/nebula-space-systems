// Planning must never launch an interpreter, request credentials or decode
// data pages. Use the same packet envelope for preview, consent and dispatch.
import {freezeDataset,scriptAxes} from './science-data.mjs';
import {ensure,valuesFor} from './science-model.mjs';
import {estimatePython} from './science-python.mjs';
import {environmentFor} from './science-environment.mjs';
import {pythonSource} from './science-modules.mjs';

const MiB=1048576,utf8=new TextEncoder();
const bytes=value=>utf8.encode(JSON.stringify(value)).length;
const valid=n=>Number.isSafeInteger(n)&&n>=0;
function size(n){
  ensure(valid(n),'The projected working set exceeds addressable memory.','MEMORY');
  return n;
}

export function pythonInputEstimate(port,file,options={}){
  const {axes,bytes:axisBytes}=scriptAxes(file,{...options,includeAxes:port.includeAxes===true});
  const columns=file.table.columns.map(({id,type,unit,frame})=>({id,type,unit,frame}));
  let largestPageBytes=0,largestPageRows=0;
  for(const page of file.pages){
    largestPageBytes=Math.max(page.bytes,largestPageBytes);
    largestPageRows=Math.max(page.count,largestPageRows);
  }
  return {id:port.id,rows:file.total,bytes:file.bytes,digest:file.contentSha256,snapshot:file.sha256,
    axisBytes,...(axes&&{axes:axes.map(a=>a.id),coordinates:axes.reduce((sum,a)=>sum+(a.values?.length??0),0)}),
    columns,largestPageBytes,largestPageRows,pageCount:file.pages.length,
    schemaBytes:bytes({id:port.id,columns,shape:file.shape,kind:file.kind,time:file.table.time,epoch:file.table.epoch})};
}

function vectorShape(d){
  if(d.vectorBatch==null)return;
  ensure(d.engine==='python'&&d.mode==='batch'&&Number.isSafeInteger(d.vectorBatch)&&d.vectorBatch>=2,
    'Choose batch Python and an integer vector width of at least two.');
  for(const o of d.outputs){
    const shape=o.shape??(o.kind==='scalar'?[]:[1]);
    const rank={scalar:0,vector:1,matrix:2}[o.kind];
    ensure((rank==null||shape.length===rank)&&shape.every(n=>n===1)&&
      (!o.axes||Array.isArray(o.axes)&&o.axes.length===shape.length&&o.axes.every(a=>a.values==null||a.values.length===1)),
      'Vector groups require exactly one declared row per case for '+o.id+'.');
  }
}

function parameterBytes(d,parameters,sweep,width){
  let size=128+width*32; // absolute case indices and uint32 seeds
  for(const p of d.parameters){
    let field=26; // longest finite float in JSON, including delimiter
    if(p.type==='string'){
      field=bytes(parameters[p.id])+1;
      for(const s of sweep?.variables?.find(v=>v.id===p.id)?.values??[])field=Math.max(field,bytes(s)+1);
    }
    size+=bytes(p.id)+4+field*width;
  }
  return size;
}

export function pythonMemoryPlan({definition:d,inputs=[],parameters=valuesFor(d),limits={},sweep,signal,
    cases=sweep?.count??1,count,caseSize}){
  vectorShape(d);
  if(d.library!==undefined)environmentFor(d);
  const source=pythonSource(d);
  const sourceBytes=bytes(source),moduleBytes=source===d.source?0:sourceBytes-bytes(d.source);
  const stream=d.mode==='stream',width=Math.min(cases,d.vectorBatch??1);
  const selected=inputs.map(x=>x.file?pythonInputEstimate(d.inputs.find(p=>p.id===x.id),x.file,
    {signal,maxAxisBytes:limits.bufferBytes}):x);
  ensure(!stream||d.inputs.length===1&&selected.length<=1,'Stream Python requires exactly one input.');
  caseSize??=stream?selected[0]?.pageCount??1:1;
  const groups=Math.ceil(cases/width);
  count??=groups*caseSize;
  ensure(valid(cases)&&cases>0&&valid(caseSize)&&caseSize>0&&valid(count)&&count===groups*caseSize&&
    (stream||caseSize===1),'Empty, incomplete or invalid Python batch plan.');
  const {outputBytes=8*MiB,bufferBytes=Infinity}=limits;
  let inputBytes=0,axisBytes=0,expandedBytes=0,retainedBytes=0;
  const vectorBytes=parameterBytes(d,parameters,sweep,width);
  // Allow JSON punctuation, package names and the source. Include quality
  // keys for every field, even when all values are valid or absent.
  let capacityBytes=1024+sourceBytes+bytes(d.packages)+vectorBytes;
  for(const input of selected){
    const n=size(stream?input.largestPageRows??input.rows:input.rows);
    const b=size(stream?input.largestPageBytes??input.bytes:input.bytes),cols=input.columns;
    const axis=size(input.axisBytes??0),schema=input.schemaBytes??bytes(cols)+bytes(input.id)+128;
    const quality=cols.reduce((v,c)=>v+bytes(c.id)+13,0);
    const cells=cols.reduce((v,c)=>v+(['number','time','scalar'].includes(c.type??'number')?26:6),0);
    const text=cols.some(c=>c.type==='text')?b*6:0; // escaped U+0000
    capacityBytes+=128+schema+axis+n*(quality+cells+8)+text;
    expandedBytes+=n*(176+56*cols.length)+b*2+axis*2+(input.coordinates??0)*24+schema*2;
    axisBytes+=axis;
    inputBytes+=b+axis;
    retainedBytes+=4*Math.ceil(size(input.bytes)/3)+(input.pageCount??1)*256;
  }
  let minimumOutputBytes=0,knownRowsBytes=0;
  for(const o of d.outputs){
    const rows=d.vectorBatch||o.kind==='scalar'?1:o.shape?.reduce((n,x)=>size(n*x),1)??0;
    minimumOutputBytes+=rows*o.columns.length;
    knownRowsBytes+=rows*width*(96+32*o.columns.length);
    if(o.axes)knownRowsBytes+=bytes(o.axes)*2;
  }
  const summaryBytes=size(sweep?.estimatedBytes??0);
  // The broker accounts for JSON and Wasm separately. Book ordinary JS
  // arrays, quality dictionaries, page writers, encoded snapshots and
  // summary retention here, once per active group rather than per case.
  const rowBytes=Math.max(outputBytes*6,knownRowsBytes,Math.min(MiB,bufferBytes));
  const writerBytes=(stream?d.outputs.length:1)*Math.min(MiB,bufferBytes);
  const hostBytes=size(expandedBytes+retainedBytes+summaryBytes+writerBytes+rowBytes+3*moduleBytes+
    4*Math.ceil(outputBytes/3)+vectorBytes*3+width*128);
  const estimate=estimatePython({...limits,parameters,source,seed:d.seed,packages:d.packages,
    count,cases:groups,capacityBytes:size(capacityBytes),hostBytes});
  const peakBytes=size(estimate.memoryMiB*MiB);
  const limitBytes=Math.min(estimate.availableMiB,limits.memoryMiB??estimate.availableMiB)*MiB;
  const issues=[];
  if(inputBytes>bufferBytes)issues.push('Selected inputs exceed the batch allowance. Use streaming or project fewer columns.');
  if(minimumOutputBytes>bufferBytes||size(minimumOutputBytes*cases)>outputBytes)
    issues.push('The declared outputs cannot fit in the aggregate output allowance.');
  if(summaryBytes>bufferBytes)issues.push('The study summary exceeds the working allowance.');
  if(estimate.nativeMiB>4096)issues.push('The active batch exceeds the 4 GiB Python WebAssembly address space.');
  if(peakBytes>limitBytes)issues.push('Python needs an estimated '+estimate.memoryMiB+' MiB. Available budget '+
    Math.floor(limitBytes/MiB)+' MiB. Reduce the batch or increase the approved allowance.');
  return {...estimate,peakBytes,limitBytes,axisBytes,inputBytes,retainedBytes,expandedBytes,...(moduleBytes&&{moduleBytes}),
    writerBytes,summaryBytes,rowBytes,minimumOutputBytes,count,caseSize,cases,groups,width,
    admissible:!issues.length,issues,warnings:issues};
}

// Two independent walks are used by the broker. It compares the approved
// group against the actual packet immediately before transfer.
export function* pythonCases(d,parameters,study){
  vectorShape(d);
  const step=d.vectorBatch??1,offset=study?.offset??0,count=study?.count??1;
  ensure(valid(offset)&&valid(count)&&count>0&&offset%step===0&&
    (!study||study.summary.count===offset+count),'Study resume must start at a complete group boundary.','STALE');
  const items=study?.cases??[{parameters}];
  let seen=0,group;
  for(const item of items){
    const index=offset+seen;
    ensure(seen++<count&&(!study||item.id==='case'+(index+1)),'The approved case order changed.','STALE');
    const values=valuesFor(d,item.parameters);
    if(!d.vectorBatch){yield {id:item.id,parameters:values};continue}
    if(!group){
      const lists=Object.fromEntries(d.parameters.map(p=>[p.id,[]]));
      group={ids:[],parameters:{...lists,__caseIndices:[],__caseSeeds:[]}};
    }
    group.ids.push(item.id);
    group.parameters.__caseIndices.push(index);
    group.parameters.__caseSeeds.push(d.seed);
    for(const p of d.parameters)group.parameters[p.id].push(values[p.id]);
    if(group.ids.length===step){yield group;group=null}
  }
  ensure(seen===count||study?.finished?.()===true,'The approved number of cases changed.','STALE');
  if(group)yield group;
}

export function vectorPage(port,raw,n){
  if(Array.isArray(raw))ensure(raw.length===n&&port.columns.length===1,
    'Expected a single-column array with '+n+' values for '+port.id+'.');
  const page=Array.isArray(raw)?{rows:raw.map(v=>[v])}:raw;
  ensure(page&&typeof page==='object'&&Object.keys(page).every(k=>['rows','quality'].includes(k))&&
    Array.isArray(page.rows)&&page.rows.length===n&&
    page.rows.every(r=>Array.isArray(r)&&r.length===port.columns.length&&r.every(v=>v===null||typeof v!=='object'))&&
    (page.quality===undefined||Array.isArray(page.quality)&&page.quality.length===n),
    'Return exactly one scalar row for each of the '+n+' cases of '+port.id+'. Use {rows: [...]} for multiple columns.');
  return page;
}

// Reject excess JS row expansion before flattening nested arrays or building
// one object per case. Measure the live packet, never accumulated stream rows.
export function checkRowExpansion(d,outputs,allowance){
  function debit(n){
    allowance-=n;
    ensure(allowance>=0,'Expanded Python rows exceed the working estimate. Declare output shape, stream the result or raise the approved output limit.','PYTHON_MEMORY');
  }
  function arrayRows(value){
    if(!Array.isArray(value)){debit(128);return}
    for(const v of value)arrayRows(v);
  }
  for(const port of d.outputs){
    const raw=outputs[port.id];
    if(Array.isArray(raw?.rows))debit(raw.rows.length*(96+32*port.columns.length));
    else arrayRows(raw);
  }
}

// A rendezvous with the binary encoder. A producer cannot queue page two
// until the encoder has consumed page one. Capture errors even if schema
// validation fails before the first iterator.next().
export function binaryPageSink(table,options){
  function ready(){
    let resolve;
    const promise=new Promise(r=>{resolve=r});
    return {promise,resolve};
  }
  let request=ready(),failure,closed=false;
  async function* pages(){
    while(true){
      const item=ready();
      request.resolve(item);
      const value=await item.promise;
      if(value===null)return;
      yield value;
    }
  }
  const result=freezeDataset({...table,pages:pages()},options).catch(e=>{
    failure=e;request.resolve(null);
  });
  return {
    async write(page){
      ensure(!closed,'The binary output stream has closed.');
      const next=await request.promise;
      if(failure)throw failure;
      request=ready();
      next.resolve(page);
      await request.promise;
      if(failure)throw failure;
    },
    async close(){
      if(!closed){
        closed=true;
        (await request.promise)?.resolve(null);
      }
      const snapshot=await result;
      if(failure)throw failure;
      return snapshot;
    }
  };
}
