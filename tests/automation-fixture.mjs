// Operator pairing uses the UI once. Every subsequent analysis call is
// transported via a real stdio MCP child, with no direct Studio access.
import {openAutomation} from '../agent-client.mjs';
import {chromium} from 'playwright-core';
import {launchOptions} from './live-navigation-fixture.mjs';
import assert from 'node:assert/strict';
export async function automationFixture({agentOnly=process.env.NEBULA_TEST_AGENT_ONLY==='yes',liveScience=false}={}){
  if(liveScience)assert.equal(agentOnly,true,'Live science tests use the agent-only workspace');
  const app=liveScience?await (await import('./science-production.mjs')).productionBridge():
    await (await import('../server.mjs')).start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:!agentOnly});
  let browser,client;
  const errors=[];
  const close=async()=>{try{client?.close();await browser?.close()}finally{await app.close()}};
  try{
    browser=await chromium.launch(liveScience?{executablePath:launchOptions.executablePath,args:['--disable-gpu','--js-flags=--optimize-for-size']}:launchOptions);
    client=await (liveScience?app.openAutomation:openAutomation)({origin:app.url});
    if(process.env.NEBULA_VERIFY_SCHEMA==='yes'){
      const {validateToolReply,summary}=await import('../sdk/validate.mjs');
      const call=client.call;
      client.call=async(name,...args)=>validateToolReply(name,await call(name,...args));
      process.once('exit',()=>console.log('MCP envelopes checked',JSON.stringify(summary())));
    }
    const bridge=await client.pairing();
    if(liveScience){
      assert.equal(bridge.origin,app.url);
      assert.equal((await client.call('of_status')).code,'PAIR_REQUIRED');
      const tools=await client.tools();
      for(const name of ['of_custom','of_results','of_wait'])assert.ok(tools.some(t=>t.name===name),'Missing '+name);
    }
    const page=await browser.newPage({viewport:{width:1440,height:970},serviceWorkers:'block'});
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(liveScience?45000:16000);
    if(liveScience)await page.context().grantPermissions(['local-network-access'],{origin:app.url});
    await (liveScience?page.context():page).route('**/*',r=>{
      const req=r.request(),u=new URL(req.url());
      if(u.origin==='http://127.0.0.1:'+bridge.port&&['POST','OPTIONS'].includes(req.method())&&
        ['/poll','/reply','/pair','/progress','/close'].includes(u.pathname))return r.continue();
      // The hosted app can attempt an optional off-origin catalog refresh.
      // Stay on the synthetic scenario and the site's own bundled catalog.
      if(liveScience&&u.origin!==app.url&&req.method()==='GET'&&u.pathname.startsWith('/feeds/'))return r.abort();
      if(u.origin!==app.url||!['GET','HEAD'].includes(req.method())||u.pathname==='/api/studio-study'){
        errors.push(req.method()+' '+u.pathname);return r.abort();
      }
      return r.continue();
    });
    if(!liveScience){
      await page.route('**/api/updates',r=>r.fulfill({status:204}));
      await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
      await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
    }
    await page.goto(app.url+'/?mode=analysis'+(agentOnly?'&tool=agent&earthMemory=compact':''),{waitUntil:'domcontentloaded'});
    const panel=page.locator('#of-pair');
    // Agent links open the modal asynchronously after DOMContentLoaded.
    if(agentOnly)await panel.waitFor();
    if(liveScience){
      assert.equal(new URL(page.url()).origin,app.url);
      assert.equal(await panel.locator('[data-setup] [download="nebula-mcp.mjs"]').getAttribute('href'),'/nebula-mcp.mjs');
    }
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
      if(liveScience)assert.equal((await client.pairing()).schemaDrift,false,'Hosted Studio and MCP tool schemas differ');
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
