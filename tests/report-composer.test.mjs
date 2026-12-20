import {test} from 'node:test';
import assert from 'node:assert/strict';
import {studioExample} from '../public/studio-script.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {fieldsFor,configureProvider,materialize} from '../public/studio-catalog.mjs';

test('A formula can nest draft quantities and reuse their dependencies in any column order',async()=>{
  const p=await studioExample(),graph=buildGraph(p),owner=p.lab.groups[0].members[0];
  const before=structuredClone(p.lab);
  const fields=fieldsFor(graph,owner,null,{configurable:true});
  const field=key=>fields.find(f=>f.key===key);
  const vector=field('field:velocity'),height=field('field:altitude');
  const speed=configureProvider(graph,field('configure:magnitude'),{vector});
  const ratio=configureProvider(graph,field('configure:calculate'),{a:height,b:speed},
    {formula:'a/b',unitPolicy:'checked'});
  assert.equal(ratio.unit,'s');
  assert.deepEqual(p.lab,before);
  for(const order of [[ratio,speed,height,vector],[vector,height,speed,ratio]]){
    const lab=structuredClone(p.lab);
    const ids=new Map(order.map(f=>[f,materialize(lab,f,graph)]));
    const g=buildGraph({...p,lab});
    assert.equal(g.unit(ids.get(ratio)),'s');
    assert.equal(g.objects.get(ids.get(ratio)).refs.a,ids.get(height));
    assert.equal(g.objects.get(ids.get(ratio)).refs.b,ids.get(speed));
    assert.equal(g.objects.get(ids.get(speed)).refs.vector,ids.get(vector));
    assert.equal(materialize(lab,ratio,graph),ids.get(ratio));
  }
  assert.deepEqual(p.lab,before);
});
