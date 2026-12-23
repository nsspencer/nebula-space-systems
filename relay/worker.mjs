import {DurableObject} from 'cloudflare:workers';
import {configuration} from './config.mjs';
import {Relay,route} from './core.mjs';

let rooms,config;
function configured(env){
  if(!rooms||env.NEBULA_RELAY!==config){
    rooms=configuration(env.NEBULA_RELAY);
    config=env.NEBULA_RELAY;
  }
  return rooms;
}

// Each independently authorized workspace has a dedicated hibernating
// object. Durable state holds expiry, binding, quota and client IDs only.
export class StudioRoom extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    const room=configured(env).get(ctx.id.name);
    if(!room){
      for(const ws of ctx.getWebSockets())ws.close(4403,'Room disabled');
      return;
    }
    const {storage}=ctx;
    const sql=storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS grant_state (id INTEGER PRIMARY KEY, state TEXT NOT NULL)');
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('keepalive','alive'));
    this.relay=new Relay(room,{
      load:()=>JSON.parse(sql.exec('SELECT state FROM grant_state WHERE id=1').toArray()[0]?.state??'null'),
      save:s=>sql.exec('INSERT OR REPLACE INTO grant_state VALUES(1, ?)',JSON.stringify(s)),
      alarm:time=>ctx.waitUntil(time==null?storage.deleteAlarm():storage.setAlarm(time))
    },ctx.getWebSockets().find(s=>s.readyState===1));
  }
  async fetch(request){
    const relay=this.relay;
    if(!relay||route(configured(this.env),request)!==relay.room)return new Response(null,{status:404});
    if(!request.headers.has('Upgrade'))return relay.fetch(request);
    if(!await relay.accept(request))return new Response(null,{status:403});
    const [client,server]=Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    relay.attach(server);
    return new Response(null,{status:101,webSocket:client,headers:{'Sec-WebSocket-Protocol':'nebula.v1'}});
  }
  webSocketMessage(ws,data){this.relay?.receive(ws,data)}
  webSocketClose(ws){this.relay?.lost(ws)}
  webSocketError(ws){this.relay?.lost(ws)}
  alarm(){this.relay?.tick()}
}

export default {
  fetch(request,env){
    if(!env.NEBULA_RELAY)return new Response(null,{status:503});
    const room=route(configured(env),request);
    if(!room)return new Response(null,{status:404});
    // The upgrade handshake and event streams need the HTTP interface.
    return env.STUDIO_ROOMS.getByName(room.id).fetch(request);
  }
};
