import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const liveScience=process.env.NEBULA_SCIENCE_LIVE==='yes';
const document=JSON.parse(readFileSync(new URL('../examples/conditional-pointing.commands.json',import.meta.url)));
const start=document.commands[0].spec.epoch;
const {page,client,connect,errors,close}=await automationFixture({agentOnly:true,liveScience,softwareGraphics:false});
const field=name=>page.locator('#sd-device [name="'+name+'"]');
const click=(root,name)=>page.locator(root).getByRole('button',{name,exact:true}).click();
let revision;
async function call(name,args={}){
  const r=await client.call(name,args,{signal:AbortSignal.timeout(45000)});
  assert.ok(r.ok,name+' '+JSON.stringify(r.error));
  revision=r.revision;
  return r.data;
}
async function sample(){
  const {id:job}=await call('of_run',{request:{id:'steering'}});
  const done=await call('of_wait',{job});
  assert.equal(done.state,'complete',JSON.stringify(done.error));
  const data=await call('of_results',{job,offset:260,count:60});
  const cols=data.summary.table.columns.map(c=>c.id);
  const read=(t,id)=>{
    const row=data.rows[t-data.offset];
    assert.ok(cols.includes(id),JSON.stringify(cols));
    return Array.isArray(row)?row[cols.indexOf(id)]:row[id];
  };
  assert.equal(read(269,'camera-rule'),0);
  assert.equal(read(270,'camera-rule'),1);
  assert.ok(read(270,'camera-command-error')>60);
  assert.ok(Math.abs(read(270,'camera-mount-acceleration')-1)<1e-6);
  return {speed:read(280,'camera-mount-rate'),error:read(300,'camera-command-error')};
}
try{
  page.setDefaultTimeout(25000);
  await connect(['write','run'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const find=async(section,query)=>(await call('of_catalog',{section,query})).rows;
  assert.match(JSON.stringify(await find('kinds','sensor')),/pointingRules/);
  assert.ok((await find('examples','sensor pointing')).length);
  assert.ok((await find('guides','sensor behavior')).length);
  assert.ok((await find('operations','selectDirection')).length);
  await call('of_new',{revision,start,end:start+1200000,epoch:start,name:'Washington DC pointing'});
  await call('of_commands',{mode:'preview',document,revision});
  // Exercise an existing satellite and an initially fixed camera. An agent
  // can add or revise behavior later without replacing the spacecraft.
  const [vehicle,point,{spec,id,kind,action},report]=document.commands;
  const {parent,target,name,kind:deviceKind,...settings}=spec;
  const commit=commands=>call('of_commands',{mode:'commit',revision,document:{version:1,commands}});
  await commit([vehicle,point]);
  await commit([{action,kind,id,spec:{parent,target,name,kind:deviceKind,law:'nadir'}}]);
  await commit([{action:'editProperties',id,patch:{settings}},report]);
  const first=await sample();
  assert.ok(Math.abs(first.speed-3)<1e-6&&first.error<.1,JSON.stringify(first));
  await call('of_view',{window:'properties',objectId:'camera',timeSec:300});
  await click('#st-inspect','Device properties…');
  assert.equal(await field('pointWhen0').inputValue(),'@visible');
  assert.equal(await field('pointDirection0').inputValue(),'law:target');
  assert.equal(await field('law').inputValue(),'nadir');
  assert.equal(await field('acceleration').inputValue(),'1');
  await click('#sd-device','Remove rule');
  await click('#sd-device','Track when visible, otherwise nadir');
  await field('rateDegS').fill('2');
  await click('#sd-device','Apply changes');
  await page.locator('#sd-device').waitFor({state:'hidden'});
  await call('of_status',{compact:true});
  const edited=await sample();
  assert.ok(Math.abs(edited.speed-2)<1e-6&&edited.error>5,JSON.stringify(edited));
  await click('#st-inspect','Pointing history…');
  await page.locator('#sd-reports .sd-column').first().waitFor();
  assert.equal(await page.locator('#sd-reports .sd-column').count(),7);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({liveScience,first,edited}));
}finally{await close();}
