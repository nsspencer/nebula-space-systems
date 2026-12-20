import {localSha256} from './local-sha256.mjs';

// Common representation of a design. A solver owns the binding from an
// object/path to a value, including unit checks and specialized sampling.
export function revisionOf(value){
  const json=JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)&&
    Object.getPrototypeOf(v)===Object.prototype?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  return localSha256(new TextEncoder().encode(json));
}
export function experiment({domain,method,seed,parameters,objectives,constraints=[],count,draws=1,recipe,
    measures=objectives.length,samples=0,sampler='Mulberry32'}){
  const evaluations=count*draws;
  if(!Number.isSafeInteger(evaluations)||evaluations<=0)throw Error('The case count exceeds exact integer indexing.');
  const dimensions=parameters.map(p=>({...p,type:p.type??(p.integer?'integer':typeof(p.values?.[0]??p.min??0)),
    unit:p.unit??''}));
  const bytes=evaluations*(240+80*dimensions.length+96*measures);
  return {schema:'orbital-experiment/1',domain,method,seed:seed??null,sampler,
    revision:revisionOf([domain,recipe]),parameters:dimensions,objectives,constraints,
    estimate:{count,draws,evaluations,summaryMiB:bytes/1048576,nominalSamples:samples*evaluations,
      ranking:objectives.length>2?'quadratic worst case':'n log n'}};
}
export function experimentDiff(plan,from,to){
  return plan.parameters.map(({id,label,unit,type})=>({id,label,unit,type,before:from[id],after:to[id]}))
    .filter(v=>v.after!==undefined&&v.before!==v.after);
}
export function* experimentBatches(cases,{size=32,start=0,end=cases.length,stride=1,signal}={}){
  if(![size,start,end,stride].every(Number.isSafeInteger)||size<1||stride<1||start<0||end>cases.length)
    throw Error('Use whole-number batch indices, stride and size.');
  let batch=[];
  for(let index=start;index<end;index+=stride){
    signal?.throwIfAborted();
    batch.push({index,parameters:cases[index]});
    if(batch.length>=size){yield batch;batch=[];}
  }
  if(batch.length)yield batch;
}

// Small scripts historically received an Array. Larger plans offer indexed
// access and iterators without building every permutation in each worker.
export function indexedCases(length,read,{lazy=length>2048}={}){
  if(!Number.isSafeInteger(length)||length<1)throw Error('The design exceeds exact integer indexing.');
  if(!lazy)return Array.from({length},(_,i)=>read(i));
  const range={
    length,
    at(i){if(i<0)i+=length;if(i>=0&&i<length)return read(i);},
    *entries(){for(let i=0;i<length;i++)yield [i,read(i)];},
    *[Symbol.iterator](){for(let i=0;i<length;i++)yield read(i);},
    map(f){return Array.from(this,f);},
    find(f){for(const [i,v] of this.entries())if(f(v,i))return v;},
    slice(start=0,end=length){
      if(start<0)start=Math.max(0,start+length);
      if(end<0)end+=length;
      return Array.from({length:Math.max(0,Math.min(end,length)-start)},(_,i)=>read(start+i));
    }
  };
  return new Proxy(range,{get(target,key){
    if(typeof key==='string'&&/^\d+$/.test(key))return +key<length?read(+key):undefined;
    return target[key];
  }});
}

// Random-access form of the original seeded, column-major Mulberry32 draws.
// Every previous sample keeps the exact same seed, index and stratum.
function random(seed,position){
  const state=(seed+Math.imul(position+1,0x6d2b79f5))|0;
  let x=Math.imul(state^(state>>>15),state|1);
  x^=x+Math.imul(x^(x>>>7),x|61);
  return ((x^(x>>>14))>>>0)/4294967296;
}
export function designSeries({method='grid',dimensions,samples,seed=42,adjust}){
  const length=method==='grid'?dimensions.reduce((n,d)=>n*d.values.length,1):samples;
  const latin=method==='latin',strata=[];
  function valueAt(i){
    const row={};
    if(method==='grid'){
      let divisor=length;
      for(const axis of dimensions){
        divisor/=axis.values.length;
        row[axis.id]=axis.values[Math.floor(i/divisor)%axis.values.length];
      }
      return row;
    }
    for(const [j,{id,values,min,max,integer}] of dimensions.entries()){
      const offset=j*(latin?2*length-1:length);
      let u=random(seed,offset+(latin?length-1:0)+i);
      if(latin){
        if(!strata[j]){
          const s=new Uint32Array(length);
          for(let k=0;k<length;k++)s[k]=k;
          for(let k=length-1;k>0;k--){
            const h=Math.floor(random(seed,offset+length-1-k)*(k+1));
            [s[k],s[h]]=[s[h],s[k]];
          }
          strata[j]=s;
        }
        u=(strata[j][i]+u)/length;
      }
      row[id]=values?values[Math.floor(u*values.length)]:integer?min+Math.floor(u*(max-min+1)):min+(max-min)*u;
    }
    let cursor=dimensions.length*length+2*i;
    adjust?.(row,()=>random(seed,cursor++));
    return row;
  }
  return indexedCases(length,valueAt);
}
