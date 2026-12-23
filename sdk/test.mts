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
