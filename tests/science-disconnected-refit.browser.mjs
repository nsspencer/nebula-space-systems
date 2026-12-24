import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {disconnected} from './science-disconnected-fixture.mjs';
guardGraphics(import.meta.url);

await disconnected('refit',async({stage,open,editor,click,files,consent,approve,rows,dropdown,saveInput,archive})=>{
  await open('linear');
  const linear=await rows(5);
  assert.deepEqual(linear.map(r=>Number(r[2])),[10,12,14,16,18]);
  const run=await dropdown('Run or dataset').inputValue();
  await stage('replace measurements');
  // Replace the bound observation data through the editor. Only the typed
  // notebook display output may be read. No saved code is granted execution.
  const observations={version:1,kind:'table',name:'Masked observations',
    columns:[{id:'seconds',unit:'s',type:'number'},{id:'angle',unit:'°',type:'number'}],
    rows:[11,11,14,15,19,999,null].map((v,i)=>[i,v]),quality:[{},{},{},{},{},{angle:'excluded'},{angle:'missing'}]};
  const notebook={nbformat:4,nbformat_minor:5,metadata:{},cells:[{id:'saved',cell_type:'code',metadata:{},
    execution_count:1,source:['raise RuntimeError("never execute imported source")'],
    outputs:[{output_type:'display_data',metadata:{},data:{'application/json':observations}}]}]};
  await click('Exchange');
  const source=await saveInput({name:'observations.ipynb',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(notebook))},'ipynb','sample',true);
  assert.deepEqual(source.slice(-2),[['5','excluded'],['6','missing']]);
  assert.equal(await consent.count(),0);
  assert.equal(files(),0);
  // The constant least squares fit is mean(11,11,14,15,19)=14.
  // The two masked measurements cannot affect the fit or its RMS.
  await click('Definition');
  await editor.getByLabel('Polynomial order').fill('0');
  await editor.locator('summary').filter({hasText:'Numerical checks'}).click();
  await editor.locator('textarea[aria-label="Numerical checks"]').fill(JSON.stringify([
    {output:'rms',column:'value',expected:Math.sqrt(44/5),atol:1e-10}
  ]));
  await click('Save & run');
  await consent.waitFor();
  assert.equal(files(),0);
  await stage('approve constant fit');
  await approve();
  const constant=await rows(7);
  assert.deepEqual(constant.slice(0,5).map(r=>Number(r[2])),[14,14,14,14,14]);
  assert.deepEqual(constant.slice(-2),[['5','excluded','excluded','excluded'],['6','missing','missing','missing']]);
  assert.match(await editor.innerText(),/1 of 1 checks passed/);
  assert.notEqual(await dropdown('Run or dataset').inputValue(),run);
  assert.ok(files()>0);
  await stage('masked constant fit retained');
  await archive('refit');
});
