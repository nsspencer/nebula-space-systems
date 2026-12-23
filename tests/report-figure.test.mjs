import assert from 'node:assert/strict';
import test from 'node:test';
import {renderFigure} from '../public/report-figure.mjs';
import {chunkFor} from '../public/automation-reports.mjs';
import {plotExamples,plotSchema} from '../public/plot-schema.mjs';
import {createHash} from 'node:crypto';
const columns=[{id:'time',type:'time'},{id:'x',type:'number',unit:'km'},{id:'y',type:'number',unit:'km'},{id:'v',type:'number',unit:'s'}];
const table={name:'Trial <script> & "Elevation"',time:'time',revision:'a123',columns};
const rows=[[0,1,8,4],[1000,3,9,4],[2000,null,4,0],[3000,4,1,0]];
function source(rows,split=2){
  return {table,total:rows.length,chunks:[chunkFor(rows.slice(0,split),0),chunkFor(rows.slice(split),split)]};
}
test('standard SVG preserves styles and rejects malformed border fields',async()=>{
  const style={weight:2,outlineWidth:1.5,outlineColor:'#101234',stroke:'both'};
  const run=await renderFigure(source(rows),{series:['x'],columns:{x:style}});
  const doc=await run.artifact.blob.text();
  assert.match(doc,/stroke="#101234" stroke-linejoin="round" stroke-width="5"/);
  assert.match(doc,/stroke="#101234" stroke-width="7" stroke-linecap="round"/);
  for(const bad of [{outlineWidth:13},{outlineColor:'bad"'}])
    await assert.rejects(renderFigure(source(rows),{columns:{x:bad}}),{code:'INVALID_FIGURE'});
});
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

const svg=(input,chart,bytes,load=()=>import('echarts'))=>
  renderFigure(input,{chart},undefined,bytes,load);
test('every advertised chart type exports offline as vector geometry with the source revision',async()=>{
  const examples=plotExamples();
  assert.deepEqual(examples.map(r=>r.id),plotSchema.properties.type.enum);
  for(const {source,example,id} of examples){
    const {columns,rows}=source.sources[0].dataset;
    const chart={...example.chart,title:'Trial '+id,width:720,height:400};
    const input={table:{columns:columns.map(c=>({type:'number',...c})),revision:'rev-5'},total:rows.length,
      chunks:[chunkFor(rows.slice(0,2),0),chunkFor(rows.slice(2),2)]};
    const {artifact,pages,metadata}=await svg(input,chart);
    const doc=await artifact.blob.text();
    assert.match(doc,/<svg [^>]*viewBox="0 0 720 400">/);
    assert.ok(doc.includes('<title>Trial '+id+'</title>'));
    assert.match(doc,/<path d="M/);
    assert.doesNotMatch(doc,/<(?:script|image|style|foreignObject)\b|\bNaN\b|\bInfinity\b|(?:xlink:)?href=/i);
    for(const [,key] of doc.matchAll(/url\(#([^)]+)\)/g))assert.ok(doc.includes('id="'+key+'"'));
    assert.equal(metadata.type,id);
    assert.equal(metadata.total,rows.length);
    assert.equal(metadata.revision,'rev-5');
    assert.equal(pages,2);
    assert.equal(createHash('sha256').update(doc).digest('hex'),artifact.sha256);
  }
});
test('chart SVG escapes titles, legend text, categories and provenance and keeps stable hashes',async()=>{
  const label='x</text><script>alert(1)</script><image href="data:bad" onload="run"/>&';
  const chart={type:'bar',title:label,x:'site',series:[{field:'amount',name:label,color:'#73ffee'}]};
  const columns=[{id:'site',type:'text'},{id:'amount',type:'number'}];
  const input={table:{name:label,columns},total:2,chunks:[chunkFor([[label,5],['Ω',7]],0)]};
  const {artifact}=await svg(input,chart);
  const doc=await artifact.blob.text();
  assert.match(doc,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(doc,/<(?:script|image|style)\b|<\w+[^>]*\bonload=/i);
  assert.match(doc,/#73ffee/i);
  assert.equal(artifact.sha256,(await svg(input,chart)).artifact.sha256);
});
test('scatter SVG preserves all eligible points across table pages and output buffers',async()=>{
  const data=Array.from({length:600},(_,i)=>[i*1000,i,3+Math.sin(i),0]);
  const input=source(data,240);
  input.chunks[1]=chunkFor(data.slice(240),240,[{y:'excluded'}]);
  const chart={type:'scatter',x:'x',series:[{field:'y',color:'#73ffee'}]};
  const {artifact,metadata}=await svg(input,chart);
  const doc=await artifact.blob.text();
  assert.equal(metadata.valid,599);
  assert.equal(metadata.missing,1);
  assert.equal([...doc.matchAll(/<path [^>]+fill="#73ffee"/gi)].length,599);
  assert.equal(createHash('sha256').update(doc).digest('hex'),artifact.sha256);
});
test('chart SVG rejects unusable dimensions, incomplete inputs and exhausted scratch before loading ECharts',async()=>{
  const chart={type:'line',series:[{field:'x'}]};
  let loaded=false;
  const unexpected=()=>{loaded=true;throw Error('Unexpected chart allocation')};
  for(const [input,settings,bytes] of [
    [source(rows),{width:319}],[source(rows),{height:.5}],
    [source(rows),{width:Number.MAX_SAFE_INTEGER}],[source(rows),{},1024],
    [{...source(rows),total:7},{}]
  ])await assert.rejects(svg(input,{...chart,...settings},bytes,unexpected));
  assert.equal(loaded,false);
});
