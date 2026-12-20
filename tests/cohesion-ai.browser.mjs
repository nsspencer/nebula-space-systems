import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';
import {session} from './cohesion-session.mjs';

const sat='sat:3000000419',site='point:azores',report='relay-range';
const start='2026-12-15T00:00',end='2026-12-16T00:00',name='Bluewater · Atlantic relay';
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const field=(id,op,name)=>insert('component',id,{name,op,refs:{from:site,to:sat}});
const mission={version:1,commands:[
  insert('vehicle',sat,{name:'Bluewater GEO',kind:'ideal',epoch:Date.parse(start+'Z'),propagator:'two-body',perigeeKm:35786.033,
    inclination:0.5,raan:64,anomaly:0}),
  insert('point',site,{label:'Azores terminal',latitude:37.74,longitude:-25.67,heightKm:.03}),
  field('relay-look','elevation','Azores elevation'),field('relay-dist','range','Relay slant range'),
  insert('report',report,{name:'Relay geometry',channels:['relay-look','relay-dist'],stepSeconds:900})
]};
await session(import.meta.url,'ai',async({l,page,snap,button,click,fill,download,save,blank,script,project,record,finish})=>{
  const pick=async(id,label)=>{
    await l('#st-find').fill(label);
    await l('#st-tree [data-key="'+id+'"]').first().click();
    await l('#st-find').fill('');
  };
  const run=async(stage)=>{
    await pick(report,'Relay geometry');
    await click('#st-run');
    await l('#st-plot .sd-docstatus').filter({hasText:'Current'}).waitFor();
    const csv=await download(stage+'.csv',()=>button('#st-plot','CSV'));
    const rows=parse(csv,{skip_empty_lines:true});
    assert.equal(rows.length,98);
    console.log(stage,rows[1]);
    return {csv,rows};
  };
  await blank(name,start,end);
  await save('mission.json',mission);
  await script(mission);
  await l('#st-log').filter({hasText:report}).waitFor();
  const baseline=await run('baseline');
  await record();
  await pick(sat,'Bluewater GEO');
  const props='#sd-properties';
  const tab=async key=>button(props+' .sd-props nav',key);
  await l('.sd-inspect-nav select').selectOption('page:Orbit');
  await fill(props+' .sd-page:visible',{inclination:3.2});
  await tab('Basic');
  await fill(props+' .sd-page:visible',{name:'Bluewater inclined'});
  await tab('3D Graphics');
  const panel=l(props+' .sd-page:visible');
  await panel.locator('input[type=checkbox]').first().check();
  await panel.locator('[name=size]').fill('12');
  await snap('change');
  await button(props,'Show script');
  const preview='dialog.se-preview';
  await button(preview,'Check');
  await l(preview+' [role=status]').filter({hasText:'Checked 2 commands'}).waitFor();
  await snap('script');
  const text=await download('reviewed.json',()=>button(preview,'Save script'));
  const doc=JSON.parse(text);
  assert.deepEqual(doc.commands.map(c=>c.action),['replayEdit','configureWorkspace']);
  assert.equal(doc.commands.at(-1).spec.graphics[sat].globe.size,12);
  assert.doesNotMatch(text,/Azores terminal/);
  await page.context().grantPermissions([]);
  await button(preview,'Copy commands');
  await l(preview+' [role=status]').filter({hasText:/Commands selected|Copied project/}).waitFor();
  const clipboard=await l(preview+' [role=status]').innerText();
  if(clipboard.includes('selected'))assert.ok(await l(preview+' textarea').evaluate(n=>n.selectionStart===0&&n.selectionEnd===n.value.length));
  await button(preview,'Close');
  assert.equal(await l('#st-inspect h2').innerText(),'Bluewater GEO');
  await button(props,'OK');
  await l('#st-inspect h2').filter({hasText:'Bluewater inclined'}).waitFor();
  await l('#sd-recording').filter({hasText:'Recording · 2'}).waitFor();
  await l('.sd-inspect-edit:focus').waitFor();
  await page.keyboard.press('Control+z');
  await l('#sd-recording').filter({hasText:'Recording · 0'}).waitFor();
  await page.keyboard.press('Control+y');
  await l('#sd-recording').filter({hasText:'Recording · 2'}).waitFor();
  const rec=await finish('recorded.json');
  assert.deepEqual(rec,doc);
  const changed=await run('changed');
  assert.notEqual(changed.csv,baseline.csv);
  await snap('result');
  await project('project.json');
  const commands={version:1,commands:[...mission.commands,...doc.commands]};
  await save('complete.json',commands);
  await save('evidence.json',{clipboard,commands:commands.commands.length,rows:changed.rows.length-1});
});
