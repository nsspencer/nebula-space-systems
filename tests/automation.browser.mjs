import {automationFixture} from './automation-fixture.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/mission';
await mkdir(out,{recursive:true});
const {client,page,connect,disconnect,errors,close}=await automationFixture();
const evidence=[];
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,500));
  revision=response.revision;
  return response.data;
};
async function until(job){
  const end=Date.now()+120000;
  while(Date.now()<end){
    const r=await call('of_job',{job});
    if(r.state!=='running'){
      assert.notEqual(r.state,'failed',JSON.stringify(r.error));
      evidence.push(r);return r;
    }
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw Error('Job did not finish');
}
try{
  assert.equal((await client.call('of_status')).code,'PAIR_REQUIRED');
  await connect([]);
  const first=await call('of_status');
  assert.deepEqual(first.grants,['read']);
  const catalog=await call('of_catalog',{section:'examples'});
  const {scenario,document}=catalog.rows.find(r=>r.title==='Look angle report');
  const creation={...scenario,name:'Pacific · study'};
  assert.equal((await client.call('of_new',{revision,...creation})).error.code,'DENIED');
  assert.equal((await client.call('of_commands',{mode:'inspect',document})).error.code,'READ_ONLY');
  assert.equal((await client.call('of_run',{request:{id:'angles'}})).error.code,'DENIED');
  assert.equal((await client.call('of_export',{kind:'project'})).error.code,'DENIED');
  await disconnect();
  await connect();
  await call('of_status');
  const old=revision;
  await call('of_new',{revision,...creation});
  const base=revision;
  assert.equal((await client.call('of_new',{revision:old,...creation})).error.code,'STALE');
  const invalid=await client.call('of_commands',{mode:'commit',revision,document:{version:1,commands:[document.commands[0],document.commands[0]]}});
  assert.equal(invalid.ok,false);
  assert.equal(invalid.error.path,'commands[1]');
  assert.equal(invalid.revision,base);
  assert.equal((await call('of_status')).scenario.locations,0);
  const preview=await call('of_commands',{revision,mode:'preview',document});
  assert.equal(revision,base);assert.ok(preview.changes.some(c=>c.id==='el'));
  const result=await call('of_commands',{revision,mode:'commit',document});
  assert.ok(result.committed);assert.equal(result.answer.times.length,5);
  await call('of_history',{direction:'undo',revision});
  assert.equal((await call('of_status')).scenario.records,0);
  await call('of_history',{direction:'redo',revision});
  assert.equal((await call('of_status')).scenario.records,1);
  const input=await call('of_catalog',{section:'inputs',query:'perigeeKm'});
  const output=await call('of_catalog',{section:'outputs',query:'Look angle'});
  assert.equal(input.rows[0].unit,'km');assert.ok(output.rows[0].stats.max);
  const report=await call('of_run',{request:{id:'angles'},blockSize:19});
  await until(report.id);
  const rows=await call('of_results',{job:report.id,offset:17,count:5});
  assert.equal(rows.rows.length,5);assert.equal(rows.next,22);assert.equal(rows.total,361);
  assert.equal(Date.parse(rows.rows[0][0]),scenario.start+170000);
  const invalidTime=await call('of_run',{request:{id:'angles',time:scenario.end+1}});
  const untilFailed=Date.now()+15000;
  let rejected=invalidTime;
  while(rejected.state==='running'){
    assert.ok(Date.now()<untilFailed);await new Promise(r=>setTimeout(r,30));
    rejected=await call('of_job',{job:rejected.id});
  }
  assert.equal(rejected.state,'failed');assert.match(rejected.error.message,/outside scenario/);
  const csv=await call('of_export',{kind:'csv',job:report.id,count:10});
  assert.ok(csv.text.includes('UTC'));assert.equal(csv.next,10);
  const formatted={kind:'table',job:report.id,offset:17,count:5,preset:{format:'csv',time:'ms',precision:2,delimiter:';',columns:[1,0],labels:['Time','Elevation'],showUnits:false,field:0,sort:'desc',stride:2}};
  const rendered=await call('of_export',formatted);
  assert.equal(rendered.count,3);
  assert.deepEqual(rendered.text.trim().split(/\r?\n/),['Elevation;Time',...[4,2,0].map(i=>rows.rows[i][1].toFixed(2)+';'+Date.parse(rows.rows[i][0]))]);
  const chunked=await call('of_export',{...formatted,chunked:true});
  const payload=await call('of_transfer',{action:'read',transfer:chunked.transfer,offset:0});
  assert.equal(Buffer.from(payload.base64,'base64').toString('utf8'),rendered.text);
  const json=await call('of_export',{...formatted,preset:{format:'json',includeMeta:true}});
  assert.equal(JSON.parse(json.text).metadata.revision,report.revision);
  await call('of_compute',{mode:'configure',revision,settings:{engine:'js',parallel:'never',studyBatch:17}});
  const recomputed=await call('of_run',{request:{id:'angles'}});
  assert.equal((await until(recomputed.id)).reusedFrom,undefined);
  assert.deepEqual((await call('of_results',{job:recomputed.id,offset:17,count:5})).rows,rows.rows);
  await call('of_compute',{mode:'reset',revision});
  // Cache keys must include actual graph data, never the whole UI revision.
  const other={...document.commands[0],id:'point:other',spec:{...document.commands[0].spec,label:'Independent'}};
  await call('of_commands',{mode:'commit',revision,document:{version:1,commands:[other]}});
  assert.equal((await call('of_job',{job:report.id})).current,true);
  const repeated=await call('of_run',{request:{id:'angles'}});
  assert.equal((await until(repeated.id)).reusedFrom,report.id);
  assert.deepEqual((await call('of_results',{job:repeated.id,offset:17,count:5})).rows,rows.rows);
  const site=document.commands[0];
  await call('of_commands',{mode:'commit',revision,document:{version:1,commands:[{...site,action:'replace',spec:{...site.spec,latitude:38}}]}});
  assert.equal((await call('of_job',{job:report.id})).current,false);
  const changedReport=await call('of_run',{request:{id:'angles'}});
  assert.equal((await until(changedReport.id)).reusedFrom,undefined);
  assert.notDeepEqual((await call('of_results',{job:changedReport.id,offset:17,count:5})).rows,rows.rows);
  assert.equal(rows.summary.table.columns[1].id,'el');
  const schema=await call('of_catalog',{section:'transform'});
  assert.ok(schema.rows[0].examples.length);
  const comparison={sources:[{job:changedReport.id,id:'revised'},{job:report.id,id:'base'}],
    spec:{version:1,align:{mode:'exact',join:'inner'},derive:[{id:'delta',formula:'a-b',refs:{a:'el',b:'base.el'},unit:'deg'}],
      select:[{column:'time'},{column:'delta'}]}};
  const stale=await client.call('of_transform',{...comparison,mode:'preview'});
  assert.equal(stale.error.code,'STALE');
  assert.equal(stale.error.path,'sources[1].job');
  comparison.sources[1].allowHistorical=true;
  const info=await call('of_transform',{...comparison,mode:'preview'});
  const compared=await call('of_transform',{...comparison,mode:'run'});
  assert.equal((await until(compared.id)).current,false);
  const differ=await call('of_results',{job:compared.id,offset:17,count:5});
  assert.equal(differ.summary.revision,info.revision);
  const revised=await call('of_results',{job:changedReport.id,offset:17,count:5});
  assert.equal(differ.total,361);
  for(let i=0;i<5;i++){
    assert.equal(differ.rows[i].time,Date.parse(rows.rows[i][0]));
    assert.ok(Math.abs(differ.rows[i].delta-(revised.rows[i][1]-rows.rows[i][1]))<1e-9);
  }
  const original=await call('of_export',{kind:'project',job:report.id,private:true});
  assert.equal(original.revision,report.revision);
  assert.ok(!original.text.includes('Independent'));
  await call('of_history',{direction:'undo',revision});
  await call('of_history',{direction:'undo',revision});
  assert.equal((await call('of_job',{job:report.id})).current,true);
  const recipe={method:'grid',seed:1957,stepSeconds:15,dimensions:[
    {node:input.rows[0].node,key:input.rows[0].key,values:Array.from({length:60},(_,i)=>425+i*5)}],
    metrics:[{node:output.rows[0].node,stat:'max',direction:'max'}]};
  const estimate=await call('of_study',{mode:'estimate',recipe});
  assert.equal(estimate.count,60);
  const study=await call('of_study',{mode:'start',recipe,pauseAfter:2});
  const partial=await until(study.id);
  assert.equal(partial.state,'paused');
  const saved=await call('of_export',{kind:'checkpoint'});
  const persisted=await page.evaluate(async()=>{
    if(!(await indexedDB.databases()).some(db=>db.name==='orbital-field-studies'))return [];
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open('orbital-field-studies');
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const req=open.result.transaction('checkpoints').objectStore('checkpoints').getAllKeys();
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{open.result.close();resolve(req.result)};
      };
    });
  });
  assert.deepEqual(persisted,[],'Private session jobs should not persist in the operator study library.');
  const copy=await call('of_export',{kind:'project',private:true,job:partial.id});
  assert.equal(copy.revision,partial.revision);
  const resume=await call('of_study',{mode:'resume'});
  assert.equal((await until(resume.id)).state,'complete');
  assert.equal(resume.completed,partial.completed);assert.equal(resume.total,60);
  const all=await call('of_results',{job:resume.id,count:60});
  assert.equal(all.total,60);
  const best=all.rows.find(r=>r.rank===1);assert.ok(best);
  const sampleCSV=(await call('of_export',{kind:'csv',job:resume.id,count:1})).text;
  const [heading,values]=sampleCSV.trim().split('\r\n');
  assert.ok(heading.endsWith('"API index"'));
  assert.equal(+values.split(',').at(-1),all.rows[0].index);
  const filtered=await call('of_transform',{mode:'run',sources:[{job:resume.id,id:'designs'}],
    spec:{version:1,filters:[{column:'feasible',op:'eq',value:true}],
      select:[{column:'index'},{column:'m0'},{column:'p0',unit:'m'}],sort:[{column:'m0',direction:'desc'}]}});
  await until(filtered.id);
  const table=await call('of_results',{job:filtered.id,count:5});
  assert.equal(table.rows[0].index,best.index);
  assert.equal(table.rows[0].p0,best.parameters.p0*1000);
  const exported=await call('of_export',{kind:'csv',job:filtered.id,count:1});
  assert.ok(exported.text.includes(best.m0.toString()));
  await call('of_promote',{job:resume.id,index:best.index,revision,mode:'commit'});
  assert.equal((await call('of_job',{job:resume.id})).current,false);
  assert.equal((await call('of_catalog',{section:'inputs',query:'perigeeKm'})).rows[0].value,best.parameters.p0);
  await call('of_import',{revision,text:copy.text});
  const imported=await call('of_study',{mode:'resume',checkpoint:JSON.parse(saved.text)});
  await until(imported.id);
  assert.deepEqual((await call('of_results',{job:imported.id,count:60})).rows,all.rows);
  const abort=await call('of_run',{request:{id:'angles',stepSeconds:.1},blockSize:8});
  await call('of_job',{job:abort.id,action:'cancel'});
  assert.equal((await until(abort.id)).state,'cancelled');
  const log=await call('of_export',{kind:'audit'});
  assert.ok(!log.text.includes('Pacific')&&!log.text.includes('latitude'));
  await page.locator('#of-pair').screenshot({path:out+'/session.png'});
  await page.locator('#of-pair [data-open]').click();
  await page.locator('#st-scenario').getByText(creation.name).waitFor();
  await disconnect();
  assert.equal((await client.call('of_status')).code,'PAIR_REQUIRED');
  assert.deepEqual(errors,[]);
  await writeFile(out+'/study.json',JSON.stringify({evidence,rows,differ,table,best,recipe,all,errors},null,2));
  console.log('Paired MCP, grants and rollback. Report',rows.total,'rows. Paused',partial.completed,'of',all.total,'cases. Replayed, promoted, cancelled and revoked.');
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
