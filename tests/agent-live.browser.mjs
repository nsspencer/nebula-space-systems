import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
const panel=page.locator('#of-pair'),q=s=>page.locator(s);
let revision;
async function call(name,args={}){
  const r=await client.call(name,args);
  assert.ok(r.ok,name+' '+JSON.stringify(r.error));revision=r.revision;return r.data;
}
try{
  await connect(['write','run'],'live');
  await panel.locator('[data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Studio control',revision});
  await q('#st-scenario').filter({hasText:'Studio control'}).waitFor();
  const document=example.document;
  await call('of_commands',{mode:'preview',document,revision});
  await call('of_commands',{mode:'commit',document,revision});
  await call('of_view',{window:'properties',objectId:'point:gs'});
  assert.equal((await call('of_live')).selected,'point:gs');
  await call('of_view',{window:'2d',objectId:'point:gs',timeSec:60});
  assert.equal((await call('of_live')).camera.view,'map');
  await call('of_view',{window:'3d',latitudeDeg:10,longitudeDeg:20,zoom:1.25});
  assert.equal((await call('of_live')).camera.view,'globe');
  await call('of_view',{window:'timeline'});
  const job=(await call('of_run',{request:{id:'angles'}})).id;
  assert.equal((await call('of_wait',{job})).state,'complete');
  const data=await call('of_results',{job,count:5});
  assert.equal(data.total,361);
  await call('of_view',{window:'dashboard',jobId:job});
  await q('.ai-result tbody tr').first().waitFor();
  assert.equal(await q('.ai-result tbody tr').count(),120);
  assert.ok(await q('.ai-result canvas').isVisible());
  const col=data.summary.table.columns.find(c=>c.id==='el')??data.summary.table.columns.at(-1);
  const shown=await q('.ai-result tbody tr').first().locator('td').nth(data.summary.table.columns.indexOf(col)).textContent();
  const exact=Array.isArray(data.rows[0])?data.rows[0][data.summary.table.columns.indexOf(col)]:data.rows[0][col.id];
  assert.ok(Math.abs(Number(shown)-exact)<.0001,JSON.stringify({shown,first:data.rows[0]}));
  await page.screenshot({path:'.orbital-cache/live-mission.png'});
  await q('.ai-result [aria-label="Close agent results"]').click();
  for(const window of ['report','plot','table']){
    const reply=await call('of_view',{window,...(window==='report'?{resultId:'angles'}:{jobId:job})});
    assert.ok(reply.jobId);
    assert.equal(await q('.ai-result canvas').isVisible(),window!=='table');
    assert.equal(await q('.ai-result table').isVisible(),window!=='plot');
  }
  await q('.ai-result tbody tr').nth(2).click();
  assert.equal((await call('of_status')).scenario.time,Date.parse(data.rows[2][0]));
  await q('.ai-result [aria-label="Close agent results"]').click();
  const tabs=(await call('of_live')).windows.filter(w=>w.session);
  assert.deepEqual(tabs.map(w=>w.kind),['report','plot']);
  const compare=await call('of_windows',{action:'compare',id:tabs[0].id,otherId:tabs[1].id});
  assert.equal(compare.windows.filter(w=>w.session&&w.visible).length,2);
  assert.equal((await client.call('of_windows',{action:'move',index:99,id:tabs[0].id})).error.code,'INVALID_ARGUMENT');
  assert.equal((await client.call('of_windows',{action:'close',id:tabs[0].id,revision:'expired'})).error.code,'STALE');
  await call('of_windows',{action:'single',id:tabs[0].id});
  const def={action:'insert',kind:'coverage',id:'coverage:coast',spec:{
    name:'Coast access',assetIds:['3000000701'],targetIds:['gs'],
    settings:{mask:5,grid:{spacing:10,mode:'sampled',streamed:true},stepSeconds:60},
    figures:[{id:'duration',metric:'contactS',threshold:30}]}};
  const changes={version:1,commands:[def,{action:'configureWorkspace',spec:{views:[{id:'main',layers:{satellites:true}}]}}]};
  await call('of_commands',{mode:'commit',document:changes,revision});
  const grid=(await call('of_coverage',{mode:'run',id:def.id})).id;
  assert.equal((await call('of_wait',{job:grid})).state,'complete');
  await call('of_view',{window:'coverage',jobId:grid});
  await q('[data-export=coverage]').first().waitFor();
  await page.screenshot({path:'.orbital-cache/live-coverage.png'});
  await q('#of-connected').click();await panel.locator('[data-follow]').uncheck();
  assert.equal((await client.call('of_view',{window:'2d'})).error.code,'VIEW_CONTROL');
  assert.equal((await client.call('of_windows',{action:'fold',id:tabs[0].id})).error.code,'VIEW_CONTROL');
  const saved=await call('of_reports',{action:'saveStyle',mode:'commit',revision,report:'angles',name:'Coastal report style'});
  assert.ok((await call('of_reports',{action:'list'})).rows.some(r=>r.id===saved.id));
  await call('of_history',{direction:'undo',revision});
  assert.equal((await call('of_reports',{action:'list'})).total,0);
  await call('of_history',{direction:'redo',revision});
  assert.ok((await call('of_reports',{action:'list'})).rows.some(r=>r.id===saved.id));
  await panel.locator('[data-follow]').check();
  await panel.locator('[data-hide]').click();
  const stale=revision;
  await q('#st-scenario').click();
  await q('#st-dates [name=name]').fill('Human edit');
  assert.equal((await client.call('of_history',{revision,direction:'undo'})).error.code,'BUSY');
  await q('#st-dates').getByRole('button',{name:'Apply changes'}).click();
  await q('#st-scenario').filter({hasText:'Human edit'}).waitFor();
  assert.equal((await client.call('of_history',{revision:stale,direction:'undo'})).error.code,'STALE');
  assert.equal((await call('of_status')).scenario.name,'Human edit');
  assert.ok((await call('of_live')).events.some(e=>e.name==='operator.edit'));
  const replacing=client.call('of_new',{...example.scenario,name:'Proposed',revision});
  await q('.ai-consent button[value=cancel]').click();
  assert.equal((await replacing).error.code,'DECLINED');
  await disconnect();
  await connect([],'observe');
  assert.equal((await call('of_status')).scenario.name,'Human edit');
  assert.equal((await client.call('of_history',{revision,direction:'undo'})).error.code,'DENIED');
  await disconnect();
  assert.deepEqual(errors,[]);
  console.log('Live bridge, selection, camera, timeline, 361 look angles, UI parity, draft guard, stale writes, declined replacement and observe-only passed.');
}catch(e){console.error(errors);console.error(await q('#of-pair [role=status]').textContent());throw e}
finally{await close()}
