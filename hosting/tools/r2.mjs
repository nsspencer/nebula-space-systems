import {AwsClient} from 'aws4fetch';

// Only the isolated publishing job imports this module. Never send credentials
// to the public custom domain or follow a redirect from a storage endpoint.
export function buckets(env,transport=fetch){
  const {R2_ACCOUNT_ID:account,R2_ACCESS_KEY_ID:accessKeyId,R2_SECRET_ACCESS_KEY:secretAccessKey,
    R2_PUBLIC_BUCKET:pub,R2_PRIVATE_BUCKET:priv}=env;
  if(!/^[a-f0-9]{32}$/.test(account)||!accessKeyId||!secretAccessKey||
     ![pub,priv].every(n=>n && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(n))||pub===priv)
    throw Error('Configure two distinct private buckets and scoped R2 credentials');
  const client=new AwsClient({accessKeyId,secretAccessKey,service:'s3',region:'auto',retries:0});
  function bucket(name){
    async function call(key,method,body,headers={}){
      if(!/^[a-z0-9][a-z0-9./-]*$/.test(key)||key.includes('..'))throw Error('Invalid R2 key');
      const url='https://'+account+'.r2.cloudflarestorage.com/'+name+'/'+key;
      const request=await client.sign(url,{method,body,headers,redirect:'error',signal:AbortSignal.timeout(60000)});
      const response=await transport(request);
      if(method==='GET'&&response.status===404){await response.body?.cancel();return null;}
      if(!response.ok){
        await response.body?.cancel();
        throw Error('R2 '+method+' '+key+' returned HTTP '+response.status);
      }
      const etag=response.headers.get('etag');
      if(!etag&&method!=='DELETE')throw Error('R2 missing ETag on '+key);
      return {etag,body:Buffer.from(await response.arrayBuffer())};
    }
    return {
      async list(){
        const url='https://'+account+'.r2.cloudflarestorage.com/'+name+'?list-type=2&max-keys=1000';
        const request=await client.sign(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(30000)});
        const response=await transport(request);
        if(response.status!==200)throw Error('R2 inventory unavailable: HTTP '+response.status);
        return response.text();
      },
      get:key=>call(key,'GET'),
      async put(key,bytes,{match,immutable=false}={}){
        const condition=match===null?{'if-none-match':'*'}:match?{'if-match':match}:{};
        const result=await call(key,'PUT',bytes,{
          'content-type':key.endsWith('.json')?'application/json':'application/gzip',
          'cache-control':name===priv?'private, no-store':immutable?'public, max-age=31536000, immutable':'no-store',
          ...condition});
        return result.etag;
      },
      remove:key=>call(key,'DELETE'),
    };
  }
  return {publicStore:bucket(pub),privateStore:bucket(priv)};
}
