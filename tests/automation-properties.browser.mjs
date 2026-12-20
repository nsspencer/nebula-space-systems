import {automationFixture} from './automation-fixture.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';

const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/properties';
await mkdir(out,{recursive:true});
const {page,client,connect,close,errors}=await automationFixture();
let revision;
async function call(name,args={}){
  const r=await client.call(name,args);
  assert.ok(r.ok,JSON.stringify(r.error));
  revision=r.revision;
  return r.data;
}
const base={kind:'properties',private:true,preset:{format:'json'}};
const exportPage=(selection,options={})=>call('of_export',{...base,selection,revision,...options});
const ids=['point:north','point:south'];
const doc=commands=>({version:1,commands});
try{
  await connect(['export','write']);
  await call('of_status');
  const start=Date.UTC(2028,1,11);
  await call('of_new',{name:'Station calibration',revision,start,epoch:start,end:start+3600000});
  await call('of_commands',{mode:'commit',revision,document:doc(ids.map((id,i)=>({
    action:'insert',id,kind:'point',spec:{label:i?'South':'North',latitude:i?-8.125:21.75,longitude:i?12:-64,heightKm:0}
  })))});
  const initial=revision;
  for(const [args,code] of [[{kind:'properties'},'INVALID_ARGUMENT'],[{...base,offset:1},'STALE'],[{...base,selection:{ids:['point:none']}},null]]){
    const r=await client.call('of_export',args);
    assert.equal(r.ok,false);
    if(code)assert.equal(r.error.code,code);
  }
  const selection={ids,layout:'wide',search:'latitude deg'};
  const comparison=await exportPage(selection);
  const expected=[{Parameter:'latitude',Property:'Latitude',Unit:'deg',North:21.75,South:-8.125}];
  assert.deepEqual(JSON.parse(comparison.text),expected);
  assert.equal(comparison.total,1);
  const page1=await exportPage({scope:'points'},{count:2});
  const page2=await exportPage({scope:'points'},{offset:page1.next,count:page1.total});
  const complete=await exportPage({scope:'points'},{count:page1.total});
  assert.equal(page2.next,null);
  assert.deepEqual([...JSON.parse(page1.text),...JSON.parse(page2.text)],JSON.parse(complete.text));
  const empty=await exportPage({name:'does-not-exist'});
  assert.deepEqual(JSON.parse(empty.text),[]);
  assert.equal(empty.next,null);
  const mission=await exportPage({view:'scenario',search:'epoch'},{preset:{format:'json',includeMeta:true}});
  assert.equal(JSON.parse(mission.text).metadata.revision,initial);
  const objects=await exportPage({view:'objects',scope:'points',name:'south'});
  assert.equal(JSON.parse(objects.text)[0].ID,ids[1]);
  const csv=await exportPage(selection,{preset:{format:'csv',delimiter:';',precision:2,columns:[0,3,4]}});
  assert.match(csv.text,/latitude;21.75;-8.13/);
  const chunk=await exportPage(selection,{chunked:true});
  const bytes=await call('of_transfer',{action:'read',offset:0,transfer:chunk.transfer});
  assert.equal(Buffer.from(bytes.base64,'base64').toString(),comparison.text);
  await call('of_commands',{mode:'commit',revision,document:doc([{action:'rename',id:ids[0],name:'North 2'}])});
  assert.equal((await client.call('of_export',{...base,offset:page1.next,revision:initial})).error.code,'STALE');
  await call('of_history',{direction:'undo',revision});
  assert.equal((await exportPage(selection)).text,comparison.text);

  // Exercise the Studio property picker and compare its downloaded JSON.
  const l=s=>page.locator(s);
  await l('#of-pair [data-open]').click();
  await l('#st-scenario').getByText('Station calibration').waitFor();
  await l('[data-menu="File"]').click();
  await l('.sd-popup').getByRole('menuitem',{name:/Export data/}).click();
  const tools=l('#sd-data-tools');
  await tools.getByRole('button',{name:'Object properties',exact:true}).click();
  await tools.locator('[name=scope]').selectOption('points');
  await tools.locator('[name=layout]').selectOption('wide');
  await tools.locator('[name=query]').fill(selection.search);
  await l('#dt-export').click();
  await l('#studio-export [name=format]').selectOption('json');
  const [d]=await Promise.all([page.waitForEvent('download'),l('#se-download').click()]);
  await d.saveAs(out+'/gui.json');
  const gui=JSON.parse(await readFile(out+'/gui.json','utf8'));
  assert.deepEqual(gui,expected);
  assert.deepEqual(errors,[]);
  await writeFile(out+'/verified.json',JSON.stringify({gui,api:JSON.parse(comparison.text),propertyCount:complete.total,
    csv:csv.text,initial,staleRejected:true,undo:true,empty:true,chunked:true},null,2));
  console.log('Export properties · Studio and paired client matched. Pages, stale revision, privacy, units, empty selection and undo verified.');
}finally{
  if(errors.length)console.error(errors);
  await close();
}
