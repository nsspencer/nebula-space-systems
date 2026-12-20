import {labWorker,getCompute} from './compute-settings.mjs';
import {captureRun,metadataLine} from './run-manifest.mjs';
import {SCENARIO_PROVENANCE} from './scenario-contract.mjs';

function openStore(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('orbital-report-chunks',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('files');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
function transaction(db,mode,callback){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('files',mode),result=callback(tx.objectStore('files'));
    tx.oncomplete=()=>resolve(result?.result);
    tx.onabort=()=>reject(tx.error??Error('Storage interrupted. Reopen Stream to resume.'));
  });
}
function download(blob,file){
  const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=file;
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}
export function streamReport(ctx,request,estimate){
  const {el,btn,input,select,project,graph}=ctx,item=graph.items.get(request.id);
  const w=ctx.windowFor('report-stream','Report size · '+item.name),f=w.body;
  const settings={analysis:SCENARIO_PROVENANCE.analysis,stepSeconds:request.stepSeconds??item.stepSeconds,
    selection:request.selection??item.selection,kind:'report'};
  const run=captureRun(project,graph,item.id,settings);
  const clean={...request,block:undefined,stream:false,full:false};
  const size=estimate.bytes/1048576;
  el(f,'p',estimate.count.toLocaleString()+' regular timestamps · ~'+size.toFixed(1)+' MiB for the sample matrix. '+
    (estimate.estimate?'Filtering and event refinement change the actual row count. ':'')+
    'Solver state, display and export add memory. A full run can exhaust this browser.');
  const count=input(f,'Rows per block','count',Math.max(1,Math.min(20000,Math.floor(8*1048576/estimate.bytesPerRow))),'number',{min:1,step:1});
  const format=select(f,'Download format','format',{csv:'CSV · header and run metadata',jsonl:'JSON Lines · metadata then sample arrays'});
  el(f,'p','Browse a block at full cadence or export the complete sample series in source units. Reports use scenario UTC. Files include run inputs and can contain coordinates. Event searches and extrema still use the full domain.');
  const info=el(f,'p','','sd-source'),progress=el(f,'progress');progress.max=1;progress.style.width='100%';
  const bar=el(f,'div','','sd-actions');
  const open=btn(bar,'Browse first block',()=>{
    if(!count.reportValidity())return;
    w.close();return ctx.run({...clean,block:{offset:0,count:count.valueAsNumber}});
  });
  const full=btn(bar,'Run in memory',()=>{w.close();return ctx.run({...clean,full:true});});
  const start=btn(bar,'Stream & download',execute,'primary');
  const stop=btn(bar,'Stop',()=>abort());
  const clear=btn(bar,'Clear saved blocks',async()=>{
    const db=await openStore();
    try{
      const key=storeKey();
      await transaction(db,'readwrite',s=>s.delete(IDBKeyRange.bound([key,-1],[key,Number.MAX_SAFE_INTEGER])));
      await status();
    }finally{db.close();}
  });
  const storeKey=()=>run.revision+'-'+format.value+'-v1';
  let worker,abort=()=>{},busy=false,disposed=false;
  function running(value){
    busy=value;
    for(const element of [open,full,format,count,start,clear])element.disabled=value;
    stop.hidden=!value;
  }
  function describe(state){
    const {offset,total,bytes}=state;
    const complete=offset===total;
    info.textContent=offset.toLocaleString()+' / '+total.toLocaleString()+' rows · '+(bytes/1048576).toFixed(2)+' MiB saved locally · '+run.revision;
    progress.value=complete?1:offset/Math.max(1,total);
    start.textContent=complete?'Download saved report':'Resume & download';clear.hidden=false;
  }
  async function status(){
    const key=storeKey();
    try{
      const db=await openStore();
      let state;
      try{state=await transaction(db,'readonly',s=>s.get([key,-1]));}finally{db.close();}
      if(disposed||busy||key!==storeKey())return;
      if(state)describe(state);
      else{
        progress.value=0;start.textContent='Stream & download';clear.hidden=true;
        info.textContent='Each block is saved in this browser. Stop and resume with the same inputs and format.';
      }
    }catch(e){info.textContent='Local storage unavailable for streaming. '+e.message;}
  }
  format.onchange=status;
  running(false);void status();
  w.dispose=()=>{disposed=true;abort();};
  async function execute(){
    if(busy||!count.reportValidity())return;
    if(ctx.graph!==graph)throw Error('Inputs changed. Open the report again.');
    running(true);w.notice.textContent='';
    const key=storeKey(),n=count.valueAsNumber,mode=format.value;
    let db,cancel=false,rejectPending;
    abort=()=>{cancel=true;worker?.terminate();rejectPending?.(new DOMException('Stopped','AbortError'));};
    try{
      db=await openStore();
      let state=await transaction(db,'readonly',s=>s.get([key,-1]));
      if(state&&(state.run.inputs!==run.inputs||JSON.stringify(state.run.settings)!==JSON.stringify(run.settings)))
        throw Error('The checkpoint inputs differ. Clear saved blocks before recomputing.');
      let first=true;
      while(!cancel&&(!state||state.offset<state.total)){
        const offset=state?.offset??0;
        worker??=labWorker();
        const chunk=await new Promise((resolve,reject)=>{
          rejectPending=reject;
          worker.onerror=e=>reject(Error(e.message||'Report worker stopped.'));
          worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.result);
          worker.postMessage({serial:offset,compute:getCompute(),project:first?{...project,workspace:{...project.workspace,desk:undefined}}:null,
            request:{...clean,mode:'reportChunk',format:mode,block:{offset,count:n}}});
        });
        first=false;
        if(cancel)break;
        if(!state)state={run,total:chunk.total,parts:0,bytes:0,offset:0};
        if(state.total!==chunk.total||chunk.next<=offset&&chunk.total!==0)throw Error('The sample schedule changed. Start a new export.');
        const metadata={run:{...state.run,state:'frozen'},columns:chunk.columns,rows:chunk.total,timeScale:'UTC'};
        const header=offset?'':mode==='csv'?metadataLine(metadata)+'\r\n':JSON.stringify(metadata)+'\n';
        const part=new Blob([header,chunk.blob]);
        const next={...state,offset:chunk.next,bytes:state.bytes+part.size,parts:state.parts+1};
        // Read and compare inside the write transaction. Two tabs can resume
        // the same revision with different block sizes or clear it mid-run.
        let conflict=false;
        await transaction(db,'readwrite',s=>{
          const check=s.get([key,-1]);
          check.onsuccess=()=>{
            const saved=check.result;
            if((saved?.parts??0)!==state.parts||(saved?.offset??0)!==offset||
              saved&&saved.run.capturedUTC!==state.run.capturedUTC){conflict=true;return;}
            s.put(part,[key,state.parts]);s.put(next,[key,-1]);
          };
        });
        if(conflict)throw Error('Another tab changed these blocks. Check the saved row count and resume.');
        state=next;describe(state);
      }
      if(cancel)return;
      const blobs=[];
      for(let i=0;i<state.parts&&!cancel;i++){
        const part=await transaction(db,'readonly',s=>s.get([key,i]));
        if(!part)throw Error('A block is missing. Clear saved blocks and restart.');
        blobs.push(part);
      }
      if(cancel)return;
      const blob=new Blob(blobs,{type:mode==='csv'?'text/csv':'application/x-ndjson'});
      if(blob.size!==state.bytes)throw Error('Saved length mismatch. Clear saved blocks and restart.');
      download(blob,'report-'+run.revision+'.'+mode);
      w.notice.textContent='Downloaded '+state.total.toLocaleString()+' samples from captured inputs. Clear saved blocks to release space.';
    }catch(error){
      if(!cancel)w.notice.textContent=error.message+' Completed blocks are retained.';
    }finally{
      db?.close();worker?.terminate();worker=null;
      if(!disposed){running(false);await status();if(cancel)w.notice.textContent='Stopped. Completed blocks are retained.';}
    }
  }
}
