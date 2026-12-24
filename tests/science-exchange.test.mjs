import test from 'node:test';
import assert from 'node:assert/strict';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {exchangeTask} from '../public/science-codecs.mjs';
import {freezeDataset,scriptDataset} from '../public/science-data.mjs';

const original={version:1,name:'Signed observation',columns:[{id:'z',unit:'m'}],rows:[[0],[116],[2],[3]],
  quality:[{},{z:'excluded'},{},{}],kind:'matrix',shape:[2,2],axes:[{id:'x',unit:'km',values:[20,25]},{id:'y',unit:'km',values:[2,7]}]};
async function bench(t,grants=['read','write','run','export']){
  const client=createAutomationSession({grants});
  t.after(()=>client.close());
  const revision=()=>client.inspectLocal(false).revision;
  const custom=async a=>{
    const r=await client.call('of_custom',a);
    assert.equal(r.ok,true,JSON.stringify(r.error));return r.data;
  };
  const commit=args=>custom({...args,commit:true,revision:revision()});
  await commit({mode:'capture',id:'sample',dataset:original});
  return {client,commit,custom,revision};
}
test('offline binary exchange commits only after preview, with explicit coordinates and redacted values',async t=>{
  const {client,custom,commit,revision}=await bench(t);
  for(const format of ['arrow','parquet','npz','mat','npy','netcdf','hdf5','ipynb']){
    const before=revision();
    const args={id:'sample',format,includeAxes:format!=='npy'};
    const {preview}=await custom({mode:'disclosure',...args});
    assert.equal(preview.axes.length,args.includeAxes?2:0);
    const {file}=await custom({mode:'encode',...args,disclosure:preview.digest});
    const chunks=[];
    await downloadArtifact(client,file,data=>chunks.push(data));
    const {transfer}=await uploadArtifact(client,'science',new Blob(chunks));
    const spec={id:'loaded',mode:'decode',format,transfer};
    const dry=await custom(spec);
    assert.deepEqual(dry.preview.shape,[2,2]);
    assert.equal(revision(),before);
    await commit(spec);
    const {summary}=await custom({mode:'summary',id:'loaded'});
    assert.equal(summary.columns[0].valid,3,format);
    assert.equal(summary.columns[0].max,3,format);
    if(format!=='npy'){
      assert.equal(summary.columns[0].excluded,1,format);
      const {comparison}=await custom({mode:'compare',id:'sample',otherId:'loaded'});
      assert.equal(comparison.columns[0].rmse,0);
      assert.equal(comparison.columns[0].maskChanges,0);
    }
    await client.call('of_transfer',{action:'drop',transfer});
    await client.call('of_transfer',{action:'drop',transfer:file.transfer});
  }
});
test('coordinate disclosure defaults to omission and binds the final format, selection and input digest',async t=>{
  const {client,commit,custom}=await bench(t);
  const args={id:'sample',format:'arrow'};
  const {preview}=await custom({mode:'disclosure',...args});
  assert.deepEqual(preview.axes,[]);
  const encoded={mode:'encode',...args,disclosure:preview.digest};
  for(const change of [{includeAxes:true},{name:'renamed'},{format:'parquet'}])
    assert.equal((await client.call('of_custom',{...encoded,...change})).error.code,'DISCLOSURE');
  const {file}=await custom(encoded);
  const {transfer}=await uploadArtifact(client,'science',await client.download(file));
  const {preview:imported}=await custom({mode:'decode',format:'arrow',transfer,id:'copy'});
  assert.equal(imported.axes,undefined);
  await commit({mode:'capture',id:'sample',dataset:{...original,rows:[[1],[2],[3],[4]]}});
  assert.equal((await client.call('of_custom',encoded)).error.code,'DISCLOSURE');
  const restricted=await bench(t,['read','run','write']);
  assert.equal((await restricted.client.call('of_custom',encoded)).error.code,'DENIED');
});
test('CCSDS arcs move bidirectionally through the existing Earth-centred exchange with clocks and frames',async()=>{
  for(const format of ['oem','aem']){
    const attitude=format==='aem';
    const columns=[{id:'time',type:'time',unit:'ms'},...(attitude?['qx','qy','qz','qw']:['x','y','z','vx','vy','vz'])
      .map((id,i)=>({id,unit:attitude?'1':i<3?'km':'km/s',frame:'TEME'}))];
    const rows=[0,1].map(i=>[Date.UTC(2026,0,1)+i*10000,...attitude?[0,0,0,1]:[7000,10*i,0,0,7,0]]);
    const file=await freezeDataset({version:1,name:'Synthetic',time:'time',columns,rows},{kind:'series'});
    const options={maxBytes:4194304,objectId:'2026-001A',name:'Synthetic'};
    const {blob}=await exchangeTask({file,format,options});
    assert.match(await blob.text(),/^CCSDS_/);
    const input=await exchangeTask({blob,format,options});
    assert.deepEqual((await scriptDataset(input.file)).rows,rows);
    assert.equal(input.file.table.columns[1].frame,'TEME');
  }
});
test('arbitrary notebook code is ignored, forged notebook imports fail and figure settings are undoable',async t=>{
  const {client,custom,commit}=await bench(t);
  const blob=new Blob([JSON.stringify({nbformat:4,cells:[{cell_type:'code',source:['raise RuntimeError()']}]})]);
  const {transfer}=await uploadArtifact(client,'science',blob);
  const reply=await client.call('of_custom',{mode:'decode',format:'ipynb',transfer,id:'attempt'});
  assert.equal(reply.ok,false);
  assert.match(reply.error.message,/never run/);
  const id='figure/dataset/sample',figure={kind:'surface',x:'x',y:'y',z:'z',title:'Measure & compare'};
  await commit({mode:'style',id,figure});
  const masked=await client.call('of_custom',{mode:'figure',id:'sample',includeAxes:true});
  assert.equal(masked.error.code,'INVALID_FIGURE');
  await commit({mode:'capture',id:'sample',dataset:{...original,quality:[{},{},{},{}]}});
  const out=await custom({mode:'figure',id:'sample',includeAxes:true});
  assert.equal(out.figure.kind,'surface');
  assert.ok(out.svg.includes('<svg'));assert.ok(out.svg.includes('Measure &amp; compare'));
  await commit({mode:'style',id,figure:null});
  assert.equal((await custom({mode:'list'})).views.length,0);
});
