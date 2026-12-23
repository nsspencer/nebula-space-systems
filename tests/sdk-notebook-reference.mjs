// Replay sdk/notebook.py's exact report through the Studio analysis worker
// without starting a UI, fetching external data or posting to a server.
import {registerHooks} from 'node:module';
import {createInterface} from 'node:readline';
import {createAutomationSession} from '../public/automation-session.mjs';
const aliases=new Map([['/assets/satellite.mjs','satellite.js'],['/assets/astronomy.mjs','astronomy-engine']]);
const hook=registerHooks({resolve:(key,ctx,next)=>next(aliases.get(key)??key,ctx)});
globalThis.self={};
await import('../public/automation-worker.mjs').finally(()=>hook.deregister());
const worker=async(data,signal,notify)=>{
  let reply;
  self.postMessage=message=>{
    signal.throwIfAborted();
    if('progress' in message)notify?.(message);
    else reply=message;
  };
  await self.onmessage({data:structuredClone(data)});
  if(reply.failure)throw Error(reply.failure.message);
  return reply.result;
};
const session=createAutomationSession({worker,grants:['read','run','write']});
const call=async(name,args={})=>{
  const reply=await session.call(name,args);
  if(!reply.ok)throw Error(name+' '+JSON.stringify(reply.error));
  return reply;
};
async function collect(tool,args){
  const {data:{id:job}}=await call(tool,args);
  const {data}=await call('of_wait',{job});
  if(data.state!=='complete')throw Error(JSON.stringify(data));
  const rows=[];
  let offset=0,summary;
  while(offset!==null){
    const page=(await call('of_results',{job,offset,count:40})).data;
    if(page.quality?.some(row=>Object.keys(row).length))throw Error('Unexpected mask in the synthetic look-angle fixture.');
    summary=page.summary;
    offset=page.next;
    rows.push(...page.rows);
  }
  return {job,summary,rows};
}
try{
  const {data:{rows}}=await call('of_catalog',{section:'examples'});
  const {scenario,document}=rows.find(s=>s.title==='Look angle report');
  const {revision}=await call('of_new',{...scenario,revision:(await call('of_status')).revision});
  await call('of_commands',{mode:'preview',revision,document});
  await call('of_commands',{mode:'commit',revision,document});
  const {job,summary,rows:samples}=await collect('of_run',{request:{id:'angles',stepSeconds:10}});
  const {summary:{stats}}=await collect('of_query',{job,column:'el',percentiles:[5,50,95]});
  const index=summary.table.columns.findIndex(c=>c.id==='el');
  const elevations=samples.map(row=>Array.isArray(row)?row[index]:row.el);
  console.log(JSON.stringify({percentiles:stats.percentiles,elevations}));
  // Test-only adapter. No listening socket, network access or script execution.
  if(process.argv.includes('--sdk-test')){
    for await(const line of createInterface({input:process.stdin})){
      const {name,args}=JSON.parse(line);
      console.log(JSON.stringify(await session.call(name,args)));
    }
  }
}finally{session.close()}
