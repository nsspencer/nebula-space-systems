// Test-only, install the optional reference SDK cache from BRIDGE.md.
// Neither the standalone bridge nor the browser imports Ajv.
import {createRequire} from 'node:module';
import {automationTools} from '../public/automation-tools.mjs';
const require=createRequire(new URL('../.orbital-cache/mcp-check/verify.cjs',import.meta.url));
const Ajv=require('ajv/dist/2020').default;
const schemas=new Map(automationTools().map(t=>[t.name,t.outputSchema]));
const ajv=new Ajv({strict:false,allErrors:true});
const compiled=new Map(),counts=new Map();
export function validateToolReply(name,value){
  if(name==='orbital_pairing')return value;
  if(!schemas.has(name))throw Error('Unknown browser tool '+name);
  if(!compiled.has(name))compiled.set(name,ajv.compile(schemas.get(name)));
  const check=compiled.get(name);
  if(!check(value)){
    const issues=check.errors.filter(e=>e.schemaPath.startsWith('#/oneOf/'+(value.ok?0:value.error?1:2)+'/'));
    throw Error(name+' output contract: '+ajv.errorsText(issues.length?issues:check.errors));
  }
  counts.set(name,(counts.get(name)??0)+1);
  return value;
}
export function summary(){return Object.fromEntries(counts)}
if(import.meta.main){
  const assert=(await import('node:assert/strict')).default;
  for(const [name,schema] of schemas){
    assert.ok(!Array.isArray(schema.oneOf[0].properties.data.type),name+' is missing its response schema');
    ajv.compile(schema);
    validateToolReply(name,{ok:false,version:1,revision:'v1',error:{code:'DENIED',message:'grant required'}});
    validateToolReply(name,{code:'PAIR_REQUIRED',message:'Connect first'});
  }
  const {createAutomationSession}=await import('../public/automation-session.mjs');
  const {summarize}=await import('../public/automation-query.mjs');
  const {chunkFor}=await import('../public/automation-reports.mjs');
  const session=createAutomationSession({grants:['read','write','run'],worker:async(input,signal,emit)=>{
    if(input.type==='query')return summarize(input,emit);
    emit({progress:1,chunk:chunkFor([[0,1],[1000,3]],0),total:2});
    return {total:2,table:{time:'t',columns:[{id:'t',type:'time'},{id:'distance',type:'number',unit:'km'}]}};
  }});
  const call=async(name,args)=>{
    const reply=validateToolReply(name,JSON.parse(JSON.stringify(await session.call(name,args))));
    assert.equal(reply.ok,true,JSON.stringify(reply.error));return reply;
  };
  try{
    const {revision}=await call('of_status');
    await call('of_new',{revision,name:'Contracts',start:0,end:60000});
    await call('of_catalog',{section:'tools',count:1});
    const {data:{id:job}}=await call('of_run',{request:{id:'test'}});
    await call('of_wait',{job});
    for(const name of ['of_query','of_validate']){
      const args={job,column:'distance',...(name==='of_validate'?{maximum:3}:{buckets:1,percentiles:[50]})};
      const estimate=await call(name,{...args,estimate:true});
      assert.equal(estimate.data.rows,2);
      assert.throws(()=>validateToolReply(name,{...estimate,data:{...estimate.data,rows:'2'}}),/output contract/);
      const {data:{id}}=await call(name,args);
      await call('of_wait',{job:id});
      const {data:{summary}}=await call('of_results',{job:id});
      assert.equal(summary.stats.mean,2);
    }
  }finally{session.close();}
  console.log(schemas.size+' output schemas compiled and error variants verified. Session and analysis contracts passed.');
}
