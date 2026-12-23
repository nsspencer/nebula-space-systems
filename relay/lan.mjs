// Optional administrator-run service. Browsers and agent machines never
// need Node, local scripts, custom browser extensions or an Internet route.
import {createServer as http} from 'node:http';
import {createServer as https} from 'node:https';
import {readFileSync} from 'node:fs';
import {Readable} from 'node:stream';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {WebSocketServer} from 'ws';
import {Relay,route} from './core.mjs';
import {configuration} from './config.mjs';
import {limit} from './mcp.mjs';

export function lan({raw,dbFile='relay/grants.sqlite',tls}){
  const rooms=configuration(raw);
  const first=rooms.values().next().value;
  const db=new DatabaseSync(dbFile);
  db.exec('CREATE TABLE IF NOT EXISTS grants (id TEXT PRIMARY KEY, state TEXT NOT NULL)');
  const get=db.prepare('SELECT state FROM grants WHERE id=?');
  const save=db.prepare('INSERT OR REPLACE INTO grants VALUES (?,?)');
  const timers=new Map(),relays=new Map();
  const sockets=new WebSocketServer({noServer:true,maxPayload:limit,perMessageDeflate:false,
    handleProtocols:()=> 'nebula.v1'});
  for(const [id,room] of rooms){
    const relay=new Relay(room,{
      load:()=>JSON.parse(get.get(id)?.state??'null'),
      save:value=>save.run(id,JSON.stringify(value)),
      alarm:time=>{
        clearTimeout(timers.get(id));
        if(time!=null)timers.set(id,setTimeout(()=>relay.tick(),Math.min(2147483647,Math.max(1,time-Date.now()))));
      }
    });
    relays.set(id,relay);
    if(relay.state.until&&!relay.state.revoked)relay.tick();
  }
  const server=tls?https(tls):http();
  const {host}=new URL(first.origin);
  function incoming(req,signal){
    if(req.headers.host!==host||!req.url.startsWith('/'))return [];
    const body=req.headers['transfer-encoding']||Number(req.headers['content-length'])>0?Readable.toWeb(req):undefined;
    const request=new Request(first.origin+req.url,{headers:req.headers,method:req.method,body,duplex:'half',signal});
    return [request,relays.get(route(rooms,request)?.id)];
  }
  server.on('upgrade',async(req,socket,head)=>{
    socket.on('error',()=>socket.destroy());
    try{
      const [request,relay]=incoming(req);
      if(await relay?.accept(request)){
        sockets.handleUpgrade(req,socket,head,ws=>{
          ws.on('message',(data,binary)=>relay.receive(ws,binary?null:data.toString()));
          ws.on('close',()=>relay.lost(ws));
          ws.on('error',()=>relay.lost(ws));
          relay.attach(ws);
        });
        return;
      }
    }catch{/* Reject invalid handshakes without echoing headers. */}
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  });
  server.on('request',async(req,res)=>{
    const abort=new AbortController();
    res.on('close',()=>abort.abort());
    try{
      const [request,relay]=incoming(req,abort.signal);
      if(!relay){res.writeHead(404).end();return}
      const reply=await relay.fetch(request);
      if(res.destroyed){await reply.body?.cancel();return}
      res.writeHead(reply.status,Object.fromEntries(reply.headers));
      if(!reply.body){res.end();return}
      res.flushHeaders();
      const stream=Readable.fromWeb(reply.body);
      res.once('close',()=>stream.destroy());
      stream.on('error',()=>res.destroy());
      stream.pipe(res);
    }catch{
      if(!res.headersSent)res.writeHead(400);
      res.end();
    }
  });
  server.requestTimeout=20000;
  server.headersTimeout=10000;
  server.maxConnections=128;
  return {
    server,origin:first.origin,
    async close(){
      for(const relay of relays.values())if(relay.socket){
        const ws=relay.socket;
        relay.lost(ws);
        ws.terminate();
      }
      for(const t of timers.values())clearTimeout(t);
      sockets.close();
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
      db.close();
    }
  };
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const env=process.env;
  const tls=env.NEBULA_CERT||env.NEBULA_KEY?{cert:readFileSync(env.NEBULA_CERT),key:readFileSync(env.NEBULA_KEY)}:undefined;
  const app=lan({raw:env.NEBULA_RELAY??readFileSync('relay/rooms.local.json','utf8'),tls});
  const url=new URL(app.origin),host=env.NEBULA_BIND??'127.0.0.1';
  if(host!=='127.0.0.1'&&(!tls||url.protocol!=='https:'))throw Error('Non-loopback binding requires HTTPS.');
  if(tls&&url.protocol!=='https:')throw Error('Use an HTTPS origin with TLS.');
  const port=Number(env.NEBULA_PORT||url.port||(tls?443:url.protocol==='https:'?8787:80));
  app.server.listen(port,host,()=>console.log('Studio relay listening on '+host+':'+port));
}
