import test from 'node:test';
import assert from 'node:assert/strict';
import {regionScale} from '../public/region-map.mjs';

const options={title:'Derived quantity',unit:'u',valueAt:p=>p.value,fit:true};

test('an arbitrary small change around a nonzero baseline remains visible',()=>{
  for(const base of [1, -1, 300001, -150000]) {
    const entries=[{value:base},{value:base+0.000002},{value:null}];
    const scale=regionScale('field',entries,options);
    assert.equal(scale.low,base);
    assert.equal(scale.high,base+0.000002);
    assert.notEqual(scale.color(scale.low),scale.color(scale.high));
    assert.notEqual(scale.label(scale.low),scale.label(scale.high));
    assert.equal(scale.color(null),null);
    assert.equal(scale.valueOf(entries[0]),base);
    entries[0].value=base+0.000001;
    assert.equal(scale.valueOf(entries[0]),base+0.000001);
  }
});

test('signed and constant spatial results retain valid scales',()=>{
  const signed=regionScale('field',[{value:-3},{value:1}],options);
  assert.equal(signed.low,-signed.high);
  assert.notEqual(signed.color(-1),signed.color(1));
  const positive=regionScale('deltaSignal',[{value:1},{value:2}],options);
  assert.equal(positive.low,-positive.high);
  for(const n of [0,-1,5]) {
    const scale=regionScale('field',[{value:n}],options);
    assert(scale.high>scale.low);
    assert.equal(typeof scale.color(n),'string');
  }
  assert.equal(regionScale('field',[{value:null}],options).available,false);
});
