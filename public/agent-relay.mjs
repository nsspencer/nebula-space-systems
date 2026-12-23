// This optional transport owns no scenario state. All work and authorization
// still go through the same scoped session as WebMCP and the local bridge.
import {automationTools,definition} from './automation-tools.mjs';

const limit=2*1024*1024;
function tabEndpoint(url){
  const u=new URL(url);
  if(!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))||
    u.search||u.hash||u.username||u.password||!/^\/mcp\/[a-zA-Z0-9_-]{1,64}$/.test(u.pathname))
    throw Error('Use an HTTPS relay address ending in /mcp/room. HTTP is limited to loopback.');
  return u.origin+u.pathname+'/tab';
}
const bytes=value=>new TextEncoder().encode(value).byteLength;
const encoded=bytes=>btoa(String.fromCharCode(...bytes))
  .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');

export async function connectRelay({url,token,session,signal,onDisconnect=()=>{},onStatus=()=>{},fetch:request=globalThis.fetch.bind(globalThis)}){
  signal?.throwIfAborted();
  if(typeof window!=='undefined'&&window.top!==window)throw Error('Open Studio directly before connecting.');
  const endpoint=tabEndpoint(url);
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('Enter the private Studio token issued by the relay administrator.');
  const grants=[...(session.grants??['read'])],resume=encoded(crypto.getRandomValues(new Uint8Array(32))),calls=new Map();
  const registry=new TextEncoder().encode(JSON.stringify(automationTools()));
  const catalog=encoded(new Uint8Array(await crypto.subtle.digest('SHA-256',registry)));
  signal?.throwIfAborted();
  const abort=new AbortController();
  const options={credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'};
  const headers=()=>({Authorization:'Bearer '+token,'Nebula-Resume':resume,'Nebula-Grants':grants.join(','),'Nebula-Catalog':catalog});
  let socket,timer,pulse,until=0,paired=false,terminated=false;
  function clear(){
    clearTimeout(timer);
    clearInterval(pulse);
    for(const c of calls.values())c.abort();
    calls.clear();
  }
  function end(error){
    if(terminated)return;
    terminated=true;
    clear();
    signal?.removeEventListener('abort',close);
    abort.abort();
    try{if(socket?.readyState===1)socket.send('revoke')}catch{/* DELETE also revokes the lease. */}
    socket?.close();
    if(paired){
      try{void request(endpoint,{...options,method:'DELETE',headers:headers(),signal:AbortSignal.timeout(3500),
        keepalive:true}).catch(()=>{})}catch{/* Expiry and disconnect still apply. */}
    }
    token='';
    session.close();
    onDisconnect(error);
  }
  const close=()=>end();
  signal?.addEventListener('abort',close,{once:true});

  async function call(ws,{ticket,name,args,key,progress}){
    if(calls.has(ticket)||calls.size>=8||!grants.includes(definition(name)?.scope))
      throw Error('Unexpected or out-of-scope relay call.');
    const controller=new AbortController();
    calls.set(ticket,controller);
    const valid=()=>!terminated&&ws===socket&&ws.readyState===1&&!controller.signal.aborted;
    const onProgress=progress?data=>{
      if(valid()&&ws.bufferedAmount<65536)ws.send(JSON.stringify({type:'progress',ticket,
        progress:data.progress,total:data.total,message:String(data.message??'').slice(0,512)}));
    }:undefined;
    try{
      const result=await session.call(name,args,{signal:controller.signal,onProgress,requestKey:key});
      if(!valid())return;
      let text=JSON.stringify({type:'reply',ticket,result});
      if(text.length>limit||bytes(text)>limit){
        text=JSON.stringify({type:'reply',ticket,result:{ok:false,version:1,revision:session.inspectLocal?.(false)?.revision,
          error:{code:'TRANSFER_SIZE',message:'Reply exceeds the relay limit.',hint:'Use smaller pages. Check the revision before retrying a write.'}}});
      }
      if(ws.bufferedAmount>limit)throw Error('Relay is not accepting responses.');
      ws.send(text);
    }catch(error){
      if(valid())throw error;
    }finally{if(calls.get(ticket)===controller)calls.delete(ticket)}
  }

  async function open(){
    if(terminated)throw Error('Relay connection was cancelled.');
    const timeout=AbortSignal.timeout(10000);
    const res=await request(endpoint,{...options,method:'POST',headers:headers(),signal:AbortSignal.any([abort.signal,timeout])});
    if(!res.ok){
      const messages={401:'Studio token was rejected.',403:'Studio origin or permission set was rejected.',
        409:'This room is already bound to another Studio tab.',410:'Relay room expired or was revoked.',
        412:'Studio and the relay advertise different tools. Reload Studio or have the administrator update the relay catalog.'};
      throw Object.assign(Error(messages[res.status]??'Relay unavailable (HTTP '+res.status+').'),{fatal:!!messages[res.status]});
    }
    paired=true;
    const {ticket}=await res.json();
    if(!/^[A-Za-z0-9_-]{43}$/.test(ticket)||terminated)throw Error('Invalid or cancelled relay ticket.');
    return new Promise((resolve,reject)=>{
      const ws=socket=new WebSocket(endpoint.replace(/^http/,'ws'),['nebula.v1','ticket.'+ticket]);
      let connected=false,last=Date.now();
      const fail=()=>{reject(Error('Relay WebSocket failed. Check TLS, the Studio origin and the WebSocket proxy.'));ws.close()};
      timer=setTimeout(fail,10000);
      ws.onclose=event=>{
        if(!connected)reject(Error('Relay socket handshake failed.'));
        if(terminated||socket!==ws||!connected)return;
        clear();
        if(event.code===4403||event.code===4409||Date.now()>=until)return end(Error('Studio relay access ended.'));
        void reconnect();
      };
      ws.onerror=()=>{if(!connected)fail()};
      ws.onmessage=event=>{
        if(terminated||ws!==socket)return;
        try{
          last=Date.now();
          if(event.data==='alive')return;
          if(typeof event.data!=='string'||event.data.length>limit||bytes(event.data)>limit)throw Error();
          const value=JSON.parse(event.data);
          if(!connected){
            if(value.type!=='connected'||!Number.isFinite(value.expiresAt)||value.expiresAt<=last)throw Error();
            connected=true;
            clearTimeout(timer);
            until=value.expiresAt;
            pulse=setInterval(()=>{
              if(Date.now()>=until)return end(Error('Relay session expired.'));
              if(Date.now()-last>48000)ws.close();
              else if(ws.readyState===1)ws.send('keepalive');
            },15000);
            onStatus('Connected to the authorized relay.');
            resolve({close,bridgeVersion:value.bridgeVersion,expiresAt:until});
          }else if(value.type==='cancel')calls.get(value.ticket)?.abort();
          else if(value.type==='call')void call(ws,value).catch(()=>end(Error('Studio rejected a relay call. Check the revision.')));
          else throw Error();
        }catch{end(Error('Unexpected relay response.'));reject(Error('Invalid relay handshake.'))}
      };
    });
  }
  async function reconnect(){
    onStatus('Reconnecting. Interrupted calls will not be repeated. Check the mission revision.');
    for(const delay of [1200,2400,4800]){
      await new Promise(resolve=>setTimeout(resolve,delay));
      if(terminated)return;
      try{await open();return}catch(e){if(e.fatal)return end(e)}
    }
    end(Error('Relay connection lost. Check the revision before starting a new room.'));
  }
  try{return await open()}catch(e){
    const error=e instanceof TypeError?Error('Cannot reach the relay. Check HTTPS, the Studio origin and network policy.'):e;
    end(error);
    throw error;
  }
}
