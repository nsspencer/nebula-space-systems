import {automationTools} from './automation-tools.mjs';
export const webOrigin='https://www.nebulaspacesystems.com';
export function pairingAvailable(){
  return window.top===window && (location.origin===webOrigin ||
    (location.hostname==='127.0.0.1' && location.protocol==='http:'));
}
// Pairing and bearer material are held only in this closure. No cookies,
// redirects, URL parameters, local storage or app-server RPC.
export async function pairAutomation({port=4174,code,session,signal,onDisconnect=()=>{}}){
  if(!pairingAvailable())throw Error('Open Studio directly at '+webOrigin+' on the computer running your agent.');
  if(!Number.isInteger(port)||port<1||port>65535||!/^[A-Za-z0-9_-]{24}$/.test(code))
    throw Error('Use the port and 24-character code returned by orbital_pairing.');
  const base='http://127.0.0.1:'+port;
  const calls=new Map(),controller=new AbortController();
  let token=code,connected=false;
  async function send(endpoint,body){
    const res=await fetch(base+'/'+endpoint,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
      referrerPolicy:'no-referrer',signal:endpoint==='close'?AbortSignal.timeout(2000):controller.signal,
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const answer=await res.json();
    if(!res.ok)throw Object.assign(Error(answer.error||'Bridge refused a message.'),{status:res.status});
    return answer;
  }
  function disconnect(error){
    if(controller.signal.aborted)return;
    controller.abort();
    session.close();
    for(const c of calls.values())c.abort();
    calls.clear();
    if(connected)send('close',{}).catch(()=>{});
    signal?.removeEventListener('abort',close);
    token='';connected=false;
    onDisconnect(error);
  }
  const close=()=>disconnect();
  async function respond({id,name,arguments:args,requestKey,progress}){
    const c=new AbortController();
    calls.set(id,c);
    try{
      const onProgress=progress?update=>{void send('progress',{id,...update}).catch(()=>{})}:undefined;
      const result=await session.call(name,args,{signal:c.signal,requestKey,onProgress});
      if(c.signal.aborted)return;
      await send('reply',{id,result,isError:!result.ok});
    }catch(e){
      if(e.status!==413)throw e;
      await send('reply',{id,isError:true,result:{version:1,revision:session.inspectLocal(false).revision,ok:false,error:{code:'TRANSFER_SIZE',message:'Reply exceeds transport budget.',hint:'Query fewer fields or request a smaller page. Check the revision before retrying a write.'}}});
    }finally{calls.delete(id)}
  }
  async function listen(){
    while(!controller.signal.aborted){
      const ticket=await send('poll',{});
      if(controller.signal.aborted)break;
      if(ticket.cancel)calls.get(ticket.cancel)?.abort();
      else if(!ticket.idle)void respond(ticket).catch(disconnect);
    }
  }
  signal?.throwIfAborted();
  signal?.addEventListener('abort',close,{once:true});
  try{
    const paired=await send('pair',{tools:automationTools()});
    if(!/^[A-Za-z0-9_-]{43}$/.test(paired.token))throw Error('Unexpected pairing response.');
    token=paired.token;code='';connected=true;
    void listen().catch(disconnect);
    return {close,bridgeVersion:paired.bridgeVersion,schemaDrift:paired.schemaDrift};
  }catch(e){
    const error=e instanceof TypeError?Error('Could not reach the local bridge. Check the port, confirm orbital_pairing shows '+location.origin+
      ' and allow local network access in this browser if prompted.'):e;
    disconnect(error);throw error;
  }
}
