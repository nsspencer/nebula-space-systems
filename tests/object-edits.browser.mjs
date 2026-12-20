import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {runSession} from './estimation-session.mjs';

const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/object-edits';
process.env.ORBITAL_TEST_OUTPUT=out;
await mkdir(out,{recursive:true});
const start=Date.UTC(2027,1,26),end=start+86400000;
const station='point:harbor',sat='sat:3000000816',second='sat:3000000817';
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const setup=[
  insert('point',station,{label:'Harbor',latitude:61,longitude:-149,heightKm:.01}),
  insert('vehicle',sat,{name:'Northwind',kind:'ideal',epoch:start,perigeeKm:605,inclination:68}),
  insert('device','mapper',{name:'Imager',kind:'sensor',parent:sat,target:station,law:'target'}),
  insert('report','survey',{name:'Mapping windows',channels:['mapper'],stepSeconds:30})
];
const edits=[
  {action:'rename',id:station,name:'Cook Inlet'},
  {action:'duplicate',id:sat,newId:second,name:'Northwind 2'},
  {action:'set',id:second,values:{perigeeKm:675}}
];
const doc=commands=>({version:1,commands});
const result={};
const {client,connect,disconnect,close,errors}=await automationFixture();
let revision;
async function call(name,args={}){
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify(response.error));
  revision=response.revision;
  return response.data;
}
const batch=(mode,commands)=>call('of_commands',{revision,mode,document:doc(commands)});
const list=async()=>(await batch('inspect',[{action:'list'}])).responses[0];
try{
  await connect([]);
  await call('of_status');
  const deny=await client.call('of_commands',{mode:'preview',revision,document:doc(edits)});
  assert.equal(deny.error.code,'DENIED');
  await disconnect();
  await connect(['write']);
  await call('of_status');
  for(const id of ['rename','duplicate']){
    const found=await call('of_catalog',{section:'commands',id,detail:'full'});
    assert.ok(found.rows.some(row=>row.action===id));
  }
  await call('of_new',{revision,name:'Cook Inlet survey',start,end,epoch:start});
  await batch('commit',setup);
  const original=await list(),previous=revision;
  const trial=await batch('preview',edits);
  assert.equal(trial.committed,false);
  assert.equal(revision,previous);
  assert.deepEqual(await list(),original);
  const committed=await batch('commit',edits);
  assert.deepEqual(committed.responses,trial.responses);
  const response=committed.responses[1];
  const imager=response.copies.find(r=>r.from==='mapper').to;
  const subjects=await batch('inspect',[imager,'mapper','survey'].map(id=>({action:'inspect',id})));
  assert.equal(subjects.responses[0].owner,second);
  assert.equal(subjects.responses[1].owner,sat);
  assert.ok(subjects.responses[2].inputs.includes('mapper'));
  const updated=await list();
  assert.equal(updated.find(r=>r.id===station).name,'Cook Inlet');
  assert.equal(updated.find(r=>r.id===second).name,'Northwind 2');
  const rejected=await client.call('of_commands',{mode:'commit',revision,document:doc([
    {action:'rename',id:station,name:'Uncommitted'},edits[1]
  ])});
  assert.ok(!rejected.ok);
  assert.equal(rejected.revision,revision);
  assert.deepEqual(await list(),updated);
  const stale=await client.call('of_history',{revision:previous,direction:'undo'});
  assert.equal(stale.error.code,'STALE');
  await call('of_history',{revision,direction:'undo'});
  assert.deepEqual(await list(),original);
  await call('of_history',{revision,direction:'redo'});
  assert.deepEqual(await list(),updated);
  result.paired={copies:response.copies,denial:deny.error.code,stale:stale.error.code,atomic:true,undo:true,redo:true};
  assert.deepEqual(errors,[]);
}finally{await close()}

await runSession({name:'Cook Inlet survey',epoch:'2027-02-26T00:00',end:'2027-02-27T00:00',
  commands:setup,openEstimation:false},async({page,menu,snap})=>{
  const l=s=>page.locator(s),entry=id=>l('#st-list [data-key="'+id+'"]').first();
  const button=(id,name)=>l('#sd-'+id).getByRole('button',{name,exact:true});
  await l('#st-source').fill(JSON.stringify(doc(edits),null,2));
  await l('#st-execute').click();
  await entry(second).waitFor();
  assert.match(await entry(station).innerText(),/Cook Inlet/);
  const commands=JSON.parse(await l('#st-log').textContent());
  assert.deepEqual(commands[1].copies,result.paired.copies);
  await menu('Edit',/^Undo/);
  await entry(second).waitFor({state:'detached'});
  await entry(sat).click();
  await menu('Edit',/Duplicate/);
  const pane=l('#sd-duplicate');
  const box=pane.getByRole('checkbox');
  await box.uncheck();
  await pane.getByText('Objects in the copy · 1',{exact:true}).waitFor();
  await box.check();
  await pane.getByText('Objects in the copy · '+result.paired.copies.length,{exact:true}).click();
  await snap('preview.png');
  await button('duplicate','Duplicate').click();
  const props=l('#sd-properties');
  await props.locator('[name=name]:visible').first().fill('Northwind B');
  await button('properties','OK').click();
  await props.waitFor({state:'hidden'});
  const duplicate=l('#st-list [data-key^="sat:"]').filter({hasText:'Northwind B'}).first();
  await duplicate.waitFor();
  const id=await duplicate.getAttribute('data-key');
  await snap('renamed.png');
  await menu('Edit',/^Undo/);
  await duplicate.waitFor({state:'detached'});
  await entry(id).waitFor();
  await menu('Edit',/^Undo/);
  await entry(id).waitFor({state:'detached'});
  assert.equal(await entry(sat).getAttribute('aria-pressed'),'true');
  await menu('Edit',/^Redo/);
  await entry(id).waitFor();
  assert.equal(await entry(id).getAttribute('aria-pressed'),'true');
  await entry(station).click();
  await menu('Edit',/^Undo/);
  await entry(id).waitFor({state:'detached'});
  assert.equal(await entry(station).getAttribute('aria-pressed'),'true');
  await menu('Edit',/^Redo/);
  await entry(id).waitFor();
  assert.equal(await entry(station).getAttribute('aria-pressed'),'true');
  result.gui={copy:id,undo:true,redo:true,selectionRestored:true,navigationPreserved:true,consoleMatchesPaired:true};
});
await writeFile(join(out,'evidence.json'),JSON.stringify(result,null,2)+'\n');
console.log(result);
