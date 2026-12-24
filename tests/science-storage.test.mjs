import assert from 'node:assert/strict';
import test from 'node:test';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {freshScience,lookupDataset,outputFile,reclaimScience,scienceStorage,withDataset} from '../public/science-model.mjs';
import {freezeDataset,scriptDataset,sharedDataset} from '../public/science-data.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {packProject,inspectProject,portableInput,unpackProject} from '../public/portable-project.mjs';
import {digest,enc,prefix} from '../public/portable-index.mjs';

const full={includePrivate:true};
const watts=value=>({version:1,name:'sensor',columns:[{id:'power',unit:'W'},{id:'tag',type:'text'}],
  rows:[[value,'sensor record '+value]]});

function workspace(t,initial,grants=['read','write','run']){
  let executions=0;
  const session=createAutomationSession({initial,grants,worker:(msg,signal,receive)=>{
    assert.equal(msg.type,'transform');
    executions++;
    return analyzeTables(msg,receive);
  }});
  t.after(()=>session.close());
  const revision=()=>session.inspectLocal(false).revision;
  const call=async(args,tool='of_custom')=>{
    const result=await session.call(tool,args);
    assert.equal(result.ok,true,JSON.stringify(result.error));
    return result.data;
  };
  const edit=args=>call({...args,revision:revision(),commit:true});
  const run=async args=>{
    const {id:job}=await call({mode:'run',...args});
    const status=await call({job},'of_wait');
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    return job;
  };
  return {session,call,edit,run,revision,executions:()=>executions,model:()=>session.snapshot().science,
    history:direction=>call({direction,revision:revision()},'of_history')};
}

test('five replacements keep one current file, preserving aliases, zero-byte datasets and immutable revisions',async()=>{
  const past=[];
  let model=freshScience();
  assert.deepEqual(scienceStorage(undefined),scienceStorage(model));
  for(let value=0;value<5;value++){
    const file=await freezeDataset(watts(value));
    model=withDataset(model,'power','Observed power',file);
    past.push(Object.freeze(model));
    Object.freeze(model.files);
    assert.equal(reclaimScience(model),model);
    assert.deepEqual(scienceStorage(model),{files:1,bytes:file.bytes,reachableFiles:1,reachableBytes:file.bytes,
      reclaimableFiles:0,reclaimableBytes:0,historyOnlyFiles:0,historyOnlyBytes:0});
  }
  for(const [i,prior] of past.entries())
    assert.deepEqual((await scriptDataset(lookupDataset(prior,'power'))).rows,watts(i).rows);
  const current=lookupDataset(model,'power');
  model=withDataset(model,'alias','Second name',current);
  assert.equal(scienceStorage(model).files,1);
  const empty=await freezeDataset({...watts(0),rows:[]});
  model=withDataset(model,'power','Empty',empty);
  assert.equal(lookupDataset(model,'alias'),current);
  assert.equal(scienceStorage(model).files,2);
  assert.equal(scienceStorage(model).bytes,current.bytes);
  model=withDataset(model,'alias','Other empty',empty);
  assert.equal(scienceStorage(model).files,1);
  assert.equal(scienceStorage(model).bytes,0);
  assert.throws(()=>reclaimScience({...model,files:{}}),/Missing referenced/);
  const saved=await packProject(createScenario({science:past.at(-1)}),full);
  assert.equal(saved.manifest.parts.filter(p=>p.path[0]==='scienceData').length,1);
  assert.deepEqual((await unpackProject(saved.blob)).project.science,past.at(-1));
});

test('undo, redo, deleted definitions and full .ofp preserve every retained projected input and output, including replay',async t=>{
  const a=workspace(t);
  const capture=value=>a.edit({mode:'capture',id:'sensor',dataset:watts(value)});
  await capture(0);
  await a.edit({mode:'define',definition:{version:1,id:'copy',name:'Measured power',engine:'transform',spec:{version:1},
    inputs:[{id:'sensor',dataset:'sensor',columns:['power']}],outputs:[{id:'watts'}]}});
  const history=[];
  for(const value of [0,10]){
    const old=lookupDataset(a.model(),'sensor');
    await a.edit({mode:'retain',job:await a.run({id:'copy'})});
    const before=a.model(),run=before.runs.at(-1);
    assert.notEqual(run.inputs[0].digest,old.sha256);
    history.push(run);
    await capture(value+10);
    const after=a.model();
    assert.equal(Object.hasOwn(after.files,old.sha256),false);
    assert.deepEqual(after.runs,history);
    const hashes=new Set(history.flatMap(r=>[...r.inputs,...r.outputs].map(p=>p.digest)));
    const stats=scienceStorage(after);
    assert.equal(stats.historyOnlyFiles,hashes.size);
    assert.equal(stats.historyOnlyBytes,[...hashes].reduce((sum,key)=>sum+after.files[key].bytes,0));
    assert.equal(stats.reachableFiles,hashes.size+1);
    assert.equal(stats.reclaimableBytes,0);
    await a.history('undo');
    assert.deepEqual(a.model(),before);
    await a.history('redo');
    assert.deepEqual(a.model(),after);
  }
  await a.edit({mode:'remove',id:'copy'});
  const saved=await packProject(a.session.snapshot(),full);
  const {project}=await unpackProject(saved.blob);
  assert.deepEqual(project.science,a.model());
  const b=workspace(t,project);
  for(const [i,run] of history.entries()){
    const expected=[[10*i]];
    const data=outputFile(b.model(),run,'watts');
    assert.deepEqual((await scriptDataset(data)).rows,expected);
    const opened=await b.run({mode:'open',runId:run.id,allowHistorical:true});
    assert.deepEqual((await b.call({job:opened},'of_results')).rows,expected);
    assert.equal(b.executions(),i);
    const replay=await b.run({runId:run.id});
    assert.deepEqual((await b.call({job:replay},'of_results')).rows,expected);
    assert.equal(b.executions(),i+1);
  }
});

// Simulate an older full writer retaining a replaced file. Both files and all
// chunk checksums are genuine. Only the list of named datasets has changed.
async function legacyArchive(scope='full'){
  const old=await freezeDataset({name:'Private old data',columns:[{id:'secret',type:'text'}],rows:[['Legacy private sensor']]});
  const keep=await sharedDataset(await freezeDataset(watts(0)));
  const active=withDataset(freshScience(),'result1','Result 1',keep);
  const science=withDataset(active,'old','Unused',old);
  const source=createScenario({id:'shared-results',name:'Selected results',start:Date.UTC(2000,0,1),science});
  const {manifest,blob}=await packProject(source,full);
  const {ranges}=await inspectProject(blob);
  const part=manifest.parts.find(p=>p.path.join('.')==='science.datasets');
  const [key]=part.hashes;
  const data=enc.encode(JSON.stringify(active.datasets));
  const replaced=await digest(data);
  part.hashes=[replaced];
  const chunks=[];
  for(const chunk of manifest.chunks){
    if(chunk[0]===key){
      chunks.push(data);
      manifest.expandedBytes+=data.length-chunk[1];
      chunk[0]=replaced;chunk[1]=data.length;
    }else chunks.push(blob.slice(...ranges.get(chunk[0])));
  }
  manifest.scope=scope;
  const header=new Uint8Array(await blob.slice(0,prefix).arrayBuffer()),index=enc.encode(JSON.stringify(manifest));
  new DataView(header.buffer).setUint32(4,index.length);
  header.set(enc.encode(await digest(index)),8);
  return {blob:new Blob([header,index,...chunks]),active,old,keep};
}

test('legacy cleanup preview is read-only, commit is authorized and undoable, full exports omit only orphans',async t=>{
  const {blob,old,active,keep}=await legacyArchive();
  const {project}=await unpackProject(blob);
  const a=workspace(t,project);
  const original=a.model();
  const stats={files:2,bytes:keep.bytes+old.bytes,reachableFiles:1,reachableBytes:keep.bytes,
    reclaimableFiles:1,reclaimableBytes:old.bytes,historyOnlyFiles:0,historyOnlyBytes:0};
  assert.deepEqual(scienceStorage(original),stats);
  assert.deepEqual((await a.call({mode:'list'})).storage,stats);
  assert.deepEqual(portableInput(project,full).science,active);
  const packed=await packProject(project,full);
  assert.doesNotMatch(await packed.blob.text(),/Legacy private sensor|Private old data/);
  assert.deepEqual((await unpackProject(packed.blob)).project.science,active);
  assert.deepEqual(project.science,original);
  const before=a.revision();
  assert.deepEqual((await a.call({mode:'reclaim'})).preview,stats);
  assert.equal(a.revision(),before);
  assert.deepEqual(a.model(),original);
  const denied=workspace(t,project,['read','run']);
  const cleanup={mode:'reclaim',commit:true};
  assert.equal((await denied.session.call('of_custom',{...cleanup,revision:denied.revision()})).error?.code,'DENIED');
  assert.deepEqual((await a.edit(cleanup)).preview,stats);
  assert.deepEqual(a.model(),active);
  assert.equal((await a.call({mode:'list'})).storage.reclaimableFiles,0);
  assert.equal((await a.session.call('of_custom',{...cleanup,revision:before})).error?.code,'STALE');
  await a.history('undo');
  assert.deepEqual(a.model(),original);
  await a.history('redo');
  assert.deepEqual(a.model(),active);
});

test('legacy cleanup never hides corrupt orphan pages or smuggled files on import',async()=>{
  const {blob,old}=await legacyArchive();
  const {project}=await unpackProject(blob);
  const {ranges}=await inspectProject(blob);
  const [start]=ranges.get(old.pages[0].sha256);
  const tampered=new Blob([blob.slice(0,start),Uint8Array.of(199),blob.slice(start+1)]);
  await assert.rejects(unpackProject(tampered),/Changed binary chunk/);
  const json=JSON.parse(exportScenario(project,full));
  const page=json.project.science.files[old.sha256].pages[0];
  page.data=(page.data.startsWith('A')?'B':'A')+page.data.slice(1);
  assert.throws(()=>importScenario(JSON.stringify(json)),/checksum|integrity|digest|corrupt/i);
  await assert.rejects(unpackProject((await legacyArchive('results')).blob),/Unexpected private analysis data/);
});
