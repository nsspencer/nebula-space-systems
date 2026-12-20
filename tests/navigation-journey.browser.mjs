import {journey} from './mission-journey.mjs';
import assert from 'node:assert/strict';
await journey('Polar navigation','2026-04-01T00:00','2026-04-01T04:00',async({vehicle,menu,tool,snap})=>{
  await vehicle({vehicleName:'Ice monitor',perigeeKm:615,inclination:97.83,raan:82,anomaly:67},'j2');
  await menu('Analysis',/Positioning, navigation/);
  const {host,tab,field,press,archive,solve}=tool('pnt');
  await field('name').fill('Monitoring through loss of GNSS');
  await field('trials').fill('16');
  await tab('navigation');await field('outageStartS').fill('3600');await field('outageDurationS').fill('900');
  await host.locator('.pnt-outage-warning:visible').filter({hasText:/30 of 481 epochs.*99%/}).waitFor();
  await snap('outage.png');
  await solve();
  const summary=()=>host.locator('.pnt-report .rd-check').first().innerText();
  const baseline=await summary();
  assert.match(baseline,/451 of 481 fixes.*900 s/);
  await snap('baseline.png');
  const raw=await archive('baseline');
  await field('result').selectOption('ensemble');
  const trials=await archive('doppler-trials');
  await tab('navigation');await field('fitS').fill('600');await solve();
  await field('result').selectOption('overview');
  const improved=await summary();
  await snap('fitted.png');
  const fitted=await archive('fitted');
  assert.notEqual(fitted.metadata.run.revision,raw.metadata.run.revision);
  await field('result').selectOption('ensemble');
  const second=await archive('fit-trials');await snap('trials.png');
  assert.equal(trials.rows.length,16);assert.equal(second.rows.length,16);
  const key='Time p95 · ns',before=trials.rows.reduce((n,r)=>n+r[key],0)/16,after=second.rows.reduce((n,r)=>n+r[key],0)/16;
  for(const [i,row] of trials.rows.entries()){
    assert.equal(row['Fixes · %'],second.rows[i]['Fixes · %']);
    assert.equal(row['Navigation seed'],second.rows[i]['Navigation seed']);
  }
  assert.ok(after<before);
  await field('result').selectOption('timing');const timing=await archive('timing');
  assert.equal(timing.rows.length,481);
  await press('Apply to scenario');
  await host.waitFor({state:'detached'});
  await menu('Analysis',/Positioning, navigation/);await tab('navigation');
  assert.equal(await field('outageDurationS').inputValue(),'900');
  assert.equal(await field('fitS').inputValue(),'600');
  return {baseline,improved,before,after,originalRevision:raw.metadata.run.revision,fitRevision:fitted.metadata.run.revision,
    epochs:timing.rows.length,trials:trials.rows.length,original:trials.rows[0],fitted:second.rows[0]};
});
