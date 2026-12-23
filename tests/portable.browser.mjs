// Exercise the shipped Windows executable and assets, with no installed model.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const exe=join(process.env.NSS_PORTABLE||'output/Nebula-Portable','Start Nebula.exe');
const errors=[],calls=[],mission='Portable station test';
let browser,page,child,studio,finishReply,deniedRequests=0;

async function listen(server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
}
function startup(launcher){
  const lines=createInterface({input:launcher.stdout});
  let timer;
  return new Promise((resolve,reject)=>{
    timer=setTimeout(()=>reject(Error('Portable launcher did not print its URL')),30000);
    launcher.once('error',reject);
    launcher.once('exit',code=>reject(Error('Portable launcher exited with '+code)));
    lines.once('line',url=>resolve(url.trim()));
  }).finally(()=>{clearTimeout(timer);lines.close()});
}

const sink=createServer((req,res)=>{deniedRequests++;res.end()});
const model=createServer(async(req,res)=>{
  try{
    assert.equal(req.headers.origin,studio);
    res.setHeader('Access-Control-Allow-Origin',studio);
    res.setHeader('Access-Control-Allow-Headers','Content-Type');
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
    calls.push(req.method+' '+req.url);
    if(req.url==='/api/tags'){res.end(JSON.stringify({models:[{name:'station'}]}));return}
    assert.equal(req.url,'/api/chat');
    const chunks=[];
    for await(const part of req)chunks.push(part);
    const {model,stream,messages,tools}=JSON.parse(Buffer.concat(chunks));
    assert.equal(model,'station');
    assert.equal(stream,true);
    assert.ok(tools.some(t=>t.function.name==='of_new'));
    res.setHeader('Content-Type','application/x-ndjson');
    const line=(message,done)=>JSON.stringify({message,done})+'\n';
    const last=messages.at(-1);
    if(last.role==='user'){
      const revision=messages[0].content.match(/Last observed revision ([^.]+)/)?.[1];
      assert.ok(revision);
      const args={name:mission,start:1797292800000,end:1797296400000,revision};
      res.end(line({content:'',tool_calls:[{function:{name:'of_new',arguments:args}}]},true));
    }else{
      assert.equal(last.tool_name,'of_new');
      assert.equal(JSON.parse(last.content).ok,true);
      // The browser must render the first delta before the final one is sent.
      res.write(line({content:'Mission created'},false));
      finishReply=()=>res.end(line({content:' in Studio.'},true));
    }
  }catch(error){errors.push(error.message);res.writeHead(500);res.end()}
});

try{
  const allowed=await listen(model),denied=await listen(sink);
  child=spawn(exe,['--no-browser','--port','0','--allow-origin',allowed],
    {windowsHide:true,stdio:['ignore','pipe','inherit']});
  studio=await startup(child);
  assert.match(studio,/^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
  browser=await chromium.launch(launchOptions);
  const context=await browser.newContext({viewport:{width:1152,height:760},reducedMotion:'reduce',serviceWorkers:'block'});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if([studio,allowed,denied].includes(url.origin)||['blob:','data:'].includes(url.protocol))return route.continue();
    errors.push('Unexpected request to '+url.origin);
    return route.abort();
  });
  await context.routeWebSocket('**/*',socket=>{errors.push('Unexpected socket '+socket.url());return socket.close()});
  page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',res=>{if(res.status()>=400)errors.push(res.status()+' '+res.url())});
  page.on('console',message=>{
    if(/content.security.policy|violates.*directive/i.test(message.text())&&!message.text().includes(denied))
      errors.push(message.text().slice(0,250));
  });
  const panel=page.locator('#of-pair'),field=selector=>panel.locator(selector);
  await page.goto(studio+'/?mode=analysis&tool=agent&earthMemory=compact',{waitUntil:'domcontentloaded'});
  await page.locator('#of-pair, #startup[data-offline-error]').waitFor();
  assert.ok(await panel.isVisible(),'Studio did not open Connect AI');
  assert.match(await page.locator('#offline-summary').textContent(),/offline/i);
  assert.match(await page.locator('#offline-sources').textContent(),/Space weather/);
  assert.deepEqual(calls,[],'Opening Studio contacted the model');
  assert.deepEqual(errors,[]);

  await field('[name=provider]').selectOption('ollama');
  await field('[name=collaboration]').selectOption('live');
  await field('[name=review]').check();
  await field('[name=endpoint]').fill(denied);
  await field('[data-verify]').click();
  await field('[data-diagnostics]').filter({hasText:/policy does not allow this origin/i}).waitFor();
  // Allow this probe through Playwright. CSP must prevent the actual request
  // even without the app's origin check, independently of CORS.
  assert.equal(await page.evaluate(async url=>{
    try{await fetch(url,{mode:'no-cors'});return 'sent'}catch{return 'blocked'}
  },denied),'blocked');
  assert.equal(deniedRequests,0);

  await field('[name=endpoint]').fill(allowed);
  await field('[data-verify]').click();
  await field('[data-diagnostics]').filter({hasText:'1 model found'}).waitFor();
  assert.equal(await field('[name=model]').inputValue(),'station');
  assert.deepEqual(calls,['GET /api/tags']);
  await field('[type=submit]').click();
  const chat=page.locator('.nebula-chat');
  await chat.locator('textarea').fill('Create a mission called '+mission+'.');
  await chat.locator('.nc-primary').click();
  await page.locator('.ai-consent p').filter({hasText:mission}).waitFor();
  const scenario=page.locator('#st-scenario').filter({hasText:mission});
  assert.equal(await scenario.count(),0,'Studio changed before approval');
  await page.locator('.ai-consent [value=allow]').click();
  await scenario.waitFor();
  const reply=chat.locator('.nc-assistant');
  await reply.filter({hasText:'Mission created'}).waitFor();
  assert.equal(await chat.locator('.nc-state').textContent(),'Receiving reply');
  finishReply();
  await chat.locator('.nc-state').filter({hasText:'Reply complete'}).waitFor();
  assert.match(await reply.textContent(),/Mission created in Studio\./);
  await chat.getByRole('button',{name:'Disconnect'}).click();
  await page.locator('#of-connected').waitFor({state:'hidden'});
  assert.deepEqual(calls,['GET /api/tags','GET /api/tags','POST /api/chat','POST /api/chat']);
  assert.equal(deniedRequests,0);
  assert.deepEqual(errors,[]);
  console.log('Portable Studio passed offline startup, origin restrictions, approved live mission creation and streaming Ollama chat.');
}catch(error){
  console.error('Portable browser errors',errors,'model requests',calls);
  if(page&&!page.isClosed())console.error('Studio',await page.locator(
    '#startup, #of-pair [role=status], #of-pair [data-diagnostics], .nc-error, .nc-state').allTextContents().catch(()=>[]));
  throw error;
}finally{
  try{await browser?.close()}
  finally{
    if(child?.pid&&child.exitCode===null)child.kill();
    model.close();sink.close();
  }
}
