import catalog from './catalog.generated.json' with {type:'json'};
import {secret} from './config.mjs';

export const version='1.0.0',limit=2*1024*1024;
const latest='2026-07-28',legacy=['2025-11-25','2025-06-18','2025-03-26'],supported=[latest,...legacy];
const ns='io.modelcontextprotocol/',root='nebula://reference/';
const instructions='Only an approved Studio tab runs mission tools. Begin with of_status. Use the current revision and a unique com.nebulaspacesystems/requestKey in _meta for edits. Inspect the revision after any lost response. Never replay a write blindly.';
const {registry,guides}=catalog;
export const fingerprint=catalog.fingerprint;
const utf8=new TextEncoder();
export const size=text=>utf8.encode(text).byteLength;
export const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const validId=id=>typeof id==='string'&&id.length<=256||Number.isSafeInteger(id);
export const response=(status,payload,headers={})=>new Response(payload==null?null:JSON.stringify(payload),{status,
  headers:{...payload!=null&&{'Content-Type':'application/json'},'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
const rpc=(id,result)=>({jsonrpc:'2.0',id,result});
const fault=(id,code,message,data)=>({jsonrpc:'2.0',id,error:{code,message,data}});
const error=(id,code,message,status=400,data)=>response(status,fault(id,code,message,data));
const result=(id,data,headers)=>response(200,rpc(id,data),headers);

async function parse(request){
  if(!request.body)return;
  const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let text='',bytes=0;
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    if((bytes+=value.byteLength)>limit){void reader.cancel().catch(()=>{});return null}
    text+=decoder.decode(value,{stream:true});
  }
  return {bytes,message:JSON.parse(text+decoder.decode(),(_,value)=>{
    if(typeof value==='number'&&!Number.isFinite(value))throw Error();
    return value;
  })};
}

function nameHeader(value){
  if(value?.startsWith('=?base64?')&&value.endsWith('?=')){
    try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(value.slice(9,-2)),c=>c.charCodeAt(0)))}
    catch{return null}
  }
  return value;
}

// Legacy revisions use negotiated session identifiers. The 2026 binding
// instead mirrors per-request metadata into HTTP headers and uses stream
// closure to cancel only the corresponding browser call.
export async function dispatch(relay,request,authUntil){
  const headers=request.headers,sessionId=headers.get('mcp-session-id'),protocol=headers.get('mcp-protocol-version');
  if(request.method==='DELETE'){
    if(!sessionId||!relay.removeClient(sessionId))return response(404);
    return response(204);
  }
  if(request.method!=='POST')return response(405,null,{Allow:'POST, DELETE'});
  if(!/^application\/json(?:\s*;|$)/i.test(headers.get('content-type')??''))return response(415);
  const accept=(headers.get('accept')??'').toLowerCase().split(',').map(t=>t.split(';')[0].trim());
  if(!accept.includes('application/json')||!accept.includes('text/event-stream'))return response(406);
  if(Number(headers.get('content-length'))>limit)return response(413);
  const accepted=relay.socket;
  let parsed;
  try{parsed=await parse(request)}catch{return error(null,-32700,'Malformed JSON.')}
  if(parsed===null)return response(413);
  const msg=parsed?.message;
  if(!object(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||msg.id!==undefined&&!validId(msg.id))
    return error(null,-32600,'Invalid JSON-RPC request.');
  if(Date.now()>=authUntil||relay.expired())return response(401);
  if(!relay.online()||accepted!==relay.socket)return response(503,null,{'Retry-After':'5'});
  const {method,id,params={}}=msg;
  const invalid=message=>error(id,-32602,message);
  if(!object(params)||params._meta!==undefined&&!object(params._meta))return invalid('Expected a parameter object.');
  const meta=params._meta??{},requested=meta[ns+'protocolVersion'];
  const modern=requested!==undefined||method==='server/discover'||protocol===latest;
  const client=relay.clients.find(c=>c.id===sessionId);
  if(modern){
    const name=method==='tools/call'||method==='prompts/get'?params.name:method==='resources/read'?params.uri:undefined;
    if(!protocol||protocol!==requested||headers.get('mcp-method')!==method||
      (name!==undefined||headers.has('mcp-name'))&&nameHeader(headers.get('mcp-name'))!==name)
      return error(id,-32020,'Request metadata header mismatch.');
    if(requested!==latest)return error(id,-32022,'Unsupported protocol version.',400,{supported,requested});
    if(!object(meta[ns+'clientCapabilities']))return invalid('Missing client capabilities.');
    if(sessionId)return error(id,-32600,'Do not mix session and request metadata.');
    if(method==='server/discover'&&id!==undefined)return result(id,{supportedVersions:supported,
      capabilities:{tools:{},resources:{}},instructions,ttlMs:0,cacheScope:'private'});
  }else if(method==='initialize'&&id!==undefined){
    if(sessionId||!object(params.capabilities)||!object(params.clientInfo)||typeof params.protocolVersion!=='string')
      return invalid('Supply a fresh initialize request.');
    const protocolVersion=legacy.includes(params.protocolVersion)?params.protocolVersion:legacy[0];
    const connection={id:secret(),protocolVersion,ready:false};
    if(!relay.addClient(connection))return response(429,null,{'Retry-After':'60'});
    return result(id,{protocolVersion,serverInfo:{name:'nebula-studio',version},
      capabilities:{tools:{},resources:{}},instructions},{'Mcp-Session-Id':connection.id});
  }else {
    if(!client)return sessionId?response(404):error(id,-32600,'Initialize a session or use request metadata.');
    if(protocol&&protocol!==client.protocolVersion)return error(id,-32600,'Wrong protocol version.');
    if(id===undefined){
      if(method==='notifications/initialized'){client.ready=true;relay.save()}
      if(method==='notifications/cancelled')relay.cancel(client.id,params.requestId);
      return response(202);
    }
    if(!client.ready&&method!=='ping')return invalid('Complete initialization.');
  }
  if(id===undefined)return response(202);
  if(method==='ping')return result(id,{});
  const cache=modern?{ttlMs:0,cacheScope:'private'}:{};
  const tools=registry.filter(t=>relay.grants.includes(t.scope)).map(({scope,...t})=>t);
  if(method==='tools/list'){
    if(params.cursor!==undefined)return invalid('Omit cursor. Tools use one page.');
    return result(id,{tools,...cache});
  }
  if(method==='resources/templates/list')return result(id,{resourceTemplates:[],...cache});
  if(method==='resources/list'||method==='resources/read'){
    const rows=[...Object.entries(guides),...tools.map(t=>['tools/'+t.name,t])],mimeType='application/json';
    if(method==='resources/list')return result(id,{resources:rows.map(([name,v])=>({uri:root+name,name,mimeType,description:v.description})),...cache});
    const uri=params.uri,row=rows.find(([name])=>root+name===uri);
    if(!row)return error(id,-32002,'Unknown reference.');
    return result(id,{contents:[{uri,mimeType,text:JSON.stringify(row[1])}],...cache});
  }
  if(method!=='tools/call')return error(id,-32601,'Method not found.',404);
  const {name,arguments:args={}}=params;
  if(!tools.some(t=>t.name===name)||!object(args))return invalid('Unknown or unapproved tool, or invalid arguments.');
  const key=meta['com.nebulaspacesystems/requestKey'],progress=meta.progressToken;
  if(key!==undefined&&(typeof key!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/.test(key)))return invalid('Invalid request key.');
  if(progress!==undefined&&!validId(progress))return invalid('Invalid progress token.');
  if(!relay.online())return error(id,-32001,'No authorized Studio tab. Reconnect before continuing.',503);
  if(relay.pending.size>=8||relay.bytes+parsed.bytes>2*limit)return response(429,null,{'Retry-After':'5'});
  if(client&&[...relay.pending.values()].some(t=>t.client===client.id&&t.id===id))return invalid('Duplicate in-flight ID.');
  return stream(relay,request,{id,name,args,client:client?.id,key,progress,bytes:parsed.bytes,
    timeout:Math.min(authUntil-Date.now(),relay.room.timeoutSeconds*1000)});
}

function stream(relay,request,call){
  const {id,name,args,client,key,progress,bytes,timeout}=call;
  const ticket=secret();
  let finish;
  const body=new ReadableStream({
    start(controller){
      let last=-1,closed=false;
      const enqueue=message=>controller.enqueue(utf8.encode('event: message\ndata: '+JSON.stringify(message)+'\n\n'));
      const abort=()=>finish(null,true);
      const timer=setTimeout(()=>finish(fault(id,-32001,'Call expired. Check the mission revision.'),true),Math.max(0,timeout));
      const keepalive=setInterval(()=>{if(controller.desiredSize>0)controller.enqueue(utf8.encode(': pending\n\n'))},15000);
      finish=(message,cancel=false)=>{
        if(closed)return;
        closed=true;
        clearTimeout(timer);
        clearInterval(keepalive);
        request.signal.removeEventListener('abort',abort);
        relay.pending.delete(ticket);
        relay.bytes-=bytes;
        if(cancel)relay.send({type:'cancel',ticket});
        if(message){
          try{enqueue(message);controller.close()}catch{/* client closed the stream */}
        }
      };
      relay.bytes+=bytes;
      relay.pending.set(ticket,{client,id,stop:()=>finish(fault(id,-32001,'Interrupted. Check the mission revision.'),true),
        receive(data){
          if(data.type==='progress'){
            if(progress===undefined||!Number.isFinite(data.progress)||data.progress<=last||controller.desiredSize<=0)return;
            last=data.progress;
            enqueue({jsonrpc:'2.0',method:'notifications/progress',params:{progressToken:progress,
              progress:last,total:Number.isFinite(data.total)?data.total:undefined,message:typeof data.message==='string'?data.message.slice(0,512):undefined}});
          }else if(data.type==='reply'&&object(data.result)){
            finish(rpc(id,{isError:!data.result.ok,structuredContent:data.result,content:[{type:'text',text:JSON.stringify(data.result)}]}));
          }
        }});
      if(request.signal.aborted)return abort();
      request.signal.addEventListener('abort',abort,{once:true});
      if(!relay.send({type:'call',ticket,name,args,key,progress:progress!==undefined}))
        finish(fault(id,-32001,'Could not reach Studio.'));
    },
    cancel(){finish(null,true)}
  });
  return new Response(body,{headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'}});
}
