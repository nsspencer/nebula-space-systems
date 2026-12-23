import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;return reply.data;
}
const q=s=>page.locator(s);
const designer=q('#sd-designer');
const click=name=>designer.getByRole('button',{name,exact:true}).click();
const edit=args=>call('of_custom',{...args,commit:true,revision});
try{
  await page.setViewportSize({width:1160,height:780});
  await connect(['write','run','export'],'live');
  await q('#of-pair [data-hide]').click();
  await call('of_status');
  const start=Date.UTC(2026,5,14),end=start+120000;
  await call('of_new',{start,end,epoch:start,name:'Earth observation opportunities',revision});
  const axes=[{id:'utc',type:'time',values:[start,end]},{id:'latitude',values:[-45,45],unit:'deg'},
    {id:'longitude',values:[-135,-45,45,135],unit:'deg'}];
  const dataset={version:1,name:'Synthetic imaging availability',columns:[{id:'coverage',unit:'%'}],
    rows:Array.from({length:16},(_,i)=>[4*i]),quality:Array.from({length:16},(_,i)=>i===2?{coverage:'excluded'}:i===12?{coverage:'missing'}:{})};
  await edit({mode:'capture',id:'weather',kind:'grid',shape:[2,2,4],axes,dataset});
  const definition={id:'imaging',name:'Imaging coverage',engine:'transform',version:1,inputs:[{id:'source',dataset:'weather'}],
    spec:{version:1},outputs:[{id:'field',kind:'grid',shape:[2,2,4],axes}]};
  await edit({mode:'define',definition});
  const {id:job}=await call('of_custom',{mode:'run',id:'imaging'});
  const info=await call('of_wait',{job});
  assert.equal(info.state,'complete',JSON.stringify(info.error));
  const {summary}=await call('of_results',{job});
  assert.deepEqual(summary.table.columns.map(c=>c.id),['coverage','utc','latitude','longitude']);
  await edit({mode:'retain',job});
  await disconnect();
  if(await q('#of-pair').isVisible())await q('#of-pair [data-hide]').click();
  await q('[data-science=imaging]').click();
  const editor=q('#sd-science');
  await editor.getByRole('button',{name:'Results',exact:true}).click();
  await editor.getByRole('button',{name:'Charts, maps & exports'}).click();
  await click('Run design');
  await designer.locator('tbody tr').first().waitFor();
  await click('Map');
  await designer.locator('.rd-map-canvas').waitFor();
  const canvas=designer.locator('.rd-map-canvas');
  const matches=value=>page.waitForFunction(v=>document.querySelector('.rd-map-canvas')?.getAttribute('aria-description')?.includes(v),value);
  await matches('14 colored of 16');
  await designer.locator('[name=map-clock]').check();
  await matches('7 colored of 8');
  const globe=designer.locator('[name=map-globe]');
  assert.equal(await globe.isChecked(),true);
  await globe.uncheck();await globe.check();
  await matches('7 colored of 8');
  const [download]=await Promise.all([page.waitForEvent('download'),click('JSONL')]);
  assert.equal(await download.failure(),null);
  const stream=await download.createReadStream();
  let data='';for await(const piece of stream)data+=piece;
  assert.match(data,/excluded/);assert.match(data,/missing/);
  console.log('2D and 3D report layer, timeline, masked JSONL export',await canvas.getAttribute('aria-description'));
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(await designer.locator('.sd-notice').allTextContents(),(await designer.locator('.rd-map-canvas').getAttribute('aria-description',{timeout:500}).catch(()=>'')),errors.slice(0,3));
  await page.screenshot({path:'.orbital-cache/science-map.jpg',quality:80});throw e;
}finally{await close()}
