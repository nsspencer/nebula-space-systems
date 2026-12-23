import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {Session,NebulaError} from './index.mts';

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
