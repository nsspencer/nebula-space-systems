import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const status=message=>editor.locator('.sd-notice').filter({hasText:message}).waitFor();
const select=(name,value)=>editor.locator('select[name="'+name+'"]').selectOption(value);
const fill=(name,value)=>editor.locator('input[name="'+name+'"]').fill(String(value));
let revision,workers=0;
page.on('request',r=>{if(new URL(r.url()).pathname==='/automation-worker.mjs')workers++});
async function call(tool,args={}){
  const reply=await client.call(tool,args);
  assert.ok(reply.ok,tool+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const custom=args=>call('of_custom',args);
async function receipt(){
  await click('Verify saved outputs');await status('Verification complete');
  const downloaded=page.waitForEvent('download');
  await click('Export verification');
  const parts=[];
  for await(const part of await (await downloaded).createReadStream())parts.push(part);
  return JSON.parse(Buffer.concat(parts).toString('utf8')).assessment;
}
try{
  page.setDefaultTimeout(12000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  const {blue:{pv:rows}}=JSON.parse(await readFile(new URL('../validation/orekit-reference.json',import.meta.url),'utf8'));
  // Perturb one coordinate in a copy of an archived sample. This checks
  // the validation workflow, not the flight dynamics of the propagator.
  rows[8][1]+=.001;
  const start=rows[0][0];
  await call('of_new',{revision,start,end:rows.at(-1)[0],epoch:start,name:'Independent control review'});
  const control=(await custom({mode:'controls'})).controls.find(x=>x.id==='orekit-blue');
  const dataset={version:1,name:'Recorded states',columns:control.table.columns,time:'time',rows};
  const definition={version:1,id:'observedTrack',name:'Measured track',engine:'transform',spec:{version:1},
    inputs:[{id:'source',dataset:'measurements'}],outputs:[{id:'track',kind:'series'}]};
  await custom({mode:'batch',revision,commit:true,edits:[
    {mode:'capture',kind:'series',id:'measurements',dataset},{mode:'define',definition}]});
  await page.locator('[data-science=observedTrack]').click();
  await editor.locator('summary').filter({hasText:'Numerical checks'}).click();
  await click('Browse controls');await status('Independent controls available');
  await click('Add rule');await select('Rule 1 kind','series');
  await fill('Rule 1 column','x');await fill('Rule 1 unit','km');
  await select('Rule 1 reference','control:orekit-blue');
  await fill('Rule 1 absolute tolerance','0.0005');
  await click('Preview checks');await status('Checked 1 evidence');
  assert.equal(workers,0);
  await click('Save & run');await status('Retained 1 run');
  await editor.locator('.sci-fail').filter({hasText:'Largest discrepancy at row 8'}).waitFor();
  const first=await receipt();
  assert.equal(first.validation,'checks-failed');
  assert.equal(first.checks[0].origin,'independent-reference');
  assert.equal(first.checks[0].provenance.reference,control.digest);
  assert.ok(Math.abs(first.checks[0].actual-.001)<1e-11);
  await click('Edit checks');await fill('Rule 1 absolute tolerance','0.002');
  await click('Save');await status('saved in this scenario');await click('Results');
  await editor.locator('.sci-pass').filter({hasText:'Independent reference'}).waitFor();
  const second=await receipt();
  assert.equal(second.validation,'checks-passed');assert.equal(second.archived,'checks-failed');
  assert.equal(second.runDigest,first.runDigest);
  assert.notEqual(second.rulesDigest,first.rulesDigest);
  assert.equal((await custom({mode:'list'})).runs.length,1);
  assert.equal(workers,1);
  assert.deepEqual(errors,[]);
  console.log('Guided Orekit check · injected 1 m at row 8 · failed at 0.5 m · rechecked at 2 m · identical output digest');
}catch(error){
  console.error('Evidence editor',await editor.locator('.sd-notice').textContent({timeout:1000}).catch(()=>''),errors.slice(0,3));
  throw error;
}finally{await close()}
