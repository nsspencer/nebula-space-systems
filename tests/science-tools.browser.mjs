import assert from 'node:assert/strict';
import {automationFixture} from './automation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);

const {page,connect,client,errors,close}=await automationFixture({agentOnly:true});
let revision;
async function call(name,args={}){
  const result=await client.call(name,args,{signal:AbortSignal.timeout(10000)});
  assert.ok(result.ok,JSON.stringify(result.error));
  revision=result.revision;
  return result.data;
}
const custom=args=>call('of_custom',args);
const select=target=>custom({mode:'show',id:'signals',...target});
const tool='tool:science';
const dock=async side=>{
  const {windows}=await call('of_windows',{action:'dock',side,id:tool,revision});
  assert.equal(windows.find(w=>w.id===tool).side,side);
};
try{
  page.setDefaultTimeout(9000);
  await connect(['run','write'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  const start=Date.UTC(2026,1,1);
  await call('of_new',{start,end:start+3600000,name:'Code review',revision});
  const source='# %% Inputs\nvalue = 40\n# %% Result\ndef analyze(inputs, parameters):\n    return {"sample": value + 2}';
  const definition={id:'signals',version:1,name:'Signals',engine:'python',source,inputs:[],
    editor:{layout:'beside',fontSize:13,breakpoints:[5],watches:['value']},
    outputs:[{id:'sample',kind:'scalar',columns:[{id:'result',unit:'1'}]}]};
  await custom({mode:'define',definition,commit:true,revision});
  const {code}=await custom({mode:'code',id:'signals',highlight:true,cursor:source.length,against:source.replace('40','41')});
  assert.equal(code.cells.length,2);
  assert.ok(code.tokens.length&&code.diff.length);
  await select({line:5});
  const editor=page.locator('#sd-science');
  const input=editor.locator('textarea[aria-label="Python source"]');
  await input.waitFor();
  assert.equal(await input.inputValue(),source);
  await dock('right');
  const revised=source.replace('40','34');
  await input.fill(revised);
  await select({tab:'Dependencies'});
  await editor.locator('button[aria-pressed=true]').filter({hasText:'Dependencies'}).waitFor();
  await select({tab:'Definition',line:2});
  assert.equal(await input.inputValue(),revised,'Agent navigation must preserve unfinished work.');
  assert.equal((await custom({mode:'inspect',id:'signals'})).definition.source,source,'Private local draft must stay private.');
  await dock('bottom');
  await page.locator('#of-connected').click();
  await page.locator('#of-pair [data-follow]').uncheck();
  const decline=await client.call('of_custom',{mode:'show',id:'signals',tab:'Results'});
  assert.equal(decline.error?.code,'VIEW_CONTROL');
  assert.equal(await page.locator('.science-consent').count(),0);
  assert.deepEqual(errors,[]);
  console.log('MCP code and diff, live editor navigation, docking and draft privacy, human view-control refusal');
}finally{await close()}
