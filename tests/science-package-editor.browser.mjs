import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const notice=editor.locator('.sd-notice');
const status=message=>notice.filter({hasText:message}).waitFor({timeout:30000});
const field=name=>editor.locator('input[name="'+name+'"]');
const area=name=>editor.locator('textarea[aria-label="'+name+'"]');
const consent=page.locator('.science-consent');
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const assets=[];
page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/science-python/'))assets.push(r.url())});
try{
  page.setDefaultTimeout(12000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  const start=Date.UTC(2026,0,1);
  await call('of_new',{revision,start,end:start+600000,epoch:start,name:'Release review'});
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Custom Analysis/}).click();
  await click('Package example');
  await field('Package version').fill('1.2.0');
  await click('Lock environment');await status('Environment locked');
  await click('Review package');await status('Compatible package');
  await click('Save');await status('saved in this scenario');
  const pkg=async()=>(await call('of_custom',{mode:'package',id:'calibration'})).package;
  const saved=await pkg();
  assert.ok(saved.compatible);assert.equal(saved.definition.library.version,'1.2.0');
  assert.ok(saved.definition.library.lock.packages.numpy);
  assert.equal(saved.history.length,0);
  await click('Library');
  const downloaded=page.waitForEvent('download');
  await click('Export package');
  const download=await downloaded,parts=[];
  for await(const chunk of await download.createReadStream())parts.push(chunk);
  const bytes=Buffer.concat(parts),envelope=JSON.parse(bytes.toString('utf8'));
  assert.equal(envelope.digest,saved.digest);assert.deepEqual(envelope.definition,saved.definition);
  assert.deepEqual(Object.keys(envelope).sort(),['definition','digest','version']);
  assert.equal(assets.length,0,'Opening package information must not load a Python runtime');
  await click('Run test');
  await consent.waitFor();
  const text=await consent.textContent();
  assert.ok(text.includes(saved.definition.source));
  assert.ok(text.includes(saved.definition.library.modules[0].source));
  assert.equal(assets.length,0);
  await consent.getByRole('button',{name:'Allow this run'}).click();
  await status('Retained 1 run');
  assert.equal(await editor.locator('.sci-run table td').first().textContent(),'14');
  const {history}=await pkg();
  assert.equal(history.length,1);
  assert.deepEqual(history[0].tests,['unity']);assert.ok(history[0].current);
  await click('Library');
  await editor.locator('summary').filter({hasText:'Validation history · 1'}).waitFor();
  await click('Apply template');await status('Dashboard defaults saved');
  assert.equal((await call('of_custom',{mode:'list'})).views[0].settings.color,'#77ddec');
  await editor.locator('summary').filter({hasText:'Import a definition'}).click();
  envelope.definition.library.modules[0].source+='\n# modified';
  await area('Template JSON').fill(JSON.stringify(envelope));
  await click('Review definition');await status('digest or envelope changed');
  page.once('dialog',dialog=>dialog.accept());
  await editor.locator('input[aria-label="Template file"]').setInputFiles({
    name:download.suggestedFilename(),mimeType:'application/json',buffer:bytes
  });
  await status('Template loaded');
  await click('Review definition');
  assert.equal(await field('Package version').inputValue(),'1.2.0');
  assert.equal(await area('Module 1 source').inputValue(),saved.definition.library.modules[0].source);
  assert.equal(await consent.count(),0);
  assert.equal((await pkg()).history.length,1);
  assert.deepEqual(errors,[]);
  console.log('Package 1.2.0 · NumPy module 14° · named check and history · dashboard style · tamper rejection · passive file import');
}catch(error){
  console.error('Package editor',await notice.textContent({timeout:1000}).catch(()=>''),errors.slice(0,3));
  throw error;
}finally{await close()}
