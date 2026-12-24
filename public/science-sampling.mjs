// Independent uniform coordinates for bounded study plans. Denormalization,
// input authorization and model execution are responsibilities of the caller.
const span=2**32;
const positive=n=>Number.isSafeInteger(n)&&n>0;
function check(ok,message,code='INVALID_STUDY'){
  if(!ok)throw Object.assign(Error(message),{code});
}

// Joe & Kuo D(6), new-joe-kuo-6.21201 dimensions 1–64. Each row contains
// the integer polynomial (including leading and constant bits), then the
// initial m_j values. Source and independent verification in SCIENCE-SAMPLING.md.
const initial=[
  [1],
  [3,1],
  [7,1,3],
  [11,1,3,1],
  [13,1,1,1],
  [19,1,1,3,3],
  [25,1,3,5,13],
  [37,1,1,5,5,17],
  [41,1,1,5,5,5],
  [47,1,1,7,11,19],
  [55,1,1,5,1,1],
  [59,1,1,1,3,11],
  [61,1,3,5,5,31],
  [67,1,3,3,9,7,49],
  [91,1,1,1,15,21,21],
  [97,1,3,1,13,27,49],
  [103,1,1,1,15,7,5],
  [109,1,3,1,15,13,25],
  [115,1,1,5,5,19,61],
  [131,1,3,7,11,23,15,103],
  [137,1,3,7,13,13,15,69],
  [143,1,1,3,13,7,35,63],
  [145,1,3,5,9,1,25,53],
  [157,1,3,1,13,9,35,107],
  [167,1,3,1,5,27,61,31],
  [171,1,1,5,11,19,41,61],
  [185,1,3,5,3,3,13,69],
  [191,1,1,7,13,1,19,1],
  [193,1,3,7,5,13,19,59],
  [203,1,1,3,9,25,29,41],
  [211,1,3,5,13,23,1,55],
  [213,1,3,7,3,13,59,17],
  [229,1,3,1,3,5,53,69],
  [239,1,1,5,5,23,33,13],
  [241,1,1,7,7,1,61,123],
  [247,1,1,7,9,13,61,49],
  [253,1,3,3,5,3,55,33],
  [285,1,3,1,15,31,13,49,245],
  [299,1,3,5,15,31,59,63,97],
  [301,1,3,1,11,11,11,77,249],
  [333,1,3,1,11,27,43,71,9],
  [351,1,1,7,15,21,11,81,45],
  [355,1,3,7,3,25,31,65,79],
  [357,1,3,1,1,19,11,3,205],
  [361,1,1,5,9,19,21,29,157],
  [369,1,3,7,11,1,33,89,185],
  [391,1,3,3,3,15,9,79,71],
  [397,1,3,7,11,15,39,119,27],
  [425,1,1,3,1,11,31,97,225],
  [451,1,1,1,3,23,43,57,177],
  [463,1,3,7,7,17,17,37,71],
  [487,1,3,1,5,27,63,123,213],
  [501,1,1,3,5,11,43,53,133],
  [529,1,3,5,5,29,17,47,173,479],
  [539,1,3,3,11,3,1,109,9,69],
  [545,1,1,1,5,17,39,23,5,343],
  [557,1,3,1,5,25,15,31,103,499],
  [563,1,1,1,11,11,17,63,105,183],
  [601,1,1,5,11,9,29,97,231,363],
  [607,1,1,5,15,19,45,41,7,383],
  [617,1,3,7,7,31,19,83,137,221],
  [623,1,1,1,3,23,15,111,223,83],
  [631,1,1,5,13,31,15,55,25,161],
  [637,1,1,3,13,25,47,39,87,257]
];
export const SOBOL_DIMENSIONS=initial.length;

export function sampleDesign(mode,dimensions,count,seed=0){
  check(positive(dimensions),'Vary at least one independent parameter.');
  check(Number.isInteger(seed)&&seed>=0&&seed<span,'Choose an unsigned 32-bit seed.');
  const baseCount=count===undefined&&mode==='centralComposite'?1:count;
  check(positive(baseCount),'Choose a positive sample count.');
  let actual=baseCount,workspace=2048+256*dimensions;
  if(mode==='latin'){
    check(baseCount<=span,'Latin permutations use 32-bit stratum indices.');
    workspace+=4*dimensions*baseCount;
  }else if(mode==='sobol'||mode==='sensitivity'){
    const paired=mode==='sensitivity',width=paired?2*dimensions:dimensions;
    check(width<=SOBOL_DIMENSIONS,'The bundled direction table supports up to '+
      (paired?SOBOL_DIMENSIONS/2:SOBOL_DIMENSIONS)+' variables for '+mode+'.');
    check(baseCount<=span&&(baseCount&(baseCount-1))===0&&(!paired||baseCount>=2),
      'Choose a power of two '+(paired?'from 2 ':'from 1 ')+'through 2^32 for the base sample count.');
    if(paired)actual=baseCount*(dimensions+2);
    workspace+=512*width;
  }else if(mode==='centralComposite'){
    actual=2**dimensions+2*dimensions+baseCount;
  }else check(false,'Unknown sampling method '+String(mode)+'.');
  check(positive(actual)&&positive(2*workspace),'Design exceeds the addressable range.');
  // Execution and the summary verifier iterate independently.
  return Object.freeze({version:1,mode,dimensions,seed,baseCount,count:actual,bytes:2*workspace});
}
function validate(plan){
  check(plan?.version===1,'Expected a version 1 experiment design.');
  const expected=sampleDesign(plan.mode,plan.dimensions,plan.baseCount,plan.seed);
  check(Object.entries(expected).every(([k,v])=>plan[k]===v),'Design changed. Recreate the study plan.');
  return expected;
}

// A counter with a full-period odd increment and the MurmurHash3 32-bit
// finalizer. Unbiased swaps use rejection of the short modulo tail.
function uniform(seed){
  let state=seed;
  return ()=>{
    state=(state+0x9e3779b9)>>>0;
    let x=Math.imul(state^(state>>>16),0x85ebca6b);
    x=Math.imul(x^(x>>>13),0xc2b2ae35);
    return (x^(x>>>16))>>>0;
  };
}
function* latin({dimensions,seed,count},offset,signal){
  const draw=uniform(seed);
  // Draw and remove one stratum per variable per row. A zero entry denotes
  // identity. Only positive-index tail entries can move into other slots.
  const columns=Array.from({length:dimensions},()=>new Uint32Array(count));
  for(let i=0;i<count;i++){
    signal?.throwIfAborted();
    const remaining=count-i,end=remaining-1,limit=span-span%remaining;
    const row=[];
    for(const slots of columns){
      let raw;
      do raw=draw();while(raw>=limit);
      const position=raw%remaining,index=slots[position]||position;
      slots[position]=slots[end]||end;
      const value=(index+draw()/span)/count;
      // At large N a rounded endpoint can fall into the next stratum.
      row.push(Math.floor(value*count)===index?value:(index+.5)/count);
    }
    if(i>=offset)yield row;
  }
}
function directions(index){
  const [poly,...m]=initial[index],v=new Uint32Array(32);
  if(!index){
    for(let j=0;j<32;j++)v[j]=1<<(31-j);
    return v;
  }
  const s=m.length;
  for(let j=0;j<s;j++)v[j]=m[j]<<(31-j);
  for(let j=s;j<32;j++){
    let next=v[j-s]^(v[j-s]>>>s);
    for(let k=1;k<s;k++)if(poly&(1<<(s-k)))next^=v[j-k];
    v[j]=next;
  }
  return v;
}
function* sobol({dimensions,seed,baseCount,mode},offset,signal){
  const paired=mode==='sensitivity',width=paired?2*dimensions:dimensions;
  const group=paired?dimensions+2:1,start=Math.floor(offset/group),draw=uniform(seed);
  const vectors=Array.from({length:width},(_,j)=>directions(j));
  const point=new Uint32Array(width);
  if(seed)for(let j=0;j<width;j++)point[j]=draw();
  const flip=bit=>{for(let j=0;j<width;j++)point[j]^=vectors[j][bit]};
  // Random access at the requested point, then one Gray-code bit per step.
  for(let gray=start^(start>>>1);gray;gray&=gray-1)flip(31-Math.clz32(gray&-gray));
  for(let i=start;i<baseCount;i++){
    signal?.throwIfAborted();
    if(i!==start)flip(31-Math.clz32(i&-i));
    const row=Array.from(point,v=>v/span);
    if(!paired){yield row;continue}
    for(let k=Math.max(0,offset-i*group);k<group;k++){
      signal?.throwIfAborted();
      if(k===1){yield row.slice(dimensions);continue}
      const a=row.slice(0,dimensions);
      if(k>=2)a[k-2]=row[dimensions+k-2];
      yield a;
    }
  }
}
function* central({dimensions,count},offset,signal){
  const corners=2**dimensions;
  for(let i=offset;i<count;i++){
    signal?.throwIfAborted();
    if(i<corners){
      yield Array.from({length:dimensions},(_,j)=>Math.floor(i/2**(dimensions-1-j))%2);
    }else{
      const row=Array(dimensions).fill(.5),axis=i-corners;
      if(axis<2*dimensions)row[Math.floor(axis/2)]=axis%2;
      yield row;
    }
  }
}

export function* sampleRows(plan,{signal,offset=0,maxBytes=32*1024*1024}={}){
  signal?.throwIfAborted();
  const design=validate(plan);
  check(Number.isSafeInteger(offset)&&offset>=0&&offset<=design.count,'Invalid design offset.');
  if(offset===design.count)return;
  check((positive(maxBytes)||maxBytes===Infinity)&&design.bytes<=maxBytes,
    'Design workspace needs approximately '+design.bytes+' bytes. Increase the memory allowance or reduce the design.','MEMORY');
  if(design.mode==='latin')yield* latin(design,offset,signal);
  else if(design.mode==='centralComposite')yield* central(design,offset,signal);
  else yield* sobol(design,offset,signal);
}

function observation(item){
  if(item===null||Number.isFinite(item))return item;
  if(item?.status==='missing'||item?.status==='excluded')return null;
  check(item?.status==='valid'&&Number.isFinite(item.value),'Use finite objective values or explicit missing and excluded samples.');
  return item.value;
}

// Rows arrive in complete groups [A, B, AB_1, ..., AB_d]. Keep one group
// and O(d) accumulators. All effects use the same complete-case population.
export function sensitivity(plan,values,names,{signal}={}){
  signal?.throwIfAborted();
  const {mode,dimensions,count,baseCount}=validate(plan);
  check(mode==='sensitivity','Use a sensitivity design for pick-freeze estimation.');
  check(Array.isArray(names)&&names.length===dimensions&&new Set(names).size===dimensions&&
    names.every(id=>typeof id==='string'&&id.trim()),'Name each sensitivity variable exactly once.');
  check(typeof values?.[Symbol.iterator]==='function','Supply a sequence of objective samples in case order.');
  const width=dimensions+2,group=new Float64Array(width);
  const first=new Float64Array(dimensions),total=new Float64Array(dimensions);
  let rows=0,complete=true,valid=0,observed=0,scale=0,origin=0,mean=0,ss=0,contrast=false;
  for(const item of values){
    signal?.throwIfAborted();
    check(rows<count,'Too many sensitivity observations.');
    const value=observation(item);
    if(value===null)complete=false;
    group[rows++%width]=value;
    if(rows%width)continue;
    if(!complete){complete=true;continue}
    // Power-of-two rescaling keeps squared differences representable for
    // very large/small readings. Center before computing the pooled variance.
    const size=Math.max(...group.map(Math.abs));
    if(size>0&&(scale===0||size/scale>=2)){
      const next=2**Math.min(1023,Math.floor(Math.log2(size))),ratio=scale/next;
      mean*=ratio;ss*=ratio*ratio;
      for(let j=0;j<dimensions;j++){
        first[j]*=ratio*ratio;
        total[j]*=ratio*ratio;
      }
      scale=next;
    }
    if(!valid)origin=group[0];
    valid++;
    const factor=scale||1;
    for(let k=0;k<2;k++){
      const centered=group[k]/factor-origin/factor,delta=centered-mean;
      mean+=delta/++observed;
      ss+=delta*(centered-mean);
    }
    const a=group[0]/factor,b=group[1]/factor;
    for(let j=0;j<dimensions;j++){
      const ab=group[j+2]/factor;
      first[j]+=(b-ab)**2;
      total[j]+=(a-ab)**2;
      if(a!==ab||b!==ab)contrast=true;
    }
  }
  check(rows===count,'Incomplete sensitivity study. Provide exactly '+count+' objective observations.');
  const omitted=baseCount-valid,warnings=[];
  const v=observed>1?ss/(observed-1):null;
  const raw=v==null?null:v*scale*scale;
  const variance=Number.isFinite(raw)&&(!v||raw>0)?raw:null;
  if(omitted)warnings.push('Omitted '+omitted+' incomplete groups. Nonrandom losses may bias these estimates.');
  if(valid<2)warnings.push('At least two complete pick-freeze groups are needed.');
  else if(!v)warnings.push('Constant baseline output. Sensitivity indices are undefined.');
  else if(!contrast)warnings.push('No pick-freeze contrasts. Increase the base count or use a different seed.');
  else if(variance===null)warnings.push('Variance is outside the floating-point range. Indices use scaled observations.');
  const denominator=valid>=2&&v&&contrast?2*valid*v:null;
  const indices=names.map((id,j)=>{
    const s=denominator?1-first[j]/denominator:null,t=denominator?total[j]/denominator:null;
    return {id,first:Number.isFinite(s)?s:null,total:Number.isFinite(t)?t:null};
  });
  return {method:'jansen',baseCount,valid,omitted,variance,indices,...(warnings.length&&{warning:warnings.join(' ')})};
}
