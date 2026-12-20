import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {setup,scenario} from './rf-automation-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/property-edits';
const {client,page,connect,errors,close}=await automationFixture();
let revision;
async function call(tool,args={}){
  const result=await client.call(tool,args);
  assert.ok(result.ok,JSON.stringify(result.error??result).slice(0,440));
  revision=result.revision;
  return result.data;
}
const doc=commands=>({version:1,commands});
const batch=(commands,mode='commit')=>call('of_commands',{mode,revision,document:doc(commands)});
const inspect=async id=>(await batch([{action:'inspect',id}],'inspect')).responses[0];
const station='point:gs';
try{
  await connect();await call('of_status');
  await call('of_new',{revision,...scenario});
  await batch([...setup,{action:'constraints',id:station,values:{mask:12,maxRangeKm:2000}},
    {action:'configureWorkspace',spec:{defaults:{map:{color:'#bb9900',size:8}}}}]);
  const catalog=await call('of_catalog',{section:'commands',id:'editProperties'});
  assert.equal(catalog.rows[0].mutates,true);
  const initial=await inspect(station);
  assert.equal(initial.editor.limits.local.mask,12);
  const patch={action:'editProperties',id:station,expectedRevision:initial.editor.revision,
    patch:{native:{heightKm:.05},limits:{mask:18},graphics:[{scope:'object',projection:'map',style:{size:14}}]}};
  const readDenied=await client.call('of_commands',{mode:'inspect',document:doc([patch])});
  assert.equal(readDenied.error.code,'READ_ONLY');
  const preview=await batch([patch],'preview');
  assert.equal(preview.committed,false);
  assert.equal((await inspect(station)).editor.revision,initial.editor.revision);
  const committed=await batch([patch]);
  const changed=await inspect(station);
  assert.equal(changed.editor.revision,committed.responses[0].revision);
  assert.equal(changed.editor.limits.local.maxRangeKm,2000);
  assert.equal(changed.editor.limits.local.mask,18);
  const child=await inspect('downlink-path1-hop1-rate');
  assert.equal(child.editor.owner,'downlink');assert.equal(child.editor.writable,false);
  assert.equal((await inspect('downlink')).pathLimits[0].mask,18);
  const invalid=await client.call('of_commands',{mode:'commit',revision,document:doc([
    {action:'editProperties',id:station,patch:{limits:{mask:44}}},patch])});
  assert.equal(invalid.ok,false);assert.match(invalid.error.message,/changed/);
  assert.equal((await inspect(station)).editor.limits.local.mask,18);
  const map=changed.editor.graphics.find(o=>o.scope==='object'&&o.projection==='map');
  assert.equal(map.inherited.size,8);assert.equal(map.local.size,14);
  const radio=await call('of_rf',{mode:'inspect'});
  const proposed=await call('of_rf',{mode:'configure',domain:'spectrum',settings:{id:radio.paths[0].id,rows:20}});
  await batch(proposed.document.commands);
  const spectrum=await inspect('@spectrum');
  await batch([{action:'editProperties',id:'@spectrum',expectedRevision:spectrum.editor.revision,patch:{settings:{rows:32}}}]);
  assert.equal((await call('of_rf',{mode:'inspect'})).saved.spectrum.rows,32);
  const l=s=>page.locator(s);
  if(!await l('#of-pair').isVisible())await l('#of-connected').click();
  await l('#of-pair [data-open]').click();
  const open=async()=>l('#st-list [data-key="point:gs"]').first().dblclick();
  const w=l('#sd-properties');
  const button=name=>w.getByRole('button',{name,exact:true}).click();
  const field=name=>w.locator('.sd-page:visible [name="'+name+'"]');
  await open();await button('Constraints');
  assert.equal(await field('mask').inputValue(),'18');assert.equal(await field('maxRangeKm').inputValue(),'2000');
  await button('Position');assert.equal(await field('heightKm').inputValue(),'0.05');
  await button('2D Graphics');
  assert.equal(await field('size').inputValue(),'14');
  await button('Reset to inherited');
  await button('Constraints');await field('mask').fill('15');
  await button('OK');await w.waitFor({state:'hidden'});
  await open();await button('2D Graphics');
  assert.equal(await field('size').inputValue(),'8');
  assert.equal(await field('size').isDisabled(),true);
  await button('Constraints');assert.equal(await field('mask').inputValue(),'15');
  assert.equal(await field('maxRangeKm').inputValue(),'2000');
  await button('OK');
  assert.deepEqual(errors,[]);
  const evidence={station,apiMask:changed.editor.limits.local.mask,guiMask:15,retainedRangeKm:2000,
    inheritedSize:map.inherited.size,objectSize:map.local.size,guiReset:8,spectrumRows:32,
    generatedOwner:child.editor.owner,denial:readDenied.error.code,atomicRollback:true,errors};
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'properties.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('Property sheets verified',JSON.stringify(evidence));
}finally{if(errors.length)console.error(errors);await close();}
