// A stdio MCP server for a single, explicitly paired Studio tab. The HTTP
// side only lets the browser collect calls from the parent and return data.
// No scenario, filesystem, subprocess or outbound network API is exposed.
import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {automationTools} from './public/automation-tools.mjs';

export const webOrigin='https://www.nebulaspacesystems.com';
const defaultOrigin='http://127.0.0.1:4173';
const address='127.0.0.1',pairTool={
  name:'orbital_pairing',
  description:'Get this local Nebula Space Systems bridge port, allowed Studio origin and pairing status. Before pairing, show the single-use code only to the local operator. They must connect and grant access in Studio. List tools again after pairing.',
  inputSchema:{type:'object',properties:{},additionalProperties:false}
};
const serverInfo={name:'orbital-field',version:'1.0.0'};
const instructions='Call orbital_pairing and have the operator approve a Studio tab. List tools after pairing. Only that browser executes commands. Inspect the current state before retrying any interrupted edit.';
const legacy=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const latest='2026-07-28',supported=[latest,...legacy],ns='io.modelcontextprotocol/';
const jsonObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const newKey=n=>randomBytes(n).toString('base64url');
const validId=id=>typeof id==='string'||Number.isSafeInteger(id);
const decoder=new TextDecoder('utf-8',{fatal:true});
function decode(bytes){
  return JSON.parse(decoder.decode(bytes),(_,v)=>{
    if(typeof v==='number'&&!Number.isFinite(v))throw Error('Numeric overflow');
    return v;
  });
}
function authorized(header,secret){
  if(!secret||!header)return false;
  const actual=Buffer.from(header),expected=Buffer.from('Bearer '+secret);
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
}
function toolList(tools){
  if(!Array.isArray(tools)||!tools.length)return null;
  const list=new Map([[pairTool.name,pairTool]]);
  for(const item of tools){
    if(!jsonObject(item)||typeof item.name!=='string'||!/^[A-Za-z0-9_.-]{1,128}$/.test(item.name)
      ||list.has(item.name)||typeof item.description!=='string'||item.inputSchema?.type!=='object')return null;
    const {name,description,inputSchema}=item;
    list.set(name,{name,description,inputSchema});
  }
  return list;
}

// Some MCP clients cache tools/list at process startup. This public catalog
// contains schemas only. It grants no access to a project before pairing.
const catalog=toolList(automationTools());

// Do not let an unterminated input line grow without bound. Recover at the
// next newline, and never include rejected text in an error or a log.
function frameReader(limit,onMessage,onError){
  let chunks=[],size=0;
  return data=>{
    let offset=0;
    while(offset<data.length){
      const nl=data.indexOf(10,offset),end=nl<0?data.length:nl;
      size+=end-offset;
      if(size<=limit)chunks.push(data.subarray(offset,end));
      if(nl<0)return;
      let value,valid=false;
      if(size>limit)onError('Frame exceeds the byte budget. Split the request or raise --max-message-mib.');
      else{
        try{value=decode(Buffer.concat(chunks,size));valid=true;}
        catch{onError('Invalid UTF-8 JSON.');}
      }
      if(valid)onMessage(value,size);
      size=0;chunks=[];offset=nl+1;
    }
  };
}

export async function startBridge({
  port=4174,origin=defaultOrigin,maxMessageMiB=32,maxPending=256,timeoutMs=300000,
  input=process.stdin,output=process.stdout,leaseMs=75000,pollMs=20000,codeMs=300000
}={}){
  const originURL=new URL(origin);
  if(origin!==webOrigin && (originURL.origin!==origin||originURL.protocol!=='http:'||originURL.hostname!==address))
    throw Error('Use the exact local Studio origin or '+webOrigin);
  const maxBytes=maxMessageMiB*1024*1024;
  if(!Number.isInteger(port)||port<0||port>65535||![maxBytes,maxPending,timeoutMs,leaseMs,pollMs,codeMs].every(n=>Number.isSafeInteger(n)&&n>0)
    ||Math.max(timeoutMs,pollMs,leaseMs)>2147483647||pollMs>=leaseMs)throw Error('Invalid port, budget or time interval.');
  let code,expires,session,poll,lease,version,ready=false,closing=false,inFlightBytes=0;
  const byId=new Map(),byTicket=new Map(),queue=new Map();
  function write(obj){
    if(closing)return;
    const line=JSON.stringify({jsonrpc:'2.0',...obj})+'\n';
    if(!output.write(line)&&!input.isPaused()){
      input.pause();
      output.once('drain',()=>{if(!closing)input.resume();});
    }
  }
  const error=(id,code,message,data)=>write({id,error:{code,message,data}});
  function success({id,modern},result){
    if(modern)result={resultType:'complete',...result,_meta:{[ns+'serverInfo']:serverInfo}};
    write({id,result});
  }
  function answer(request,result,isError=false){
    const content=[{type:'text',text:JSON.stringify(result)}];
    const structured=request.modern||['2025-11-25','2025-06-18'].includes(version);
    success(request,{content,isError,...(structured&&jsonObject(result)&&{structuredContent:result})});
  }
  const changed=()=>{if(ready)write({method:'notifications/tools/list_changed'});};
  function release(call){
    clearTimeout(call.timer);
    byTicket.delete(call.ticket);byId.delete(call.id);queue.delete(call.ticket);
    inFlightBytes-=call.size;
  }
  function respond(res,status,body){
    if(res.destroyed||res.writableEnded)return;
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify(body));
  }
  function flush(){
    if(!poll||poll.destroyed||!queue.size)return;
    const [key,next]=queue.entries().next().value;
    queue.delete(key);
    if(next.id)byTicket.get(next.id).dispatched=true;
    respond(poll,200,next);poll=null;
  }
  function abandon(call,timeout){
    release(call);
    if(call.dispatched){
      queue.set(call.ticket,{cancel:call.ticket});flush();
    }
    if(timeout)answer(call,{code:'BRIDGE_TIMEOUT',message:'No reply within the configured interval.',hint:'Check Studio job and revision status before retrying a write.'},true);
  }
  function disconnect(){
    clearTimeout(lease);
    if(!session)return;
    session=null;
    if(poll){respond(poll,401,{error:'Studio disconnected.'});poll=null;}
    queue.clear();
    for(const call of byId.values()){
      release(call);
      answer(call,{code:'BROWSER_DISCONNECTED',message:'The paired tab disconnected.',hint:'Pair again and inspect the revision before retrying a write.'},true);
    }
    changed();
  }
  function renew(){
    clearTimeout(lease);
    lease=setTimeout(disconnect,leaseMs);
  }
  function pairing(){
    if(!session&&(!code||performance.now()>=expires)){
      code=newKey(18);
      expires=performance.now()+codeMs;
    }
    return {port,origin,paired:!!session,...(!session&&{code})};
  }

  function rpc(msg,size){
    if(!jsonObject(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string')
      return error(null,-32600,'Invalid JSON-RPC request.');
    const {id,method,params={}}=msg;
    if(id===undefined){
      if(method==='notifications/initialized'&&version)ready=true;
      if(method==='notifications/cancelled'){
        const call=byId.get(params?.requestId);
        if(call)abandon(call,false);
      }
      return;
    }
    if(!validId(id))return error(null,-32600,'Invalid request ID.');
    if(byId.has(id))return error(null,-32600,'Request ID is already in use.');
    const bad=message=>error(id,-32602,message);
    if(!jsonObject(params))return bad('Expected a parameter object.');
    const meta=params._meta,requested=meta?.[ns+'protocolVersion'];
    const modern=requested!==undefined||method==='server/discover';
    const request={id,modern};
    if(modern){
      if(typeof requested!=='string'||!jsonObject(meta[ns+'clientCapabilities']))
        return bad('Include protocolVersion and clientCapabilities in _meta.');
      if(requested!==latest)return error(id,-32022,'Unsupported protocol version',{supported,requested});
      if(method==='server/discover')return success(request,{supportedVersions:supported,capabilities:{tools:{}},instructions,
        ttlMs:60000,cacheScope:'private'});
    }else if(method==='initialize'){
      if(version)return error(id,-32600,'Already initialized.');
      if(typeof params.protocolVersion!=='string'||!jsonObject(params.capabilities)||!jsonObject(params.clientInfo))
        return bad('Provide protocolVersion, capabilities and clientInfo.');
      version=legacy.includes(params.protocolVersion)?params.protocolVersion:legacy[0];
      return success(request,{protocolVersion:version,capabilities:{tools:{listChanged:true}},serverInfo,instructions});
    }else if(!ready&&method!=='ping')return bad('Complete initialize and notifications/initialized, or supply request metadata.');
    if(method==='ping')return success(request,{});
    if(method==='tools/list'){
      if(params.cursor!==undefined)return bad('All tools are returned in one page. Omit cursor.');
      return success(request,{tools:[...(session?.tools??catalog).values()],...(modern&&{ttlMs:0,cacheScope:'private'})});
    }
    if(method!=='tools/call')return error(id,-32601,'Method not found.');
    const {name,arguments:args={}}=params;
    if(typeof name!=='string'||!jsonObject(args))return bad('Provide a tool name and an arguments object.');
    if(name===pairTool.name){
      if(Object.keys(args).length)return bad('orbital_pairing takes no arguments.');
      return answer(request,pairing());
    }
    if(!session&&catalog.has(name))return answer(request,{
      code:'PAIR_REQUIRED',message:'No Studio tab is connected.',
      hint:'Call orbital_pairing. The local operator must connect and choose permissions in Studio.'
    },true);
    if(!session?.tools.has(name))return bad('Unknown tool. Check orbital_pairing and refresh tools/list.');
    if(byId.size>=maxPending||queue.size>=maxPending||inFlightBytes+size>maxBytes)
      return answer(request,{code:'BRIDGE_BUSY',message:'Pending calls would exceed the transport budget.',hint:'Wait for outstanding calls or send smaller pages.'},true);
    const ticket=newKey(18),call={...request,ticket,size,dispatched:false};
    call.timer=setTimeout(()=>abandon(call,true),timeoutMs);
    byId.set(id,call);byTicket.set(ticket,call);inFlightBytes+=size;
    queue.set(ticket,{id:ticket,name,arguments:args});flush();
  }

  const paths=new Set(['/pair','/poll','/reply','/close']);
  async function route(req,res){
    const deny=(status,error)=>respond(res,status,{error});
    const {headers,method,url}=req;
    if(closing||req.socket.remoteAddress!==address||headers.host!==address+':'+port||headers.origin!==origin)
      return deny(403,'Only the configured Studio origin may connect.');
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Vary','Origin');
    if(!paths.has(url))return deny(404,'Unknown endpoint.');
    if(method==='OPTIONS'){
      if(headers['access-control-request-method']!=='POST')return deny(405,'POST required.');
      if(origin===webOrigin && headers['access-control-request-private-network']==='true')
        res.setHeader('Access-Control-Allow-Private-Network','true');
      res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'300'});
      return res.end();
    }
    if(method!=='POST')return deny(405,'POST required.');
    if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(headers['content-type']??''))return deny(415,'Send JSON.');
    const allowed=()=>url==='/pair'
      ?!session&&performance.now()<expires&&authorized(headers.authorization,code)
      :authorized(headers.authorization,session?.token);
    if(!allowed())return deny(401,'Invalid or expired authorization.');
    if(Number(headers['content-length'])>maxBytes)return deny(413,'Payload exceeds the byte budget.');
    const chunks=[];
    let bytes=0,body;
    for await(const chunk of req){
      bytes+=chunk.length;
      if(bytes>maxBytes)return deny(413,'Payload exceeds the byte budget.');
      chunks.push(chunk);
    }
    try{body=decode(Buffer.concat(chunks,bytes));}
    catch{return deny(400,'Invalid UTF-8 JSON.');}
    if(!jsonObject(body))return deny(400,'Expected a JSON object.');
    // An overlapping pair, disconnect or expiry may have won during upload.
    if(!allowed()||closing)return deny(401,'Authorization changed during upload.');
    if(url==='/pair'){
      const tools=toolList(body.tools);
      if(!tools)return deny(400,'Expected a nonempty list of uniquely named tools with descriptions and object schemas.');
      session={tools,token:newKey(32)};code=null;renew();
      respond(res,200,{token:session.token});changed();return;
    }
    if(url==='/close'){
      disconnect();
      return respond(res,200,{ok:true});
    }
    if(url==='/poll'){
      if(poll&&!poll.destroyed)return deny(409,'Only one pending poll is allowed.');
      renew();poll=res;
      const timer=setTimeout(()=>{
        if(poll===res){poll=null;respond(res,200,{idle:true});}
      },pollMs);
      res.once('close',()=>{clearTimeout(timer);if(poll===res)poll=null;});
      return flush();
    }
    if(typeof body.id!=='string'||!Object.hasOwn(body,'result')||('isError' in body&&typeof body.isError!=='boolean'))
      return deny(400,'Supply id, result and optionally boolean isError.');
    const call=byTicket.get(body.id);
    if(!call?.dispatched)return respond(res,200,{ok:false});
    release(call);answer(call,body.result,body.isError);
    respond(res,200,{ok:true});
  }

  const server=createServer({requestTimeout:30000,headersTimeout:10000},(req,res)=>{
    route(req,res).catch(()=>respond(res,400,{error:'Invalid browser message.'}));
  });
  await new Promise((done,reject)=>{
    server.once('error',reject);
    server.listen({host:address,port,exclusive:true},()=>{server.off('error',reject);done();});
  });
  port=server.address().port;
  const consume=frameReader(maxBytes,rpc,message=>error(null,-32700,message));
  function close(){
    if(closing)return;
    closing=true;
    input.off('data',consume);
    input.pause();
    disconnect();
    server.close();
    server.closeAllConnections();
  }
  server.on('error',close);
  input.once('end',close);input.once('close',close);input.once('error',close);output.once('error',close);
  input.on('data',consume);
  return {port,close};
}

if(import.meta.main??(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))){
  try{
    const {values}=parseArgs({options:Object.fromEntries(['port','origin','max-message-mib','max-pending','timeout-ms'].map(key=>[key,{type:'string'}]))});
    const number=key=>values[key]===undefined?undefined:Number(values[key]);
    await startBridge({origin:values.origin,port:number('port'),maxMessageMiB:number('max-message-mib'),
      maxPending:number('max-pending'),timeoutMs:number('timeout-ms')});
  }catch(e){
    process.stderr.write(e.code==='EADDRINUSE'?'Local bridge port in use. Set --port 0 for an available port.\n':
      'Use node bridge.mjs [--port 4174] [--origin '+defaultOrigin+'] [--max-message-mib 32] [--max-pending 256] [--timeout-ms 300000].\n');
    process.exitCode=1;
  }
}
