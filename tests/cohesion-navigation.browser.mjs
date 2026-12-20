import assert from 'node:assert/strict';
import {session} from './cohesion-session.mjs';

await session(import.meta.url,'nav',async({blank,project,record,vehicle,l,menu,click,choose,fill,button,snap,preview,save,finish,download,page})=>{
  await blank('Kestrel · timing holdover','2026-12-15T00:00','2026-12-15T02:00');
  await project('blank.json');await record();
  await vehicle({vehicleName:'Kestrel',perigeeKm:540,inclination:51.6,raan:112,anomaly:40});
  const host='#sd-pnt',tab=name=>click(host+' [data-tab="'+name+'"]');
  await menu('Analysis',/Positioning, navigation/);
  await fill(host,{name:'Kestrel · 10 min coast',trials:1,stepS:30});
  await tab('navigation');await fill(host,{fitS:300,outageStartS:2700,outageDurationS:600});
  await snap('inputs');await button(host,'Run study');
  await l(host+' .pnt-report').waitFor({timeout:36000});
  const overview=await l(host+' .rd-summary').innerText();
  assert.match(overview,/91\.7%/);
  assert.match(await l(host+' .pnt-report').innerText(),/221 of 241 fixes/);
  await snap('overview');console.log(overview);await save('overview.txt',overview);
  await choose(host,'result','observations');await choose(host,'observables','measurements');
  await button(host,'Export run…');
  const csv=await download('observations.csv',()=>click('#se-download'));
  assert.match(csv,/Pseudorange/);assert.doesNotMatch(csv,/2026-12-15T00:(4[5-9]|5[0-4]):/);
  assert.match(csv,/2026-12-15T00:55:/);
  await page.keyboard.press('Escape');
  const code=await preview(host,'preview');
  await button(host,'Apply to scenario');await l(host).waitFor({state:'hidden'});
  const rec=await finish();const p=await project('project.json');
  assert.equal(p.workspace.pnt.studies[0].outageDurationS,600);
  assert.deepEqual(rec.commands.at(-1),code.commands[0]);
});
