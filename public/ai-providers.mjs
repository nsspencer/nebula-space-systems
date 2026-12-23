// Protocol adapters own no grants or mission state. Only the connection owner's
// policy-enforcing fetch is permitted, including during discovery and polling.
export const extension='https://www.nebulaspacesystems.com/extensions/studio-tools/v1';
// Adapters translate messages and discovery only. They receive a private
// context per connection. No adapter receives the Studio session or access
// to a tool executor. Additional provider IDs also need admin policy support.
const compatible={discover:'/models',metadata:(data,config)=>modelList(data,config,false),complete:chat};
const protocols={
  ollama:{discover:'/api/tags',metadata:(data,config)=>modelList(data,config,true),complete:chat},
  lmstudio:compatible,vllm:compatible,openai:compatible,
  a2a:{discover:null,metadata:(data,config)=>readCard(data,config.url),complete:a2a}
};
const providers=[
  {id:'ollama',label:'Ollama',url:'http://localhost:11434',model:'',description:'Native /api/chat streaming. Choose a local model trained for tool use.'},
  {id:'lmstudio',label:'LM Studio',url:'http://localhost:1234/v1',model:'',description:'Start the local server. Enable browser access and choose a tool-capable model.'},
  {id:'vllm',label:'vLLM',url:'http://localhost:8000/v1',model:'',description:'Use a server with automatic tool choice and a tool parser for your model.'},
  {id:'openai',label:'OpenAI compatible',url:'',model:'',description:'Enter an approved Chat Completions base URL including /v1. Use a scoped service token only.'},
  {id:'a2a',label:'Agent2Agent',url:'',model:'',description:'Paste a JSON-RPC Agent Card URL, usually /.well-known/agent-card.json. Studio control requires the tools extension.'}
];
export const listProviders=()=>structuredClone(providers);
const MAX_RESPONSE=2*1024*1024;
function source(config){
  const info=providers.find(p=>p.id===config.provider);
  if(!info||typeof config.fetch!=='function')throw Error('Choose a configured AI provider.');
  const base=new URL(config.url);
  if(!['https:','http:'].includes(base.protocol)||base.username||base.password||base.search||base.hash)
    throw Error('Use an HTTP or HTTPS service URL with no credentials, query or fragment.');
  if(config.token&&base.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(base.hostname))
    throw Error('Use trusted HTTPS to send a service token across a network.');
  return {info,base:base.href.replace(/\/$/,'')};
}
async function request(config,url,signal,data,headers={}){
  signal?.throwIfAborted();
  const {base}=source(config),destination=new URL(url);
  if(new URL(base).origin!==destination.origin||destination.username||destination.password||destination.search||destination.hash)
    throw Error('The AI service must use the verified origin.');
  const init={signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
    headers:{Accept:'application/json',...headers}};
  if(config.token)init.headers.Authorization='Bearer '+config.token;
  if(data){init.method='POST';init.headers['Content-Type']='application/json';init.body=JSON.stringify(data)}
  let response;
  try{response=await config.fetch(destination.href,init)}
  catch(error){
    signal?.throwIfAborted();
    if(error instanceof TypeError)throw Error('Cannot reach the service. Check the address, trusted HTTPS, browser network permission and CORS for this site.');
    throw error;
  }
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    const help={400:'Check model tool support and available context.',401:'Check the access token.',403:'Verify access and allowed origins.',
      404:'Check the base path and model name.',413:'Reduce chat context.',422:'Check the tool parser and model.',429:'Wait for the service quota to reset.',503:'Check whether the model is loaded.'};
    throw Error('AI service returned HTTP '+response.status+'. '+(help[response.status]||'Check the server and try again.'));
  }
  return response;
}
function parse(text){
  try{return JSON.parse(text)}
  catch{throw Error('Invalid JSON from the service. Check the API path and streaming format.')}
}
// Bound bytes while reading, including servers with no Content-Length. Never
// execute partial calls or let a missing delimiter accumulate an unbounded line.
async function* chunks(response,signal){
  if(!response.body)throw Error('The service returned an empty response.');
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0;
  const stop=()=>{reader.cancel().catch(()=>{})};
  signal?.addEventListener('abort',stop,{once:true});
  try{
    for(;;){
      signal?.throwIfAborted();
      const {done,value}=await reader.read();
      signal?.throwIfAborted();
      if(done)break;
      if((bytes+=value.byteLength)>MAX_RESPONSE)throw Error('AI reply exceeds the 2 MiB chat buffer. Request a smaller page or summary.');
      yield decoder.decode(value,{stream:true});
    }
    yield decoder.decode();
  }finally{
    signal?.removeEventListener('abort',stop);
    stop();reader.releaseLock();
  }
}
async function json(response,signal){
  let text='';
  for await(const part of chunks(response,signal))text+=part;
  return parse(text);
}
async function* events(response,signal,ndjson=false){
  if(!ndjson&&response.headers.get('Content-Type')?.includes('application/json')){
    yield await json(response,signal);return;
  }
  let buffer='',data=[];
  for await(const chunk of chunks(response,signal)){
    buffer+=chunk;
    const lines=buffer.split('\n');buffer=lines.pop();
    for(const raw of lines){
      const line=raw.replace(/\r$/,'');
      if(ndjson){if(line.trim())yield parse(line);continue}
      if(line.startsWith('data:'))data.push(line.slice(5).trimStart());
      if(!line&&data.length){
        const entry=data.join('\n');data=[];
        if(entry==='[DONE]')return;
        if(entry)yield parse(entry);
      }
    }
  }
  if(ndjson&&buffer.trim())yield parse(buffer);
  else if(!ndjson&&(buffer.trim()||data.length))throw Error('The event stream ended during a message. Inspect the last successful step before continuing.');
}

function readCard(card,url){
  const sameOrigin=entry=>{
    try{
      const rpc=new URL(entry.url);
      return rpc.origin===new URL(url).origin&&!rpc.username&&!rpc.password&&!rpc.search&&!rpc.hash;
    }catch{return false}
  };
  const legacy=card.protocolVersion?.startsWith('0.3')&&(!card.preferredTransport||card.preferredTransport==='JSONRPC');
  const iface=card.supportedInterfaces?.find(i=>i.protocolBinding==='JSONRPC'&&i.protocolVersion==='1.0'&&sameOrigin(i))??
    (legacy&&sameOrigin(card)?{url:card.url,protocolVersion:'0.3'}:null);
  if(!iface||typeof card.name!=='string'||!card.name.trim())throw Error('A2A requires an Agent Card with a same-origin JSON-RPC 1.0 or 0.3 interface.');
  const extensions=card.capabilities?.extensions??[];
  if(extensions.some(e=>e.required&&e.uri!==extension))throw Error('A2A agent requires an unsupported extension.');
  const tools=extensions.some(e=>e.uri===extension);
  return {model:'',models:[],name:card.name,details:'A2A '+iface.protocolVersion+' · '+(tools?'Studio tools negotiated':'Chat only · agent has no Studio tools extension'),
    agent:{version:iface.protocolVersion,rpc:iface.url,tenant:iface.tenant,tools,stream:card.capabilities?.streaming===true}};
}
export async function verifyProvider(config){
  const {info,base}=source(config),adapter=protocols[info.id],signal=config.signal;
  const url=adapter.discover===null?config.url:base+adapter.discover;
  const data=await json(await request(config,url,signal),signal);
  if(!data||typeof data!=='object')throw Error('Expected model metadata or an Agent Card.');
  return {provider:info.id,endpoint:base,name:info.label,...adapter.metadata(data,config)};
}
function modelList(data,config,native){
  const ids=native?data.models?.map(m=>m.name??m.model):data.data?.map(m=>m.id);
  const models=[...new Set((ids??[]).filter(id=>typeof id==='string'&&id.trim()))];
  if(!models.length)throw Error('No models advertised. Load a chat model on the server and verify again.');
  let model=config.model?.trim()||models[0];
  if(native&&!models.includes(model)&&models.includes(model+':latest'))model+=':latest';
  if(!models.includes(model))throw Error('Model unavailable. Choose a listed model such as '+models.slice(0,3).join(', ')+'.');
  return {model,models,details:models.length+' model'+(models.length===1?'':'s')+' found. Tool use depends on the selected model and server.'};
}

// Normalized messages use OpenAI Chat Completions roles and stringified arguments.
// Native Ollama accepts objects, uses tool_name and may require thinking history.
function ollamaMessage(message){
  if(message.role==='tool')return {role:'tool',tool_name:message.name,content:message.content};
  if(!message.tool_calls)return message;
  return {...message,tool_calls:message.tool_calls.map(call=>({type:'function',
    function:{name:call.function.name,arguments:parse(call.function.arguments)}}))};
}
function openaiMessage(message){
  if(message.role==='tool')return {role:'tool',tool_call_id:message.tool_call_id,content:message.content};
  return message;
}
async function chat(config,{messages,tools,signal,onText}){
  const {base,info}=source(config),native=info.id==='ollama';
  const payload={model:config.verified.model,stream:true,messages:messages.map(native?ollamaMessage:openaiMessage),tools};
  const response=await request(config,base+(native?'/api/chat':'/chat/completions'),signal,payload,
    {Accept:native?'application/x-ndjson':'text/event-stream'});
  const calls=new Map();
  let content='',thinking='',finished=false;
  for await(const entry of events(response,signal,native)){
    if(entry.error)throw Error('AI service rejected this request. Check the model, tool support and context size.');
    const choice=entry.choices?.[0],delta=native?entry.message:choice?.delta??choice?.message;
    const reason=native?entry.done_reason:choice?.finish_reason;
    if(reason&&!['tool_calls','stop'].includes(reason))throw Error('Model output stopped early. Request a shorter answer or increase available context.');
    if(typeof delta?.content==='string'){content+=delta.content;onText(delta.content)}
    if(native&&typeof delta?.thinking==='string')thinking+=delta.thinking;
    for(const item of delta?.tool_calls??[]){
      const index=native?calls.size:item.index??(choice.message?calls.size:0);
      if(!Number.isSafeInteger(index)||index<0||item.type&&item.type!=='function')throw Error('Unsupported tool call format.');
      const call=calls.get(index)??{type:'function',id:'',function:{name:'',arguments:''}};
      if(item.id){
        if(call.id&&call.id!==item.id)throw Error('Conflicting tool call IDs. Check server streaming support.');
        call.id=item.id;
      }
      const fn=item.function;
      if(fn?.name&&fn.name!==call.function.name)call.function.name+=fn.name;
      if(fn?.arguments!=null)call.function.arguments+=typeof fn.arguments==='string'?fn.arguments:JSON.stringify(fn.arguments);
      calls.set(index,call);
      if(calls.size>32)throw Error('Too many calls in one reply. Ask for a smaller batch.');
    }
    if(native?entry.done:choice?.finish_reason){finished=true;break}
  }
  if(!finished)throw Error('The reply was interrupted. No calls from the incomplete reply ran. Check the connection and retry.');
  const ordered=[...calls].sort(([a],[b])=>a-b).map(([,call])=>call);
  for(const call of ordered)if(!call.id)call.id=crypto.randomUUID();
  return {role:'assistant',content,...(thinking&&ordered.length&&{thinking}),...(ordered.length&&{tool_calls:ordered})};
}

function wait(signal){
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},1200);
    function stop(){clearTimeout(timer);reject(signal.reason)}
    signal.addEventListener('abort',stop,{once:true});
  });
}
async function a2a(config,{messages,tools,signal,onText,onStatus},state){
  const {agent}=config.verified,legacy=agent.version==='0.3',id=()=>crypto.randomUUID();
  const headers={'A2A-Version':agent.version,...(agent.tools&&{'A2A-Extensions':extension})};
  const taskId=state.taskId,contextId=state.contextId;
  const last=messages.at(-1),parts=[];
  if(last.role==='user')parts.push({text:last.content,...(legacy&&{kind:'text'})});
  if(agent.tools){
    const results=[];
    for(let i=messages.length-1;i>=0&&messages[i].role==='tool';i--){
      const {name,tool_call_id,content}=messages[i];
      results.unshift({id:tool_call_id,name,result:parse(content)});
    }
    parts.push({...(legacy&&{kind:'data'}),data:{nebula:{tools,results}}});
  }
  const message={parts,contextId,taskId,messageId:id(),role:legacy?'user':'ROLE_USER',...(legacy&&{kind:'message'}),
    ...(agent.tools&&{extensions:[extension]})};
  async function* rpc(method,params,stream=false,abort=signal){
    const requestId=id();
    const response=await request(config,agent.rpc,abort,{jsonrpc:'2.0',id:requestId,method,
      params:{...params,...(agent.tenant&&{tenant:agent.tenant})}},{...headers,...(stream&&{Accept:'text/event-stream'})});
    const records=stream?events(response,abort):[await json(response,abort)];
    for await(const record of records){
      if(record.id!==requestId||record.jsonrpc!=='2.0'||record.error||!record.result)throw Error('A2A rejected the request or returned a mismatched response.');
      yield record.result;
    }
  }
  let content='',status='',reply,artifact=false;
  function append(text){if(text){content+=text;onText(text)}}
  function consume(result){
    const item=result.task??result.statusUpdate??result.artifactUpdate??result.message??result;
    if(item.contextId&&state.contextId&&item.contextId!==state.contextId)throw Error('A2A conversation changed. Start a new chat to continue safely.');
    if((item.taskId||item.id)&&state.taskId&&(item.taskId??item.id)!==state.taskId)throw Error('Unexpected A2A task ID.');
    if(item.contextId)state.contextId=item.contextId;
    if(item.taskId||item.id)state.taskId=item.taskId??item.id;
    if(item.status){
      status=item.status.state?.replace(/^TASK_STATE_/,'').toLowerCase().replaceAll('_','-');
      reply=item.status.message;
      onStatus('Agent · '+status);
    }else if(item.parts){reply=item;status='completed'}
    for(const file of item.artifact?[item.artifact]:artifact?[]:item.artifacts??[]){
      for(const part of file.parts??[])if(typeof part.text==='string'){append(part.text);artifact=true}
    }
  }
  try{
    const method=agent.stream?(legacy?'message/stream':'SendStreamingMessage'):(legacy?'message/send':'SendMessage');
    for await(const result of rpc(method,{message},agent.stream)){
      consume(result);
      if(status&&!['submitted','working'].includes(status))break;
    }
    while(state.taskId&&['submitted','working'].includes(status)){
      await wait(signal);
      for await(const result of rpc(legacy?'tasks/get':'GetTask',{id:state.taskId}))consume(result);
    }
  }catch(error){
    if(signal.aborted&&state.taskId&&!config.signal?.aborted){
      const abort=AbortSignal.timeout(3000);
      const cancel=config.signal?AbortSignal.any([abort,config.signal]):abort;
      try{await rpc(legacy?'tasks/cancel':'CancelTask',{id:state.taskId},false,cancel).next()}catch{/* Best effort only. */}
      state.taskId=undefined;
    }
    throw error;
  }
  if(status!=='input-required')state.taskId=undefined;
  if(!['completed','input-required'].includes(status))throw Error('Agent did not complete the request. Verify the task and service authorization.');
  const calls=[];
  for(const part of reply?.parts??[]){
    if(typeof part.text==='string')append((content?'\n':'')+part.text);
    const tool=part.data?.nebula?.call;
    if(tool&&agent.tools&&reply.extensions?.includes(extension)&&reply.role===(legacy?'agent':'ROLE_AGENT')){
      calls.push({type:'function',id:tool.id,function:{name:tool.name,arguments:JSON.stringify(tool.arguments)}});
    }
  }
  return {role:'assistant',content,...(calls.length&&{tool_calls:calls})};
}
export function providerClient(config){
  const {base}=source(config);
  if(config.verified?.endpoint!==base||config.verified?.provider!==config.provider)
    throw Error('Verify the selected AI service before opening chat.');
  const {provider,url,token,verified,fetch,signal}=config;
  const endpoint={provider,url,token,verified,fetch,signal};
  let state={};
  return {
    usesTools:config.verified.agent?.tools??true,
    complete:options=>protocols[provider].complete(endpoint,options,state),
    clear(){state={}}
  };
}
