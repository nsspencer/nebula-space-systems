import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const click=(name,parent=editor)=>parent.getByRole('button',{name,exact:true}).click();
const status=message=>editor.locator('.sd-notice').filter({hasText:message}).waitFor();
const plots=editor.locator('.sci-figure');
const plot=plots.first(),other=plots.nth(1);
const input=(name,parent=editor)=>parent.locator('input[name="'+name+'"]');
let revision;
async function call(name,args){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
async function exported(format,host){
  const ready=page.waitForEvent('download');
  await click('Save '+format,host);
  const file=await ready;
  const chunks=[];
  for await(const chunk of await file.createReadStream())chunks.push(chunk);
  await file.delete();
  return Buffer.concat(chunks);
}
try{
  page.setDefaultTimeout(12000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  const start=Date.UTC(2026,0,1);
  await call('of_new',{revision,start,end:start+600000,epoch:start,name:'Linked observations'});
  const dataset={version:1,kind:'array',name:'Signal residuals',shape:[2,3,4],axes:[
    {id:'epoch',type:'time',unit:'ms',values:[start,start+60000]},
    {id:'north',unit:'km',values:[10,20,40]},
    {id:'east',unit:'km',values:[8,20,35,50]}],
  columns:[{id:'value',type:'number',unit:'m'}],rows:Array.from({length:24},(_,i)=>[i-6])};
  await call('of_custom',{revision,commit:true,mode:'capture',id:'sample',dataset});
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Custom Analysis/}).click();
  await click('Results');
  await click('Scientific plots');
  await plot.locator('img').waitFor();
  await click('Next slice');
  await editor.locator('.sci-picked').filter({hasText:'00:01:00'}).waitFor();
  await click('Add linked plot');
  await other.locator('img').waitFor();
  assert.equal(await other.locator('select[name="Plot type"]').inputValue(),'surface');
  await plot.locator('img').click();
  const index=Number(await input('Selected row').inputValue());
  assert.ok(index>=12&&index<24);
  await input('Azimuth (°)',other).fill('53');await input('Azimuth (°)',other).press('Tab');
  const svg=(await exported('SVG',other)).toString();
  assert.match(svg,/Az 53°/);assert.ok(svg.includes('Row '+index));
  const png=await exported('PNG',plot);
  assert.equal(png.subarray(1,4).toString(),'PNG');
  assert.equal(png.readUInt32BE(16),960);
  await click('Save style',plot);await status('Saved this plot');
  await click('Save style',other);
  await other.getByRole('button',{name:'Forget saved style'}).waitFor();
  const saved=await call('of_custom',{mode:'figure',id:'sample',includeAxes:true});
  assert.equal(saved.figure.selection,index);
  assert.equal(saved.figure.slice,1);
  assert.ok(saved.svg.includes('Row '+index));
  await click('Results');await click('Scientific plots');
  await other.locator('img').waitFor();
  assert.equal(await input('Azimuth (°)',other).inputValue(),'53');
  assert.equal(Number(await input('Selected row').inputValue()),index);
  await click('Forget saved style',other);await status('Removed the saved style');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({index,svg:svg.length,png:png.length,linked:true,restored:true}));
}finally{await close()}
