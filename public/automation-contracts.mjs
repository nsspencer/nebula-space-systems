// Plain JSON Schema. Keep public discovery independent of workers and browser state.
import {workflowStatus,workflowOutput} from './workflow-schema.mjs';
const text={type:'string'},boolean={type:'boolean'},number={type:'number'},integer={type:'integer'};
const list=items=>({type:'array',items});
const object=(properties,required=[])=>({type:'object',properties,required});
const utc={type:'integer',description:'UTC milliseconds since Unix epoch'};
const scenario=object({id:text,name:text,epoch:utc,start:utc,end:utc,time:utc,records:integer,locations:integer,calculations:integer},['id','name','start','end']);
const problem=object({code:text,message:text,hint:text,path:text},['code','message']);
const windows=list(object({id:text,group:{enum:['view','tab','tool','panel']},title:text,kind:text,visible:boolean,
  hidden:boolean,rect:{...list(number),minItems:4,maxItems:4},actions:list(text),chart:{type:'object',description:'Current chart for of_windows list with a session tab ID. Pass to of_view or of_stream figure.chart.'},
  active:boolean,secondary:boolean,index:integer,session:boolean,folded:boolean,floating:boolean,expanded:boolean,stale:boolean,side:text,jobId:text},
  ['id','group','title','kind','visible']));
const job=object({id:text,type:text,state:{enum:['running','complete','paused','failed','cancelled']},current:boolean,
  elapsedMs:integer,estimatedRemainingMs:{type:'integer',description:'Extrapolated from observed progress. May change as stages and resource availability change.'},
  revision:text,created:utc,ended:utc,progress:number,total:number,completed:number,stage:text,estimate:{type:'object'},
  typedTable:boolean,error:problem,reusedFrom:text,format:text},['id','type','state','revision','current','progress']);
const page={offset:integer,total:integer,next:{type:['integer','null']},rows:list({})};
const context=object({objective:text,assumptions:list(text),branch:text});
const column=object({id:text,name:text,type:text,unit:text,frame:text,interpolation:text,qualityColumn:text,
  dimensions:{type:'object',additionalProperties:number,description:'Powers of m, kg, s, degrees, K, bit, A. Empty means dimensionless. Omitted when unknown.'},
  baseScale:{type:'number',description:'Multiplier to the dimension basis.'},
  provenance:{type:'object'},gapSeconds:number});
const tabular=object({id:text,time:text,columns:list(column),source:text,epoch:utc,start:utc,end:utc,run:{type:'object'}});
const optionalText={type:['string','null']},optionalNumber={type:['number','null']};
const anyOf=(...choices)=>({anyOf:choices});
const record={type:'object'},names=list(text),rows=list(record);
const document=object({version:{const:1},commands:list(object({action:text},['action'])),request:record},['version','commands']);
const timed={start:utc,end:utc,epoch:utc};
const ids={id:text,name:text};
const shared={revision:text,scenario,committed:boolean};
const transferFields={transfer:text,direction:{enum:['download','upload']},kind:text,offset:integer,
  bytes:integer,sha256:text,ready:boolean,chunkBytes:integer,base64:text,next:page.next};
const download=object({...transferFields,name:text,revision:text,total:integer,pages:integer,completed:integer,
  source:text,figure:record,private:boolean},['name','transfer','sha256','bytes']);
const proposed=object({document,revision:text,id:text,name:text,job:text,source:text,run:text,next:text,
  settings:record,request:record},['document']);
const queryPlan=object({field:column,rows:integer,buckets:integer,maxOutputRows:integer,percentileBytes:integer,passes:integer},
  ['field','rows','buckets','maxOutputRows','percentileBytes','passes']);
const stats=object({valid:integer,missing:integer,excluded:integer,min:optionalNumber,max:optionalNumber,minIndex:integer,maxIndex:integer,
  mean:optionalNumber,populationStdDev:optionalNumber,percentiles:list(object({p:number,value:optionalNumber},['p','value']))});
const summary=object({kind:text,table:tabular,total:integer,selected:text,keys:names,column,stats,limits:text,
  vehicle:text,sampledStates:integer,valid:integer,epoch:utc,start:utc,end:utc,stepSeconds:number,maxEpochDistanceHours:number,model:text,earthFixed:text,
  checks:list(object({name:text,state:{enum:['pass','fail','unavailable']},observed:{},required:{}},['name','state']))});
const versionInfo=object({...timed,...ids,versionId:text,label:text,parent:optionalText,scope:text,
  createdUTC:text,bytes:integer,sha256:text,spacecraft:integer,locations:integer,calculations:integer,preferences:record},['versionId']);
const packageFields={format:{const:'OFP1'},name:text,scope:text,spacecraft:integer,locations:integer,coordinates:boolean,
  createdUTC:text,indexSha256:text,bytes:integer,expandedBytes:integer,parts:integer,chunks:integer};
const template=object({name:text,bytes:integer,sha256:text,createdUTC:text,revision:text},['name','sha256']);
const satellite=object({...ids,norad:text,epoch:utc,ageHours:number,type:text,orbit:text,owner:text,purposes:names,
  format:{enum:['TLE','OMM']},revision:text},['id','norad','epoch']);
const catalog=object({origin:text,observed:utc,sha256:text,version:text,offline:boolean,total:integer,
  feeds:list(object({name:text,cached:boolean,publishedAt:{type:['integer','null']}}))});
const changes={changes:list(object({...ids,kind:text})),affected:names,preserved:rows};
const bindings=object({...shared,selected:text,updated:names,bindings:rows,affected:names},['committed','bindings','affected']);
const jobWithPreview=object({...job.properties,preview:object({...page,summary,quality:rows},['offset','next','total','rows'])},job.required);
const responses={
  of_custom:anyOf(job,object({mode:text,definitions:rows,datasets:rows,runs:rows,definition:record,environment:record,
    run:record,outputs:rows,dataset:record,views:rows,study:record,limits:record,dependencies:names,committed:boolean,preview:record,
    assessment:record,storage:record,graph:record,checkpoints:rows,estimate:record,plan:record,summary:record,comparison:record,package:record,controls:rows,
    code:record,editor:record,data:record,figure:record,svg:text,file:record},['mode'])),
  of_live:object({mode:text,follow:boolean,selected:optionalText,time:utc,camera:{type:'object'},layers:{type:'object'},rideMotion:record,windows,windowId:text,sequence:integer,events:list(object({sequence:integer,name:text,ok:boolean,revision:text,utc:text}))},['mode','follow','sequence','events']),
  of_view:object({window:text,selected:optionalText,time:utc,jobId:text,chart:record,tabId:text,rideMotion:record},['window']),
  of_windows:object({windows},['windows']),
  of_workflow:workflowOutput,
  of_status:object({version:integer,mode:text,scenario,grants:names,jobs:list(job),workflows:list(workflowStatus),context,
    paused:boolean,undo:integer,redo:integer,workflow:text,sequence:integer,selected:optionalText,follow:boolean,
    visible:list(object({id:text,title:text,active:boolean}))},['scenario','jobs','grants']),
  of_session:context,of_new:scenario,of_import:scenario,of_history:scenario,of_catalog:object(page,['offset','total','next','rows']),
  of_commands:object({...shared,...changes,changed:boolean,selected:optionalText,responses:list({})},['committed']),
  of_run:jobWithPreview,of_wait:jobWithPreview,of_analysis:job,of_quantity:job,of_design:job,of_passes:job,
  of_job:anyOf(job,object({forgotten:text},['forgotten'])),
  of_results:object({...page,job,scenario,input:record,summary,partial:boolean,quality:rows,compute:record},['offset','next','rows','job','total']),
  of_query:anyOf(queryPlan,job),of_validate:anyOf(queryPlan,job),
  of_orbit_check:anyOf(job,object({states:integer,stepMs:integer,start:utc,end:utc},['states','stepMs','start','end'])),
  of_render:anyOf(job,object({width:integer,height:integer,frames:integer,scratchBytes:integer,secondsPerFrame:number,
    format:{enum:['png','apng','webm']}},['width','height','frames','scratchBytes']),
    object({mimeType:{const:'image/png'},base64:text,width:integer,height:integer,revision:text,sha256:text},
      ['mimeType','base64','width','height','revision','sha256'])),
  of_transfer:anyOf(object(transferFields,['transfer','direction','bytes','sha256']),object({transfer:text,dropped:boolean},['transfer','dropped'])),
  of_stream:anyOf(download,job),
  of_export:object({...transferFields,name:text,text,mime:text,columns:names,count:integer,revision:text,private:boolean,total:integer},['name']),
  of_draft:object({...page,updated:utc,index:integer,title:text,kind:text,data:{}},['updated']),
  of_portable:anyOf(download,object({...page,version:versionInfo,scenario,versionId:text,removed:boolean},['version']),
    object({previewSha256:text,results:list({type:'object'})},['previewSha256','results']),
    object({versionId:text,removed:boolean},['versionId','removed']),object(page,['rows','total']),
    object({...packageFields,sha256:text,verified:boolean},['indexSha256','sha256']),
    object({version:integer,openedUTC:text,scenario,sha256:text,manifest:object(packageFields),checkpointRestored:boolean},
      ['version','scenario','openedUTC'])),
  of_templates:anyOf(download,template,object({...page,rows:list(template)},['rows','total']),
    object({scenario,template},['scenario','template']),object({name:text,removed:boolean},['name','removed'])),
  of_arc:anyOf(job,object({...timed,frame:text,format:{enum:['OEM','CZML']},objectId:text,created:utc,
    stepSeconds:number,stepMs:integer,steps:integer,samples:integer,estimatedBytes:integer,memory:text},
    ['format','frame','samples','estimatedBytes'])),
  of_satellites:anyOf(object({closed:boolean},['closed']),
    object({snapshot:text,catalog,policy:record,page:integer,total:integer,first:integer,next:page.next,items:list(satellite)},
      ['snapshot','catalog','items']),
    object({snapshot:text,catalog,policy:record,item:satellite,change:text,record:list({}),evidence:record,
      propagationAllowed:boolean,requirements:names,proposal:optionalText,hint:text},['snapshot','item','proposal']),
    object({...shared,id:text,change:text,snapshot:text,catalogSha256:text,policy:record,evidence:record},['committed','scenario'])),
  of_campaign:anyOf(job,proposed,object({...ids,controls:rows,measures:rows,segments:rows,rendezvous:record},['id','controls','measures'])),
  of_estimate:anyOf(job,proposed,object({...ids,reference:optionalText,available:names,defaults:object({...timed,stepSeconds:number,
    sigmaM:number,cutoff:utc}),tables:names,usage:text},['id','available','defaults'])),
  of_compare:anyOf(job,proposed,download),
  of_engineering:anyOf(job,download,object({source:text,spacecraft:text,study:record,paths:object(page),edit:record,
      tables:names,usage:text},['source','spacecraft','paths']),
    object({estimate:record,run:record,tables:names},['estimate','run']),
    object({job:text,token:text,revision:text,name:text,design:text},['job','token','design']),
    object({sourceJob:text,design:text,scenario},['sourceJob','scenario'])),
  of_lunar:anyOf(job,object({...timed,offset:integer,total:integer,next:page.next,relays:list(object({...ids,epoch:utc})),
      saved:names,schema:record,model:text,example:record},['relays','model','schema']),
    object({...timed,document,reportId:text,relayId:text,previewSubset:boolean,note:text},['document','reportId']),
    object({...timed,relayId:text,workbenchCadence:boolean,previewSubset:boolean,note:text},['workbenchCadence','relayId'])),
  of_rf:anyOf(job,proposed,object({offset:integer,total:integer,next:page.next,saved:record,operationFields:rows,
      paths:list(object({...ids,service:text,axes:rows,live:record,defaults:record})),liveQuantities:record,passControls:record},
      ['paths','total','next']),
    object({domain:text,settings:record,samples:integer,bins:integer,rows:integer,storageBytes:integer,
      actualRbwKHz:number,manualSignals:integer,manualChecks:integer,reference:text},['domain','settings'])),
  of_coverage:anyOf(job,object({...ids,...timed,spacecraft:integer,assets:integer,targets:integer,cells:integer,
    figures:integer,targetBrackets:integer,cellIntervals:boolean,notes:text},['id','spacecraft','cells','targets'])),
  of_trades:anyOf(job,download,object({definitions:rows,parameters:rows,methods:names,resources:rows,reference:text,
      examples:rows,tables:record},['definitions','methods']),
    object({count:integer,method:text,inputSha256:text,notes:text},['method','count']),
    object({spacecraft:integer,stations:integer,notes:text},['spacecraft','stations']),
    object({requests:integer,contacts:integer,referenceUpperCases:text},['requests','contacts'])),
  of_compute:anyOf(job,download,object({policy:record,overridden:boolean,workers:integer,scope:text,limits:record},['policy','workers']),
    object({workload:record,policy:record,estimate:record,tables:names},['workload','estimate'])),
  of_precision:anyOf(job,proposed,object({axes:record,count:integer,sampleSeconds:number,eventSeconds:number,
    boundaryMs:number},['axes','count'])),
  of_controls:anyOf(job,object({defaults:record,schedule:record,gmat:record,annual:record},['defaults','schedule','annual']),
    object({...page,job:text,state:text,config:record,runs:integer,completed:integer,skipped:integer},['rows','job']),
    object({...page,runId:text,metric:text,unit:text,rows:list(object({current:optionalNumber,
      reference:optionalNumber,absoluteError:optionalNumber}))},['rows','runId','metric'])),
  of_schedule:anyOf(job,object({total:integer,rows},['rows','total']),
    object({...shared,id:text,added:names},['id','added','committed']),object({estimate:record,recipe:record},['estimate','recipe']),
    object({...shared,estimate:record,saved:record},['committed'])),
  of_study:anyOf(job,object({recipe:record,count:integer,estimate:record},['recipe','count'])),
  of_promote:object({...changes,case:record,scenario},['changes','case']),
  of_library:anyOf(object({tool:record},['tool']),object({name:text,inputs:rows,outputs:list({})},['name','inputs']),
    object({...ids,outputs:list({}),document},['id','document'])),
  of_terrain:object({id:text,source:text,observerKm:number,peakDeg:number,document},['id','document']),
  of_publish:object({id:text,rows:integer,unit:optionalText,revision:text,sourceRevision:text,committed:boolean},['id','committed']),
  of_reports:anyOf(job,object({rows,total:integer,next:page.next},['rows','total']),
    object({...ids,epoch:utc,roles:rows,revision:text,count:integer,bindings:record,committed:boolean},['id']),
    object({removed:text,committed:boolean},['removed','committed'])),
  of_bind:bindings,of_refresh:bindings,
  of_extension:object({document,sha256:text,time:utc,estimatedBytes:integer,packageSha256:text},['document','estimatedBytes']),
  of_transform:anyOf(job,object({columns:list(column),revision:text,provenance:record},['columns','revision']))
};
// Multi-mode specialist tools also return job handles, table pages and previews.
// Do not promise that every mode has the same fields.
export function contract(tool){
  const {name}=tool;
  const data=responses[name]??{description:tool.description,type:['object','array','number','string','boolean','null']};
  const outputSchema={type:'object',oneOf:[
    object({ok:{const:true},version:{const:1},revision:text,data},['ok','version','revision','data']),
    object({ok:{const:false},version:{const:1},revision:text,error:problem},['ok','error']),
    object({code:text,message:text,hint:text},['code','message'])
  ]};
  const readOnlyHint=['of_catalog','of_live','of_status','of_wait','of_results','of_draft'].includes(name);
  return {outputSchema,annotations:{readOnlyHint,...(readOnlyHint&&{destructiveHint:false,idempotentHint:true})}};
}
