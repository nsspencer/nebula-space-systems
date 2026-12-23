import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {join,resolve} from 'node:path';
import {request} from 'node:http';
import {existsSync} from 'node:fs';
import {copyFile,readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {agentPolicy} from '../public/agent-policy.mjs';
import {personalPolicy,offlinePolicy,policies,assemble} from '../hosting/disconnected.mjs';

const root=resolve(process.env.NSS_PORTABLE||'output/Nebula-Portable');
const launcher=join(root,'Start Nebula.exe');
const skip=process.platform!=='win32'||(!existsSync(launcher)&&!process.env.NSS_PORTABLE&&!process.env.npm_lifecycle_event?.includes('test:portable'));
const win=(name,fn)=>test(name,{skip},fn);

test('personal settings support standard loopback AI while managed settings remain closed',async()=>{
  const personal=personalPolicy(),p=agentPolicy(personal);
  for(const [provider,port] of [['ollama',11434],['lmstudio',1234],['vllm',8000],['bridge',4174]]){
    const url='http://127.0.0.1:'+port;
    assert.equal(typeof p.authorize({provider,url}),'function');
    assert.throws(()=>agentPolicy(offlinePolicy()).authorize({provider,url}),/disabled/);
  }
  assert.ok(personal.allowedOrigins.every(o=>['127.0.0.1','localhost'].includes(new URL(o).hostname)));
  assert.throws(()=>p.authorize({provider:'ollama',url:'http://localhost:9999'}),/policy/);
  assert.throws(()=>p.authorize({provider:'openai',url:'https://api.example.org/v1'}),/policy/);
  assert.throws(()=>offlinePolicy({personalLauncher:true}),/Invalid offline/);
  await assert.rejects(assemble({personal:true,policy:'unused.json'}),/never both/);
});

async function start(t,...args){
  const child=spawn(launcher,['--no-browser','--port','0',...args],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let errors='';
  child.stderr.on('data',s=>errors+=s);
  t.after(async()=>{if(child.exitCode===null&&child.pid){const done=once(child,'exit');child.kill();await done}});
  const out=createInterface({input:child.stdout});
  const timer=setTimeout(()=>child.kill(),30000);
  try{
    const result=await Promise.race([once(out,'line'),once(child,'exit').then(()=>{throw Error('Launcher failed: '+errors)})]);
    assert.match(result[0],/^http:\/\/127\.0\.0\.1:\d+$/);
    return result[0];
  }finally{clearTimeout(timer);out.close()}
}

const get=async(base,path)=>{const r=await fetch(base+path);assert.equal(r.status,200,path);return r.text()};
async function settings(base){
  const src=await get(base,'/agent-settings.mjs');
  return JSON.parse(src.slice('export const agentSettings='.length).trim().slice(0,-1));
}
function status(base,path,headers={},method='GET'){
  return new Promise((resolve,reject)=>{
    request(base,{path,method,headers,agent:false},res=>{res.resume();resolve(res.statusCode)}).on('error',reject).end();
  });
}

win('asInvoker binary, manifest-backed files only and strict loopback request checks',async t=>{
  const binary=await readFile(launcher);
  assert.ok(binary.includes('asInvoker'));
  assert.ok(!binary.includes('requireAdministrator'));
  const base=await start(t);
  assert.deepEqual(await settings(base),{...personalPolicy(),personalLauncher:true});
  assert.equal(await status(base,'/inspect'),200);
  assert.equal(await status(base,'/feeds/pack.json'),200);
  assert.equal(await status(base,'/headers.json'),404);
  assert.equal(await status(base,'/www/agent-settings.mjs'),404);
  assert.equal(await status(base,'/../headers.json'),400);
  assert.equal(await status(base,'/%2e%2e/headers.json'),400);
  assert.equal(await status(base,'/',{Host:'other.lan'}),403);
  assert.equal(await status(base,'/',{Origin:'https://other.lan'}),403);
  assert.equal(await status(base,'/',{'Sec-Fetch-Site':'cross-site'}),403);
  assert.equal(await status(base,'/',{},'POST'),405);
  assert.equal(await status(base,'/',{Origin:base},'HEAD'),200);
});

win('per-run service matches the browser policy and leaves the site and workers unchanged',async t=>{
  const url='https://models.internal:8443/v1';
  const base=await start(t,'--service','openai',url);
  const config=await settings(base);
  assert.equal(agentPolicy(config).preset('openai'),url);
  assert.equal(config.personalLauncher,true);
  delete config.personalLauncher;
  const expected=policies(await get(base,'/'),offlinePolicy(config));
  for(const [path,which] of [['/','document'],['/worker.mjs','worker'],['/inspection-worker.mjs','sandbox']]){
    const r=await fetch(base+path,{method:'HEAD'});
    assert.equal(r.headers.get('content-security-policy'),expected[which]);
  }
  assert.doesNotMatch(await readFile(join(root,'site/www/agent-settings.mjs'),'utf8'),/models\.internal/);
});

win('launcher rejects untrusted services and credentials before binding a socket',()=>{
  for(const url of ['https://example.org','http://models.internal','https://10.0.0.1.example.com',
    'http://127.0.0.1:0','https://172.32.0.1','https://192.168.1.256','https://0177.0.0.1',
    'https://private.local@public.example','https://models.lan/v1?token=abc','http://localhost:1234/#key',
    'https://*.local','https://models.internal/../private','https://foo.lan\r\nx:bad']){
    const p=spawnSync(launcher,['--no-browser','--port','0','--service','openai',url],
      {windowsHide:true,encoding:'utf8',timeout:5000});
    assert.equal(p.error,undefined);
    assert.equal(p.status,1,url);
    assert.equal(p.stdout,'');
    assert.ok(!p.stderr.includes(url));
  }
});

win('launcher will not serve a different bundle or policy',async t=>{
  const temp=await mkdtemp(join(root,'../portable-check-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  await mkdir(join(temp,'site'));
  const exe=join(temp,'Start Nebula.exe');
  await copyFile(launcher,exe);
  await writeFile(join(temp,'site/SHA256SUMS'),'different inventory\n');
  const result=spawnSync(exe,['--no-browser','--port','0'],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(result.status,1);
  assert.match(result.stderr,/different bundle/);
});
