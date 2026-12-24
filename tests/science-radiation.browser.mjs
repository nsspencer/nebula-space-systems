// Match an archived native transport calculation. The orbit provides a host
// for the saved specialist study. Both spectra already cover the full mission.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const archive=JSON.parse(await readFile(new URL('../validation/radiation-transport.json',import.meta.url),'utf8'));
assert.deepEqual([archive.model,archive.detector,archive.integrationPoints,archive.units,archive.depths.length],
  ['IRBEM SHIELDOSE-2',3,1001,'rad(Si)',16]);
const csv=({energy,fluence}={})=>energy?.map((e,i)=>[e,fluence[i]].join(',')).join('\n')??'';
const limits={peak:1.25,rms:0.50};
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
let revision,pythonRequests=0;
const pane=page.locator('#sd-science');
const click=name=>pane.getByRole('button',{name,exact:true}).click();
page.on('request',r=>{if(r.url().includes('/science-python/'))pythonRequests++});
async function call(tool,args={}){
  const reply=await client.call(tool,args);
  assert.ok(reply.ok,tool+' '+JSON.stringify(reply.error));revision=reply.revision;
  return reply.data;
}
const custom=args=>call('of_custom',args);
const edit=args=>custom({...args,revision,commit:true});
async function run(tool,args){
  const {id:job}=await call(tool,args);
  const status=await call('of_wait',{job,timeoutMs:30000});
  assert.equal(status.state,'complete',JSON.stringify(status.error));
  const result=await call('of_results',{job,count:16});
  assert.equal(result.total,16);assert.equal(result.rows.length,16);
  return {job,summary:result.summary,rows:result.rows};
}
function compare(residuals,shielding,reference){
  const discrepancies=[];
  for(const [i,depth] of archive.depths.entries()){
    const measured=shielding[i],expected=reference[i],reported=residuals[i];
    assert.equal(measured.depth,depth);
    assert.equal(measured.model,'import');
    assert.equal(reported.depth,depth);
    assert.equal(reported.geometry,'sphere');
    assert.equal(reported.comparable,true);
    assert.equal(reported.ref,expected.total/1000);
    assert.equal(reported.estimate,measured.total/1000);
    const percent=100*(measured.total-expected.total)/expected.total;
    assert.ok(Math.abs(percent-reported.percent)<1e-10);
    assert.ok(Math.abs(percent)<=limits.peak,'Out of tolerance at '+depth+' mm · '+percent+'%');
    for(const component of ['electron','brems','proton','solar']){
      const contribution=100*Math.abs(measured[component]-expected[component])/expected.total;
      assert.ok(contribution<=limits.peak,'Incorrect '+component+' dose at '+depth+' mm');
    }
    discrepancies.push(percent);
  }
  const rms=Math.hypot(...discrepancies)/Math.sqrt(discrepancies.length);
  const peak=Math.max(...discrepancies.map(Math.abs)),worst=discrepancies.findIndex(n=>Math.abs(n)===peak);
  assert.ok(rms<=limits.rms);
  return {worst,mm:archive.depths[worst],peak,rms,referenceRad:reference[worst].total,observedRad:shielding[worst].total};
}

async function analyze(config,id,caseName,initial){
  const {spectra,reference}=archive.cases.find(c=>c.name===caseName);
  const spec={model:'import',source:'IRBEM SHIELDOSE-2 archived test fluence · '+caseName,
    material:'Si',geometry:'sphere',depth:3,depths:archive.depths.join(','),
    proton:csv(spectra.proton),electron:csv(spectra.electron),
    solar:spectra.solar?'csv':'off',solarSpectrum:csv(spectra.solar),
    reference:archive.depths.map((mm,i)=>mm+','+reference.sphere[i].total/1000).join('\n')};
  const setup=initial?config.setup:[];
  const definitionCommand={...config.example,spec,mode:initial?'create':'replace'};
  const document={version:1,commands:[...setup,definitionCommand]};
  await call('of_commands',{document,mode:'commit',revision});
  const residuals=await run('of_compare',{mode:'run',domain:'radiation',source:config.example.source,table:'doseResiduals'});
  const shielding=await run('of_compare',{mode:'table',job:residuals.job,table:'shielding'});
  const metrics=compare(residuals.rows,shielding.rows,reference.sphere);
  const dataset=id+'Residuals';
  await edit({mode:'capture',id:dataset,job:residuals.job,name:caseName+' · native residuals',
    columns:['depth','ref','estimate','percent']});
  const rule={output:'comparison',column:'percent',unit:'%',expected:0};
  const definition={id,version:1,name:caseName+' · shield transport',engine:'transform',
    inputs:[{id:'data',dataset}],spec:{version:1},outputs:[{id:'comparison',kind:'table'}],
    rules:[{...rule,id:'limitPeak',kind:'invariant',atol:limits.peak},
      {...rule,id:'limitRms',kind:'statistic',metric:'rms',atol:limits.rms}]};
  await edit({mode:'define',definition});
  const saved=await run('of_custom',{mode:'run',id});
  await edit({mode:'retain',job:saved.job});
  const {assessment}=await custom({mode:'verify',runId:saved.summary.runId});
  assert.equal(assessment.validation,'checks-passed',JSON.stringify(assessment.checks));
  assert.equal(assessment.checks.length,2);
  const [peak,rms]=assessment.checks;
  assert.equal(peak.details.worst.row,metrics.worst);
  assert.ok(Math.abs(Math.abs(peak.actual)-metrics.peak)<1e-10);
  assert.ok(Math.abs(rms.actual-metrics.rms)<1e-10);
  for(const c of assessment.checks){assert.equal(c.details.coverage,1);assert.equal(c.details.valid,16)}
  console.log('SHIELDOSE-2 sphere · '+caseName,JSON.stringify({depths:16,units:'percent',...metrics}));
  return {assessment,metrics};
}
try{
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const config=(await call('of_catalog',{section:'studyConfig'})).rows.find(c=>c.domain==='radiation');
  await call('of_new',{...config.scenario,name:'Dose transport · silicon behind aluminium',revision});
  const mixed=await analyze(config,'mixedShield','Three components',true);
  const soft=await analyze(config,'protonShield','Soft trapped protons',false);
  assert.equal(soft.metrics.mm,3);
  assert.equal((await custom({mode:'list'})).runs.length,2);
  assert.notEqual(soft.assessment.runDigest,mixed.assessment.runDigest);
  await disconnect();
  if(await page.locator('#of-pair').isVisible())await page.locator('#of-pair [data-hide]').click();
  await page.locator('[data-science=protonShield]').click();
  await click('Results');
  await pane.locator('.sci-run table td').first().waitFor();
  await click('Verify saved outputs');
  await pane.getByText(/Verified 2 of 2 checks/).waitFor();
  await pane.locator('.sci-pass').filter({hasText:'Largest discrepancy at row '+soft.metrics.worst}).first().waitFor();
  const event=page.waitForEvent('download');
  await click('Export verification');
  const data=[];
  for await(const chunk of await (await event).createReadStream())data.push(chunk);
  const saved=JSON.parse(Buffer.concat(data).toString('utf8')).assessment;
  assert.equal(saved.runDigest,soft.assessment.runDigest);
  assert.deepEqual(saved.checks,soft.assessment.checks);
  assert.equal(pythonRequests,0);assert.deepEqual(errors,[]);
  console.log('Retained dose evidence verified in the disconnected GUI with zero Python requests.');
}catch(error){
  console.error('Radiation',await pane.locator('.sd-notice').allTextContents(),errors.slice(0,3));
  throw error;
}finally{await close()}
