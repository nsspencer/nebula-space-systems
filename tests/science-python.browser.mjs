import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {start} from '../server.mjs';
import {policies} from '../hosting/disconnected.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {executablePath} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const policy=policies(await readFile('public/index.html','utf8'),{allowSharing:false});
let browser;
const external=[],requests=[],errors=[];
try{
  browser=await chromium.launch({executablePath,args:['--disable-gpu','--js-flags=--optimize-for-size']});
  const page=await browser.newPage({serviceWorkers:'block'});
  let corrupt=false,missingPolicy=false;
  await page.context().route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==app.url){external.push(url.origin);return route.abort()}
    requests.push(url.pathname);
    if(corrupt&&url.pathname.startsWith('/science-python/'))return route.fulfill({body:'stale'});
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>',headers:{'Content-Security-Policy':policy.document}});
    if(url.pathname==='/science-python-frame'){
      const reply=await route.fetch();
      if(missingPolicy)return route.fulfill({contentType:'text/html',
        body:(await reply.text()).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,''),
        headers:{'Content-Security-Policy':policy.document}});
      return route.fulfill({response:reply,headers:{...reply.headers(),'Content-Security-Policy':policy.document}});
    }
    return route.continue();
  });
  await page.goto(app.url+'/');
  // Verify the actual opaque frame and its worker CSP before the Python
  // wrapper removes API handles. A data: probe cannot contact any host.
  const probe=await page.evaluate(async()=>{
    const f=document.createElement('iframe'),channel=new MessageChannel();
    f.setAttribute('sandbox','allow-scripts');f.src='/science-python-frame';
    try{return await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('CSP probe failed to boot')),5000);
      channel.port1.onmessage=({data})=>{
        if(data==='ready'){
          const module=new Blob([`
          self.onmessage=async()=>{
            let network=false,storage=false;
            try{await fetch('data:text/plain,probe');network=true}catch{}
            try{await indexedDB.databases();storage=true}catch{}
            const bytes=new TextEncoder().encode(JSON.stringify({network,storage,origin:self.origin}));
            postMessage(bytes.buffer,[bytes.buffer]);
          };`],{type:'text/javascript'});
          channel.port1.postMessage({module,limit:512,request:{files:{}}});
        }else{
          clearTimeout(timer);
          if(data.error)reject(Error(data.error));
          else resolve(JSON.parse(new TextDecoder().decode(data.data)));
        }
      };
      f.onload=()=>f.contentWindow.postMessage('nebula-science-1','*',[channel.port2]);
      document.body.append(f);
    })}finally{channel.port1.close();f.remove()}
  });
  assert.deepEqual(probe,{network:false,storage:false,origin:'null'});
  // Chromium reports the intentional CSP violation as a worker error.
  // All real runs must remain free of page errors.
  page.on('pageerror',e=>errors.push(e.message));
  const denied=await page.evaluate(async()=>{
    const {runPython}=await import('/science-python.mjs');
    const args={source:'def analyze(inputs,parameters): return {"x":1}'};
    const result=[];
    for(const [settings,authorize] of [[{},undefined],[{},()=>false],[{packages:['not-bundled']},()=>true],[{memoryMiB:1},()=>true]]){
      try{await runPython({...args,...settings},{authorize});result.push('unexpected')}
      catch(e){result.push(e.code)}
    }
    return result;
  });
  assert.deepEqual(denied,['DENIED','DENIED','UNSUPPORTED_DEPENDENCY','PYTHON_MEMORY']);
  assert.equal(requests.filter(x=>x.startsWith('/science-python/')).length,0);
  corrupt=true;
  assert.equal(await page.evaluate(async()=>{
    const {runPython}=await import('/science-python.mjs');
    try{await runPython({source:'def analyze(inputs,parameters): return {"x":7}'},{authorize:()=>true})}
    catch(e){return e.code}
  }),'PYTHON_ASSET');
  corrupt=false;
  missingPolicy=true;
  assert.equal(await page.evaluate(async()=>{
    const {runPython}=await import('/science-python.mjs');
    try{await runPython({source:'def analyze(inputs,parameters): return {"x":7}',packages:[]},{authorize:()=>true})}
    catch(e){return e.code}
  }),'PYTHON_SANDBOX');
  missingPolicy=false;
  const value=await page.evaluate(async()=>{
    const {runPython}=await import('/science-python.mjs');
    return runPython({source:`
import numpy as np
import scipy.stats as stats
import pandas as pd
import js

def analyze(inputs, parameters):
    t = np.arange(5)
    y = column(inputs['observations'], 'y')
    test = pd.Series(column(inputs['observations'], 'quality')).isna().sum()
    slope, intercept, *_ = stats.linregress(t, y)
    residual = y - (slope*t + intercept)
    blocked = ['Worker','SharedWorker','fetch','XMLHttpRequest','WebSocket','crypto','indexedDB','caches','localStorage','document','BroadcastChannel','postMessage']
    assert not any(hasattr(js, name) for name in blocked)
    return {'residual':residual,'rms':np.sqrt(np.mean(residual**2)),'missing':test}
`,packages:['numpy','pandas','scipy'],timeoutMs:25000,
      inputs:{observations:{columns:[{id:'y'},{id:'quality'}],rows:[[11,1],[11,3],[14,0],[15,0],[19,1]],
        quality:[{}, {quality:'excluded'}, {quality:'missing'}, {}, {}]}}},
    {authorize:()=>true});
  });
  assert.deepEqual(value.outputs.residual,[1,-1,0,-1,1]);
  assert.equal(value.outputs.missing,2);
  assert.ok(Math.abs(value.outputs.rms-Math.sqrt(.8))<1e-12);
  const frames=()=>requests.filter(p=>p==='/science-python-frame').length;
  const first=frames();
  const stream=await page.evaluate(async()=>{
    const {runPythonStream}=await import('/science-python.mjs');
    const {currentJobs}=await import('/compute-queue.mjs');
    const args={source:`
total = 0
def analyze(inputs, parameters):
    global total
    total += inputs["x"] * parameters["gain"]
    return {"sum": total}
`,packages:[]};
    const rows=[],grants=[];
    async function* batches(){
      for(let i=1;i<=3;i++){
        if(rows.length!==i-1)throw Error('Reading a page before its predecessor finished');
        yield {inputs:{x:i},parameters:{gain:i}};
      }
    }
    await runPythonStream(args,batches(),{count:3,authorize:plan=>{
      grants.push(plan.batchIndex);
      return plan.count===3&&plan.parameters.gain===plan.batchIndex+1;
    },onBatch:async result=>{rows.push(result.outputs.sum)}});
    const refused=[];
    try{
      await runPythonStream(args,[1,4,3].map(x=>({inputs:{x},parameters:{gain:x}})),
        {count:3,authorize:plan=>plan.parameters.gain<=3,onBatch:result=>refused.push(result.outputs.sum)});
    }catch(e){refused.push(e.code)}
    if(currentJobs().length||document.querySelector('iframe'))throw Error('Worker or reservation leaked');
    return {rows,grants,refused};
  });
  assert.deepEqual(stream,{rows:[1,5,14],grants:[0,1,2],refused:[1,'DENIED']});
  assert.equal(frames()-first,2);
  // Exercise the chunked SHA-256 fallback used when disconnected HTTP
  // clients do not expose SubtleCrypto. The isolated worker is unchanged.
  await page.evaluate(()=>{Object.defineProperty(crypto,'subtle',{value:undefined,configurable:true})});
  const pipeline=await page.evaluate(async()=>{
    const {freezeDataset,scriptDataset}=await import('/science-data.mjs');
    const {freshScience,withDataset,definitionOf}=await import('/science-model.mjs');
    const {computeAnalysis}=await import('/science-execution.mjs');
    const file=await freezeDataset({version:1,name:'observations',columns:[{id:'n',unit:'s'}],
      rows:[[2],[4],[8],[10],[11]]},{pageRows:2});
    const model=withDataset(freshScience(),'obs','Observations',file);
    const d=definitionOf({version:1,id:'sum',name:'Sum',engine:'python',mode:'stream',source:`
total = 0
def analyze(inputs, parameters):
    global total
    total += sum(row[0] for row in inputs['obs']['rows'])
    return {'running': total}
`,inputs:[{id:'obs',dataset:'obs'}],outputs:[{id:'running',columns:[{id:'total',unit:'s'}]}]});
    let approvals=0;
    const result=await computeAnalysis(model,d,{signal:new AbortController().signal,progress(){},guard(){},
      authorize:plan=>++approvals===1&&plan.count===3,revision:1,
      limits:{outputBytes:1024,bufferBytes:1048576,timeoutMs:15000}});
    const data=await scriptDataset(result.files[result.run.outputs[0].digest]);
    return {rows:data.rows,approvals};
  });
  await page.evaluate(()=>{delete crypto.subtle});
  assert.deepEqual(pipeline,{rows:[[6],[24],[35]],approvals:1});
  assert.equal(frames()-first,3);
  const beforeStudy=requests.filter(p=>p.startsWith('/science-python/')).length;
  const study=await page.evaluate(async()=>{
    const {freezeDataset,scriptDataset}=await import('/science-data.mjs');
    const {freshScience,withDataset,withDefinition,validateScience}=await import('/science-model.mjs');
    const {evaluateChain,freshness}=await import('/science-execution.mjs');
    const file=await freezeDataset({version:1,name:'observations',columns:[{id:'n',unit:'s'}],
      rows:[[1],[2],[3],[4]]},{pageRows:2});
    const model=withDefinition(withDataset(freshScience(),'obs','Observations',file),
      {version:1,id:'weighted',name:'Weighted sum',engine:'python',mode:'stream',source:`
import builtins, random
assert not hasattr(builtins, 'previous_case')
assert random.random() == 0.8444218515250481
builtins.previous_case = True
seen, total = 0, 0
def analyze(inputs, parameters):
    global seen, total
    data = inputs['obs']['rows']
    seen += len(data)
    total += sum(row[0] for row in data)
    return {'score': total * parameters['weight'] if seen == 4 else {'rows': []}}
`,inputs:[{id:'obs',dataset:'obs'}],parameters:[{id:'weight',value:1,min:0,max:2}],
        outputs:[{id:'score',kind:'scalar',columns:[{id:'value',unit:'s'}]}]});
    const study={mode:'grid',variables:[{id:'weight',values:[1,2]}],
      objective:{output:'score',column:'value',direction:'max'}};
    let approvals=0;
    const ctx={signal:new AbortController().signal,progress(){},guard(){},revision:1,keys:freshness(()=>null),
      authorize:plan=>{approvals++;return plan.count===4&&plan.sweep.count===2&&plan.inputs[0].snapshot===file.sha256},
      limits:{outputBytes:8192,bufferBytes:1048576,timeoutMs:20000}};
    const first=await evaluateChain(model,'weighted',{...ctx,study});
    const saved=validateScience(JSON.parse(JSON.stringify(first.model)),{deep:true});
    const replay=await evaluateChain(saved,'weighted',{...ctx,replay:saved.runs[0]});
    const data=await scriptDataset(saved.files[first.run.outputs[0].digest]);
    return {rows:data.rows,approvals,feasible:first.run.feasible,best:first.run.best.value,
      identical:first.run.outputs[0].digest===replay.run.outputs[0].digest};
  });
  assert.deepEqual(study,{rows:[['case1',1,10,true,false],['case2',2,20,true,true]],
    approvals:2,feasible:2,best:20,identical:true});
  assert.equal(frames()-first,7);
  // One five-file package download for each two-case study. No per-case fetch.
  assert.equal(requests.filter(p=>p.startsWith('/science-python/')).length-beforeStudy,10);
  const stop=await page.evaluate(async()=>{
    const {runPython,estimatePython}=await import('/science-python.mjs');
    const {currentJobs}=await import('/compute-queue.mjs');
    const result=[];
    const run=async(opts,cancel=false)=>{
      const control=new AbortController();
      const settings={packages:[],source:'def analyze(inputs,parameters): return {"x":7}',
        memoryMiB:768,automaticMemory:true,...opts};
      const budget=estimatePython(settings).budgetMiB;
      let held=false;
      try{
        const {outputs}=await runPython(settings,
          {authorize:()=>true,signal:control.signal,onProgress:(fraction,stage)=>{
            if(currentJobs()[0]?.estimatedMiB!==budget)throw Error('Unexpected memory reservation');
            if(cancel&&stage==='Running analysis'){
              if(cancel==='queue')currentJobs()[0].stop();
              else control.abort();
              held=!!currentJobs().length;
            }
          }});
        result.push(outputs.x);
      }catch(e){result.push(e.name==='AbortError'?e.name:e.code)}
      if(cancel&&!held)throw Error('Reservation released before teardown');
      if(currentJobs().length||document.querySelector('iframe'))throw Error('Worker or reservation leaked');
    };
    await run({timeoutMs:1});
    await run({source:'def analyze(inputs,parameters): return {"x":sum(range(1000000))}'},true);
    await run({},'queue');
    await run({source:'def analyze(inputs,parameters): return {"x":"x"*2400}',outputBytes:512});
    await run({source:'def analyze(inputs,parameters): return {"constructor":0}'});
    await run({});
    return result;
  });
  assert.deepEqual(stop,['PYTHON_TIMEOUT','AbortError','AbortError','PYTHON_EXECUTION','PYTHON_OUTPUT',7]);
  assert.deepEqual(external,[]);
  assert.deepEqual(errors,[]);
  assert.ok(requests.every(p=>p==='/'||p.startsWith('/science-python')||p.endsWith('.mjs')),requests.join(', '));
  console.log({probe,denied,stop,stream,pipeline,study},value);
}finally{
  await browser?.close();await app.close();
}
