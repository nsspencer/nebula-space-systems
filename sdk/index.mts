// TypeScript SDK for Node 22.18+. Browser-side MCP tools remain authoritative.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import type {Inputs,Outputs} from './tools.d.ts';
export type {Inputs,Outputs};
type Fields=Record<string,unknown>;
export type Grant='read'|'write'|'run'|'export';
export type Options={headless?:boolean; grants?:Grant[]; origin?:string; bridge?:string; signal?:AbortSignal};
export type RequestOptions={signal?:AbortSignal; requestKey?:string; onProgress?:(event:Fields)=>void};
export type Job={id:string; state:string; progress:number; current:boolean; total?:number; error?:Fields; revision:string};
export type Page={offset:number; next:number|null; total:number; rows:unknown[]; quality?:Fields[]; summary:Fields; job:Job};
export type Status={grants:Grant[]; scenario:Fields; jobs:Job[]; version:number};
export type Download={transfer:string; direction:'download'; bytes:number; sha256:string};
export type Pairing={origin:string; port:number; paired:boolean; code?:string};
export type Reply<T=unknown>={revision:string; data:T; ok:true; version:number};
export type CustomInput=Inputs['of_custom'];
type CustomOutput=Extract<Outputs['of_custom'],{mode:string}>;
type CustomRead<K extends keyof CustomOutput>=Reply<CustomOutput & Required<Pick<CustomOutput,K>>>;
export type CustomPatch={op:'set';path:string;value:unknown}|{op:'remove';path:string;value?:never};
type RequiredFields<K extends keyof CustomInput>=Required<Pick<CustomInput,K>>;
export type CustomBatchEdit=
  | ({mode:'define'}&RequiredFields<'definition'>)
  | ({mode:'capture'}&RequiredFields<'id'|'dataset'>&Pick<CustomInput,'columns'|'name'|'kind'|'shape'|'axes'>)
  | {mode:'patch';id:string;changes:CustomPatch[]}
  | ({mode:'style'}&RequiredFields<'id'|'settings'>)
  | {mode:'remove'|'detach';id:string}
  | ({mode:'link'}&RequiredFields<'id'|'runId'|'column'|'output'>&Pick<CustomInput,'name'|'row'|'time'|'interpolation'|'gapSeconds'>);
export type CustomEdit=Omit<CustomInput,'commit'|'mode'|'edits'>&{
  mode:CustomBatchEdit['mode']|'batch'|'retain'|'reclaim'|'purge';edits?:CustomBatchEdit[]};
export type CustomJob=Omit<CustomInput,'commit'|'mode'>&{mode:'run'|'open'|'refresh'|'resume'};
export type CustomEstimateOptions=Pick<CustomInput,'parameters'|'study'|'useDefaultStudy'|'limits'|'revision'>;
export type CustomPlanOptions=CustomEstimateOptions&{edits?:CustomBatchEdit[]};
export type CustomReference=string|{id:string};
type CustomSelection=Pick<CustomInput,'output'|'columns'|'limits'|'revision'>;
type CustomRestartOptions=Pick<CustomInput,'limits'|'revision'>;
type Task={resolve:(value:any)=>void;reject:(e:unknown)=>void;progress?:RequestOptions['onProgress']};

function reference(ref:CustomReference,other=false){
  if(typeof ref==='string')return other?{otherRunId:ref}:{runId:ref};
  if(!ref||Object.keys(ref).length!==1||!Object.hasOwn(ref,'id'))
    throw Error('Choose a retained run ID or a dataset reference with only an id field.');
  return other?{otherId:ref.id}:{id:ref.id};
}

export class NebulaError extends Error {
  code:string; detail:Fields; revision?:string;
  get path(){return typeof this.detail.path==='string'?this.detail.path:undefined;}
  get hint(){return typeof this.detail.hint==='string'?this.detail.hint:undefined;}
  constructor(detail:Fields,revision?:string){
    super(String(detail.message??detail.code??'MCP failure'));
    this.code=String(detail.code??'FAILED');this.detail=detail;this.revision=revision;
  }
}
function start(options:Options){
  if(options.headless&&(options.origin||options.bridge))throw Error('Headless runs use their own private local origin and bridge.');
  if(!options.headless&&options.grants)throw Error('Grant access to an interactive session in Studio.');
  const path=(name:string)=>fileURLToPath(new URL(name,import.meta.url));
  const args=options.headless ?
    [path('./headless.mjs'),'--grants',(options.grants??['read']).join(',')] :
    [options.bridge??path('../bridge.mjs'),'--origin',options.origin??'https://www.nebulaspacesystems.com','--port','0'];
  return spawn(process.execPath,args,{stdio:['pipe','pipe','inherit'],windowsHide:true});
}

export class Session {
  private child:ReturnType<typeof start>;
  private ended=false;
  private sequence=0;
  private pending=new Map<number,Task>();
  private constructor(options:Options){
    const child=this.child=start(options);
    child.once('error',e=>this.end(e));
    child.stdin.on('error',e=>this.end(e));
    child.once('exit',code=>this.end(Error('MCP exited ('+code+').')));
    createInterface({input:child.stdout}).on('line',line=>{
      let msg;
      try{msg=JSON.parse(line);}catch{return this.end(Error('Malformed MCP response.'));}
      if(msg.method==='notifications/progress'){
        const p=this.pending.get(msg.params.progressToken);
        try{p?.progress?.(msg.params);}catch(e){p?.reject(e);}
        return;
      }
      const task=this.pending.get(msg.id);
      if(msg.error)task?.reject(new NebulaError(msg.error));
      else task?.resolve(msg.result);
    });
  }
  static async open(options:Options={}){
    options.signal?.throwIfAborted();
    const client=new Session(options);
    try{
      await client.rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},
        clientInfo:{name:'nebula-typescript',version:'1.0.0'}},options);
      client.send({method:'notifications/initialized'});
      return client;
    }catch(e){client.close();throw e;}
  }
  private end(reason:unknown){
    if(this.ended)return;
    this.ended=true;this.child.stdin.end();
    for(const task of this.pending.values())task.reject(reason);
    this.pending.clear();
  }
  close(){this.end(Error('Session closed.'));}
  private send(message:Fields){
    if(this.ended)throw Error('Session already closed.');
    this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message},(_,v)=>{
      if(typeof v==='number'&&!Number.isFinite(v))throw Error('Only finite numbers are supported.');
      return v;
    })+'\n');
  }
  private async rpc(method:string,params:Fields={},options:RequestOptions={}){
    const id=++this.sequence,{signal,requestKey,onProgress}=options;
    signal?.throwIfAborted();
    if(requestKey||onProgress)params._meta={...(requestKey&&{'com.nebulaspacesystems/requestKey':requestKey}),
      ...(onProgress&&{progressToken:id})};
    const abort=()=>{
      if(!this.ended)this.send({method:'notifications/cancelled',params:{requestId:id}});
      this.pending.get(id)?.reject(signal?.reason);
    };
    signal?.addEventListener('abort',abort,{once:true});
    try{
      return await new Promise<any>((resolve,reject)=>{
        this.pending.set(id,{resolve,reject,progress:onProgress});
        this.send({id,method,params});
      });
    }finally{this.pending.delete(id);signal?.removeEventListener('abort',abort);}
  }
  async tools(){return (await this.rpc('tools/list')).tools as Array<{name:string;description:string;inputSchema:Fields;outputSchema?:Fields}>;}
  async resources(){return (await this.rpc('resources/list')).resources as Array<{uri:string;name:string}>;}
  async resource(uri:string){return (await this.rpc('resources/read',{uri})).contents as Fields[];}
  private async tool(name:string,args:Fields,options:RequestOptions={}){
    const result=await this.rpc('tools/call',{name,arguments:args},options);
    const response=result.structuredContent??JSON.parse(result.content[0].text);
    if(result.isError||response.ok===false)throw new NebulaError(response.error??response,response.revision);
    return response;
  }
  async pairing():Promise<Pairing>{return this.tool('orbital_pairing',{});}
  async waitConnected(signal?:AbortSignal){
    while(!(await this.tool('orbital_pairing',{},{signal})).paired)await delay(400,null,{signal});
    return this.status();
  }
  async call<K extends keyof Inputs>(name:K,args:Inputs[K],options?:RequestOptions):Promise<Reply<Outputs[K]>>{
    return this.tool(name,args,options);
  }
  async status():Promise<Reply<Status>>{return this.tool('of_status',{});}
  async preview(document:Inputs['of_commands']['document'],revision?:string){
    const frozen=structuredClone(document);
    const base=revision??(await this.status()).revision;
    const review=await this.call('of_commands',{mode:'preview',document:frozen,revision:base});
    return {review,commit:(options?:RequestOptions)=>this.call('of_commands',{mode:'commit',document:frozen,revision:base},options)};
  }
  async run(request:Inputs['of_run']['request'],options:Omit<Inputs['of_run'],'request'>={}):Promise<Job>{
    return (await this.tool('of_run',{...options,request})).data;
  }
  async custom(args:CustomInput,options?:RequestOptions){
    return this.call('of_custom',args,options);
  }
  private async readCustom<K extends keyof CustomOutput>(args:CustomInput,key:K,options?:RequestOptions):Promise<CustomRead<K>>{
    const reply=await this.custom(args,options);
    if(reply.data?.mode!==args.mode||!Object.hasOwn(reply.data,key))
      throw new NebulaError({code:'INVALID_RESPONSE',message:'Missing '+String(key)+' in '+args.mode+' response.'},reply.revision);
    return reply as CustomRead<K>;
  }
  async customGraph(focus?:string,options?:RequestOptions){
    return this.readCustom({mode:'graph',...(focus!==undefined&&{focus})},'graph',options);
  }
  async customStorage(options?:RequestOptions){
    return this.readCustom({mode:'storage'},'storage',options);
  }
  async estimateCustom(id:string,settings:CustomEstimateOptions={},options?:RequestOptions){
    return this.readCustom({...settings,mode:'estimate',id},'estimate',options);
  }
  async planCustom(id:string,settings:CustomPlanOptions={},options?:RequestOptions){
    return this.readCustom({...settings,mode:'plan',id},'plan',options);
  }
  /** A string names a retained run. Use {id} for a captured dataset. */
  async summarizeCustom(ref:CustomReference,selection:CustomSelection={},options?:RequestOptions){
    return this.readCustom({...selection,mode:'summary',...reference(ref)},'summary',options);
  }
  async compareCustom(ref:CustomReference,other:CustomReference,
      selection:CustomSelection&Pick<CustomInput,'otherOutput'>={},options?:RequestOptions){
    return this.readCustom({...selection,mode:'compare',...reference(ref),...reference(other,true)},'comparison',options);
  }
  async previewBatch(edits:CustomBatchEdit[],revision?:string,options?:RequestOptions){
    return this.previewCustom({mode:'batch',edits,revision},options);
  }
  async previewPatch(id:string,changes:CustomPatch[],revision?:string,options?:RequestOptions){
    return this.previewCustom({mode:'patch',id,changes,revision},options);
  }
  async previewCustom(args:CustomEdit,options?:RequestOptions){
    if('commit' in args||!['capture','define','retain','style','remove','reclaim','link','detach','purge','patch','batch'].includes(args.mode))
      throw Error('Choose a custom edit without a commit flag.');
    const frozen=structuredClone(args);
    frozen.revision??=(await this.status()).revision;
    const review=await this.custom(frozen,options);
    return {review,commit:(commitOptions?:RequestOptions)=>this.custom({...frozen,commit:true},commitOptions)};
  }
  async customJob(args:CustomJob,options?:RequestOptions):Promise<Job>{
    if('commit' in args||!['run','open','refresh','resume'].includes(args.mode))
      throw Error('A custom job must use run, open, refresh or resume without commit.');
    return (await this.custom(args,options)).data as Job;
  }
  async refreshCustom(id:string,settings:CustomRestartOptions={},options?:RequestOptions){
    return this.customJob({...settings,mode:'refresh',id},options);
  }
  async resumeCustom(id:string,settings:CustomRestartOptions={},options?:RequestOptions){
    return this.customJob({...settings,mode:'resume',id},options);
  }
  async wait(job:string|Job,{signal,onProgress}:{signal?:AbortSignal;onProgress?:(j:Fields)=>void}={}):Promise<Job>{
    const id=typeof job==='string'?job:job.id;
    const events=(await this.tools()).some(t=>t.name==='of_wait');
    let interval=60;
    while(true){
      const result:Job=events
        ? (await this.tool('of_wait',{job:id,timeoutMs:10000},{signal,onProgress})).data
        : (await this.tool('of_job',{job:id},{signal})).data;
      onProgress?.(result);
      if(result.state==='complete'||result.state==='paused')return result;
      if(result.state!=='running'&&result.state!=='queued')throw new NebulaError(result.error??{code:result.state},result.revision);
      if(!events)await delay(interval,null,{signal});
      interval=Math.min(1200,Math.round(interval*1.5));
    }
  }
  async *pages(job:string|Job,count=250,signal?:AbortSignal):AsyncGenerator<Page>{
    let offset=0;
    while(true){
      const page:Page=(await this.tool('of_results',{job:typeof job==='string'?job:job.id,count,offset},{signal})).data;
      yield page;
      if(page.next===null)return;
      if(!Number.isSafeInteger(page.next)||page.next<=offset)throw Error('Invalid results offset.');
      offset=page.next;
    }
  }
  async *rows(job:string|Job,count=250,signal?:AbortSignal){
    for await(const page of this.pages(job,count,signal))yield* page.rows;
  }
  async upload(kind:NonNullable<Inputs['of_transfer']['kind']>,input:Uint8Array,signal?:AbortSignal){
    return uploadArtifact(this,kind,input,{signal});
  }
  async download(file:Download,sink:(chunk:Uint8Array,offset:number)=>unknown,signal?:AbortSignal){
    return downloadArtifact(this,file,sink,{signal});
  }
  async pack(sink:(chunk:Uint8Array,offset:number)=>unknown,{includePrivate=false,checkpoint=false,results}:{
    includePrivate?:boolean,checkpoint?:boolean,results?:{run:string,output:string}[]
  }={}){
    const descriptor:Download=(await this.tool('of_portable',{action:'pack',private:includePrivate,checkpoint,
      ...(results!==undefined&&{results})})).data;
    try{return await this.download(descriptor,sink);}
    finally{await this.call('of_transfer',{action:'drop',transfer:descriptor.transfer});}
  }
  async restore(input:Uint8Array,revision:string,restoreCheckpoint=false){
    const {transfer}=await this.upload('portable',input);
    try{
      const {indexSha256,expandedBytes}=(await this.tool('of_portable',{action:'inspect',transfer})).data;
      await this.call('of_portable',{action:'verify',transfer,indexSha256,expandedBytes});
      return await this.call('of_portable',{action:'open',revision,transfer,indexSha256,expandedBytes,restoreCheckpoint});
    }finally{await this.call('of_transfer',{action:'drop',transfer});}
  }
}
