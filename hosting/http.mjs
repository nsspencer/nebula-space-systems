import {promises as fs,createReadStream} from 'node:fs';
import {join} from 'node:path';
import {isIP} from 'node:net';
import {pipeline} from 'node:stream/promises';
import {performance} from 'node:perf_hooks';

export async function sendFile(res,path,headers) {
  const stat = await fs.stat(path);
  if (res.destroyed) return;
  res.writeHead(200, {...headers,'Content-Length':stat.size});
  await pipeline(createReadStream(path),res).catch(error=>{
    if(error.code!=='ERR_STREAM_PREMATURE_CLOSE') throw error;
  });
}

export function accepts(req,name) {
  return (req.headers['accept-encoding'] || '').split(',').some(part=>{
    const [format,quality] = part.trim().split(/;\s*q=/);
    return format === name && (quality === undefined || Number(quality)>0);
  });
}

export async function productionAssets(root,cacheScope) {
  async function read(dir) {
    const manifest = JSON.parse(await fs.readFile(join(dir,'manifest.json'),'utf8'));
    if(!/^[a-f0-9]{24}$/.test(manifest.id) || !manifest.files['/app.mjs']) throw Error('Invalid release');
    return {...manifest,dir};
  }
  const current = await read(join(root,'.orbital-release'));
  const previous = process.env.ORBIT_PREVIOUS_RELEASE
    ? await read(process.env.ORBIT_PREVIOUS_RELEASE).catch(()=>null) : null;
  return {id:current.id,async serve(req,res,path) {
    const match = /^\/static\/([a-f0-9]{24})(\/.*)$/.exec(path);
    const release = !match || match[1]===current.id ? current : previous;
    if(!release || (match && release.id!==match[1])) return false;
    const name = match?.[2] ?? path;
    if(!Object.hasOwn(release.files,name)) return false;
    const {type,encoded} = release.files[name];
    const encoding = encoded && ['br','gzip'].find(format=>accepts(req,format));
    const tag = 'W/"'+release.id+'"';
    const headers = {'Content-Type':type,'ETag':tag,'Vary':'Accept-Encoding',
      'Cache-Control':match ? cacheScope+', max-age=31536000, immutable' : 'no-cache'};
    if(name==='/extension-worker.mjs'||name==='/inspection-worker.mjs')
      headers['Content-Security-Policy']="default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'";
    if(req.headers['if-none-match']===tag) {res.writeHead(304,headers);res.end();return true;}
    if(encoding) headers['Content-Encoding']=encoding;
    const file = name==='/'?'index.html':name.slice(1);
    await sendFile(res,join(release.dir,release.id,file)+(encoding==='br'?'.br':encoding?'.gz':''),headers);
    return true;
  }};
}

// This server only binds loopback. Caddy overwrites the peer header.
export function trafficGuard({burst=120,perSecond=5,connections=16}={}) {
  const peers = new Map();
  const stats = {requests:0,limited:0,errors:0,inFlight:0,events:0,slow:0};
  let sweep=0;
  function allow(req,res,path) {
    const now = performance.now();
    stats.requests++;
    stats.inFlight++;
    res.once('close',()=>{
      stats.inFlight--;
      if(res.statusCode>=500) stats.errors++;
      if(performance.now()-now>2000 && path!=='/api/updates') stats.slow++;
    });
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','SAMEORIGIN');
    if(!path.startsWith('/api/') && !path.startsWith('/catalog/')) return true;
    if(now>=sweep) {
      sweep=now+30000;
      for(const [ip,item] of peers) if(!item.events && now-item.at>60000) peers.delete(ip);
    }
    const raw=req.headers['x-orbit-peer'];
    const ip=isIP(raw||'')?raw:req.socket.remoteAddress;
    const peer=peers.get(ip) || {at:now,tokens:burst,events:0};
    peer.tokens=Math.min(burst,peer.tokens+(now-peer.at)*perSecond/1000);
    peer.at=now;
    const events=path==='/api/updates';
    if((peers.size>=10000&&!peers.has(ip)) || peer.tokens<1 ||
        (events && (peer.events>=connections || stats.events>=2048))) {
      stats.limited++;
      res.writeHead(429,{'Retry-After':'10','Cache-Control':'no-store'});res.end();
      return false;
    }
    peer.tokens--;
    peers.set(ip,peer);
    if(events) {
      peer.events++;stats.events++;
      res.once('close',()=>{peer.events--;stats.events--;});
    }
    return true;
  }
  return {allow,stats};
}
