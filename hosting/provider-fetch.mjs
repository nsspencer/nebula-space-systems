// A response might have counted against a provider's download quota even
// if the runner never read it. Only retry failures known to precede HTTP.
import {setTimeout as wait} from 'node:timers/promises';

const connect=new Set(['EAI_AGAIN','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT']);
const transport=new Set([...connect,'ECONNRESET','ETIMEDOUT','EPIPE','UND_ERR_SOCKET','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT']);
const other=new Set(['ENOTFOUND','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID']);

function classify(error){
  const cause=error.cause??error;
  const errors=Array.isArray(cause.errors)&&cause.errors.length?cause.errors:[cause];
  const codes=errors.map(e=>e?.code);
  const timeout=error.name==='TimeoutError';
  const beforeRequest=!timeout&&errors.every(e=>connect.has(e?.code)||e?.syscall==='connect'&&transport.has(e.code));
  const temporary=timeout||codes.every(c=>transport.has(c))||
    (!error.cause&&error instanceof TypeError&&error.message==='fetch failed');
  const label=timeout?'request timeout':[...new Set(codes.map(c=>transport.has(c)||other.has(c)?c:'unknown transport error'))].join(', ');
  return {beforeRequest,temporary,label};
}

export async function celestrakGet(load,url,options,label,notices,sleep=wait){
  for(let attempt=1;;attempt++){
    try{
      return await load(url,options);
    }catch(error){
      const failure=classify(error);
      if(attempt===1&&failure.beforeRequest&&!options.signal.aborted){
        notices.push(label+' · '+failure.label+' before HTTP, retrying the connection once');
        await sleep(1000,undefined,{signal:options.signal});
        continue;
      }
      // No response text, IP addresses, query parameters or raw exceptions
      // in the private ledger or Actions annotations.
      throw Object.assign(Error(label+' · '+failure.label+(attempt>1?' after one connection retry':'')),
        {temporaryNetwork:failure.temporary,unreachable:attempt===2&&failure.beforeRequest});
    }
  }
}
