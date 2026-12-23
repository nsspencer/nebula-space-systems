// Exercise the installed agent's MCP client without starting a model turn.
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {execFileSync,spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as wait} from 'node:timers/promises';

export async function exerciseRelay(url,token,inspect){
  const home=await mkdtemp(resolve('.orbital-cache/lan-codex-'));
  const env={...process.env,CODEX_HOME:home,NEBULA_AGENT_TOKEN:token};
  for(const k of ['OPENAI_API_KEY','CODEX_API_KEY','OPENAI_BASE_URL'])delete env[k];
  const exe=process.platform==='win32'?'codex.exe':'codex';
  const options={env,cwd:home,windowsHide:true};
  execFileSync(exe,['mcp','add','nebula','--url',url,'--bearer-token-env-var','NEBULA_AGENT_TOKEN'],{...options,timeout:10000});
  const child=spawn(exe,['app-server','--listen','stdio://'],{...options,stdio:['pipe','pipe','ignore']});
  const pending=new Map(),send=data=>child.stdin.write(JSON.stringify(data)+'\n');
  let n=0;
  createInterface({input:child.stdout}).on('line',raw=>{
    const message=JSON.parse(raw);
    if(message.method&&message.id!=null)return send({id:message.id,error:{code:-32601,message:'No interactive requests'}});
    pending.get(message.id)?.(message);
  });
  const rpc=(method,params)=>new Promise((resolve,reject)=>{
    const id=++n,timer=setTimeout(()=>{pending.delete(id);reject(Error('Codex timed out on '+method))},30000);
    pending.set(id,reply=>{
      pending.delete(id);
      clearTimeout(timer);pending.delete(id);
      if(reply.error)reject(Error('Codex '+method+' failed with code '+reply.error.code));
      else resolve(reply.result);
    });
    send({method,id,params});
  });
  try{
    await rpc('initialize',{clientInfo:{name:'nebula_test',version:'1'},capabilities:{experimentalApi:true}});
    send({method:'initialized',params:{}});
    const {thread}=await rpc('thread/start',{ephemeral:true,cwd:home,sandbox:'read-only',approvalPolicy:'never'});
    const threadId=thread.id;
    let names=[];
    for(let i=0;i<15&&!names.length;i++){
      const {data}=await rpc('mcpServerStatus/list',{threadId,serverName:'nebula'});
      names=Object.keys(data.find(item=>item.name==='nebula')?.tools??{});
      if(!names.length)await wait(350);
    }
    async function call(tool,args={}){
      const result=await rpc('mcpServer/tool/call',{server:'nebula',threadId,tool,arguments:args});
      const reply=result.structuredContent??JSON.parse(result.content[0].text);
      assert.equal(reply.ok,true,tool+' '+JSON.stringify(reply.error));return reply;
    }
    if(inspect)return await inspect(call,names);
    assert.ok(names.includes('of_live')&&names.includes('of_commands')&&!names.includes('of_export'),'Codex did not discover the authorized tools');
    const {revision,data}=await call('of_status');
    assert.equal(data.scenario.name,'Coastal test');
    assert.equal((await call('of_live')).data.selected,'point:lab');
    const document={version:1,commands:[{action:'rename',id:'@scenario',name:'Codex relay review'}]};
    await call('of_commands',{mode:'preview',revision,document});
    await call('of_commands',{mode:'commit',revision,document});
    console.log('Codex app-server reached the LAN relay with',names.length,'authorized tools. Live selection, preview and commit passed.');
  }finally{child.stdin.end();if(child.exitCode===null)child.kill()}
}
