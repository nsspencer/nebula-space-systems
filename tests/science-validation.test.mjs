import test from 'node:test';
import assert from 'node:assert/strict';
import {freezeDataset} from '../public/science-data.mjs';
import {checksFor,checkStatus} from '../public/science-validation.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';

test('only eligible numeric cells contribute to checks, including on later pages',async()=>{
  const rows=Array.from({length:4101},(_,i)=>[i,'zero']);
  rows[2][0]=null;
  const file=await freezeDataset({kind:'series',columns:[{id:'v',unit:'K'},{id:'label',type:'text'}],
    rows,quality:rows.map((_,i)=>i===1?{v:'excluded'}:i===2?{v:'missing'}:{})});
  assert.ok(file.pages.length>1);
  const cell=(row,column='v',expected=row)=>({output:'a',row,column,expected});
  const d={checks:[cell(0),cell(1),cell(2),cell(3,'label',0),cell(4,'unknown'),cell(4101),
    cell(4096),{...cell(4096,'v',4100),rtol:.001},{...cell(4100,'v',4102),atol:1}]};
  const run=signal=>checksFor(d,[{id:'a',digest:file.sha256}],{[file.sha256]:file},signal);
  const results=await run();
  assert.deepEqual(results.map(x=>x.actual),[0,null,null,null,null,null,4096,4096,4100]);
  assert.deepEqual(results.map(x=>x.passed),[true,false,false,false,false,false,true,true,false]);
  assert.equal(checkStatus(results),'checks-failed');
  await assert.rejects(run(AbortSignal.abort()),{name:'AbortError'});
});

test('saved studies require explicit selection, preserve budgets and refuse conflicting options',async t=>{
  const session=createAutomationSession({grants:['read','write','run'],worker:(data,signal,emit)=>analyzeTables(data,emit)});
  t.after(()=>session.close());
  const call=async(args,tool='of_custom')=>{
    const reply=await session.call(tool,args);
    assert.ok(reply.ok,JSON.stringify(reply.error));
    return reply.data;
  };
  const edit=a=>call({...a,commit:true,revision:session.inspectLocal(false).revision});
  const study={mode:'grid',variables:[{id:'cut',values:[0,1,2]}],objective:{output:'data',column:'n',direction:'max'}};
  const definition={version:1,id:'test',name:'Test',engine:'transform',inputs:[{id:'src',dataset:'measure'}],
    defaults:{study,limits:{timeoutMs:15000,outputBytes:262144}},parameters:[{id:'cut',value:1}],
    spec:{version:1,filters:[{column:'x',op:'ge',value:{$parameter:'cut'}}],aggregates:[{id:'n',op:'count'}]},
    outputs:[{id:'data',kind:'scalar',columns:[{id:'n',unit:'1'}]}]};
  await edit({mode:'capture',id:'measure',dataset:{version:1,name:'Observations',columns:[{id:'x',unit:'m'}],rows:[[0],[1],[2]]}});
  await edit({mode:'define',definition});
  const opts={id:'test',useDefaultStudy:true};
  assert.deepEqual((await call({mode:'list'})).definitions[0].defaults,definition.defaults);
  assert.equal((await call({mode:'validate',id:'test'})).study,undefined);
  assert.equal((await call({mode:'validate',...opts})).study.count,3);
  assert.equal((await session.call('of_custom',{mode:'validate',...opts,study})).ok,false);
  const {id:job}=await call({mode:'run',...opts});
  const done=await call({job},'of_wait');
  assert.equal(done.state,'complete',JSON.stringify(done.error));
  assert.equal((await call({job},'of_results')).total,3);
  const {preview:{runs:[run]}}=await edit({mode:'retain',job});
  assert.deepEqual(run.study,study);
  await edit({mode:'define',definition:{...definition,defaults:{limits:{outputBytes:1}}}});
  const limited=await call({mode:'run',id:'test'});
  assert.equal((await call({job:limited.id},'of_wait')).error?.code,'DATASET_BUDGET');
});
