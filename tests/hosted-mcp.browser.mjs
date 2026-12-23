// Opt-in. Test the standalone release in a disposable browser and Codex
// home. No user configuration, real user data or model turn is needed.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {unzipSync} from '../node_modules/three/examples/jsm/libs/fflate.module.js';
import {resolve,join,isAbsolute} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';
import {preview} from '../hosting/preview.mjs';
import {webOrigin} from '../bridge.mjs';
import {codexConfig} from '../public/codex-vscode.mjs';
guardGraphics(import.meta.url);
const live=process.env.NEBULA_CHECK_LIVE==='yes';
const extension=process.env.NEBULA_VSCODE_CODEX;
const executable=process.env.NEBULA_VSCODE;
const vscode=!!(extension||executable);
if(vscode)assert.ok(isAbsolute(extension??'') && isAbsolute(executable??''),
  'Set NEBULA_VSCODE_CODEX to the extension binary and NEBULA_VSCODE to the VS Code executable, both absolute paths');
const local=process.env.NEBULA_VSCODE_LOCAL==='yes';
if(local)assert.ok(vscode&&!live&&process.env.NEBULA_AGENT_MISSIONS!=='yes','Local export requires the VS Code profile without hosted assets');
const root=resolve(local?'.orbital-static':'.orbital-cache/pages-public');
const file=join(root,'nebula-mcp.mjs');
const home=await mkdtemp(resolve('.orbital-cache/codex-test-'));
const missions=process.env.NEBULA_AGENT_MISSIONS==='yes';
const skill='nebula-mission-analysis';
if(missions){
  const zip=await readFile(join(root,skill+'.zip'));
  assert.equal(createHash('sha256').update(zip).digest('hex'),(await readFile(join(root,skill+'.sha256'),'utf8')).split(' ')[0]);
  const archive=unzipSync(zip);
  for(const f of ['SKILL.md','agents/openai.yaml','references/tracking.json']){
    const dest=join(home,'skills',skill,f);
    await mkdir(resolve(dest,'..'),{recursive:true});
    await writeFile(dest,archive[skill+'/'+f]);
  }
}
const command=extension || (process.platform==='win32'?'codex.exe':'codex');
const env={...process.env,CODEX_HOME:home};
for(const k of ['OPENAI_API_KEY','CODEX_API_KEY','OPENAI_BASE_URL'])delete env[k];
const options={env,cwd:home,windowsHide:true};
let server=local?await preview(0,root):null;
const origin=server?.url??webOrigin;
const toml=vscode ? codexConfig({bridge:file,executable,origin:server?.url}) : '';
if(vscode){
  // Supply exactly the snippet the user copies. The extension launches
  // Code's runtime with no CLI registration or Node/desktop app on PATH.
  for(const k of Object.keys(env)){
    if(/^(PATH|ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_PATH|NEBULA_VSCODE(_CODEX)?)$/i.test(k))delete env[k];
  }
  env.PATH=home;
  await writeFile(join(home,'config.toml'),toml,{flag:'wx'});
}else{
  execFileSync(command,['mcp','add','nebula','--','node',file,'--port','0'],{...options,timeout:15000});
}
const cli=spawn(command,['app-server','--listen','stdio://'],{...options,stdio:['pipe','pipe','ignore']});
let sequence=0,threadId,browser;
const pending=new Map();
const send=msg=>cli.stdin.write(JSON.stringify(msg)+'\n');
createInterface({input:cli.stdout}).on('line',line=>{
  const response=JSON.parse(line);
  if(response.method && response.id!=null){
    send({id:response.id,error:{code:-32601,message:'No interactive requests allowed'}});
    return;
  }
  pending.get(response.id)?.(response);
});
function rpc(method,params){
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timer=setTimeout(()=>reject(Error('Timeout waiting for '+method)),25000);
    pending.set(id,r=>{
      clearTimeout(timer);pending.delete(id);
      if(r.error)reject(Error(method+': '+r.error.message.slice(0,160)));
      else resolve(r.result);
    });
    send({id,method,params});
  });
}
const validate=process.env.NEBULA_VERIFY_SCHEMA==='yes'?(await import('../sdk/validate.mjs')).validateToolReply:(_,v)=>v;
async function call(tool,args={}){
  const answer=await rpc('mcpServer/tool/call',{server:'nebula',threadId,tool,arguments:args});
  return validate(tool,answer.structuredContent??JSON.parse(answer.content[0].text));
}
try{
  await rpc('initialize',{clientInfo:{name:'nebula_qa',version:'1'},capabilities:{experimentalApi:true}});
  send({method:'initialized',params:{}});
  if(missions){
    const scan=await rpc('skills/list',{cwds:[home],forceReload:true});
    assert.ok(scan.data.some(group=>group.skills.some(s=>s.name===skill&&s.enabled!==false)),'Codex did not load the distributed skill');
    console.log('Codex discovered',skill);
  }
  const info=await rpc('thread/start',{ephemeral:true,cwd:home,sandbox:'read-only',approvalPolicy:'never'});
  threadId=info.thread.id;
  let tools=[];
  for(let i=0;i<12&&!tools.length;i++){
    const list=await rpc('mcpServerStatus/list',{threadId,serverName:'nebula'});
    const entry=list.data.find(s=>s.name==='nebula');
    if(i===11)console.log('Discovery failed',entry?.runtimeStatus,entry?.toolsError);
    tools=Object.keys(entry?.tools??{});
    if(!tools.length)await sleep(350);
  }
  console.log(vscode?'VS Code extension discovery (isolated PATH)':'Codex discovery',tools.length);
  assert.ok(tools.includes('orbital_pairing') && tools.includes('of_run'));
  const pairing=await call('orbital_pairing');
  assert.equal(pairing.origin,origin);
  assert.equal((await call('of_status')).code,'PAIR_REQUIRED');
  if(process.env.NEBULA_DISCOVERY_ONLY!=='yes'){
    browser=await chromium.launch(launchOptions);
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:890,height:650},reducedMotion:'reduce'});
    page.setDefaultTimeout(18000);
    if(!local)await page.context().grantPermissions(['local-network-access'],{origin});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message.slice(0,100)));
    if(!live&&!local){
      server=await preview(0,root);
      await page.route(webOrigin+'/**',async r=>{
        const u=new URL(r.request().url());
        const response=await r.fetch({url:server.url+u.pathname+u.search});
        try{await r.fulfill({response});}finally{await response.dispose();}
      });
    }
    await page.goto(origin+'/?mode=analysis&tool=agent&earthMemory=compact'+(vscode?'&client=vscode':''),{waitUntil:'domcontentloaded'});
    const panel=page.locator('#of-pair');
    await panel.waitFor();
    if(vscode){
      assert.equal(await panel.locator('[name=provider]').inputValue(),'vscode');
      assert.ok(await panel.locator('[data-vscode]').isVisible());
      assert.ok(await panel.locator('[data-setup]').isHidden());
      if(!live)await page.screenshot({path:'.orbital-cache/vscode-setup.jpg',quality:85});
      await panel.locator('[name=vsBridge]').fill(file);
      await panel.locator('[name=vsExecutable]').fill(executable);
      const snippet=panel.locator('[data-vs-config]');
      assert.ok(await snippet.isVisible());
      assert.equal((await snippet.textContent()).trim(),toml.trim());
    }else if(await panel.locator('[name=provider]').count()){
      await panel.locator('[name=provider]').selectOption('bridge');
    }
    if(await panel.locator('[name=collaboration]').count()){
      await panel.locator('[name=collaboration]').selectOption('independent');
    }
    if(!vscode)await panel.locator('[data-setup] summary').click();
    const link=panel.locator((vscode?'[data-vscode] ':'[data-setup] ')+'a[download="nebula-mcp.mjs"]');
    assert.ok(await link.isVisible());
    if(live||local){
      const response=await fetch(new URL(await link.getAttribute('href'),origin));
      assert.ok(response.ok);
      const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
      assert.equal(digest(Buffer.from(await response.arrayBuffer())),digest(await readFile(file)));
    }
    if(!vscode)await panel.locator('[data-setup] summary').click();
    else {
      await panel.locator('[data-vs-skip]').click();
      assert.ok(await panel.locator('[data-vs-prompt]').isVisible());
    }
    const connect=async(grants)=>{
      const {port,code}=await call('orbital_pairing');
      await panel.locator('[name=port]').fill(String(port));
      await panel.locator('[name=code]').fill(code);
      for(const grant of grants)await panel.locator('[name='+grant+']').check();
      await panel.locator('button[type=submit]').click();
      await page.waitForFunction(()=>!document.querySelector('#of-connected').hidden ||
        document.querySelector('#of-pair input[name=code]').value==='' && !document.querySelector('#of-pair button[type=submit]').disabled);
      assert.ok(await page.locator('#of-connected').isVisible(),await panel.locator('[role=status]').innerText());
    };
    const disconnect=async()=>{
      await panel.locator('[data-revoke]').click();
      for(let i=0;i<30&&(await call('orbital_pairing')).paired;i++)await sleep(100);
      assert.equal((await call('of_status')).code,'PAIR_REQUIRED');
    };
    await connect([]);
    if(vscode)assert.equal((await call('orbital_pairing')).schemaDrift,false);
    const first=await call('of_status');
    assert.deepEqual(first.data.grants,['read']);
    const catalog=(await call('of_catalog',{section:'examples'})).data;
    const {scenario,document}=catalog.rows.find(r=>r.title==='Look angle report');
    assert.equal((await call('of_new',{revision:first.revision,...scenario,name:'No permission'})).error.code,'DENIED');
    await disconnect();
    await connect(['write','run','export']);
    let revision;
    const run=async(name,args={})=>{
      const result=await call(name,args);
      assert.ok(result.ok,name+' '+JSON.stringify(result.error));
      revision=result.revision;
      return result.data;
    };
    run.revision=()=>revision;
    if(missions){
      assert.equal((await call('orbital_pairing')).schemaDrift,false);
      const {exerciseAgent}=await import('./agent-acceptance.mjs');
      await exerciseAgent(run,page);
    }
    const compact=await run('of_status',{compact:true});
    assert.ok(Array.isArray(compact.visible));
    await run('of_new',{revision,...scenario,name:'Launch review'});
    await run('of_commands',{revision,mode:'preview',document});
    await run('of_commands',{revision,mode:'commit',document});
    const quick=await run('of_run',{request:{id:'angles'},previewRows:5});
    const job=quick.id;
    assert.equal(quick.state,'complete');
    const data=await run('of_results',{job,count:5});
    assert.equal(data.total,361);
    assert.deepEqual(quick.preview.rows,data.rows);
    assert.equal(quick.preview.next,5);
    if(missions){
      const recipe=JSON.parse(await readFile(join(home,'skills',skill,'references/tracking.json'),'utf8'));
      await run('of_workflow',{mode:'validate',document:recipe});
      const {id}=await run('of_workflow',{mode:'start',document:recipe});
      for(let i=0;i<100;i++){
        const state=await run('of_workflow',{mode:'status',id});
        if(state.state==='complete')break;
        assert.equal(state.state,'running',JSON.stringify(state.error));
        await sleep(80);
      }
      const proof=await run('of_workflow',{mode:'result',id,step:'summary'});
      assert.equal(proof.data.valid,data.total);
      console.log('Skill recipe and interactive sample counts agree',data.total);
    }
    assert.match((await run('of_export',{kind:'csv',job,count:10})).text,/UTC/);
    assert.equal(await page.locator('canvas[data-earth-memory]').count(),0);
    console.log('Permissions, 361 samples and CSV passed without WebGL Earth');
    await panel.locator('[data-open]').click();
    await page.locator('#st-new').waitFor();
    await page.locator('#st-scenario').filter({hasText:'Launch review'}).waitFor();
    await page.locator('#of-connected').click();
    await disconnect();
    assert.equal(await panel.locator('input[name]:checked').count(),0);
    if(vscode){
      await panel.locator('[name=collaboration]').selectOption('live');
      await connect(['write']);
      const id='panel:objects';
      const current=async()=>(await run('of_live')).windows.find(w=>w.id===id);
      assert.ok(await current(),'Object tree missing from the live MCP session');
      await run('of_windows',{action:'minimize',id,revision});
      assert.equal((await current()).folded,true);
      await page.locator('#nss-shelf [data-restore-panel="panel:objects"]').waitFor({state:'attached'});
      await run('of_windows',{action:'restore',id,revision});
      assert.equal((await current()).folded,false);
      await disconnect();
      console.log('Extension controlled Studio panels through live MCP and revoked the second session');
    }
    await panel.locator('[data-hide]').first().click();
    assert.deepEqual(errors,[]);
    await mkdir('output/launch-review',{recursive:true});
    await page.screenshot({path:'output/launch-review/paired-studio.jpg',quality:80});
    console.log(live?'Live site':local?'Loopback export':'Candidate','Codex MCP access, 361 samples, CSV, Studio handoff and revocation OK');
  }
}finally{
  cli.stdin.end();
  await browser?.close();
  await server?.close();
  if(cli.exitCode===null)cli.kill();
}
