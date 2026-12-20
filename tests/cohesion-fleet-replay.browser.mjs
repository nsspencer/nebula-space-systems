import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parse} from 'csv-parse/sync';
import {session} from './cohesion-session.mjs';

await session(import.meta.url,'redundancy',async({load,script,l,dir,record,finish,click,button,download,snap,save,project})=>{
  const prior=async name=>JSON.parse(await readFile(dir+'/fleet-'+name+'.json','utf8'));
  const original=(await prior('project')).project;
  await load('fleet-blank.json');await script(await prior('commands'));
  await l('#st-list [data-key^="sat:"]').nth(11).waitFor();
  const p=await project('replayed.json');
  assert.deepEqual(p.records,original.records);
  assert.deepEqual(p.lab.groups,original.lab.groups);
  assert.deepEqual(p.workspace.graphics,original.workspace.graphics);
  assert.deepEqual(p.workspace.views[0].graphics,original.workspace.views[0].graphics);
  await record();
  async function coverage(required,tag){
  await click('#st-module');await click('#st-insert-coverage');
  await l('#study-name').fill('Crosswind · '+tag+' visibility');
  await l('#study-all-assets').check();
  await l('#study-area').selectOption('polygon');
  await l('#study-polygon').fill('-10,49\n2,49\n2,54\n-10,54');
  await l('#study-spacing').fill('1');await l('#study-mask').fill('5');
  await l('#study-required').fill(String(required));await l('#study-mode').selectOption('refined');
  await l('#study-figures [name=metric]').first().selectOption('passes');
  await snap(tag+'-definition');await click('#mission-apply');await click('#st-output-map');
  await button('#st-output-form','Insert & open');
  await l('#st-plot .st-map:visible').waitFor({timeout:40000});await snap(tag+'-map');
  const rows=parse(await download(tag+'-map.csv',()=>button('#st-plot','CSV')),{columns:true});
  assert.equal(rows.length,60);
  const counts=rows.map(row=>Number(Object.values(row).at(-1)));
  assert.ok(counts.every(x=>Number.isInteger(x)&&x>=0));
  assert.ok(rows[0].coverage_basis.includes('≥'+required+' simultaneous distinct spacecraft'));
  const metrics={cells:rows.length,passes:[Math.min(...counts),Math.max(...counts)],status:await l('#st-status').innerText()};
  console.log(tag,metrics);await save(tag+'-metrics.json',metrics);
  return metrics;
  }
  const dual=await coverage(2,'dual'),single=await coverage(1,'single');
  assert.ok(single.passes[0]>0&&single.passes[0]>dual.passes[1]);
  await finish();await project('project.json');
});
