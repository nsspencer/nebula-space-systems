// Browser transport contract, independent of the Studio presentation layer.
// Actual Chrome enforces cross-origin preflight here. No network interception.
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {PassThrough} from 'node:stream';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {launchOptions} from './live-navigation-fixture.mjs';
import {startBridge} from '../bridge.mjs';
import {automationTools} from '../public/automation-tools.mjs';

const pages=[];
async function fixture(){
  const server=createServer((req,res)=>{
    res.writeHead(200,{'Content-Type':'text/html'});
    res.end('<!doctype html><title>Transport check</title>');
  });
  pages.push(server);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
}
const input=new PassThrough(),output=new PassThrough();
const frames=createInterface({input:output})[Symbol.asyncIterator]();
async function rpc(id,method,params={}){
  params._meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}};
  input.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
  let timer;
  try{
    const read=await Promise.race([frames.next(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Missing MCP response.')),5000);
    })]);
    const reply=JSON.parse(read.value);
    assert.equal(reply.id,id);
    return reply.result;
  }finally{clearTimeout(timer);}
}
let bridge,browser;
try{
  const [allowed,other]=await Promise.all([fixture(),fixture()]);
  bridge=await startBridge({origin:allowed,port:0,input,output});
  const {structuredContent:status}=await rpc('probe','tools/call',{name:'orbital_pairing'});
  assert.equal(status.origin,allowed);
  assert.equal(status.port,bridge.port);
  browser=await chromium.launch(launchOptions);
  const tab=await browser.newPage({serviceWorkers:'block'});
  const pair=()=>tab.evaluate(async({port,code,tools})=>{
    const base='http://127.0.0.1:'+port;
    let token=code;
    window.request=async(action,body={})=>{
      const response=await fetch(base+'/'+action,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
      if(!response.ok)return {status:response.status};
      return response.json();
    };
    try{
      const data=await window.request('pair',{tools});
      if(!data.token)return 'rejected';
      token=data.token;
      return 'connected';
    }catch(e){return e.name;}
  },{port:bridge.port,code:status.code,tools:automationTools()});
  await tab.goto(other);
  assert.equal(await pair(),'TypeError');
  await tab.goto(allowed);
  assert.equal(await pair(),'connected');
  const pull=tab.evaluate(()=>window.request('poll'));
  const answer=rpc('id-π','tools/call',{name:'of_status',arguments:{}});
  const request=await pull;
  assert.equal(request.name,'of_status');
  assert.notEqual(request.id,'id-π');
  const result={mission:'Télémétrie',scope:'read'};
  const ack=await tab.evaluate(({id,result})=>window.request('reply',{id,result}),{id:request.id,result});
  assert.equal(ack.ok,true);
  const received=await answer;
  assert.deepEqual(received.structuredContent,result);
  assert.deepEqual(JSON.parse(received.content[0].text),result);
  assert.equal((await tab.evaluate(()=>window.request('close'))).ok,true);
  assert.equal((await tab.evaluate(()=>window.request('poll'))).status,401);
  const after=await rpc(3,'tools/call',{name:'of_status'});
  assert.equal(after.structuredContent.code,'PAIR_REQUIRED');
  console.log('Chrome',browser.version(),'denied a different loopback origin, paired the configured origin, relayed a Unicode fixture and revoked access.');
}finally{
  await browser?.close();
  bridge?.close();
  input.end();output.end();
  for(const page of pages){page.close();page.closeAllConnections();}
}
