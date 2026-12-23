import assert from 'node:assert/strict';
import {runSession} from './estimation-session.mjs';
import {readOrbitFile} from '../analysis.mjs';

const epoch='2016-12-31T23:55',end='2017-01-01T00:05';
const commands=[
  {action:'insert',kind:'vehicle',id:'sat:3000000969',spec:{name:'Sky clock',kind:'ideal',epoch:Date.parse(epoch+'Z'),perigeeKm:856,inclination:72,raan:53}},
  {action:'insert',kind:'point',id:'point:station',spec:{label:'Svalbard',latitude:78.23,longitude:15.4,heightKm:.42}}
];
await runSession({name:'Frame interchange',epoch,end,commands,area:'Exchange-followup'},async({w,button,field,download,snap})=>{
  await button('Frames & time').click();
  const text=await download('Export orbit OEM','first.oem'),initial=readOrbitFile(text)[0];
  assert.equal(initial.frame,'GCRF');assert.equal(initial.rows.length,11);
  const info=JSON.parse(await download('Export frame report','source.json'));
  assert.ok(text.includes('COMMENT Nebula Space Systems revision '+info.run.revision));
  const packets=JSON.parse(await download('Export CZML','sky.czml'));
  assert.equal(packets[1].position.referenceFrame,'FIXED');
  assert.equal(packets[1].position.cartesianVelocity.length,11*7);
  assert.match(JSON.parse(packets[1].properties.orbitalField).output.warnings.join(' '),/Missing EOP/);
  const raw=await download('Export station JSON','first.json'),station=JSON.parse(raw);
  await field('stationFile').setInputFiles({name:'return.json',mimeType:'application/json',buffer:Buffer.from(raw)});
  await button('Insert ITRF station').click();
  await field('frameStation').locator('option').nth(1).waitFor({state:'attached'});
  await field('frameStation').selectOption({index:1});
  const copy=JSON.parse(await download('Export station JSON','second.json'));
  const stationErrorM=1000*Math.hypot(...copy.position.map((x,i)=>x-station.position[i]));
  assert.ok(stationErrorM<.0001);
  await field('frameOutput').selectOption('TEME');
  await download('Export orbit OEM','teme.oem');
  await field('frameOutput').selectOption('ITRF');
  await w.getByText(/Missing EOP/).waitFor();
  const report=JSON.parse(await download('Export frame report','report.json'));
  const itrf=readOrbitFile(await download('Export orbit OEM','fixed.oem'))[0];
  assert.deepEqual(itrf.rows.flatMap(([time,...v])=>[new Date(time).toISOString(),...v.map(x=>x*1000)]),
    packets[1].position.cartesianVelocity);
  assert.deepEqual(report.output.taiMinusUtcSeconds,[36,37]);
  assert.match(report.output.warnings.join(' '),/Missing EOP/);
  await snap('missing-eop.jpg');
  await w.getByText('Earth orientation override for export').click();
  await field('frameEop').setInputFiles('validation/inputs/exchange-eop.json');
  await w.getByText('6 orientation days pinned for export.').waitFor();
  const pinned=JSON.parse(await download('Export frame report','pinned.json'));
  assert.notEqual(pinned.run.revision,report.run.revision);
  assert.ok(pinned.output.eop.covered);
  const precise=await download('Export orbit OEM','pinned.oem');
  assert.ok(precise.includes(pinned.run.revision));
  await download('Export CZML','pinned.czml');
  await button('Single orbit').click();
  await w.getByLabel('SP3, OEM or AEM file').setInputFiles({name:'orbit.oem',mimeType:'text/plain',buffer:Buffer.from(text)});
  await button('Insert reference orbit').click();
  await field('trial').locator('option').nth(1).waitFor({state:'attached'});
  await button('Frames & time').click();
  await w.getByText(/Original · GCRF/).waitFor();
  const second=readOrbitFile(await download('Export orbit OEM','second.oem'))[0];
  assert.equal(second.rows.length,initial.rows.length);
  const positionErrorM=Math.max(...second.rows.map((row,k)=>1000*Math.hypot(...row.slice(1,4).map((x,i)=>x-initial.rows[k][1+i]))));
  assert.ok(positionErrorM<.0001);
  await snap('gcrf-return.jpg');
  console.log({stationErrorM,positionErrorM});
});
