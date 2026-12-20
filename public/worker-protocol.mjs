// One request per isolated worker. Termination cancels synchronous work too.
export const protocol='orbital.task.v1';
export function workerDispatcher(handlers,post=message=>self.postMessage(message)){
  return async({data})=>{
    const {id,action,input}=data??{},reply=(kind,payload)=>post({protocol,id,kind,...payload});
    try{
      if(data?.protocol!==protocol||!Number.isSafeInteger(id)||id<1||typeof action!=='string'||
        !Object.hasOwn(handlers,action))throw Error('Unsupported worker request or protocol.');
      const result=await handlers[action](input,progress=>reply('progress',{progress}));
      reply('result',{result});
    }catch(error){reply('error',{error:error?.message??'Worker task failed.'})}
  };
}
let serial=0;
export function runTask(worker,action,input,{signal,progress=()=>{},timeoutMs=0}={}){
  return new Promise((resolve,reject)=>{
    const id=++serial;
    let timer,done=false;
    function finish(fn,value){
      if(done)return;
      done=true;clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      worker.terminate();fn(value);
    }
    function cancel(){
      finish(reject,new DOMException('Stopped by request.','AbortError'));
    }
    const fail=text=>finish(reject,new Error(text));
    worker.onerror=e=>fail(e.message||'The browser could not start the local worker.');
    worker.onmessageerror=()=>fail('Invalid worker payload.');
    worker.onmessage=({data})=>{
      if(done)return;
      if(data?.id!==id||data.protocol!==protocol)return fail('Unexpected worker response.');
      if(data.kind==='progress'){
        try{progress(data.progress)}catch(error){finish(reject,error)}
      }else if(data.kind==='result')finish(resolve,data.result);
      else fail(data.error??'Unknown worker response.');
    };
    if(signal?.aborted)return cancel();
    signal?.addEventListener('abort',cancel,{once:true});
    if(timeoutMs){
      if(!Number.isSafeInteger(timeoutMs)||timeoutMs<0)return fail('Invalid time budget.');
      const deadline=performance.now()+timeoutMs;
      const check=()=>{
        const remaining=deadline-performance.now();
        if(remaining<=0)fail('Execution time budget exceeded. Increase the time allowance or reduce the work.');
        else timer=setTimeout(check,Math.min(2147483647,Math.ceil(remaining)));
      };
      check();
    }
    try{worker.postMessage({protocol,id,action,input})}catch(error){finish(reject,error)}
  });
}
