import {authorize,challenge,digest,keyPattern,metadata,metadataPath,secret} from './config.mjs';
import {dispatch,fingerprint,limit,response,size,version} from './mcp.mjs';

const protocol='nebula.v1',ticketMs=12000,graceMs=30000;
const tabUrl=room=>room.path+'/tab';
const tabHeaders=['authorization','nebula-resume','nebula-grants','nebula-catalog'];
const cors=room=>({'Access-Control-Allow-Origin':room.studio,'Access-Control-Allow-Methods':'POST, DELETE',
  'Access-Control-Allow-Headers':tabHeaders.join(', '),Vary:'Origin'});

export function route(rooms,request){
  const url=new URL(request.url),path=url.pathname;
  if(url.search||url.hash||url.username||url.password)return;
  const room=rooms.get(path.match(/^(?:\/\.well-known\/oauth-protected-resource)?\/mcp\/([A-Za-z0-9_-]+)(?:\/tab)?$/)?.[1]);
  if(!room||url.origin!==room.origin||![room.path,tabUrl(room),metadataPath(room)].includes(path))return;
  return room;
}

// Single-use room. The durable state deliberately excludes all mission
// content, bearer values, live calls, request keys and browser responses.
export class Relay {
  pending=new Map();
  bytes=0;
  parsing=0;
  constructor(room,store,socket=null){
    this.room=room;
    this.store=store;
    this.state=store.load()??{clients:[],grants:[],quota:0,reset:0};
    this.socket=socket;
    // Changing either identity must never hand an active tab to a new agent.
    if(this.state.resume&&this.state.binding!==room.binding)this.revoke();
    else if(this.state.resume&&!socket&&!this.state.reconnect){
      this.state.reconnect=Date.now()+graceMs;
      this.save();
      this.schedule();
    }
  }
  get clients(){return this.state.clients}
  get grants(){return this.state.grants}
  save(){this.store.save(this.state)}
  deadline(){
    return Math.min(this.state.until??Infinity,this.state.reconnect??Infinity,this.room.expires);
  }
  schedule(){this.store.alarm(this.deadline())}
  expired(){return this.state.revoked||Date.now()>=this.deadline()}
  online(){return !this.expired()&&this.socket?.readyState===1}
  tick(){
    if(this.expired())this.revoke();
    else this.schedule();
  }
  consume(){
    const state=this.state;
    if(Date.now()>=state.reset){
      state.reset=Date.now()+60000;
      state.quota=0;
    }
    if(state.quota>=this.room.requestsPerMinute)return false;
    state.quota++;
    this.save();
    return true;
  }
  addClient(entry){
    this.state.clients=this.clients.filter(c=>Date.now()<c.until);
    if(this.clients.length>=8)return false;
    this.clients.push({...entry,until:this.deadline()});
    this.save();
    return true;
  }
  removeClient(id){
    if(!this.clients.some(c=>c.id===id))return false;
    this.state.clients=this.clients.filter(c=>c.id!==id);
    this.save();
    for(const call of this.pending.values())if(call.client===id)call.stop();
    return true;
  }
  cancel(client,id){
    for(const call of this.pending.values())if(call.client===client&&call.id===id)call.stop();
  }
  send(value){
    if(!this.online()||this.socket.bufferedAmount>limit)return false;
    try{this.socket.send(JSON.stringify(value));return true}catch{return false}
  }
  receive(socket,data){
    if(this.socket!==socket)return;
    if(this.expired())return this.revoke();
    if(data==='keepalive')return socket.send('alive');
    if(data==='revoke')return this.revoke();
    if(typeof data==='string'&&data.length<=limit&&size(data)<=limit){
      try{
        const value=JSON.parse(data);
        if(value?.type==='progress'||value?.type==='reply'){
          this.pending.get(value.ticket)?.receive(value);
          return;
        }
      }catch{/* Authenticated but invalid frame. Fail closed. */}
    }
    this.revoke();
  }
  stop(){
    const socket=this.socket;
    this.socket=null;
    for(const call of this.pending.values())call.stop();
    return socket;
  }
  lost(socket){
    if(socket!==this.socket)return;
    this.stop();
    this.state.reconnect=Date.now()+graceMs;
    this.save();
    this.schedule();
  }
  revoke(){
    const socket=this.stop();
    this.state={revoked:true,clients:[],grants:[]};
    this.save();
    this.store.alarm(null);
    socket?.close(4403,'Studio authorization ended');
  }
  async fetch(request){
    const r=this.room,path=new URL(request.url).pathname,origin=request.headers.get('origin');
    const tab=path===tabUrl(r);
    if((tab||origin!==null)&&origin!==r.studio)return response(403);
    if(r.oauth&&path===metadataPath(r))return request.method==='GET'?response(200,metadata(r)):response(405);
    if(path!==r.path&&!tab)return response(404);
    const extra=tab?cors(r):{};
    if(tab&&request.method==='OPTIONS')return response(204,null,extra);
    const authUntil=await authorize(r,request,tab);
    if(!authUntil)return response(401,null,{...extra,...!tab&&{'WWW-Authenticate':challenge(r)}});
    if(this.expired())return response(410,null,extra);
    if(tab){
      const proof=request.headers.get('nebula-resume');
      if(!proof||!keyPattern.test(proof))return response(400,null,extra);
      const ticket=secret();
      const [resume,ticketHash]=await Promise.all([digest(proof),digest(ticket)]);
      if(this.expired())return response(410,null,extra);
      const s=this.state;
      if(s.resume&&s.resume!==resume)return response(409,null,extra);
      if(request.method==='DELETE'){
        if(!s.resume)return response(404,null,extra);
        this.revoke();
        return response(204,null,extra);
      }
      if(request.method!=='POST'||Number(request.headers.get('content-length'))>0)return response(400,null,extra);
      if(request.headers.get('nebula-catalog')!==fingerprint)return response(412,null,extra);
      const grants=[...new Set((request.headers.get('nebula-grants')??'').split(','))].sort();
      if(!grants.includes('read')||grants.some(g=>!r.maxGrants.includes(g))||
        s.resume&&s.grants.join(',')!==grants.join(','))return response(403,null,extra);
      if(Date.now()<(s.issued??0)+1000)return response(429,null,extra);
      s.resume=resume;
      s.binding=r.binding;
      s.grants=grants;
      s.until??=Math.min(Date.now()+r.maxMinutes*60000,r.expires);
      s.issued=Date.now();
      s.ticket=ticketHash;
      if(!this.socket)s.reconnect??=Date.now()+graceMs;
      this.save();
      this.schedule();
      return response(200,{ticket,expiresAt:s.until},extra);
    }
    if(!this.online())return response(503,null,{'Retry-After':'5'});
    if(this.parsing>=4||!this.consume())return response(429,null,{'Retry-After':'60'});
    this.parsing++;
    try{return await dispatch(this,request,authUntil)}finally{this.parsing--}
  }
  // The ticket travels in an upgrade subprotocol, never in the URL. It
  // expires in seconds and is consumed atomically before accepting a socket.
  async accept(request){
    const h=request.headers,protocols=h.get('sec-websocket-protocol')?.split(',').map(t=>t.trim());
    const offered=protocols?.[1]?.match(/^ticket\.([A-Za-z0-9_-]{43})$/)?.[1];
    if(new URL(request.url).pathname!==tabUrl(this.room)||request.method!=='GET'||
      h.get('origin')!==this.room.studio||h.get('upgrade')?.toLowerCase()!=='websocket'||this.expired()||
      !offered||protocols.length!==2||protocols[0]!==protocol)return false;
    const hash=await digest(offered);
    const s=this.state;
    if(this.expired()||s.ticket!==hash||Date.now()>=s.issued+ticketMs)return false;
    delete s.ticket;
    this.save();
    return true;
  }
  attach(socket){
    if(this.expired()){socket.close(4403,'Studio authorization ended');return}
    const old=this.stop();
    old?.close(4409,'Replaced by the same Studio tab');
    this.socket=socket;
    delete this.state.reconnect;
    this.save();
    this.schedule();
    if(!this.send({type:'connected',expiresAt:this.deadline(),bridgeVersion:version}))this.lost(socket);
  }
}
