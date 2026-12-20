import {automationFixture} from './automation-fixture.mjs';
import {downloadArtifact} from '../agent-client.mjs';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const dir=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/stream';
await mkdir(dir,{recursive:true});
const {client,connect,disconnect,errors,page,close}=await automationFixture();
let revision;
async function call(name,args={}){
  const response=await client.call(name,args);
  assert.equal(response.ok,true,name+' '+JSON.stringify(response.error));
  revision=response.revision;
  return response.data;
}
async function denied(name,args,code){
  const response=await client.call(name,args);
  assert.equal(response.error?.code,code,JSON.stringify(response.error));
}
async function done(start,state='complete'){
  let task=start;
  const stop=Date.now()+90000;
  while(task.state==='running'){
    assert.ok(Date.now()<stop,'Job timed out '+task.id+' at '+task.progress);
    await page.waitForTimeout(55);task=await call('of_job',{job:start.id});
  }
  assert.equal(task.state,state,JSON.stringify(task.error??task));
  return task;
}
const stream=(mode,job,options)=>call('of_stream',{mode,job,...options});
async function bytes(job){
  const descriptor=await stream('file',job.id);
  const chunks=[];
  await downloadArtifact(client,descriptor,b=>chunks.push(b));
  await call('of_transfer',{action:'drop',transfer:descriptor.transfer});
  const raw=Buffer.concat(chunks);
  assert.equal(raw.length,descriptor.bytes);
  assert.equal(createHash('sha256').update(raw).digest('hex'),descriptor.sha256);
  return {raw,descriptor,chunks:chunks.length};
}
try{
  await connect(['run']);
  await denied('of_stream',{mode:'start',job:'none'},'DENIED');
  await disconnect();await connect(['export']);
  await denied('of_stream',{mode:'start',job:'none'},'DENIED');
  await disconnect();await connect();
  const {scenario,document}=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{revision,...scenario});
  await call('of_commands',{revision,mode:'commit',document});
  const start=Date.now();
  const source=await done(await call('of_run',{request:{id:'angles',stepSeconds:.1},blockSize:431}));
  assert.equal(source.total,36001);
  const task=await stream('start',source.id,{pageRows:367,pauseAfter:1500});
  const paused=await done(task,'paused');
  assert.equal(paused.completed,1835);
  await denied('of_stream',{mode:'resume',job:paused.id,pageRows:2},'INVALID_ARGUMENT');
  await denied('of_stream',{mode:'file',job:paused.id},'NOT_READY');
  // A new live revision during pause must not mix old and new rows.
  const station=document.commands.find(c=>c.kind==='point');
  await call('of_commands',{revision,mode:'commit',document:{version:1,commands:[{action:'set',id:station.id,values:{latitude:12}}]}});
  const continued=await stream('resume',paused.id);
  await denied('of_stream',{mode:'resume',job:paused.id},'NOT_READY');
  const completed=await done(continued);
  assert.equal(completed.current,false);
  assert.equal(completed.revision,source.revision);
  const csv=await bytes(completed);
  assert.ok(csv.chunks>1);
  const hash=createHash('sha256');
  let offset=0;
  do{
    const part=await call('of_export',{kind:'csv',job:source.id,offset,count:4213});
    hash.update(part.text);
    offset=part.next;
  }while(offset!==null);
  assert.equal(hash.digest('hex'),csv.descriptor.sha256);
  const csvMs=Date.now()-start;
  const manual=await stream('start',source.id,{pageRows:2});
  await call('of_job',{job:manual.id,action:'pause'});
  const stopped=await done(manual,'paused');
  assert.ok(stopped.completed>0&&stopped.completed<source.total);
  await call('of_job',{job:manual.id,action:'cancel'});
  await denied('of_stream',{mode:'resume',job:manual.id},'NOT_READY');
  const aborted=await stream('start',source.id,{pageRows:4});
  await call('of_job',{job:aborted.id,action:'cancel'});
  await done(aborted,'cancelled');
  await denied('of_stream',{mode:'file',job:aborted.id},'NOT_READY');

  const dataset={version:1,name:'Readings',time:'time',metadata:{instrument:'Surface sensor'},
    columns:[{id:'time',type:'time'},{id:'power',type:'number',unit:'W'},{id:'note',type:'text'}],
    rows:[[scenario.start,2.5,'☼'],[scenario.start+1000,null,'=A1'],[scenario.start+2000,-1,'line 1\nline 2']],
    quality:[{},{power:'excluded'},{}]};
  const design=async rows=>done(await call('of_design',{sources:[{id:'measured',dataset:rows}],spec:{version:1}}));
  const result=await design(dataset);
  const typed=await bytes(await done(await stream('start',result.id,{format:'jsonl',pageRows:2})));
  const records=typed.raw.toString().trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(records.length,2);
  assert.equal(records[0].next,2);
  assert.equal(records[1].next,null);
  assert.equal(records[0].quality[1].power,'excluded');
  assert.deepEqual(records.flatMap(r=>r.rows).map(r=>Object.values(r)),dataset.rows);
  assert.equal(records[1].input.sources[0].dataset.metadata.instrument,'Surface sensor');
  const empty=await design({...dataset,rows:[],quality:[]});
  assert.equal((await bytes(await done(await stream('start',empty.id)))).raw.toString(),'"time","power","note"\r\n');
  const panel=page.locator('#of-pair');
  await panel.locator('[data-source]').selectOption(result.id);
  await panel.locator('[data-design]').click();
  const pane=page.locator('#sd-designer');
  await pane.getByRole('button',{name:'Run design',exact:true}).click();
  await pane.locator('tbody tr').first().waitFor();
  const [file]=await Promise.all([page.waitForEvent('download'),pane.getByRole('button',{name:'JSONL',exact:true}).click()]);
  const replay=(await readFile(await file.path(),'utf8')).trim().split('\n').map(s=>JSON.parse(s));
  assert.deepEqual(replay.flatMap(p=>p.rows),records.flatMap(p=>p.rows));
  assert.equal(replay[0].quality[1].power,'excluded');
  assert.deepEqual(errors,[]);
  const {total,pages,bytes:size,sha256}=csv.descriptor;
  const evidence={total,pages,bytes:size,sha256,transportChunks:csv.chunks,csvMs,byteIdentical:true,
    pause:paused.completed,manualPause:stopped.completed,cancelled:true,stale:true,operatorReplayed:dataset.rows.length,
    historicalRevision:source.revision,emptyHeader:true,quality:'excluded',denials:['export','run'],errors};
  await writeFile(dir+'/verified.json',JSON.stringify(evidence,null,2));console.log(evidence);
}finally{await close()}
