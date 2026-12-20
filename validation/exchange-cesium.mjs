// Independent file reader. No application modules or network access.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
const root=process.argv[2];
const pinned=process.argv[3]==='pinned';
const packets=JSON.parse(readFileSync(join(root,pinned?'pinned.czml':'sky.czml'),'utf8'));
const rows=readFileSync(join(root,pinned?'pinned.oem':'fixed.oem'),'utf8').split(/\r?\n/).filter(r=>/^\d{4}-/.test(r));
const browser=await chromium.launch(launchOptions);
let result;
try{
  const page=await browser.newPage();
  await page.route('**/*',r=>r.abort());
  await page.addScriptTag({path:'.orbital-cache/exchange-test/node_modules/cesium/Build/Cesium/Cesium.js'});
  result=await page.evaluate(async({rows,packets})=>{
    const {CzmlDataSource,JulianDate,VERSION}=Cesium;
    const scene=await CzmlDataSource.load(packets);
    const [sat]=scene.entities.values;
    const data=JSON.parse(sat.properties.orbitalField.getValue(scene.clock.startTime));
    const positions=[];
    for(const row of rows){
      const [stamp,...values]=row.split(/\s+/);
      const when=JulianDate.fromIso8601(stamp+'Z');
      const {x,y,z}=sat.position.getValue(when);
      positions.push(Math.hypot(...[x,y,z].map((v,k)=>v-1000*values[k])));
    }
    return {version:VERSION,revision:data.run.revision,frame:data.output.frame,samples:positions.length,
      maxPositionDifferenceM:Math.max(...positions),elapsedSISeconds:JulianDate.secondsDifference(scene.clock.stopTime,scene.clock.startTime)};
  },{rows,packets});
}finally{await browser.close();}
assert.equal(result.samples,11);assert.equal(result.frame,'ITRF');
assert.equal(result.elapsedSISeconds,601);assert.ok(result.maxPositionDifferenceM<.0001);
console.log(result);
writeFileSync(join(root,pinned?'cesium-pinned.json':'cesium.json'),JSON.stringify(result,null,2));
