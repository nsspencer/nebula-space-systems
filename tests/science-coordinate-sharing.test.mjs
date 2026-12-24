import test from 'node:test';
import assert from 'node:assert/strict';
import {freezeDataset,scriptDataset} from '../public/science-data.mjs';
import {packProject,unpackProject,previewResults,portableInput} from '../public/portable-project.mjs';
import {digest,enc,prefix} from '../public/portable-index.mjs';
import {lookupDataset} from '../public/science-model.mjs';
import {artifactTools,createArtifacts} from '../public/automation-artifacts.mjs';

const utc=Date.UTC(2025,6,1);
const basic={run:'PrivateRun',output:'map'};
const optIn={...basic,includeAxes:true};
const alias={...basic,output:'alias'};
async function source(mid=2){
  const output=await freezeDataset({kind:'grid',shape:[3,2],name:'Private file',
    axes:[{id:'x',name:'Private name',type:'number',unit:'m',frame:'ITRF',values:[-1,mid,4],note:'Private axis'},
      {id:'utc',type:'time',values:[new Date(utc).toISOString(),utc+720000]}],
    columns:[{id:'t',type:'time'},{id:'level',type:'number',unit:'1'}],
    rows:[[utc-8640000,0],[utc+8640000,99],[null,1],[null,2],[null,3],[null,4]],
    quality:[{t:'missing'},{t:'excluded',level:'excluded'},{},{},{},{}]},{pageRows:2});
  const hidden=await freezeDataset({columns:[{id:'secret',type:'text'}],rows:[['Private row']]});
  return {name:'Private project',science:{runs:[{id:basic.run,outputs:[
    {id:'map',digest:output.sha256},{id:'alias',digest:output.sha256},{id:'hidden',digest:hidden.sha256}]}],
    files:{[output.sha256]:output,[hidden.sha256]:hidden}}};
}

test('coordinate disclosure preview commits to selected files, order and opt-in only',async()=>{
  const project=await source(),results=[optIn,alias];
  const preview=previewResults(project,results);
  assert.match(preview.previewSha256,/^[0-9a-f]{64}$/);
  assert.deepEqual(preview.results,[{...optIn,rows:6,axes:[
    {id:'x',type:'number',unit:'m',frame:'ITRF',count:3,first:-1,last:4,min:-1,max:4},
    {id:'utc',type:'time',unit:'ms',count:2,first:utc,last:utc+720000,min:utc,max:utc+720000}]},
    {...alias,includeAxes:false,rows:6,axes:[]}]);
  const changed=previewResults(await source(1),results);
  assert.deepEqual(changed.results,preview.results);
  assert.notEqual(changed.previewSha256,preview.previewSha256);
  assert.notEqual(previewResults(project,[alias,optIn]).previewSha256,preview.previewSha256);
  assert.notEqual(previewResults(project,[basic,alias]).previewSha256,preview.previewSha256);
  assert.throws(()=>previewResults(project,[{...optIn,output:'hidden'}]),/no coordinate values/);
  assert.throws(()=>portableInput(project,{results:[{...optIn,includeAxes:1}]}),/Select a run ID/);
  assert.throws(()=>previewResults(project,results,{maxScienceBytes:12}),/allowance/);
  assert.throws(()=>previewResults(project,results,{signal:AbortSignal.abort()}),{name:'AbortError'});
});

test('results-only retains approved axes and clock bounds, omits hidden timestamps and alias coordinates',async()=>{
  const project=await source();
  const plain=await packProject(project,{results:[basic]});
  assert.equal(plain.manifest.coordinates,undefined);
  const blank=(await unpackProject(plain.blob)).project;
  assert.equal(blank.start,Date.UTC(2000,0,1));
  assert.equal(lookupDataset(blank.science,'result1').axes,undefined);
  const saved=await packProject(project,{results:[optIn,alias]});
  assert.equal(saved.manifest.coordinates,true);
  assert.doesNotMatch(await saved.blob.text(),/Private|secret/);
  const copy=(await unpackProject(saved.blob)).project;
  assert.deepEqual([copy.start,copy.end],[utc,utc+720000]);
  const file=lookupDataset(copy.science,'result1');
  assert.deepEqual(file.axes,[{id:'x',type:'number',unit:'m',frame:'ITRF',values:[-1,2,4]},
    {id:'utc',type:'time',unit:'ms',values:[utc,utc+720000]}]);
  assert.equal(lookupDataset(copy.science,'result2').axes,undefined);
  const restored=await scriptDataset(file);
  assert.deepEqual(restored.rows,[[null,0],[null,null],[null,1],[null,2],[null,3],[null,4]]);
  assert.deepEqual(restored.quality.slice(0,2),[{t:'missing',level:'valid'},{t:'excluded',level:'excluded'}]);
  assert.deepEqual(copy.science.runs,[]);
});

async function spoof({blob,manifest},include){
  const head=new Uint8Array(await blob.slice(0,prefix).arrayBuffer()),view=new DataView(head.buffer);
  const payload=blob.slice(prefix+view.getUint32(4));
  const index=enc.encode(JSON.stringify({...manifest,coordinates:include||undefined}));
  view.setUint32(4,index.length);head.set(enc.encode(await digest(index)),8);
  return new Blob([head,index,payload]);
}

test('integrity checks reject misleading results-only coordinate declarations',async()=>{
  const project=await source();
  const saved=await packProject(project,{results:[optIn]});
  const plain=await packProject(project,{results:[basic]});
  await assert.rejects(unpackProject(await spoof(saved,false)),/metadata or masked/);
  await assert.rejects(unpackProject(await spoof(plain,true)),/coordinate disclosure/);
});

test('of_portable requires export and run, current-session preview, exact digest and unchanged inputs',async t=>{
  const props=artifactTools().find(item=>item.name==='of_portable').inputSchema.properties;
  assert.ok(props.action.enum.includes('previewResults'));
  assert.equal(props.results.items.properties.includeAxes.type,'boolean');
  const results=[optIn],review={action:'previewResults',results};
  const ctx={signal:new AbortController().signal,source:await source(),expected:'revision'};
  for(const denied of ['run','export']){
    const api=createArtifacts({check(scope){if(scope===denied)throw Error('Denied '+scope);}});
    await assert.rejects(api.execute('of_portable',review,ctx),new RegExp('Denied '+denied));
  }
  const make=()=>createArtifacts({check(){},transfers:{downloadBlob:({blob})=>({blob})}});
  const api=make(),call=(a,c=ctx)=>api.execute('of_portable',a,c);
  const {previewSha256}=await call(review),pack={action:'pack',results,previewSha256};
  const denied={code:'PREVIEW_REQUIRED'};
  await assert.rejects(make().execute('of_portable',pack,ctx),denied);
  await assert.rejects(call({...pack,previewSha256:undefined}),denied);
  await assert.rejects(call({...pack,results:[optIn,alias]}),denied);
  await assert.rejects(call(pack,{...ctx,source:await source(3)}),denied);
  const old={Worker:globalThis.Worker,self:globalThis.self};
  t.after(()=>{for(const [key,value] of Object.entries(old)){
    if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  }});
  // Route dispatch into the real isolated artifact handler in this test process.
  globalThis.self={};
  await import('../public/automation-artifact-worker.mjs');
  globalThis.Worker=class {
    postMessage(data){
      self.postMessage=result=>this.onmessage({data:result});
      self.onmessage({data:structuredClone(data)});
    }
    terminate(){}
  };
  const download=await call(pack);
  assert.equal(download.manifest.coordinates,true);
  const copy=(await unpackProject(download.blob)).project;
  assert.deepEqual(lookupDataset(copy.science,'result1').axes[0].values,[-1,2,4]);
});
