// Real stdio bridge and Studio controls share one layout. A hidden panel must
// remain discoverable, recoverable and retain the user's unfinished input.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';

guardGraphics(import.meta.url);
const {client,page,connect,close,errors}=await automationFixture({agentOnly:true});
const q=selector=>page.locator(selector);
const tree=q('#st-tree'), inspector=q('#st-inspect'), layout=q('#nss-layout');
const objects='panel:objects', properties='panel:inspector';
async function call(name,args={}){
  const result=await client.call(name,args);
  assert.ok(result.ok,JSON.stringify({name,args,error:result.error}));
  return result;
}
function panel(data,id=objects){
  const match=data.windows.find(w=>w.id===id);
  assert.equal(match?.group,'panel','Undiscoverable panel '+id);
  return match;
}
async function arrange(action,extra={}){
  return panel((await call('of_windows',{action,id:objects,...extra})).data);
}
const read=async()=>panel((await call('of_live')).data);
const rejected=async(args,code)=>{
  const reply=await client.call('of_windows',{id:objects,...args});
  assert.equal(reply.error?.code,code,JSON.stringify(args));
};
async function control(action){
  if(!await layout.isVisible())await q('#nss-layout-open').click();
  await layout.locator('[data-panel-id="panel:objects"] [data-panel-action="'+action+'"]').click();
  if(await layout.isVisible())await q('#nss-layout-close').click();
}

try{
  await page.setViewportSize({width:960,height:640});
  await page.emulateMedia({reducedMotion:'reduce'});
  await connect(['write'],'live');
  await q('#of-pair [data-hide]').click();
  const {revision}=await call('of_status');
  const navigation='panel:navigation';
  const inExplorer=await call('of_windows',{action:'minimize',id:navigation,revision});
  assert.ok(panel(inExplorer.data,navigation).folded);
  await call('of_windows',{action:'reset',id:navigation,revision});
  const start=Date.UTC(2026,1,1);
  await call('of_new',{name:'Layout check',start,end:start+3600000,revision});
  await q('#st-scenario').filter({hasText:'Layout check'}).waitFor();
  await tree.waitFor();
  const list=(await call('of_windows',{action:'list'})).data;
  assert.ok(panel(list).visible&&panel(list,properties).visible);
  await q('#st-find').fill('station');
  if(process.env.NEBULA_PANEL_SHOTS==='yes'){
    await q('#nss-layout-open').click();
    await page.screenshot({path:'.orbital-cache/layout-studio.jpg',quality:86});
    await q('#nss-layout-close').click();
  }

  await control('hide');
  await tree.waitFor({state:'hidden'});
  assert.ok((await read()).hidden);
  await control('show');
  await tree.waitFor();
  await control('minimize');
  assert.ok((await read()).folded);
  await q('#nss-shelf [data-restore-panel="panel:objects"]').click();
  await tree.waitFor();
  assert.ok((await read()).visible);

  // Check actual on-screen displacement, independently of the tool response.
  const before=await tree.boundingBox();
  const moved=await arrange('float',{rect:[.27,.24,.34,.53]});
  assert.ok(moved.floating);
  const floating=await tree.boundingBox();
  assert.ok(floating.x>before.x+120&&floating.y>before.y+25,JSON.stringify({before,floating}));
  assert.ok(floating.x+floating.width<=961&&floating.y+floating.height<=641);
  assert.ok((await arrange('expand')).expanded);
  const enlarged=await tree.boundingBox();
  assert.ok(enlarged.width*enlarged.height>floating.width*floating.height);
  assert.ok(!(await arrange('reduce')).expanded);
  assert.ok((await arrange('move',{rect:[.07,.26,.34,.5]})).floating);
  assert.ok((await tree.boundingBox()).x<floating.x-80);
  assert.equal((await arrange('dock',{side:'right'})).side,'right');
  assert.ok((await tree.boundingBox()).x>floating.x);
  assert.ok((await inspector.boundingBox()).x<before.x+16,'Docking must exchange the occupied sides');
  const grip=q('#st-tree .sd-grip.right');
  const dockWidth=(await tree.boundingBox()).width;
  await grip.press('ArrowLeft');
  assert.ok((await tree.boundingBox()).width>dockWidth);
  await grip.press('Enter');
  assert.ok((await arrange('minimize')).folded);
  assert.ok((await arrange('restore')).visible);
  assert.ok((await arrange('hide')).hidden);
  await tree.waitFor({state:'hidden'});
  assert.ok((await arrange('show')).visible);
  await tree.waitFor();
  await rejected({action:'hide',id:'panel:nonexistent'},'INVALID_ARGUMENT');
  await rejected({action:'hide',revision:'expired'},'STALE');
  await rejected({action:'float',rect:[-.1,.1,.3,.3]},'INVALID_ARGUMENT');
  await rejected({action:'move',rect:[.8,.1,.4,.3]},'INVALID_ARGUMENT');
  assert.equal((await read()).side,'right');
  await arrange('reset');
  assert.ok(Math.abs((await tree.boundingBox()).x-before.x)<2);

  await q('#of-connected').click();
  await q('#of-pair [data-follow]').uncheck();
  await rejected({action:'hide'},'VIEW_CONTROL');
  assert.ok((await read()).visible);
  await q('#of-pair [data-follow]').check();
  await q('#of-pair [data-hide]').click();
  await call('of_windows',{action:'hide',id:properties});
  await inspector.waitFor({state:'hidden'});
  await arrange('minimize');
  const reset=(await call('of_windows',{action:'reset'})).data;
  assert.ok(panel(reset).visible&&panel(reset,properties).visible);
  await tree.waitFor();
  await inspector.waitFor();
  assert.equal(await q('#st-find').inputValue(),'station');
  assert.deepEqual(errors,[]);
  await page.setViewportSize({width:390,height:708});
  await q('#nss-layout-open').click();
  await q('#nss-layout-close').click();
  if(process.env.NEBULA_PANEL_SHOTS==='yes')await page.screenshot({path:'.orbital-cache/layout-studio-mobile.jpg',quality:86});
  await control('expand');
  await tree.waitFor();
  await control('reduce');
  await control('minimize');
  await q('#nss-shelf [data-restore-panel="panel:objects"]').click();
  await tree.waitFor();
  assert.deepEqual(errors,[]);
  console.log('GUI and MCP panel visibility, shelf, placement, expansion, reset, input retention and operator control passed.');
}catch(error){
  console.error(errors);
  await page.screenshot({path:'.orbital-cache/panel-layout-failure.jpg',timeout:2500}).catch(()=>{});
  throw error;
}finally{await close()}
