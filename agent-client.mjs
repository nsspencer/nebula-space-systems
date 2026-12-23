// Thin stdio reference client. This process handles framing and pairing, never
// loads Studio or runs a numerical kernel. MCP hosts can launch bridge.mjs directly.
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
import {fileURLToPath,pathToFileURL} from 'node:url';

// Optional streaming helpers for MCP clients. No file paths or host resources
// are accepted. The caller supplies a Blob, bytes or text and controls the sink.
async function transferCommand(client,args,signal){
  const result=await client.call('of_transfer',args,{signal});
  if(!result.ok){
    const error=result.error??result;
    throw Object.assign(Error(error.message??'Transfer request failed.'),error);
  }
  return result.data;
}
export async function uploadArtifact(client,kind,input,{transfer,signal,onProgress}={}){
  if(kind==='portable'&&typeof input==='string')throw Error('Use a Blob or Uint8Array for a binary OFP1 archive.');
  if(!(input instanceof Blob||input instanceof Uint8Array||typeof input==='string'))throw Error('Supply a Blob, Uint8Array or UTF-8 text.');
  const file=input instanceof Blob?input:new Blob([input]);
  const digest=createHash('sha256');
  for(let i=0;i<file.size;i+=262144){
    signal?.throwIfAborted();
    const bytes=Buffer.from(await file.slice(i,i+262144).arrayBuffer());
    digest.update(bytes);
    onProgress?.({stage:'hash',offset:i+bytes.length,bytes:file.size});
  }
  const sha256=digest.digest('hex');
  let state=await transferCommand(client,transfer?{action:'status',transfer}:
    {action:'begin',kind,bytes:file.size,sha256},signal);
  if(state.direction!=='upload'||state.kind!==kind||state.sha256!==sha256||state.bytes!==file.size)
    throw Error('The upload handle does not match the supplied file.');
  const id=state.transfer;
  onProgress?.({stage:'upload',...state});
  while(state.offset<file.size){
    signal?.throwIfAborted();
    const {offset,chunkBytes}=state;
    if(!Number.isSafeInteger(chunkBytes)||chunkBytes<1||chunkBytes>262144)throw Error('Invalid chunk size.');
    const bytes=Buffer.from(await file.slice(offset,offset+chunkBytes).arrayBuffer());
    state=await transferCommand(client,{action:'append',transfer:id,offset,base64:bytes.toString('base64')},signal);
    if(state.offset!==offset+bytes.length)throw Error('Unexpected upload offset.');
    onProgress?.({stage:'upload',...state});
  }
  const result=await transferCommand(client,{action:'finish',transfer:id},signal);
  if(!result.ready||result.sha256!==sha256||result.offset!==file.size)throw Error('Upload verification failed.');
  return result;
}

// Write to a staging sink. Publish only after this promise resolves, when the
// entire byte count and SHA-256 digest have been checked independently.
export async function downloadArtifact(client,descriptor,write,{signal,onProgress}={}){
  const {transfer,bytes,sha256,direction}=descriptor;
  if(direction!=='download'||!Number.isSafeInteger(bytes)||bytes<0||!transfer||!sha256||typeof write!=='function')
    throw Error('Supply a chunked export descriptor and a byte sink.');
  let offset=0;
  const digest=createHash('sha256');
  while(offset<bytes){
    signal?.throwIfAborted();
    const part=await transferCommand(client,{action:'read',transfer,offset},signal);
    const chunk=Buffer.from(part.base64,'base64');
    const end=offset+chunk.length;
    if(part.offset!==offset||part.transfer!==transfer||part.sha256!==sha256||part.bytes!==bytes||
      !chunk.length||end>bytes||part.next!==(end===bytes?null:end))throw Error('Unexpected download range.');
    digest.update(chunk);
    await write(chunk,offset);
    offset=end;
    onProgress?.({stage:'download',transfer,offset,bytes});
  }
  signal?.throwIfAborted();
  if(digest.digest('hex')!==sha256)throw Error('Artifact checksum mismatch. Discard staged bytes.');
  return {transfer,sha256,bytes};
}

export async function openAutomation({origin='http://127.0.0.1:4173',port=0}={}){
  const child=spawn(process.execPath,[fileURLToPath(new URL('./bridge.mjs',import.meta.url)),'--origin',origin,'--port',String(port)],
    {stdio:['pipe','pipe','inherit'],windowsHide:true});
  let sequence=0,ended=false;
  const awaiting=new Map();
  const end=reason=>{
    ended=true;
    for(const task of awaiting.values())task.reject(reason);
    awaiting.clear();
  };
  child.once('exit',code=>end(Error('MCP transport exited ('+code+').')));
  child.once('error',end);
  child.stdin.on('error',end);
  createInterface({input:child.stdout}).on('line',line=>{
    let message;
    try{message=JSON.parse(line)}catch{end(Error('Invalid MCP response.'));return}
    if(!awaiting.has(message.id))return;
    const task=awaiting.get(message.id);awaiting.delete(message.id);
    message.error?task.reject(Error(message.error.message)):task.resolve(message.result);
  });
  function send(method,params,id){
    if(ended)throw Error('MCP connection closed.');
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n');
  }
  async function rpc(method,params={},signal){
    signal?.throwIfAborted();
    const id=++sequence;
    function cancel(){
      const task=awaiting.get(id);
      if(!task)return;
      awaiting.delete(id);
      send('notifications/cancelled',{requestId:id});
      task.reject(signal.reason);
    }
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      return await new Promise((resolve,reject)=>{
        awaiting.set(id,{resolve,reject});
        send(method,params,id);
      });
    }finally{awaiting.delete(id);signal?.removeEventListener('abort',cancel)}
  }
  const close=()=>{if(!ended){child.stdin.end();end(Error('Client closed.'))}};
  const call=async(name,args={},options={})=>{
    const reply=await rpc('tools/call',{name,arguments:args},options.signal);
    return reply.structuredContent??JSON.parse(reply.content[0].text);
  };
  try{
    const info=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Nebula Space Systems agent client',version:'1'}});
    send('notifications/initialized',{});
    return {info,call,tools:async()=> (await rpc('tools/list')).tools,pairing:()=>call('orbital_pairing'),close};
  }catch(error){close();throw error}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const client=await openAutomation({origin:process.argv[2]});
  try{
    const pair=await client.pairing();
    process.stderr.write('Open '+pair.origin+'/?mode=analysis → AI session. Port '+pair.port+' · code '+pair.code+'\n');
    process.stderr.write('Enter JSON lines such as {"name":"of_status"}. Use {"list":true} to see all tools.\n');
    for await(const line of createInterface({input:process.stdin})){
      try{
        const request=JSON.parse(line);
        console.log(JSON.stringify(request.list?await client.tools():await client.call(request.name,request.arguments)));
      }catch(error){console.log(JSON.stringify({error:error.message}))}
    }
  }finally{client.close()}
}
