import {journey} from './mission-journey.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

await journey('Shared receiver','2026-04-01T00:00','2026-04-01T00:07:30',async({vehicle,point,element,click,page,snap,folder})=>{
  for(const [name,anomaly] of [['Pathfinder A',0],['Pathfinder B',5]])
    await vehicle({vehicleName:name,perigeeKm:550,inclination:90,raan:9.369122003003099,anomaly});
  await point('Reference',0,180);
  await point('Terminal',0,180);
  await click('st-module');await click('st-insert-coverage');
  await element('#study-name').fill('Shared terminal');
  await element('#study-area').selectOption('points');
  if(!await element('#study-all-targets').isVisible())await click('study-scope');
  await element('#study-all-assets').check();
  await element('#study-all-targets').check();
  await element('#study-targets').getByLabel('Terminal').uncheck();
  await element('#study-mask').fill('22');await element('#study-required').fill('2');
  await element('#delivery-enable').check();
  await element('.delivery-stations').getByLabel('Terminal').check();
  await element('#study-delivery summary').click();
  for(const [key,val] of Object.entries({imageMB:2,exposureS:2,rateMbps:2,deadlineS:8,slewS:0,settleS:0}))
    await element('#delivery-'+key).fill(String(val));
  await element('#study-figures [name=metric]').first().selectOption('deliveredPct');
  await snap('policy.png');
  await click('mission-apply');
  await click('st-output-map');await element('#st-output-form [type=submit]').click();
  await element('#st-plot .st-map').waitFor();
  const press=(where,name)=>element(where).getByRole('button',{name,exact:true}).click();
  const view='.st-planning';
  await press('#st-plot','Expand');await press('#st-plot','Compare policies');
  await element(view+' tr[data-policy=priority]').waitFor();
  const exportFile=async(name,path)=>{
    const [event]=await Promise.all([page.waitForEvent('download'),press(view,name)]);
    const file=join(folder,path);
    await event.saveAs(file);return readFile(file,'utf8');
  };
  const baseline=JSON.parse(await exportFile('Save comparison','baseline.json'));
  await element(view+' select[aria-label="Spacecraft priority"]').selectOption({label:'Pathfinder B'});
  await element(view+' input').fill('9');await press(view,'Compare');
  await press(view,'Run exact reference');
  await element(view+' .st-policy-reference').filter({hasText:'Exact optimum 9'}).waitFor();
  await press(view,'Priority');await snap('comparison.png');
  assert.match(await element(view).innerText(),/Ground station busy/);
  const data=JSON.parse(await exportFile('Save comparison','comparison.json'));
  await exportFile('Ledger CSV','ledger.csv');
  assert.equal(data.reference.optimum.value,9);
  assert.equal(data.reference.cases,'4');
  assert.equal(data.runs.find(r=>r.policy==='priority').value,9);
  assert.equal(data.run.domain,'delivery-comparison');
  assert.notEqual(data.run.revision,baseline.run.revision);
  assert.equal(data.parentRun.revision,baseline.parentRun.revision);
  assert.equal(JSON.parse(data.run.inputs).parentRevision,data.parentRun.revision);
  assert.ok(JSON.parse(data.run.inputs).priorities.some(q=>q.priority===9));
  assert.equal(data.run.settings.exact,true);
  return {values:data.runs.map(r=>[r.policy,r.value]),optimum:data.reference.optimum.value,cases:data.reference.cases};
});
