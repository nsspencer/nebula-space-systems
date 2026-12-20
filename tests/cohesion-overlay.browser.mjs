import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';
import {readFile} from 'node:fs/promises';
import {session} from './cohesion-session.mjs';

await session(import.meta.url,'overlay',async({dir,blank,l,menu,click,choose,fill,script,button,download,project,snap,save,preview})=>{
  const doc=JSON.parse(await readFile(dir+'/ai-mission.json','utf8'));
  doc.commands.pop();
  for(const [id,name,stepSeconds] of [['coarse','Quarter hour',900],['fine','Five minutes',300]]){
    doc.commands.push({action:'insert',kind:'report',id,spec:{name,channels:['relay-dist'],stepSeconds}});
  }
  await blank('Bluewater · compare cadence','2026-12-15T00:00','2026-12-16T00:00');
  doc.request={id:'coarse',mode:'run',block:{offset:7,count:5}};
  await script(doc);await l('#st-list [data-key=fine]').first().waitFor();
  await l('#st-plot').getByText(/Block · 8–12 of 97/).waitFor();
  await menu('Analysis',/Overlay reports/);await choose('#sd-overlay','first','coarse');await choose('#sd-overlay','second','fine');
  const comparison=await preview('#sd-overlay','comparison-script');
  assert.deepEqual(comparison.commands[0].spec.controls[0].reports,['coarse','fine']);
  await button('#sd-overlay','Overlay');await l('#st-plot [data-export=overlay]').waitFor();
  const plot='#st-plot',status=l(plot+' .sd-docstatus');
  const current=()=>status.filter({hasText:/Current/}).waitFor({timeout:20000});
  await current();
  await status.filter({hasText:'97 + 289 samples'}).waitFor();
  await snap('comparison');
  const csv=await download('samples.csv',()=>button(plot,'CSV'));
  const rows=parse(csv).slice(1),coarse=rows.filter(r=>r[1]==='Quarter hour'),fine=rows.filter(r=>r[1]==='Five minutes');
  assert.equal(coarse.length,97);assert.equal(fine.length,289);
  for(const [i,row] of coarse.entries()){
    assert.equal(row[0],fine[3*i][0]);
    assert.ok(Number(row[3])>30000);
    assert.equal(row[3],fine[3*i][4]);
  }
  await button(plot,'Sources…');const filter=l('dialog.st-choices [name=match]');
  await filter.fill('Five minutes');await filter.press('Enter');
  await l('.sd-inspect-edit').click();
  await fill('#sd-properties .sd-page:visible',{name:'Five minute samples'});
  await button('#sd-properties','OK');await status.filter({hasText:/Out of date/}).waitFor();
  assert.ok(!await l(plot+' [data-run-csv]').isVisible());
  await snap('invalidated');await button(plot,'Export last run…');
  await choose('#studio-export','format','json');
  const archive=JSON.parse(await download('last.json',()=>click('#se-download')));
  assert.equal(archive.metadata.run.state,'stale');
  assert.equal(archive.rows.length,386);
  await click('#se-close');await button(plot,'Refresh');await current();
  const updated=await download('updated.csv',()=>button(plot,'CSV'));
  assert.match(updated,/Five minute samples/);assert.doesNotMatch(updated,/Five minutes/);
  await snap('refreshed');
  await project('project.json');
  console.log('97 common timestamps match exactly. 386 rows exported. Secondary rename invalidates comparison and refresh updates source.');
});
