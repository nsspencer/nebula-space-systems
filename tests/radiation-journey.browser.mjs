import {journey} from './mission-journey.mjs';
import assert from 'node:assert/strict';
import {inspectStudy} from './open-study-check.mjs';
await journey('Belt exposure','2026-04-01T00:00','2026-04-02T00:00',async({vehicle,menu,tool,snap})=>{
  await vehicle({vehicleName:'High latitude imager',perigeeKm:620,inclination:97.8,raan:24,anomaly:10},'j2');
  await vehicle({vehicleName:'Navigation demonstrator',perigeeKm:20200,inclination:55,raan:65,anomaly:60});
  await vehicle({vehicleName:'Transfer stage',perigeeKm:320,apogeeKm:35786,inclination:28.5,raan:100,argument:10,anomaly:0});
  await menu('Analysis',/Radiation environment/);
  const {host,tab,field,press,archive,solve}=tool('radiation');
  await field('spacecraft').selectOption({label:'High latitude imager'});
  await field('model').selectOption('both');
  await field('step').fill('60');
  await host.getByRole('button',{name:/Add matches/}).click();
  assert.equal(await host.locator('.rd-fleet input:checked').count(),2);
  await snap('missions.png');
  await tab('shield');
  await field('depth').fill('3');
  await field('depths').fill('1, 2, 3, 4, 6, 8');
  await field('area').fill('0.6');
  await field('sectors').fill('1,20\n3,50\n6,30');
  await snap('shields.png');
  await solve('Run + half-step');
  await inspectStudy(host,'belt-'+await field('spacecraft').inputValue()+'-min/tid');
  await field('output').selectOption('trades');
  assert.equal(await field('case').locator('option').count(),6);
  await snap('comparison.png');
  const trade=await archive('comparison');
  assert.equal(trade.rows.length,6);
  assert.ok(trade.metadata.pedigree.shielding.geometry);
  assert.equal(trade.metadata.cases.length,6);
  for(const row of trade.rows){
    const item=trade.metadata.cases.find(v=>v.record===String(row['Orbit ID'])&&v.environment===row.Environment);
    assert.equal(item.name,row.Orbit);
    assert.equal(item.pedigree.environment.source,row.Environment);
  }
  await field('output').selectOption('matrix');
  const matrix=await archive('matrix');
  assert.equal(matrix.rows.length,36);
  await field('output').selectOption('sectors');
  const sectors=await archive('sectors');
  assert.equal(sectors.rows.length,4);
  await snap('sectors.png');
  await field('output').selectOption('spectrum');
  const spectrum=await archive('spectrum');
  assert.equal(spectrum.metadata.cases.length,1);
  const weighted=sectors.rows.slice(0,-1).reduce((s,r)=>s+r['Weight %']*r['TID krad(Si)']/100,0);
  assert.ok(Math.abs(weighted-sectors.rows.at(-1)['TID krad(Si)'])<1e-12);
  assert.ok(trade.rows.every(r=>r['TID krad(Si)']>0&&Math.abs(r['Half-step Δ at reference %'])<1));
  await press('Apply settings');
  await host.locator('[data-tab=mission][aria-pressed=true]').waitFor();
  await tab('shield');
  assert.equal(await field('depth').inputValue(),'3');
  assert.match(await field('sectors').inputValue(),/6,30/);
  return {matrix:matrix.rows.length,spectrum:spectrum.rows.length,revision:trade.metadata.run.revision,
    doses:trade.rows.map(r=>[r.Orbit,r.Environment,r['TID krad(Si)'],r['Half-step Δ at reference %']]),
    weighted:sectors.rows.at(-1)};
});
