import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {Session,NebulaError,type CustomBatchEdit,type CustomPatch,type RequestOptions} from './index.mts';

test('a fresh SDK transport lists MCP tools without grants and never auto-authorizes',async()=>{
  const studio=await Session.open();
  try{
    assert.equal((await studio.pairing()).paired,false);
    assert((await studio.tools()).some(t=>t.name==='of_catalog'&&t.outputSchema?.type==='object'));
    const resources=await studio.resources();
    assert(resources.length);
    assert((await studio.resource(resources[0].uri)).length);
    await assert.rejects(studio.status(),err=>err instanceof NebulaError&&err.code==='PAIR_REQUIRED');
    await assert.rejects(studio.call('of_new',{name:'Invalid',start:NaN,end:10,revision:'stale'}),/finite/);
    await assert.rejects(studio.waitConnected(AbortSignal.abort()),{name:'AbortError'});
  }finally{studio.close();}
});
test('interactive grants and custom headless origins are disallowed',async()=>{
  await assert.rejects(Session.open({grants:['read']}),/Studio/);
  await assert.rejects(Session.open({headless:true,origin:'https://invalid.example'}),/private/);
});

test('scientific helper envelopes, read revisions and frozen atomic edits',async()=>{
  const calls:{args:Record<string,unknown>;options?:RequestOptions}[]=[];
  const studio:Session=Object.assign(Object.create(Session.prototype),{
    status:async()=>({revision:'R1'}),
    call:async(name:string,args:Record<string,unknown>,options?:RequestOptions)=>{
      assert.equal(name,'of_custom');
      calls.push({args:structuredClone(args),options});
      const mode=String(args.mode);
      if(mode==='resume'||mode==='refresh')return {revision:'R1',data:{id:'job-'+mode}};
      const key=mode==='compare'?'comparison':mode;
      return {revision:'R1',data:{mode,[key]:{ok:true},committed:!!args.commit}};
    }
  });
  const last=()=>calls[calls.length-1];
  const changes:CustomPatch[]=[{op:'set',path:'parameters.gain.value',value:0}];
  const edits:CustomBatchEdit[]=[{mode:'patch',id:'gainTest',changes}];
  const plan=await studio.planCustom('gainTest',{edits,useDefaultStudy:true});
  assert.equal(plan.data.plan.ok,true);
  assert.deepEqual(last().args,{mode:'plan',id:'gainTest',edits,useDefaultStudy:true});
  const batch=await studio.previewBatch(edits,plan.revision,{requestKey:'inspect'});
  const first=last();
  changes[0].value=88;
  edits.push({mode:'remove',id:'gainTest'});
  await batch.commit({requestKey:'apply'});
  assert.deepEqual(last().args,{...first.args,commit:true});
  assert.equal(first.options?.requestKey,'inspect');
  assert.equal(last().options?.requestKey,'apply');
  const patch=await studio.previewPatch('gainTest',changes);
  const preview=last().args;
  changes.push({op:'remove',path:'parameters.0.unit'});
  await patch.commit();
  assert.deepEqual(last().args,{...preview,commit:true});
  assert.equal(last().args.revision,'R1');
  assert.equal((await studio.customGraph('analysis:gainTest')).data.graph.ok,true);
  assert.deepEqual(last().args,{mode:'graph',focus:'analysis:gainTest'});
  assert.equal((await studio.customStorage()).data.storage.ok,true);
  await studio.estimateCustom('gainTest',{parameters:{gain:0}});
  assert.deepEqual(last().args,{mode:'estimate',id:'gainTest',parameters:{gain:0}});
  await studio.summarizeCustom({id:'ref'},{columns:['power']});
  assert.deepEqual(last().args,{mode:'summary',id:'ref',columns:['power']});
  await studio.compareCustom('A',{id:'ref'},{output:'loss',columns:['power']});
  assert.deepEqual(last().args,{mode:'compare',runId:'A',otherId:'ref',output:'loss',columns:['power']});
  await studio.compareCustom('A','B',{output:'loss',otherOutput:'loss2'});
  assert.deepEqual(last().args,{mode:'compare',runId:'A',otherRunId:'B',output:'loss',otherOutput:'loss2'});
  assert.equal((await studio.resumeCustom('point')).id,'job-resume');
  assert.deepEqual(last().args,{mode:'resume',id:'point'});
  assert.equal((await studio.refreshCustom('linked')).id,'job-refresh');
  assert.deepEqual(last().args,{mode:'refresh',id:'linked'});
});

test('waiting for a failed scientific job preserves the diagnostic path, recovery hint and revision',async()=>{
  const studio:Session=Object.assign(Object.create(Session.prototype),{
    tools:async()=>[{name:'of_wait'}],
    tool:async()=>({data:{state:'failed',revision:'R2',error:{code:'STALE',path:'inputs.a',hint:'Review inputs'}}})
  });
  await assert.rejects(studio.wait('job'),e=>e instanceof NebulaError&&e.code==='STALE'&&
    e.revision==='R2'&&e.path==='inputs.a'&&e.hint==='Review inputs');
});

test('custom scientific helpers preserve reviewed inputs, original revision and authorization',async()=>{
  const studio=await Session.open();
  try{
    await assert.rejects(studio.customJob({mode:'run',id:'analysis'}),err=>err instanceof NebulaError&&err.code==='PAIR_REQUIRED');
    const calls:Record<string,unknown>[]=[];
    // Record the preview and commit envelopes without modifying a real project.
    const fake:Session=Object.assign(Object.create(Session.prototype),{
      status:async()=>({revision:'abc'}),
      call:async(name:string,args:Record<string,unknown>)=>{
        assert.equal(name,'of_custom');
        calls.push(structuredClone(args));
        return {revision:'abc',data:{mode:args.mode}};
      }
    });
    const dataset={columns:[{id:'x',unit:'1'}],rows:[[0],[12]]};
    const preview=await fake.previewCustom({mode:'capture',id:'measurements',dataset});
    dataset.rows[0][0]=92;
    await preview.commit();
    assert.equal(calls[1].revision,'abc');
    assert.deepEqual((calls[1].dataset as typeof dataset).rows,[[0],[12]]);
    assert.deepEqual(calls[1],{...calls[0],commit:true});
  }finally{studio.close();}
});
