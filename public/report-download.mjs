// Report downloads keep one outstanding page. The source job owns the
// immutable samples. A pause retains only the output Blob runs and the next
// row, releases the formatter worker, and never replays an earlier page.
import {artifactBuilder} from './automation-transfer.mjs';
import {budgetWorker} from './compute-settings.mjs';
import {labTradeRows} from './lab-trade.mjs';

export function rawCsv(table){
  return table.map(row=>row.map(value=>{
    if(value==null)return '';
    if(typeof value==='number')return String(value);
    let s=typeof value==='object'?JSON.stringify(value):String(value);
    if(/^\s*[=+@-]/.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n')+(table.length?'\r\n':'');
}
export function resultCsv(record,keys){
  let table;
  if(record.job.type==='study')table=labTradeRows({...record.summary,rows:record.rows});
  else if(record.summary.keys||keys||(!record.summary.columns&&record.summary.table)){
    const columns=record.summary.keys??keys??record.summary.table.columns.map(c=>c.id);
    table=[columns,...record.rows.map(row=>Array.isArray(row)?row:columns.map(k=>row[k]))];
  }else table=[record.summary.columns,...record.rows];
  return rawCsv(record.offset?table.slice(1):table);
}

export function downloadCursor(owner,kind,pageRows,header){
  return {owner,kind,pageRows,header,next:0,bytes:0,pages:0,output:artifactBuilder()};
}

export async function writeReport(job,cursor,read,keys,formatter=openFormatter){
  const {owner,kind,pageRows,header}=cursor;
  const {signal}=job.controller;
  const start=cursor.next;
  let pause=false;
  job.pauseExport=()=>{pause=true};
  const sink=formatter(signal);
  let yieldAt=performance.now()+14;
  try{
    signal.throwIfAborted();
    do{
      const offset=cursor.next;
      const record=await read(owner,{offset,count:pageRows});
      signal.throwIfAborted();
      record.job=header;
      const end=offset+record.rows.length;
      if(record.offset!==offset||record.total!==owner.total||end>owner.total||
        (end<owner.total?record.next!==end||offset===end:record.next!==null))
        throw Error('The exported source changed during paging.');
      const bytes=await sink.encode(record,kind,keys);
      for(let i=0;i<bytes.length;i+=65536){
        signal.throwIfAborted();
        cursor.output.append(bytes.subarray(i,i+65536));
        if(performance.now()>yieldAt){
          await new Promise(resolve=>setTimeout(resolve,0));yieldAt=performance.now()+14;
        }
      }
      signal.throwIfAborted();
      cursor.next=end;cursor.bytes+=bytes.length;cursor.pages++;
      job.stage=kind.toUpperCase()+' · '+cursor.bytes+' bytes';
      job.completed=end;
      job.progress=owner.total?end/owner.total:1;
      if(end===owner.total)break;
      if(pause||job.input.pauseAfter&&end-start>=job.input.pauseAfter){
        job.cursor=cursor;
        return {paused:true};
      }
    }while(true);
    job.artifact=cursor.output.finish();
    return {kind:'download',format:kind,total:owner.total,pages:cursor.pages,bytes:cursor.bytes,
      sha256:job.artifact.sha256,revision:owner.revision,source:owner.id};
  }finally{
    sink.close();delete job.pauseExport;
  }
}

function openFormatter(signal){
  const worker=budgetWorker('/report-download.mjs','Report · format file');
  let rejectCurrent;
  const stop=()=>rejectCurrent?.(signal.reason);
  signal.addEventListener('abort',stop,{once:true});
  return {encode(record,kind,keys){
    return new Promise((resolve,reject)=>{
      rejectCurrent=reject;
      worker.onerror=e=>reject(Error(e.message||'Report formatter unavailable.'));
      worker.onmessageerror=()=>reject(Error('Could not read the formatted page.'));
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.bytes);
      worker.postMessage({record,kind,keys});
    });
  },close(){signal.removeEventListener('abort',stop);worker.terminate()}};
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope&&
    new URL(self.location.href).pathname==='/report-download.mjs'){
  self.onmessage=({data:{record,kind,keys}})=>{
    try{
      const text=kind==='jsonl'?JSON.stringify(record)+'\n':resultCsv(record,keys);
      const bytes=new TextEncoder().encode(text);
      self.postMessage({bytes},[bytes.buffer]);
    }catch(e){self.postMessage({error:e.message})}
  };
}
