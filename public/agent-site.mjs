import {automationTools} from './automation-tools.mjs';

export const siteAvailable=(doc=document)=>typeof doc.modelContext?.registerTool==='function';
export async function connectSite({session,signal,doc=document,onStatus}){
  if(!siteAvailable(doc))throw Error('This tab has no WebMCP support. Use a compatible browser agent, LAN service or MCP relay.');
  const registry=doc.modelContext,life=new AbortController(),registered=[];
  function close(){
    if(life.signal.aborted)return;
    life.abort();
    for(const name of registered)try{registry.unregisterTool?.(name)}catch{}
    session.close();
  }
  signal.addEventListener('abort',close,{once:true});
  const tools=automationTools().filter(t=>session.grants.includes(t.scope));
  let first=true;
  const ready=(async()=>{
    for(const {name,description,inputSchema,outputSchema,annotations} of tools){
      signal.throwIfAborted();
      await registry.registerTool({name,description,inputSchema,outputSchema,annotations:{readOnlyHint:annotations.readOnlyHint},
        async execute(args={},context={}){
          life.signal.throwIfAborted();
          const abort=context?.signal??(context instanceof AbortSignal?context:null);
          if(first){first=false;onStatus?.('Site tools • Received a browser agent request')}
          return session.call(name,args,{signal:abort?AbortSignal.any([abort,life.signal]):life.signal});
        }
      },{signal:life.signal});
      registered.push(name);
    }
    signal.throwIfAborted();
  })();
  try{registry.waitForToolsUntil?.(ready);await ready}
  catch(error){close();throw error}
  return {close,count:registered.length};
}
