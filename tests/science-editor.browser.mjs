import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {fitExample,fitData} from '../public/science-contract.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,disconnect,close,errors}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const text=label=>editor.locator('textarea[aria-label="'+label+'"]');
const field=key=>editor.locator('input[name="'+key+'"]');
const status=message=>editor.locator('.sd-notice').filter({hasText:message}).waitFor();
const reveal=async label=>{
  const heading=editor.locator('summary').filter({hasText:label});
  if(!await heading.locator('..').getAttribute('open').then(value=>value!==null))await heading.click();
};
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const change=args=>call('of_custom',{...args,commit:true,revision});
const downloads=[];
page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/science-python/'))downloads.push(r.url())});
try{
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Analysis recovery',revision});
  await change({mode:'capture',id:'sample',dataset:fitData()});
  const definition=fitExample();
  await change({mode:'define',definition});
  const open=()=>page.locator('[data-science=trend]').click();
  await open();
  await reveal('Trade & uncertainty studies');
  await text('Study specification').fill('{"unfinished":[');
  await reveal('Resource limits');
  await field('Seconds').fill('twelve');
  await reveal('Output schema');
  await text('Output schema').fill('[{"id":');
  await click('Library');await click('Definition');
  await change({mode:'define',definition:{...definition,id:'other',name:'Separate analysis'}});
  await click('Close Custom Analysis');
  await open();await status('Recovered local draft');
  assert.equal(await text('Study specification').inputValue(),'{"unfinished":[');
  assert.equal(await field('Seconds').inputValue(),'twelve');
  assert.equal(await text('Output schema').inputValue(),'[{"id":');
  await change({mode:'define',definition:{...definition,name:'New version'}});
  await status('edited elsewhere');
  await click('Save');await status('changed elsewhere');
  page.once('dialog',d=>d.accept());
  await click('Reload latest');
  assert.equal(await field('Name').inputValue(),'New version');

  const study={mode:'grid',variables:[{id:'order',min:1,max:3,steps:3}],
    objective:{output:'rms',column:'value',direction:'min'},constraints:[]};
  await reveal('Trade & uncertainty studies');
  await text('Study specification').fill(JSON.stringify(study));
  await reveal('Resource limits');
  await field('Seconds').fill('90.25');
  await field('Memory (MiB)').fill('256');
  await editor.locator('select[name="Failed input checks"]').selectOption('block');
  await click('Save');await status('saved in this scenario');
  const {definition:saved}=await call('of_custom',{mode:'inspect',id:'trend'});
  assert.deepEqual(saved.defaults,{study,limits:{timeoutMs:90250,memoryMiB:256}});
  assert.equal(saved.failurePolicy,'block');
  await disconnect();
  if(await page.locator('#of-pair').isVisible())await page.locator('#of-pair [data-hide]').click();
  await click('Close Custom Analysis');await open();
  assert.deepEqual(JSON.parse(await text('Study specification').inputValue()),study);
  assert.equal(await field('Seconds').inputValue(),'90.25');
  assert.equal(await page.locator('.science-consent').count(),0);
  assert.deepEqual(downloads,[]);assert.deepEqual(errors,[]);
  console.log('Recovered invalid raw fields, protected concurrent edits, reopened saved defaults after disconnect. No Python downloads.');
}finally{await close()}
