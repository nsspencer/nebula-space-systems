import {session} from './cohesion-session.mjs';
import assert from 'node:assert/strict';

await session(import.meta.url,'parts',async({load,record,l,click,menu,fill,choose,preview,snap,button,finish,project})=>{
  await load('link-project.json');await record();
  const select=()=>l('#st-list [data-key^="sat:"]').first().click();
  const equipment='#sd-rf-equipment',antenna='#sd-antenna',bus='#sd-vehicle-systems',radiation='#sd-radiation';
  const close=host=>l(host+' .sd-head button').last().click();
  const expected=[];
  async function check(host,tag){
    const doc=await preview(host,tag);
    expected.push(doc.commands[0]);
    console.log('Checked '+tag);
  }
  await select();await menu('Insert',/RF equipment/);
  await button(equipment,'Insert component');
  await choose(equipment,'kind','rfChannel');
  assert.match(await l(equipment).innerText(),/RF front end → RF receiver → Receiver channel/);
  await snap('dependencies');await button(equipment,'Use an existing link instead');
  await fill(equipment,{system:'Skylark'});
  await check(equipment,'shared');await click('#eq-apply');await l(equipment).waitFor({state:'hidden'});
  await menu('Insert',/RF equipment/);await button(equipment,'Insert component');
  await choose(equipment,'kind','rfChannel');await fill(equipment,{name:'Ku telemetry',rxMHz:12000});
  await check(equipment,'channel');await click('#eq-apply');await l(equipment).waitFor({state:'hidden'});
  await select();await menu('Insert',/RF antenna/);
  await choose(antenna,'model','array');await fill(antenna,{name:'Ku array',steerOffDeg:15,steerAzDeg:35});
  await snap('beam');await check(antenna,'array');await button(antenna,'Insert antenna');await l(antenna).waitFor({state:'hidden'});
  await select();await menu('Analysis',/Spacecraft systems/);
  await fill(bus,{modelName:'Skylark power',spanS:5400,stepS:2,sampleS:10});
  await check(bus,'bus');await click('#vs-save');
  await l('#st-status').filter({hasText:/Saved spacecraft systems/}).waitFor();await close(bus);
  await select();await menu('Analysis',/Radiation environment/);
  await fill(radiation,{step:120});await click(radiation+' [data-tab=shield]');await fill(radiation,{depth:3});
  await check(radiation,'shield');await button(radiation,'Apply settings');
  await l(radiation+' [data-tab=mission][aria-pressed=true]').waitFor();await close(radiation);
  const doc=await finish();await project('project.json');
  assert.deepEqual(doc.commands,expected);
});
