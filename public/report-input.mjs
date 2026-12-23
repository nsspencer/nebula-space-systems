// A table handoff preserves the original typed values, frame metadata and
// quality flags. Blobs are immutable and can be passed between browser workers.
import {incrementalSha256} from './local-sha256.mjs';
import {chunkFor,readChunks,decode} from './report-chunks.mjs';
import {describeTransform} from './report-transform.mjs';

const encoder=new TextEncoder();
const update=(digest,value)=>digest.update(encoder.encode(JSON.stringify(value)+'\n'));
const fail=message=>{throw Object.assign(Error(message),{code:'INVALID_DATASET',hint:'Choose typed columns and one value per column. Check units and the UTC clock.'})};
const safe=(v)=>v==null||typeof v==='string'||typeof v==='boolean'||Number.isFinite(v);
const keyFor=(name,i,used)=>{
  const base=name.replace(/\s*[\[(][^\[\]()]+[\])]\s*$/,'').trim().replace(/[^a-zA-Z0-9_]+/g,'_').replace(/^_+|_+$/g,'');
  const root=base&&!['constructor','prototype','__proto__'].includes(base)?base:'col'+(i+1);
  let key=root,n=2;while(used.has(key))key=root+'_'+n++;
  used.add(key);return key;
};
export function captureJob(job,current){
  if(!job.output?.table)throw Error('This job has no typed result. Choose a table or a study output first.');
  const table=structuredClone(job.output.table);
  table.run={...table.run,job:job.id,scenarioRevision:job.revision,sourceType:job.type,settings:job.input,compute:job.compute,
    historical:!current};
  table.name??=job.output.selected??job.input?.request?.id??job.type;
  return {table,total:job.total,...(job.type==='study'?{cases:job.output.rows}:{chunks:job.chunks.slice()})};
}
export function inputTable({name,columns,time,epoch,metadata,rows,quality},id='input'){
  if(!Array.isArray(rows)||!Array.isArray(columns)||!columns.length)fail('Provide a row array and typed columns.');
  if(quality&&quality.length!==rows.length)fail('Quality flags must cover each row.');
  const info={name,columns,time,epoch,metadata},digest=incrementalSha256();
  update(digest,info);
  const keys=new Set(columns.map(c=>c.id));
  for(const [i,row] of rows.entries()){
    const label='Row '+(i+1);
    if(!row||typeof row!=='object')fail(label+' must be an array or a record.');
    if(Array.isArray(row)?row.length!==columns.length:Object.keys(row).some(k=>!keys.has(k)))fail(label+' does not match the columns.');
    if(!Object.values(row).every(safe))fail(label+' contains a non-scalar value.');
    const q=quality?.[i];
    if(q!=null&&(typeof q!=='object'||(Array.isArray(q)?q.length>columns.length:Object.keys(q).some(k=>!keys.has(k)))))fail(label+' has an unknown quality field.');
    update(digest,[row,q??{}]);
  }
  const revision=digest.digest();
  const table={id,name,columns,time,epoch,revision,run:{revision,evidence:true,metadata}};
  describeTransform([table],{version:1});
  const chunks=[];
  for(let i=0;i<rows.length;i+=1024)chunks.push(chunkFor(rows.slice(i,i+1024),i,quality?.slice(i,i+1024)));
  return {table,chunks,total:rows.length};
}

// Called only after a user selects the raw data in an export dialog. Inspect
// all cells. Mixed property columns retain text, even for numeric-looking IDs.
export async function captureStudio({data,title,units=[],frames=[],metadata},{signal,progress}={}){
  const used=new Set(),seen=data.header.map(()=>new Set());
  const columns=data.header.map((h,i)=>{
    const name=String(h??'').trim()||'Column '+(i+1);
    return {id:keyFor(name,i,used),name,...(frames[i]?{frame:frames[i]}:{})};
  });
  const n=data.count,blocks=[],rowType=v=>{
    if(v instanceof Date)return 'time';
    if(typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(v)&&Number.isFinite(Date.parse(v)))return 'time';
    return typeof v==='number'?'number':typeof v==='boolean'?'boolean':'text';
  };
  let lastYield=performance.now();
  const tick=async p=>{
    signal?.throwIfAborted();
    if(performance.now()-lastYield<18)return;
    progress?.(p);await new Promise(resolve=>setTimeout(resolve,0));lastYield=performance.now();
    signal?.throwIfAborted();
  };
  for(let first=0;first<n;first+=512){
    const rows=[],quality=[];
    for(let r=first;r<Math.min(n,first+512);r++){
      const input=data.rowAt(r);
      rows.push(columns.map((column,i)=>{
        const val=input[i];
        const flag=data.qualityAt?.(r,i);
        if(flag!=null){
          if(!['valid','excluded','missing'].includes(flag))fail('Unknown quality at row '+(r+1)+'.');
          (quality[r-first]??={})[column.id]=flag;
          if(flag!=='valid')return null;
        }
        if(val==null||val===''||typeof val==='number'&&!Number.isFinite(val)||val instanceof Date&&!Number.isFinite(+val)){
          if(flag==='valid')fail('Missing cell marked valid at row '+(r+1)+'.');
          return null;
        }
        seen[i].add(rowType(val));
        return val instanceof Date?val.toISOString():typeof val==='object'?JSON.stringify(val):val;
      }));
    }
    blocks.push(chunkFor(rows,first,quality));
    await tick(.4*(first+rows.length)/n);
  }
  const clocks=[];
  for(const [i,c] of columns.entries()){
    c.type=seen[i].size===1?[...seen[i]][0]:!seen[i].size&&units[i]?'number':'text';
    if(c.type==='number')c.unit=units[i]||'1';
    if(c.type==='time'){c.unit='ms';clocks.push({i,key:c.id,last:-Infinity,ok:true})}
  }
  const digest=incrementalSha256(),chunks=[];
  const epoch=metadata?.run?.epoch??metadata?.epoch;
  const info={name:String(title||'Exported data'),columns,metadata,...(Number.isFinite(epoch)&&{epoch})};
  update(digest,info);
  let offset=0;
  for(const block of blocks){
    const {rows,quality}=await decode(block);
    for(const [j,row] of rows.entries()){
      for(const {i} of clocks)if(row[i]!=null)row[i]=Date.parse(row[i]);
      for(const clock of clocks){
        const value=row[clock.i];
        if(value==null||value<=clock.last)clock.ok=false;
        clock.last=value;
      }
      row.forEach((v,i)=>{if(v!=null&&columns[i].type==='text')row[i]=String(v)});
      update(digest,[row,quality?.[j]??{}]);
    }
    chunks.push(chunkFor(rows,offset,quality));offset+=rows.length;
    await tick(.4+.6*offset/n);
  }
  const time=clocks.find(t=>t.ok)?.key;
  const revision=digest.digest();
  const {metadata:origin,...descriptor}=info;
  const table={...descriptor,time,revision,run:{revision,evidence:true,metadata:origin}};
  describeTransform([{...table,id:'main'}],{version:1});
  return {table,chunks,total:offset};
}

export async function portableInput(source){
  const {name,columns,epoch,time,run,revision}=source.table;
  const rows=[],quality=[];
  for await(const part of readChunks(source)){
    part.rows.forEach((row,i)=>{
      // Study rows also contain nested solver fields outside the table.
      rows.push(Array.isArray(row)?row:columns.map(c=>row[c.id]??null));
      quality.push(part.quality?.[i]??{});
    });
  }
  return {version:1,name,columns,time,epoch,metadata:{revision,run},rows,quality};
}
