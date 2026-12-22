// Application-side guardrails for a single writer and two dedicated buckets.
// R2 has account-wide billing. These checks do not cap other credentials.
const maximumBytes=2_000_000_000;
const maximumObjects=800;
export const maximumRequests=128;
export function inventory(xml){
  // Read one unfiltered ListObjectsV2 page. Never ignore a continuation, a
  // malformed or partial response, or objects left by interrupted jobs.
  const contents=xml.match(/<Contents>[\s\S]*?<\/Contents>/g)??[];
  const count=Number(xml.match(/<KeyCount>(\d+)<\/KeyCount>/)?.[1]);
  if(!/<ListBucketResult[ >]/.test(xml)||!/<\/ListBucketResult>\s*$/.test(xml)||
    !xml.includes('<IsTruncated>false</IsTruncated>')||count!==contents.length||
    count>maximumObjects||xml.includes('<NextContinuationToken>'))
    throw Error('Incomplete or oversized R2 inventory. Publishing paused.');
  let bytes=0;
  for(const item of contents){
    const size=Number(item.match(/<Size>(\d+)<\/Size>/)?.[1]);
    if(!Number.isSafeInteger(size))throw Error('Invalid R2 object size');
    bytes+=size;
  }
  return {count,bytes};
}

export async function guardedStores(env,buckets,transport=fetch){
  let requests=0,bytes=0;
  const stores=buckets(env,request=>{
    if(++requests>maximumRequests)throw Error('R2 request safety limit reached');
    return transport(request);
  });
  for(const store of Object.values(stores)){
    const data=inventory(await store.list());
    bytes+=data.bytes;
    let count=data.count;
    const put=store.put;
    store.put=async(key,body,options)=>{
      // Count even replacements against the byte budget. Reserve space for
      // checkpoints and final lease release before accepting any new blobs.
      const control=key==='publisher/state.json'||key==='feeds/revision.json';
      if((control&&body.length>1_000_000)||(!control&&++count>maximumObjects)||
         (bytes+=body.length)>maximumBytes-(control?0:128_000_000))
        throw Error('R2 storage safety limit reached. Review retained objects.');
      return put(key,body,options);
    };
  }
  if(bytes>maximumBytes-128_000_000)throw Error('R2 storage safety limit reached before refresh');
  return {...stores,usage:()=>({requests,conservativeBytes:bytes})};
}
