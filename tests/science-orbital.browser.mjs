// Propagate fresh orbits in the browser. Only the initial elements come
// from control metadata. Never use reference samples as simulation inputs.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {downloadArtifact,uploadArtifact} from '../agent-client.mjs';
guardGraphics(import.meta.url);
const truth=JSON.parse(await readFile(new URL('../validation/orekit-reference.json',import.meta.url)));
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
const q=s=>page.locator(s),editor=q('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
let revision;
async function call(tool,args={}){
  const r=await client.call(tool,args);
  assert.ok(r.ok,tool+' '+JSON.stringify(r.error??r.code));
  revision=r.revision;
  return r.data;
}
const custom=args=>call('of_custom',args);
const commit=args=>custom({...args,commit:true,revision});
async function finish(tool,args,extra={}){
  const {id:job}=await call(tool,args);
  const status=await call('of_wait',{job,timeoutMs:30000});
  assert.equal(status.state,'complete',JSON.stringify(status.error));
  return {...await call('of_results',{job,...extra}),job};
}
async function getOem(id,{epoch,stepSeconds},destination){
  const {summary}=await finish('of_arc',{id,action:'start',format:'OEM',frame:'TEME',stepSeconds,
    objectId:'2026-300A',created:epoch});
  assert.equal(summary.samples,97);
  assert.equal(summary.metadata.output.frame,'TEME');
  const bytes=[];
  await downloadArtifact(client,summary.file,piece=>bytes.push(piece));
  const artifact=await uploadArtifact(client,'science',new Blob(bytes));
  assert.equal(artifact.sha256,summary.file.sha256);
  const args={mode:'decode',id:destination,transfer:artifact.transfer,format:'oem'};
  const before=revision;
  assert.deepEqual((await custom(args)).preview.shape,[97]);
  assert.equal(revision,before);
  await commit(args);
  for(const transfer of [artifact.transfer,summary.file.transfer])await call('of_transfer',{action:'drop',transfer});
}
const components=['x','y','z','vx','vy','vz'];
function compare(out,reference){
  const ids=out.summary.table.columns.map(c=>c.id);
  assert.deepEqual(ids,['time',...components]);
  assert.equal(out.rows.length,97);
  let maxPositionM=0,maxVelocityMps=0;
  for(const [i,sample] of out.rows.entries()){
    const row=Array.isArray(sample)?sample:ids.map(id=>sample[id]);
    assert.ok(row.every(Number.isFinite));
    assert.equal(row[0],reference[i][0]);
    const delta=row.map((x,j)=>1000*(x-reference[i][j]));
    maxPositionM=Math.max(maxPositionM,Math.hypot(...delta.slice(1,4)));
    maxVelocityMps=Math.max(maxVelocityMps,Math.hypot(...delta.slice(4)));
  }
  const errors={maxPositionM,maxVelocityMps};
  assert.ok(maxPositionM<.001&&maxVelocityMps<1e-6,JSON.stringify(errors));
  return errors;
}
try{
  await page.setViewportSize({width:1280,height:830});
  await connect(['write','run','export'],'live');
  await q('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  const start=Date.UTC(2026,11,15);
  await call('of_new',{name:'Paired orbital predictions',revision,start,epoch:start,end:start+86400000});
  const {controls}=await custom({mode:'controls'});
  const cases=['coastal','atlantic'].map((key,index)=>{
    const control=controls.find(c=>c.id==='orekit-'+key),p=control.provenance;
    assert.equal(p.epoch,start);
    assert.equal(p.end,start+86400000);
    return {key,control,p,id:'sat:30000004'+(20+index)};
  });
  assert.deepEqual(cases[0].p.initialElements,cases[1].p.initialElements);
  assert.deepEqual(cases.map(c=>c.p.propagator),['two-body','j2']);
  const commands=cases.map(({key,p,id})=>({action:'insert',kind:'vehicle',id,
    spec:{kind:'ideal',name:key,epoch:p.epoch,propagator:p.propagator,...p.initialElements}}));
  await call('of_commands',{revision,mode:'commit',document:{version:1,commands}});
  let last;
  for(const {key,control,p,id} of cases){
    const dataset=key+'OEM',analysis=key+'Comparison';
    await getOem(id,p,dataset);
    const rules=components.map((column,j)=>({id:column+'Error',output:'track',kind:'series',column,
      metric:'maxAbs',unit:j<3?'km':'km/s',atol:j<3?1e-6:1e-9,minCoverage:1,reference:{control:control.id}}));
    const definition={id:analysis,name:p.example+' accuracy',version:1,engine:'transform',spec:{version:1},
      inputs:[{id:'input',dataset}],outputs:[{id:'track',kind:'series'}],rules};
    await commit({mode:'define',definition});
    const output=await finish('of_custom',{mode:'run',id:analysis},{count:97});
    const errors=compare(output,truth[key].pv);
    await commit({mode:'retain',job:output.job});
    const {assessment}=await custom({mode:'verify',runId:output.summary.runId});
    assert.equal(assessment.checks.length,6);
    for(const c of assessment.checks){
      assert.ok(c.passed,JSON.stringify(c));
      assert.equal(c.origin,'independent-reference');
      assert.equal(c.provenance.reference,control.digest);
      assert.equal(c.details.valid,97);assert.equal(c.details.maskChanges,0);
    }
    assert.equal(assessment.validation,'checks-passed');
    console.log('Fresh TEME OEM',key,JSON.stringify(errors));
    last={analysis,assessment};
  }
  await disconnect();
  if(await q('#of-pair').isVisible())await q('#of-pair [data-hide]').click();
  await q('[data-science='+last.analysis+']').click();
  await click('Results');
  await editor.locator('.sci-run').filter({hasText:'6 of 6 checks passed'}).waitFor();
  await click('Verify saved outputs');
  await editor.locator('.sd-notice').filter({hasText:'Verification complete'}).waitFor();
  const [file]=await Promise.all([page.waitForEvent('download'),click('Export verification')]);
  const chunks=[];
  for await(const piece of await file.createReadStream())chunks.push(piece);
  const human=JSON.parse(Buffer.concat(chunks)).assessment;
  assert.equal(human.runDigest,last.assessment.runDigest);
  assert.equal(human.rulesDigest,last.assessment.rulesDigest);
  assert.deepEqual(human.checks.map(c=>c.actual),last.assessment.checks.map(c=>c.actual));
  assert.deepEqual(errors,[]);
  console.log('Two independent Orekit controls, 194 UTC states, 12 numerical checks, detached GUI re-verification passed');
}catch(e){
  console.error('Orbital checks',await editor.locator('.sd-notice').textContent({timeout:500}).catch(()=>''),errors.slice(0,2));
  throw e;
}finally{await close()}
