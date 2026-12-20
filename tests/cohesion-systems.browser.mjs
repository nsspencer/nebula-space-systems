import assert from 'node:assert/strict';
import {session} from './cohesion-session.mjs';

await session(import.meta.url,'systems',async({blank,project,record,vehicle,site,l,click,button,choose,fill,snap,preview,save,finish,download})=>{
  await blank('Tern · power margins','2026-12-15T00:00','2026-12-15T02:00');
  await project('blank.json');await record();
  await vehicle({vehicleName:'Tern',perigeeKm:560,inclination:97.55,raan:90,anomaly:206});
  await site('Svalbard',78.23,15.41);
  const host='#sd-engineering',go=name=>button(host,name);
  await l('#st-list [data-key^="sat:"]').first().click();
  await click('#sd-engineering-open');
  await go('Assign station');await choose(host,'equipment-model','reference');
  await click(host+' [data-section=ops]');await click(host+' [data-group="operations.stations"]');
  await fill(host,{'operations.stations.0.maskDeg':10});
  await click(host+' [data-section=review]');await click(host+' [data-group="program.requirements"]');
  await go('Add');
  await l(host+' [name="program.requirements.0.metric"]').locator('..').getByText('Browse metrics…').click();
  await l(host).getByLabel('Find engineering metric',{exact:true}).fill('minimum battery');
  await l(host+' .en-matches button').filter({hasText:/minBatteryPct/}).first().click();
  for(const [key,val] of Object.entries({id:'EPS-01',name:'Minimum battery charge',units:'%',limit:30})){
    await fill(host,{['program.requirements.0.'+key]:val});
  }
  await snap('requirement');await go('Run mission');
  await l(host+' .en-cards').first().waitFor({timeout:48000});await snap('result');
  const report=JSON.parse(await download('review.json',()=>go('Full review')));
  assert.equal(report.inputs.context.points[0].label,'Svalbard');
  assert.equal(report.inputs.operations.timing.durationS,7200);
  assert.equal(report.inputs.operations.stations[0].maskDeg,10);
  const requirement=report.review.requirements[0];
  assert.ok(['pass','fail'].includes(requirement.status));
  assert.equal(requirement.status,'pass');
  assert.equal(report.review.decision.status,'fail');
  assert.match(report.review.decision.reason,/MOUNT/);
  assert.ok((await l(host).innerText()).includes(report.review.decision.reason));
  console.log(requirement);await save('check.json',requirement);
  const code=await preview(host,'preview');
  await go('Apply to scenario');await l(host).waitFor({state:'hidden'});
  const rec=await finish();await project('project.json');
  assert.deepEqual(rec.commands.at(-1),code.commands[0]);
});
