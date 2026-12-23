// Runs only in the private refresh job. Visitors never query this database.
// Pointers and the polling lease fit in single rows. Gzip snapshots are
// content-addressed and verified before a pointer may reference them.
import {randomUUID,createHash} from 'node:crypto';

export const schema=[
  'CREATE TABLE IF NOT EXISTS of_control (path TEXT PRIMARY KEY, tag TEXT NOT NULL, body TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS of_chunks (path TEXT NOT NULL, part INTEGER NOT NULL, parts INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(path,part))',
];
const block=384*1024; // 512 KiB base64, well under D1's 2 MB row limit
const maxEncoded=240_000_000;
const controls=new Set(['publisher/state.json','feeds/revision.json']);
const blob=/^(?:publisher\/inputs|feeds\/blobs)\/([a-f0-9]{64})\.gz$/;
const digest=b=>createHash('sha256').update(b).digest('hex');

export function remoteQuery(env,transport=fetch){
  const {CLOUDFLARE_ACCOUNT_ID:account,ORBIT_D1_ID:id,ORBIT_D1_TOKEN:token}=env;
  if(!/^[a-f0-9]{32}$/.test(account??'')||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id??'')||!token)
    throw Error('Missing private D1 configuration');
  const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+id+'/query';
  return async(sql,params=[])=>{
    const r=await transport(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({sql,params})});
    if(!r.ok)throw Error('D1 HTTP '+r.status);
    const data=await r.json();
    const row=data.result?.[0];
    if(!data.success||data.result?.length!==1||!row?.success||!Array.isArray(row.results))
      throw Error('D1 query failed or returned an incomplete result');
    return row.results;
  };
}

export async function d1Stores(query){
  let calls=0,reserved=0;
  async function sql(statement,params){
    if(++calls>450)throw Error('D1 request guard reached');
    return query(statement,params);
  }
  for(const statement of schema)await sql(statement);
  // A complete key is either a small compare-and-swap control record or a
  // set of immutable chunks. A partial upload can be safely restaged.
  function store(prefix){
    function check(path){
      if(!path.startsWith(prefix)||!(controls.has(path)||blob.test(path)))throw Error('Unexpected D1 key');
    }
    return {
      async get(path){
        check(path);
        if(controls.has(path)){
          const [row]=await sql('SELECT tag,body FROM of_control WHERE path=?',[path]);
          return row?{etag:row.tag,body:Buffer.from(row.body,'base64')}:null;
        }
        const rows=await sql('SELECT part,parts,body FROM of_chunks WHERE path=? ORDER BY part',[path]);
        if(!rows.length||rows.some((r,i)=>r.part!==i||r.parts!==rows.length))return null;
        const body=Buffer.concat(rows.map(r=>Buffer.from(r.body,'base64')));
        return {body,etag:digest(body)};
      },
      async put(path,body,{match}={}){
        check(path);
        if(!Buffer.isBuffer(body)||!body.length||body.length>32*1024*1024)throw Error('Invalid D1 payload size');
        if(controls.has(path)){
          if(body.length>512000)throw Error('D1 control record too large');
          const tag=randomUUID(),value=body.toString('base64');
          const rows=match===null?
            await sql('INSERT INTO of_control(path,tag,body) VALUES (?,?,?) ON CONFLICT(path) DO NOTHING RETURNING tag',[path,tag,value]):
            await sql('UPDATE of_control SET tag=?,body=? WHERE path=? AND tag=? RETURNING tag',[tag,value,path,match]);
          if(rows[0]?.tag!==tag)throw Error('Publisher already running or D1 checkpoint changed');
          return tag;
        }
        const hash=digest(body);
        if(blob.exec(path)[1]!==hash)throw Error('D1 snapshot hash mismatch');
        if((reserved+=4*Math.ceil(body.length/3))>maxEncoded)throw Error('D1 storage safety limit reached');
        const parts=Math.ceil(body.length/block);
        for(let i=0;i<parts;i++){
          const chunk=body.subarray(i*block,(i+1)*block).toString('base64');
          await sql('INSERT OR REPLACE INTO of_chunks(path,part,parts,body) VALUES(?,?,?,?)',
            [path,String(i),String(parts),chunk]);
        }
        return hash;
      },
    };
  }
  return {
    publicStore:store('feeds/'),privateStore:store('publisher/'),
    // Only the lease owner calls this, before staging any new files. Keep
    // the current inputs and current + previous validated public snapshots.
    async prune(keep,tag,initialized){
      if(!keep.length&&!initialized){
        const [{n}]=await sql('SELECT count(*) AS n FROM of_chunks');
        if(n)throw Error('Missing D1 state. Restore the publisher before refreshing.');
      }else{
        if(keep.length>64||keep.some(path=>!blob.test(path)))throw Error('Invalid D1 retention set');
        const keepFilter=keep.length?'path NOT IN ('+keep.map(()=>'?').join(',')+') AND ':'';
        await sql('DELETE FROM of_chunks WHERE '+keepFilter+
          'EXISTS (SELECT 1 FROM of_control WHERE path=? AND tag=?)',[...keep,'publisher/state.json',tag]);
      }
      const [row]=await sql('SELECT coalesce(sum(length(body)),0) AS bytes FROM of_chunks');
      reserved=row.bytes;
      if(!Number.isSafeInteger(reserved)||reserved>maxEncoded)throw Error('Review D1 storage before refreshing');
    },
    usage:()=>({calls,reservedEncodedBytes:reserved}),
  };
}
