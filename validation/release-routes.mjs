// A module can pass direct Node imports yet still be absent from the static
// allowlist. Check actual HTTP responses, including lazy modules and workers.
import {start} from '../server.mjs';
import {readdir,readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const app=await start({port:0,host:'127.0.0.1',offline:true});
try{
  const files=(await readdir('public')).filter(f=>f.endsWith('.mjs'));
  assert.ok(files.length);
  const broken=[];
  for(const name of files){
    const response=await fetch(app.url+'/'+name);
    const bytes=Buffer.from(await response.arrayBuffer());
    if(!response.ok||!response.headers.get('content-type')?.includes('javascript')||
        !bytes.equals(await readFile('public/'+name))){
      broken.push({name,status:response.status,type:response.headers.get('content-type')});
    }
  }
  assert.deepEqual(broken,[],'Static module response mismatch. Check the server asset list: '+JSON.stringify(broken));
  console.log(files.length+' browser modules served with correct bytes and MIME type.');
}finally{await app.close();}
