// A civil service transfer is solved over public MCP, checked against an
// archived Orekit transfer, reviewed and replayed by the disconnected operator.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {epoch,chaser,reference} from './campaign-case.mjs';
guardGraphics(import.meta.url);
const truth=JSON.parse(await readFile(new URL('../validation/inputs/mission-rendezvous.json',import.meta.url)));
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
let revision;
const q=s=>page.locator(s);
const seq=q('#vehicle-sequence');
const action=name=>seq.getByRole('button',{name,exact:true}).click();
async function call(tool,args={}){
  const r=await client.call(tool,args);
  assert.ok(r.ok,tool+' '+JSON.stringify(r.error??r.code));
  revision=r.revision;
  return r.data;
}
const batch=(commands,mode='commit')=>call('of_commands',{revision,mode,document:{version:1,commands}});
const edit=args=>call('of_custom',{...args,revision,commit:true});
async function run(args,tool='of_campaign'){
  const {id:job}=await call(tool,args);
  const state=await call('of_wait',{job,timeoutMs:30000});
  assert.equal(state.state,'complete',JSON.stringify(state.error));
  return {...await call('of_results',{job,count:100}),job};
}
const table=(job,table)=>run({mode:'table',job,table});
async function noProposal(job,code){
  const r=await client.call('of_campaign',{mode:'proposal',job});
  assert.equal(r.ok,false);assert.equal(r.error.code,code);
}
function errorsFrom(mass,residuals){
  const errors={deltaVMps:Math.abs(mass.deltaVMps-truth.deltaVMps),finalKg:Math.abs(mass.finalKg-truth.finalMassKg),
    positionM:1000*Math.hypot(...residuals.slice(0,3)),velocityMps:1000*Math.hypot(...residuals.slice(3))};
  assert.ok(errors.deltaVMps<5e-5&&errors.finalKg<2e-6&&errors.positionM<.1&&errors.velocityMps<5e-5,JSON.stringify(errors));
  return errors;
}
try{
  await page.setViewportSize({width:1366,height:820});
  await connect(['write','run','export'],'live');
  await q('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  await call('of_new',{name:'Service transfer and reserve review',epoch,start:epoch,end:epoch+5400000,revision});
  await batch([chaser,reference]);
  const id=chaser.id;
  const inspection=await call('of_campaign',{mode:'inspect',id,reference:reference.id});
  const profile={...inspection.rendezvous,name:'Research lab approach'};
  const failed=await run({mode:'targeting',id,profile:{...profile,iterations:1}});
  assert.equal(failed.rows[0].success,false);await noProposal(failed.job,'NO_SOLUTION');
  const correction=await run({mode:'targeting',id,profile}),row=correction.rows[0];
  assert.ok(row.success,row.reason);assert.equal(row.rank,12);
  assert.ok(Math.abs(row.rocketEquationErrorKg)<1e-11);
  const controls=await table(correction.job,'controls'),goals=await table(correction.job,'goals');
  const burns=[...truth.departureRICHatMps,...truth.arrivalRICHatMps];
  assert.equal(controls.rows.length,burns.length);assert.equal(goals.rows.length,6);
  const maxBurnErrorMps=Math.max(...controls.rows.map((r,i)=>Math.abs(r.solved-burns[i])));
  assert.ok(maxBurnErrorMps<5e-5);assert.ok(goals.rows.every(r=>r.pass));
  const metrics=errorsFrom(row,goals.rows.map(r=>r.residual));
  const continuity=await table(correction.job,'continuity'),paths=await table(correction.job,'paths');
  assert.ok(continuity.rows[0].pass);assert.ok(paths.rows[0].pass);
  const history=await table(correction.job,'history');
  assert.ok(history.rows[0].norm>history.rows.at(-1).norm);

  // Reuse the solver's typed output to define a new reserve requirement.
  // Reserve one quarter of the initial propellant load (5 kg for this vehicle).
  await edit({mode:'capture',id:'transferSummary',job:correction.job});
  const expectedMargin=truth.finalMassKg-truth.initialMassKg+0.75*chaser.spec.sequence.propellantKg;
  const definition={version:1,id:'reserveReview',name:'Fuel above reserve',engine:'transform',
    inputs:[{id:'transfer',dataset:'transferSummary'}],
    spec:{version:1,derive:[{id:'margin',formula:'m - 0.25*(m+u)',refs:{m:'remainingKg',u:'consumedKg'},unit:'kg'}]},
    outputs:[{id:'ledger'}],checks:[
      {output:'ledger',column:'margin',row:0,expected:expectedMargin,atol:2e-6},
      {output:'ledger',column:'deltaVMps',row:0,expected:truth.deltaVMps,atol:5e-5}]};
  await edit({mode:'define',definition});
  const ledger=await run({mode:'run',id:'reserveReview'},'of_custom');
  assert.deepEqual(ledger.summary.checks.map(c=>c.passed),[true,true]);
  await edit({mode:'retain',job:ledger.job});
  const before=revision;
  const proposal=await call('of_campaign',{mode:'proposal',job:correction.job});
  await batch(proposal.document.commands,'preview');
  assert.equal(revision,before);
  await batch(proposal.document.commands);
  assert.notEqual(revision,before);await noProposal(correction.job,'STALE');
  const replay=await run({mode:'targeting',id});
  assert.ok(replay.rows[0].success);
  assert.ok(Math.abs(replay.rows[0].deltaVMps-row.deltaVMps)<1e-6);

  await disconnect();
  if(await q('#of-pair').isVisible())await q('#of-pair [data-hide]').click();
  await q('#st-list [data-key^="sat:"]').filter({hasText:'Inspector'}).first().dblclick();
  const properties=q('#sd-properties');
  await properties.getByRole('button',{name:'Mission sequence'}).click();
  await properties.getByRole('button',{name:'Edit sequence…'}).click();
  await action('Edit goals…');
  assert.equal(await seq.getByLabel('Profile name').inputValue(),profile.name);
  await action('Solve goals');
  await seq.locator('.target-summary').filter({hasText:'All goals within tolerance. 0 iterations'}).waitFor({timeout:45000});
  const [file]=await Promise.all([page.waitForEvent('download'),action('Export correction')]);
  const chunks=[];
  for await(const part of await file.createReadStream())chunks.push(part);
  const operator=JSON.parse(Buffer.concat(chunks));
  assert.equal(operator.reference.name,'Research lab');
  assert.ok(operator.continuity[0].pass&&operator.paths[0].pass);
  const repeat=errorsFrom(operator.mass,operator.residuals);
  assert.ok(Math.abs(repeat.deltaVMps-metrics.deltaVMps)<1e-6);
  console.log('Orekit transfer and GUI replay',JSON.stringify({metrics,repeat,maxBurnErrorMps,expectedMargin,iterations:row.iterations}));
  assert.deepEqual(errors,[]);
}catch(e){
  console.error('Service transfer',await seq.locator('.target-summary').allInnerTexts(),errors.slice(0,3));
  throw e;
}finally{await close()}
