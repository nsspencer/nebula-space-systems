import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {scenario,epoch,setup} from './rf-automation-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/rf-live';
const {client,page,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify({name,error:reply.error}).slice(0,800));
  revision=reply.revision;return reply.data;
};
const edits=(commands,mode='commit')=>call('of_commands',{document:{version:1,commands},revision,mode});
const inspect=()=>call('of_rf',{mode:'inspect'});
const status=job=>call('of_job',{job});
const report=async()=>{
  const {id:job}=await call('of_run',{request:{id:'carriers'}});
  const stop=Date.now()+30000;
  while(Date.now()<stop){
    const data=await status(job);
    if(data.state==='complete')return {...await call('of_results',{job,count:100}),job};
    assert.equal(data.state,'running',JSON.stringify(data.error));
    await new Promise(r=>setTimeout(r,40));
  }
  throw Error('Report timeout');
};
const component=(id,op,refs,params)=>({action:'insert',kind:'component',id,spec:{name:id,op,refs,params}});
const burst={name:'Calibration burst',powerDbw:-125,frequencyMHz:2200,widthMHz:1,start:epoch+5000,end:epoch+7000};
const side={name:'Side channel',powerDbw:-122,frequencyMHz:2209,widthMHz:1};
const commands=structuredClone(setup);
commands[4].spec.profile.signals=[burst,side];
commands.push({action:'insert',kind:'rfLink',id:'isl',spec:{name:'Constellation crosslink',
  from:'sat:3000000701',to:'sat:3000000702',profile:{frequencyMHz:2200,rxMHz:2200}}});
try{
  await connect();
  await call('of_status');
  await call('of_new',{revision,...scenario});
  await edits(commands);
  const discovery=await inspect();
  const path=discovery.paths.find(p=>p.owner==='downlink'),peer=discovery.paths.find(p=>p.owner==='isl');
  assert.ok(peer.live.existing.length>40);
  assert.equal(peer.map.length,0);
  const refs=path.live.refs,carrier='manual:Calibration burst';
  assert.ok(path.live.carriers[carrier]);
  assert.equal(discovery.liveQuantities.rfCarrierValue.filteredDbw[1],'dBW');
  const fields=[
    component('distance','rfPathValue',refs,{quantity:'rangeKm'}),
    component('meters','convertUnit',{value:'distance'},{unit:'m'}),
    component('power','rfCarrierValue',refs,{quantity:'filteredDbw',carrier}),
    component('present','rfCarrierValue',refs,{quantity:'present',carrier}),
    component('side','rfCarrierValue',refs,{quantity:'overlap',carrier:'manual:Side channel'}),
    component('clearance','rfPathValue',peer.live.refs,{quantity:'clearanceKm'})
  ];
  const document=[...fields,{action:'insert',kind:'report',id:'carriers',spec:{
    name:'Receiver signals',channels:fields.map(c=>c.id),stepSeconds:1}}];
  await edits(document,'preview');
  await edits(document);
  const first=await report();
  const cell=(run,i,key)=>run.rows[i][run.summary.table.columns.findIndex(c=>c.id===key)];
  assert.equal(cell(first,0,'power'),null);
  assert.equal(cell(first,0,'present'),0);
  assert.equal(cell(first,5,'power'),-125);
  assert.equal(cell(first,5,'present'),1);
  assert.equal(cell(first,7,'present'),0);
  assert.equal(cell(first,5,'side'),0);
  assert.ok(cell(first,5,'clearance')>0);
  assert.equal(cell(first,5,'meters'),cell(first,5,'distance')*1000);
  const before=await call('of_export',{kind:'csv',job:first.job,count:100});
  await edits([{action:'insert',kind:'point',id:'point:unrelated',spec:{label:'Unused',latitude:37,longitude:22,heightKm:0}}]);
  assert.equal((await status(first.job)).current,true);
  assert.equal((await inspect()).paths[0].live.revision,path.live.revision);
  const change=structuredClone(commands[4]);
  change.action='replace';
  change.spec.profile.signals=[side,{...burst,powerDbw:-121}];
  change.spec.profile.bandwidthMHz=21;
  await edits([change]);
  assert.equal((await status(first.job)).current,false);
  assert.notEqual((await inspect()).paths[0].live.revision,path.live.revision);
  assert.equal((await call('of_export',{kind:'csv',job:first.job,count:100})).text,before.text);
  const second=await report();
  assert.equal(cell(second,5,'power'),-121);
  assert.equal(cell(second,5,'side'),1);
  const missing=structuredClone(change);missing.spec.profile.signals=[side];
  const rejected=await client.call('of_commands',{mode:'preview',revision,document:{version:1,commands:[missing]}});
  assert.equal(rejected.ok,false);
  const saved=await call('of_export',{kind:'project',private:true});
  await call('of_import',{revision,text:saved.text});
  const replay=await report();
  assert.deepEqual(replay.rows,second.rows);

  // Open an isolated Studio copy and create a brand-new carrier channel through
  // the GUI. The path selector must offer the hop rather than all scalars.
  const l=s=>page.locator(s);
  if(!await l('#of-pair').isVisible())await l('#of-connected').click();
  await l('#of-pair [data-open]').click();
  await l('[data-menu="Insert"]').click();
  await l('.sd-popup').getByRole('menuitem',{name:/^Insert object/}).click();
  await l('#sd-insert [name=class]').selectOption('component');
  await l('#sd-insert').getByRole('button',{name:'Continue…',exact:true}).click();
  await l('#cb-search').fill('rfCarrierValue');
  await l('#cb-items [data-key="rfCarrierValue"]').click();
  const control=k=>l('#cb-steps [data-active=true] [name="'+k+'"]');
  assert.equal(await control('ref-rate').locator('option[value="distance"]').count(),0);
  await control('ref-rate').selectOption(path.id);
  await control('carrier').selectOption(carrier);
  await control('quantity').selectOption('inputDbw');
  await l('#cb-preview canvas').first().waitFor();
  assert.equal(await control('carrier').inputValue(),carrier);
  assert.deepEqual(errors,[]);
  const evidence={rows:second.total,path:path.id,clock:path.clock,carrier,revision:path.live.revision,
    oldDbw:cell(first,5,'power'),newDbw:cell(second,5,'power'),oldOverlap:cell(first,5,'side'),newOverlap:cell(second,5,'side'),
    crosslinkFields:peer.live.existing.length,unchangedExport:true,unrelatedPreserved:true,savedRoundTrip:true,gui:'Calculator carrier preview',errors};
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'verified.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('Live RF path and carrier verified.',JSON.stringify(evidence));
}finally{if(errors.length)console.error(errors);await close();}
