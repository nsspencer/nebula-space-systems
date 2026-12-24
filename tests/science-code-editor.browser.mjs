import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const input=editor.locator('textarea[aria-label="Python source"]');
const dialog=page.locator('.science-consent');
const trace=editor.locator('.sci-trace-view');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const select=(name,value)=>editor.locator('select[name="'+name+'"]').selectOption(value);
const fill=(name,value)=>editor.locator('input[name="'+name+'"]').fill(String(value));
const result=editor.locator('.sd-notice');
const reveal=async title=>{
  const s=editor.locator('summary').filter({hasText:title});
  if(await s.locator('..').getAttribute('open')===null)await s.click();
};
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const custom=args=>call('of_custom',args);
const source=['# %% Constants','scale = 3','# %% Analysis','def analyze(inputs, parameters):',
  '    arr = [1, 3, 5, 7]','    total = sum(arr) * scale','    return {"answer": total}'].join('\n');
async function debug(through=false){
  await click(through?'Run through cell':'Debug');
  await dialog.waitFor();
  const text=await dialog.locator('pre').first().textContent();
  assert.ok(text.includes('Temporary executable debug trace'));
  assert.equal(text.includes('sum(arr)'),!through&&(await input.inputValue()).includes('sum(arr)'));
  await dialog.getByRole('button',{name:'Allow this run'}).click();
  await result.filter({hasText:'Trace ready'}).waitFor({timeout:30000});
}
try{
  page.setDefaultTimeout(12000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  const start=Date.UTC(2026,0,1);
  await call('of_new',{revision,start,end:start+600000,epoch:start,name:'Source inspection'});
  await custom({mode:'define',revision,commit:true,definition:{version:1,id:'traceDemo',name:'Sample sequence',
    engine:'python',source,inputs:[],outputs:[{id:'answer',kind:'scalar',columns:[{id:'value',unit:'1'}]}]}});
  await page.locator('[data-science=traceDemo]').click();
  await editor.locator('.sci-ink .sci-keyword').first().waitFor();
  await input.fill('np.me');await input.press('Control+Space');
  await editor.getByRole('option',{name:'mean',exact:true}).click();
  assert.equal(await input.inputValue(),'np.mean');
  await input.fill(source);await click('Insert cell');
  assert.equal(await editor.locator('select[name="Source cell"] option').count(),3);
  await reveal('Compare source and results');await click('Compare source');
  await editor.locator('.sci-added').first().waitFor();
  await input.fill(source);
  await reveal('Source settings');
  await select('Inspector layout','beside');await fill('Font size (px)','14');
  await reveal('Debug settings');
  await fill('Watch names','arr, total, scale');await fill('Array offset','1');await fill('Array count','2');
  await fill('Event limit','40');
  await click('Toggle breakpoint line 6');
  await click('Save');
  await result.filter({hasText:'saved in this scenario'}).waitFor();
  const saved=(await custom({mode:'inspect',id:'traceDemo'})).definition;
  assert.deepEqual(saved.editor,{layout:'beside',fontSize:14,breakpoints:[6],watches:['arr','total','scale'],offset:1,count:2,maxEvents:40});
  await select('Source cell','0');
  await debug(true);await click('Last event');
  await trace.getByText('scale = 3',{exact:true}).waitFor();
  await click('Clear trace');
  await debug();
  await click('Next breakpoint');
  await trace.getByText(/breakpoint.*line 6/).waitFor();
  assert.deepEqual(await trace.locator('dd').allTextContents(),['3','5']);
  await click('Next step');
  await trace.getByText('total = 48',{exact:true}).waitFor();
  await click('Previous step');await click('Clear trace');
  const bad=source.replace('sum(arr) * scale','1 / 0');
  await input.fill(bad);await debug();
  await trace.getByText(/ZeroDivisionError/).waitFor();
  await click('Jump to error');
  assert.equal(await input.evaluate(el=>el.selectionStart),bad.indexOf('    total'));
  await click('Dependencies');await click('Definition');
  assert.equal(await input.inputValue(),bad);
  assert.equal(await trace.isVisible(),false);
  assert.equal((await custom({mode:'list'})).runs.length,0);
  assert.equal((await custom({mode:'inspect',id:'traceDemo'})).definition.source,source);
  assert.deepEqual(errors,[]);
  console.log('Code UI · completion and diff · prefix approval · breakpoint slice [3,5] · total 48 · error jump · no retained traces');
}catch(error){
  console.error('Code editor',await result.textContent({timeout:1000}).catch(()=>''),errors.slice(0,3));
  throw error;
}finally{await close()}
