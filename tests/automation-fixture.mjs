// Operator pairing uses the UI once. Every subsequent analysis call is
// transported via a real stdio MCP child, with no direct Studio access.
import {start} from '../server.mjs';
import {openAutomation} from '../agent-client.mjs';
import {chromium} from 'playwright-core';
import {launchOptions} from './live-navigation-fixture.mjs';
import assert from 'node:assert/strict';
export async function automationFixture({agentOnly=process.env.NEBULA_TEST_AGENT_ONLY==='yes'}={}){
  const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:!agentOnly});
  let browser,client;
  const errors=[];
  const close=async()=>{client?.close();await browser?.close();await app.close()};
  try{
    browser=await chromium.launch(launchOptions);
    client=await openAutomation({origin:app.url});
    if(process.env.NEBULA_VERIFY_SCHEMA==='yes'){
      const {validateToolReply,summary}=await import('../sdk/validate.mjs');
      const call=client.call;
      client.call=async(name,...args)=>validateToolReply(name,await call(name,...args));
      process.once('exit',()=>console.log('MCP envelopes checked',JSON.stringify(summary())));
    }
    const bridge=await client.pairing();
    const page=await browser.newPage({viewport:{width:1440,height:970},serviceWorkers:'block'});
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(16000);
    await page.route('**/*',r=>{
      const req=r.request(),u=new URL(req.url());
      if(u.origin==='http://127.0.0.1:'+bridge.port&&['/poll','/reply','/pair','/progress','/close'].includes(u.pathname))return r.continue();
      if(u.origin!==app.url||!['GET','HEAD'].includes(req.method())||u.pathname==='/api/studio-study'){
        errors.push(req.method()+' '+u.pathname);return r.abort();
      }
      return r.continue();
    });
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
    await page.goto(app.url+'/?mode=analysis'+(agentOnly?'&tool=agent&earthMemory=compact':''),{waitUntil:'domcontentloaded'});
    const panel=page.locator('#of-pair');
    // Agent links open the modal asynchronously after DOMContentLoaded.
    if(agentOnly)await panel.waitFor();
    async function connect(grants=['write','run','export'],mode='independent'){
      if(!await panel.isVisible())await page.locator('#st-start-automation').click();
      await panel.locator('[name=provider]').selectOption('bridge');
      await panel.locator('[name=collaboration]').selectOption(mode);
      const {port,code}=await client.pairing();
      await panel.locator('[name=port]').fill(String(port));
      await panel.locator('[name=code]').fill(code);
      for(const grant of ['write','run','export'])await panel.locator('[name='+grant+']').setChecked(grants.includes(grant));
      await panel.getByRole('button',{name:'Connect locally'}).click();
      await page.waitForFunction(()=>!document.querySelector('#of-connected').hidden||
        /failed|invalid|error|refused|expected/i.test(document.querySelector('#of-pair [role=status]').textContent));
      assert.equal(await page.locator('#of-connected').isVisible(),true,await panel.locator('[role=status]').innerText());
    }
    async function disconnect(){
      if(!await panel.isVisible())await page.locator('#of-connected').click();
      await panel.locator('[data-revoke]').click();
      const stop=Date.now()+5000;
      while((await client.pairing()).paired){
        if(Date.now()>stop)throw Error('Still paired');
        await new Promise(r=>setTimeout(r,30));
      }
    }
    return {client,page,connect,disconnect,errors,close};
  }catch(e){await close();throw e}
}
