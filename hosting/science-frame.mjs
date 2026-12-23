// Trusted relay for the opaque origin iframe. This module is inlined and hashed
// by science-pack.mjs. It never evaluates a submitted Python or JS string.
export function relay(){
  if(parent===window||self.origin!=='null')return;
  const policy=document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content;
  const restricted=/^default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-[A-Za-z0-9+/=]+' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'none'$/.test(policy);
  addEventListener('message',function connect(event){
    if(event.source!==parent||event.data!=='nebula-science-1'||event.ports.length!==1)return;
    removeEventListener('message',connect);
    const port=event.ports[0];
    if(!restricted){
      port.postMessage({error:'Python requires the restricted sandbox policy.'});
      port.close();
      return;
    }
    let worker,url,limit=0,remaining=0,waiting=false;
    function finish(error,data){
      worker?.terminate();
      if(url)URL.revokeObjectURL(url);
      port.postMessage(error?{error:String(error).slice(0,4096)}:{data},data?[data]:[]);
      port.close();
    }
    port.onmessage=({data})=>{
      if(data==='stop'){finish('Stopped');return}
      if(worker&&waiting&&typeof data?.payload==='string'&&data.limit===limit){
        waiting=false;
        worker.postMessage(data);
        return;
      }
      if(worker||!(data?.module instanceof Blob)||!Number.isSafeInteger(data.limit))return;
      limit=data.limit;
      remaining=data.count??1;
      try{
        url=URL.createObjectURL(data.module);
        worker=new Worker(url,{name:'Nebula Python'});
        worker.onerror=e=>{e.preventDefault();finish(e.message||'The Python sandbox could not start.')};
        worker.onmessageerror=()=>finish('Invalid worker response.');
        worker.onmessage=({data})=>{
          if(waiting)finish('Unrequested Python output.');
          else if(data==='isolated'||data==='computing')port.postMessage(data);
          else if(data?.error&&typeof data.error==='string')finish(data.error);
          else if(data instanceof ArrayBuffer&&data.byteLength<=limit){
            if(--remaining===0){finish(null,data);return}
            limit-=data.byteLength;
            waiting=true;
            port.postMessage({data},[data]);
          }
          else finish('Python exceeded the response budget or sent an invalid result.');
        };
        worker.postMessage(data.request,Object.values(data.request.files));
      }catch(e){finish(e.message)}
    };
    port.postMessage('ready');
  });
}
