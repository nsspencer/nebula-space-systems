import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeArrays,encodeArrays} from '../public/science-arrays.mjs';
import {zipSync} from '../public/science-vendor.mjs';

// Generated independently with NumPy 2.4.0 and SciPy 1.18.1. See
// docs/SCIENCE-ARRAYS.md for the fixture source and external writer checks.
const fixtures={
  "npy": "k05VTVBZAQB2AHsnZGVzY3InOiAnPmkyJywgJ2ZvcnRyYW5fb3JkZXInOiBUcnVlLCAnc2hhcGUnOiAoMiwgMyksIH0gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAoAAAADAAEABAACAAU=",
  "half": "k05VTVBZAQB2AHsnZGVzY3InOiAnPGYyJywgJ2ZvcnRyYW5fb3JkZXInOiBGYWxzZSwgJ3NoYXBlJzogKDMsKSwgfSAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAoAPgDAEAA=",
  "bigint": "k05VTVBZAQB2AHsnZGVzY3InOiAnPGk4JywgJ2ZvcnRyYW5fb3JkZXInOiBGYWxzZSwgJ3NoYXBlJzogKDEsKSwgfSAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAoAAAAAAAAAQA==",
  "npz": "UEsDBC0AAAAIAAAAIQDhHvqo//////////8JABQAYWxwaGEubnB5AQAQAIwAAAAAAAAAUQAAAAAAAACb7BfqGxDJyFDGUK2eklqcXKRupaBul2mkrqOgnpZfVFKUmBefX5SSChIPKSpNBQoXZyQWpAK5GkY6CsaaOgq1CuQDLgYGBmYGRgYWBiYGVgBQSwMELQAAAAgAAAAhAHTMKQb//////////wgAFABiZXRhLm5weQEAEACYAAAAAAAAAFcAAAAAAAAAm+wX6hsQychQxlCtnpJanFykbqWgbpNmoq6joJ6WX1RSlJgXn1+UkgoSd0vMKU4FihdnJBakAvkaRjoKxpo6CrUKZAMuBjBosAcSDkAExAfqGRgWOAAAUEsBAi0ALQAAAAgAAAAhAOEe+qhRAAAAjAAAAAkAAAAAAAAAAAAAAIABAAAAAGFscGhhLm5weVBLAQItAC0AAAAIAAAAIQB0zCkGVwAAAJgAAAAIAAAAAAAAAAAAAACAAYwAAABiZXRhLm5weVBLBQYAAAAAAgACAG0AAAAdAQAAAAA=",
  "plain": "UEsDBC0AAAAAAAAAIQB0zCkG//////////8FABQAeC5ucHkBABAAmAAAAAAAAACYAAAAAAAAAJNOVU1QWQEAdgB7J2Rlc2NyJzogJzxmNCcsICdmb3J0cmFuX29yZGVyJzogRmFsc2UsICdzaGFwZSc6ICgyLCAzKSwgfSAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKAAAAAAAAgD8AAABAAABAQAAAwH8AAKBAUEsBAi0ALQAAAAAAAAAhAHTMKQaYAAAAmAAAAAUAAAAAAAAAAAAAAIABAAAAAHgubnB5UEsFBgAAAAABAAEAMwAAAM8AAAAAAA==",
  "mat": "TUFUTEFCIDUuMCBNQVQtZmlsZSBQbGF0Zm9ybTogbnQsIENyZWF0ZWQgb246IFdlZCBEZWMgMjMgMjA6MDc6MDggMjAyNgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSU0PAAAALwAAAHic42NgYHAAYjYg5gBiLgYIYIXymYCYGYgZgTARyuYBq2AGirAA5VnBPAAqcgD6DwAAADcAAAB4nONjYGDwAGI2IOYAYnYGCGCF8pmAmBmIGYEwCSovwQADDg4MDA32DAwH6kEcBoYFDgBWfASf",
  "small": "TUFUTEFCIDUuMCBNQVQtZmlsZSBQbGF0Zm9ybTogbnQsIENyZWF0ZWQgb246IFdlZCBEZWMgMjMgMjA6MDc6MDggMjAyNgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSU0OAAAAMAAAAAYAAAAIAAAACQIAAAAAAAAFAAAACAAAAAEAAAACAAAAAQACAG9rAAACAAIAAQAAAA=="
};
const read=id=>new Uint8Array(Buffer.from(fixtures[id],'base64'));
const variable='mission';
const sample=()=>({version:1,name:'Drift · Δ',kind:'grid',shape:[2,2],epoch:0,time:'t',
  axes:[{id:'time',type:'time',values:[0,10]},{id:'node',values:['A','B']}],
  columns:[{id:'t',type:'time',unit:'ms'},{id:'x',type:'number',unit:'m',frame:'GCRF'},
    {id:'ok',type:'boolean',unit:''}],
  rows:[[0,0,false],[0,12345,true],[10,null,true],[10,5,null]],
  quality:[{},{x:'excluded'},{x:'missing'},{ok:'missing'}]});
const series=values=>({version:1,name:'Series',kind:'vector',shape:[values.length],columns:[{id:'x',type:'number',unit:'m'}],
  rows:values.map(v=>[v]),quality:[]});

test('NumPy NPY big-endian Fortran-order integers, half precision, 64-bit range and major header versions',async()=>{
  const file=read('npy');
  for(const version of [1,2,3]){
    let binary=file;
    if(version>1){
      binary=file.slice();binary.copyWithin(12,10,125);binary[6]=version;
      new DataView(binary.buffer).setUint32(8,116,true);
    }
    const data=await decodeArrays('npy',binary,{variable:'depth'});
    assert.deepEqual(data.shape,[2,3]);
    assert.equal(data.kind,'matrix');
    assert.equal(data.columns[0].id,'depth');
    assert.deepEqual(data.rows.flat(),[0,1,2,3,4,5]);
  }
  assert.deepEqual((await decodeArrays('npy',read('half'))).rows.flat(),[1.5,-2,2**-20]);
  await assert.rejects(decodeArrays('npy',read('bigint')),/exact JavaScript integer range/);
});

test('NumPy stored and deflated NPZ, SciPy compressed multi-variable Level 5 and small logical MAT elements',async()=>{
  for(const format of ['npz','mat']){
    const bytes=read(format);
    await assert.rejects(decodeArrays(format,bytes),{code:'ARRAY_VARIABLE'});
    await assert.rejects(decodeArrays(format,bytes,{variable:'absent'}),{code:'ARRAY_VARIABLE'});
    const x=await decodeArrays(format,bytes,{variable:format==='npz'?'alpha':'a'});
    const y=await decodeArrays(format,bytes,{variable:format==='npz'?'beta':'b'});
    assert.deepEqual(x.shape,[2,3]);assert.deepEqual(y.shape,[2,3]);
    assert.deepEqual(x.rows.flat(),[0,1,2,3,4,5]);
    assert.deepEqual(y.rows.flat(),[0,1,2,3,null,5]);
    assert.equal(y.quality[4][y.columns[0].id],'missing');
  }
  assert.deepEqual((await decodeArrays('npz',read('plain'))).rows.flat(),[0,1,2,3,null,5]);
  const logical=await decodeArrays('mat',read('small'));
  assert.equal(logical.columns[0].type,'boolean');
  assert.deepEqual(logical.rows,[[true],[false]]);
});

test('NPZ and MAT keep row-major shape, units, frame, clock, zeroes, booleans and masks and hide excluded readings',async()=>{
  for(const format of ['npz','mat']){
    const original=sample();
    const bytes=await encodeArrays(format,original,{variable});
    const output=await decodeArrays(format,bytes);
    assert.equal(original.rows[1][1],12345);
    original.rows[1][1]=null;
    assert.deepEqual(output,original);
    assert.deepEqual(await decodeArrays(format,bytes.buffer,{variable}),output);
    await assert.rejects(decodeArrays(format,bytes,{variable:'other'}),/mission/);
    assert.deepEqual(await encodeArrays(format,original,{variable}),bytes);
    for(const scalar of [true,false]){
      const data=series(scalar?[0]:[]);
      if(scalar){data.kind='scalar';data.shape=[]}
      const decoded=await decodeArrays(format,await encodeArrays(format,data));
      assert.deepEqual(decoded.shape,data.shape);
      assert.deepEqual(decoded.rows,data.rows);
    }
  }
});

test('plain NPY carries a final field dimension for multiple columns, omits metadata and converts masked observations to NaN',async()=>{
  const raw=await encodeArrays('npy',sample());
  const result=await decodeArrays('npy',raw);
  assert.deepEqual(result.shape,[2,2,3]);
  assert.equal(result.kind,'array');
  assert.deepEqual(result.rows.flat(),[0,0,0,0,null,1,10,null,1,10,5,null]);
  assert.doesNotMatch(new TextDecoder().decode(raw),/GCRF|Drift|time|node/);
  assert.equal(result.quality[4].data,'missing');
  const scalar=series([4]);scalar.shape=[];scalar.kind='scalar';
  assert.deepEqual((await decodeArrays('npy',await encodeArrays('npy',scalar))).shape,[]);
  const booleans=series([true,false]);booleans.columns=[{id:'ok',type:'boolean'}];
  assert.deepEqual((await decodeArrays('npy',await encodeArrays('npy',booleans))).rows,[[true],[false]]);
});

test('malformed, nonnumeric or executable data, unsafe names and corrupted compressed members are rejected',async()=>{
  const obj=read('npy'),index=Buffer.from(obj).indexOf('>i2');
  assert.ok(index>0);
  obj.set(new TextEncoder().encode('|O8'),index);
  await assert.rejects(decodeArrays('npy',obj),/without pickle/);
  await assert.rejects(decodeArrays('npz',zipSync({'bad.npy':obj})),/without pickle/);
  await assert.rejects(decodeArrays('npz',zipSync({'../payload.npy':read('npy')})),/without paths/);
  const archived=read('plain');archived[archived.length-96]^=1;
  await assert.rejects(decodeArrays('npz',archived));
  const mat=read('mat');mat[mat.length-1]^=1;
  await assert.rejects(decodeArrays('mat',mat),/checksum|compressed/);
  for(const format of ['npy','npz','mat']){
    await assert.rejects(decodeArrays(format,read(format).slice(0,-2)));
    const d=sample();d.columns[1].type='text';
    await assert.rejects(encodeArrays(format,d),/tabular format/);
    await assert.rejects(encodeArrays(format,{...sample(),shape:[1]}),/match|axis/);
    await assert.rejects(encodeArrays(format,{...sample(),quality:[{t:'excluded'}]}),/clock|alignment/);
  }
});

test('expanded and decoded size limits and cancellation apply even to small compressed files',async()=>{
  const one=await encodeArrays('npy',series(Array(2048).fill(0)));
  const compressed=zipSync({'samples.npy':one});
  assert.ok(compressed.length<1024);
  await assert.rejects(decodeArrays('npz',compressed,{maxBytes:2048}),{code:'MEMORY'});
  await assert.rejects(decodeArrays('npy',one,{maxBytes:one.length+4096}),{code:'MEMORY'});
  await assert.rejects(encodeArrays('mat',sample(),{maxBytes:10}),{code:'MEMORY'});
  const controller=new AbortController();
  const decode=decodeArrays('npz',compressed,{signal:controller.signal});
  controller.abort();
  await assert.rejects(decode,{name:'AbortError'});
  await assert.rejects(encodeArrays('npz',sample(),{signal:controller.signal}),{name:'AbortError'});
});
