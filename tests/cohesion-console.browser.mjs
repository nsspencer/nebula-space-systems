import {session} from './cohesion-session.mjs';
import assert from 'node:assert/strict';

await session(import.meta.url,'console',async({blank,record,preview,l,menu,page,click,button,snap,finish,project,save})=>{
  await blank('Automation sandbox','2026-12-01T00:00','2026-12-01T02:00');
  await record();
  const doc={version:1,commands:[{action:'insert',kind:'point',id:'point:mountain',spec:{label:'Mountain station',latitude:38,longitude:-106}}]};
  const entry=l('#st-source');await entry.fill(JSON.stringify(doc));
  let release;
  const gate=new Promise(resolve=>release=resolve);
  const slow=async route=>{await gate;await route.continue();};
  await page.route('**/lab-worker.mjs*',slow);
  try{
    await click('#st-execute');
    assert.ok(await l('#st-execute').isDisabled());
    await entry.fill('list');
    await snap('pending');
  }finally{release();}
  await l('#st-log').filter({hasText:'script changed'}).waitFor();
  await page.unroute('**/lab-worker.mjs*',slow);
  const site=l('#st-list [data-key="point:mountain"]').first();
  assert.equal(await site.count(),0);
  await entry.fill(JSON.stringify(doc));await click('#st-execute');await site.click();
  await l('.sd-inspect-nav select').selectOption({label:'Inspect object in a script…'});
  const review=async tag=>{
    const dialog='dialog.se-preview';
    await button(dialog,'Check');
    await l(dialog+' [role=status]').filter({hasText:/Checked \d+ command/}).waitFor();
    const program=JSON.parse(await l(dialog+' textarea').inputValue());
    await save(tag+'.json',program);await snap(tag);await button(dialog,'Close');
    return program;
  };
  const commands=await review('context');
  assert.deepEqual(commands.commands.map(c=>c.id),['point:mountain','point:mountain']);
  await page.keyboard.press('Control+k');await button('#sd-palette','Scripts');
  const search=l('#sd-palette [name=term]');await search.fill('configureWorkspace');
  await snap('palette');await search.press('Enter');
  const sample=await review('example');
  assert.equal(sample.commands.at(-1).action,'configureWorkspace');
  const rec=await finish();assert.equal(rec.commands.length,1);
  const p=await project('project.json');assert.equal(p.targets.length,1);
  console.log('Editing during a pending run canceled the stale commit. Retried insertion once. Context script and palette sample checked without edits.');
});
