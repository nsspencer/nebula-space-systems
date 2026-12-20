import assert from 'node:assert/strict';
import test from 'node:test';
import {renderFigure} from '../public/report-figure.mjs';
import {chunkFor} from '../public/automation-reports.mjs';
import {createHash} from 'node:crypto';
const columns=[{id:'time',type:'time'},{id:'x',type:'number',unit:'km'},{id:'y',type:'number',unit:'km'},{id:'v',type:'number',unit:'s'}];
const table={name:'Trial <script> & "Elevation"',time:'time',revision:'a123',columns};
const rows=[[0,1,8,4],[1000,3,9,4],[2000,null,4,0],[3000,4,1,0]];
function source(rows,split=2){
  return {table,total:rows.length,chunks:[chunkFor(rows.slice(0,split),0),chunkFor(rows.slice(split),split)]};
}
test('SVG escapes labels and preserves gaps, held steps, overlays, UTC and numeric axes',async()=>{
  const view={overlay:true,series:['x','y'],limits:[0,10],columns:{x:{stroke:'step'},y:{stroke:'dash'}}};
  const run=await renderFigure(source(rows),view);
  const doc=await run.artifact.blob.text();
  assert.match(doc,/Trial &lt;script&gt; &amp; &quot;Elevation&quot;/);
  assert.match(doc,/1970-01-01 00:00:03.000/);
  assert.match(doc,/M137,450\.8H524\.667V382\.4M1300,348\.2/);
  assert.match(doc,/stroke-dasharray/);
  assert.equal(run.metadata.overlay,true);
  assert.equal(run.pages,2);
  assert.equal(createHash('sha256').update(doc).digest('hex'),run.artifact.sha256);
  assert.equal((await renderFigure(source(rows,1),view)).artifact.sha256,run.artifact.sha256);
  const cross=await renderFigure(source(rows),{overlay:true,x:'y'});
  assert.equal(cross.metadata.overlay,false);
  assert.deepEqual(cross.metadata.series,['x','v']);
});
test('invalid SVG options, incomplete rows and missing data cannot produce a misleading artifact',async()=>{
  for(const config of [{series:['none']},{x:'x',series:['x']},{columns:{y:{color:'red" onload="x'}}},
    {columns:{v:{scale:[5,2]}}},{x:'none'},{columns:{y:{weight:8}}},{series:['x','x']}]){
    await assert.rejects(renderFigure(source(rows),config));
  }
  await assert.rejects(renderFigure(source(rows),{series:['x','none']}),{code:'INVALID_FIGURE',path:'figure.series[1]'});
  await assert.rejects(renderFigure({...source(rows),total:8}));
  await assert.rejects(renderFigure(source([])));
});
test('extrema at chunk boundaries survive large SVG path flushes',async()=>{
  const data=Array.from({length:16001},(_,i)=>[i*10,i===8000?10:1,1,1]);
  const {artifact}=await renderFigure(source(data,8000),{series:['x'],limits:[0,10]});
  const text=await artifact.blob.text();
  assert.match(text,/L718.5,118/);
  assert.equal((text.match(/L[\d.]+,[\d.]+/g)??[]).length,16000);
  assert.doesNotMatch(text,/NaN|undefined|Infinity/);
});
