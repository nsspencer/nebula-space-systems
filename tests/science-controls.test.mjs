import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {controlFile,controlIds,listControls} from '../public/science-controls.mjs';
import {scienceDigest,scriptDataset,validateDataset} from '../public/science-data.mjs';
import {compareOutputs,summarizeOutput} from '../public/science-summary.mjs';

const references={
  'orekit-blue':['Blue-Ridge','blue'],
  'orekit-coastal':['Coastal-link','coastal'],
  'orekit-atlantic':['Atlantic-imaging','atlantic']
};
const read=name=>readFile(new URL('../validation/'+name,import.meta.url));
const hash=data=>createHash('sha256').update(data).digest('hex');
const bytes=97*7*9;

test('every time and TEME PV component matches the archived independent Orekit output exactly',async()=>{
  const json=await read('orekit-reference.json'),archive=JSON.parse(json);
  // Autocrlf can change Python source line endings. The archived JSON inputs
  // are binary-preserved by .gitattributes, including their trailing newline.
  const generator=(await read('orekit-reference.py')).toString('utf8').replaceAll('\r\n','\n');
  assert.deepEqual(controlIds,Object.keys(references));
  assert.ok(Object.isFrozen(controlIds));
  for(const [id,[name,key]] of Object.entries(references)){
    const raw=await read('inputs/'+name+'.json');
    const {project}=JSON.parse(raw),spec=project.records[0][16];
    const ref=await controlFile(id);
    const {file,provenance:p}=ref;
    validateDataset(file,{deep:true});
    assert.equal(ref.id,id);
    assert.ok(ref.citation.includes(name)&&ref.citation.includes('13.1.9'));
    assert.equal(ref.digest,file.sha256);
    assert.equal(file.bytes,bytes);
    assert.equal(file.total,97);
    assert.equal(file.kind,'series');
    assert.deepEqual(file.shape,[97]);
    assert.deepEqual(file.table.run.metadata,{sourceType:'reference-control',id,citation:ref.citation,provenance:p});
    assert.equal(file.table.time,'time');
    assert.equal(file.table.epoch,undefined);
    assert.deepEqual(file.table.columns.map(c=>[c.id,c.type,c.unit,c.frame]),[
      ['time','time','ms',undefined],
      ...['x','y','z'].map(k=>[k,'number','km','TEME']),
      ...['vx','vy','vz'].map(k=>[k,'number','km/s','TEME'])
    ]);
    assert.equal(p.generator,'validation/orekit-reference.py');
    assert.equal(p.generatorSha256,hash(generator));
    assert.equal(p.reference,'validation/orekit-reference.json');
    assert.equal(p.referenceSha256,hash(json));
    assert.equal(p.input,'validation/inputs/'+name+'.json');
    assert.equal(p.inputSha256,hash(raw));
    assert.equal(p.implementation,archive.metadata.orekit);
    assert.deepEqual(p.dataSHA256,archive.metadata.dataSHA256);
    assert.equal(p.example,name);
    assert.equal(p.section,key+'.pv');
    assert.equal(p.samplesSha256,scienceDigest(archive[key].pv));
    assert.equal(p.clock,'UTC');
    assert.equal(p.frame,'TEME');
    assert.equal(p.epoch,project.start);
    assert.equal(p.end,project.end);
    assert.equal(p.stepSeconds,900);
    assert.deepEqual(p.initialElements,spec.definition);
    assert.equal(p.propagator,spec.propagator);
    assert.equal(p.j2,spec.propagator==='j2'?1.08262999e-3:undefined);
    const {rows,quality}=await scriptDataset(file);
    assert.deepEqual(rows,archive[key].pv);
    assert.equal(rows.at(-1)[0],project.end);
    for(const [i,row] of rows.entries()){
      assert.equal(row[0],project.start+i*900000);
      assert.ok(Object.values(quality[i]).every(x=>x==='valid'));
    }
  }
});

test('exactly matching initial states isolate the subsequent effect of J2 on two matched clocks',async()=>{
  const coastal=await controlFile('orekit-coastal'),atlantic=await controlFile('orekit-atlantic');
  const left=await scriptDataset(coastal.file),right=await scriptDataset(atlantic.file);
  assert.deepEqual(left.rows[0],right.rows[0]);
  assert.deepEqual(coastal.provenance.initialElements,atlantic.provenance.initialElements);
  // A circular two-body orbit has constant radius and speed and orthogonal PV.
  const radius=6378.137+550,speed=Math.sqrt(398600.4418/radius);
  for(const [,x,y,z,u,v,w] of left.rows){
    assert.ok(Math.abs(Math.hypot(x,y,z)-radius)<1e-9);
    assert.ok(Math.abs(Math.hypot(u,v,w)-speed)<1e-12);
    assert.ok(Math.abs(x*u+y*v+z*w)<1e-8);
  }
  const result=await compareOutputs(coastal.file,atlantic.file);
  assert.equal(result.columns.length,6);
  assert.ok(result.columns.every(c=>c.paired===97&&c.maskChanges===0&&c.rmse>0));
  const same=await compareOutputs(coastal.file,(await controlFile('orekit-coastal')).file);
  assert.ok(same.columns.every(c=>c.rmse===0));
  const blue=await controlFile('orekit-blue');
  await assert.rejects(compareOutputs(blue.file,coastal.file),{code:'COMPARE_TIME'});
  const summary=await summarizeOutput(blue.file);
  assert.equal(summary.time.start,blue.provenance.epoch);
  assert.equal(summary.time.end,blue.provenance.end);
});

test('offline descriptors omit pages, keep immutable identity and enforce budget and abort signals',async()=>{
  const original=globalThis.fetch;
  try{
    globalThis.fetch=()=>assert.fail('Reference controls may not use a network fetch.');
    const items=await listControls({maxBytes:bytes});
    assert.deepEqual(items.map(x=>x.id),controlIds);
    for(const info of items){
      const {file,...item}=await controlFile(info.id,{maxBytes:bytes});
      assert.deepEqual(info,{...item,table:file.table,total:97,kind:'series'});
      assert.ok(!JSON.stringify(info).includes('"pages"'));
      assert.ok(Object.isFrozen(info.provenance));
      assert.throws(()=>{info.provenance.initialElements.inclination=0},TypeError);
    }
    await assert.rejects(controlFile('orekit-blue',{maxBytes:bytes-1}),{code:'DATASET_BUDGET'});
    await assert.rejects(listControls({maxBytes:0}),{code:'DATASET_BUDGET'});
    await assert.rejects(controlFile('orekit-blue',{signal:AbortSignal.abort()}),{name:'AbortError'});
    await assert.rejects(listControls({signal:AbortSignal.abort()}),{name:'AbortError'});
    for(const key of ['constructor','__proto__','orekit-blue.pv',null])
      await assert.rejects(controlFile(key),{code:'MISSING_INPUT'});
  }finally{globalThis.fetch=original}
});
