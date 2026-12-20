import assert from 'node:assert/strict';
import {session} from './cohesion-session.mjs';

await session(import.meta.url,'link',async({blank,project,record,vehicle,site,l,menu,choose,fill,click,button,snap,preview,save,finish,download})=>{
  await blank('Skylark · Ku telemetry','2026-12-15T00:00','2026-12-15T12:00');
  await project('blank.json');await record();
  await vehicle({vehicleName:'Skylark',perigeeKm:610,inclination:65,raan:142,anomaly:38});
  await site('Fairbanks',64.86,-147.85);
  const craft=await l('#st-list [data-key^="sat:"]').first().getAttribute('data-key');
  const siteId=await l('#st-list [data-key^="point:"]').filter({hasText:'Fairbanks'}).first().getAttribute('data-key');
  const link='#sd-chain',profile='#sd-downlink';
  await menu('Insert',/Relay chain/);
  await choose(link,'from',craft);await choose(link,'to',siteId);await choose(link,'mode','adaptive');
  await fill(link,{name:'Skylark · Fairbanks Ku'});
  await click('#chain-profile-0');await fill(profile,{frequencyMHz:12000,rxMHz:12000,txPowerW:2.5});
  await click('#link-analyze');await l('#link-volume').waitFor();
  const options=await l('#link-pass option').allInnerTexts();
  const best=options.map((text,i)=>({i,elevation:parseFloat(text.split('peak ')[1])})).sort((a,b)=>b.elevation-a.elevation)[0];
  async function inspect(){
    await l('#link-pass').selectOption(String(best.i));
    await l(profile+' output').filter({hasText:'Computing'}).waitFor({state:'hidden'});
    return l('#link-volume').innerText();
  }
  const clear=await inspect();await snap('clear');assert.doesNotMatch(clear,/^0 MB/);
  await l(profile+' summary').filter({hasText:'Weather and interference'}).click();
  await fill(profile,{interferenceDbw:-70});await click('#link-analyze');await l('#link-volume').waitFor();
  const degraded=await inspect();assert.match(degraded,/^0 MB/);await snap('loss');
  await fill(profile,{interferenceDbw:-300});await click('#link-apply');
  const code=await preview(link,'preview');
  await button(link,'Save & inspect');await l(link+' .sd-summary table tr').first().waitFor({timeout:35000});
  await snap('result');
  const summary=l(link+' [aria-label="Service analysis"] strong').first();
  assert.ok(await summary.evaluate(n=>{const b=n.getBoundingClientRect();return document.elementFromPoint(b.left+5,b.top+5)===n;}));
  const csv=await download('service.csv',()=>button(link,'Export service CSV'));
  assert.match(csv,/Seconds/);
  assert.equal(+csv.trim().split(',').at(-1),+clear.match(/· ([\d.]+) of/)[1]);
  await button(link,'Inputs');await button(link,'Results');
  await l(link+' .sd-head button').last().click();
  const rec=await finish();await project('project.json');
  assert.deepEqual(rec.commands.at(-1),code.commands[0]);
  console.log({clear,degraded,best,passes:options.length});
  await save('metrics.json',{clear,degraded,best,options});
});
