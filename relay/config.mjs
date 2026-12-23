import {createLocalJWKSet, jwtVerify} from 'jose';

export const keyPattern=/^[A-Za-z0-9_-]{43}$/;
const encoded=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
export const secret=()=>encoded(crypto.getRandomValues(new Uint8Array(32)));
export const digest=async value=>encoded(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));

export function secureOrigin(origin){
  const url=new URL(origin);
  return url.origin===origin&&(url.protocol==='https:'||
    (url.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(url.hostname)));
}

export function configuration(raw){
  const {origin,rooms}=typeof raw==='string'?JSON.parse(raw):raw;
  if(!secureOrigin(origin)||!rooms||!Object.keys(rooms).length)throw Error('Missing relay origin or rooms.');
  const entries=new Map(),seen=new Set();
  for(const [id,room] of Object.entries(rooms)){
    const {studio,tabHash,agentHash,oauth,expiresAt,maxMinutes=60,requestsPerMinute=120,timeoutSeconds=120,
      maxGrants=['read','write','run','export']}=room;
    const expires=Date.parse(expiresAt);
    if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id)||!secureOrigin(studio)||!Number.isFinite(expires)||
      ![maxMinutes,requestsPerMinute,timeoutSeconds].every(n=>Number.isSafeInteger(n)&&n>0&&n<1e6)||
      !tabHash||!agentHash&&!oauth||!Array.isArray(maxGrants)||!maxGrants.includes('read')||
      maxGrants.some(g=>!['read','write','run','export'].includes(g)))throw Error('Invalid relay room.');
    for(const hash of [tabHash,agentHash].filter(Boolean)){
      if(!keyPattern.test(hash)||seen.has(hash))throw Error('Every role needs its own SHA-256 digest.');
      seen.add(hash);
    }
    let keys;
    if(oauth){
      const issuer=new URL(oauth.issuer);
      if(issuer.protocol!=='https:'||issuer.username||issuer.password||issuer.search||issuer.hash||
        !oauth.subject||!oauth.clientId||!oauth.jwks?.keys?.length||
        oauth.jwks.keys.some(k=>!['RSA','EC'].includes(k.kty)||'d' in k||'k' in k))
        throw Error('Configure the trusted OAuth issuer, subject, clientId and public JWKS.');
      keys=createLocalJWKSet(oauth.jwks);
    }
    const binding=JSON.stringify([origin,studio,tabHash,agentHash,oauth,maxGrants]);
    entries.set(id,{id,origin,path:'/mcp/'+id,studio,tabHash,agentHash,oauth,keys,expires,maxMinutes,
      requestsPerMinute,timeoutSeconds,maxGrants,binding});
  }
  return entries;
}

export const metadataPath=room=>'/.well-known/oauth-protected-resource'+room.path;
export function metadata(room){
  return {resource:room.origin+room.path,authorization_servers:[room.oauth.issuer],
    scopes_supported:['nebula.mcp'],bearer_methods_supported:['header']};
}
export function challenge(room){
  return room.oauth?'Bearer resource_metadata="'+room.origin+metadataPath(room)+'", scope="nebula.mcp"':'Bearer realm="nebula"';
}

// JWT verification is entirely local. Never follow untrusted token URLs or
// pass an authorization header to the tab, logs, or another upstream service.
export async function authorize(room,request,tab){
  const value=request.headers.get('authorization')??'';
  if(value.length>8192||!/^Bearer [A-Za-z0-9._-]+$/i.test(value))return null;
  const token=value.slice(7);
  if(keyPattern.test(token)){
    if(await digest(token)===(tab?room.tabHash:room.agentHash))return room.expires;
    return null;
  }
  if(!room.oauth||tab)return null;
  try{
    const {payload}=await jwtVerify(token,room.keys,{
      algorithms:['ES256','RS256'],typ:'at+jwt',issuer:room.oauth.issuer,
      audience:room.origin+room.path,subject:room.oauth.subject,requiredClaims:['exp','iat','client_id','scope']
    });
    if(payload.client_id===room.oauth.clientId&&payload.scope.split(' ').includes('nebula.mcp'))
      return Math.min(room.expires,payload.exp*1000);
  }catch{/* Never disclose token parsing or identity details. */}
  return null;
}
