// Deliberately generic static server. No API, feed processing or app imports.
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {extname,join} from 'node:path';
import {once} from 'node:events';
import {pipeline} from 'node:stream/promises';

export async function preview(port=0,root='.orbital-static',offline=null) {
  const types={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html',
    '.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.jpg':'image/jpeg',
    '.png':'image/png','.glb':'model/gltf-binary','.gz':'application/gzip','.svg':'image/svg+xml'};
  const server=createServer(async(req,res)=>{
    const path=req.url.split('?')[0];
    if(!/^\/[a-zA-Z0-9_.\/-]*$/.test(path)||path.includes('..')||!['HEAD','GET'].includes(req.method)){
      res.writeHead(400);res.end();return;
    }
    let file=join(root,path==='/'?'index.html':path);
    const documentPath=path==='/inspect'||path==='/science-python-frame';
    if(documentPath && await stat(file+'.html').catch(()=>null))file+='.html';
    try{
      const info=await stat(file);
      if(!info.isFile())throw Error();
      res.writeHead(200,{'Content-Length':info.size,'Content-Type':documentPath?'text/html':types[extname(file)]||'application/octet-stream',
        'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff',
        ...(offline&&{'Content-Security-Policy':/\.m?js$/.test(file)?offline.worker:offline.document,
          'X-DNS-Prefetch-Control':'off','Referrer-Policy':'no-referrer','Permissions-Policy':'geolocation=(), camera=(), microphone=()'}),
        ...(/^\/(extension|inspection)-worker\.mjs$/.test(path)&&{'Content-Security-Policy':"default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'"})});
      await pipeline(createReadStream(file),res);
    } catch {if(!res.headersSent)res.writeHead(404);res.end();}
  });
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  return {url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(done=>server.close(done))};
}
if(import.meta.main)console.log((await preview(Number(process.env.PORT||4180))).url);
