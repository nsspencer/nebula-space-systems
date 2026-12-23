// Kept dependency-free so Studio, the standalone bridge and SDKs can
// advertise exactly the same workflow inputs without loading the engine.
const id={type:'string',minLength:1};
const name={...id,pattern:'^[a-zA-Z][a-zA-Z0-9_-]*$'};
const call={id:name,tool:id,args:{type:'object'},wait:{type:'boolean'}};
const expression={description:'JSON, {"$ref":"step.data.field"}, {"$op":"lt","args":[a,b]} or {"$call":"myFunction","args":[a]}. Paths use own fields only.'};
const functions={type:'object',maxProperties:64,propertyNames:name,additionalProperties:{
  type:'object',additionalProperties:false,required:['params'],oneOf:[{required:['formula']},{required:['value']}],
  properties:{params:{type:'array',maxItems:32,uniqueItems:true,items:name},value:expression,
    formula:{type:'string',minLength:1,maxLength:4096,description:'Numeric Workbench expression. Trig uses degrees. Pass t explicitly. Undefined samples give null.'}}
},description:'Version 2 named functions. Supply params and either formula or value. Only explicit inputs are in scope. Use $ref for inputs inside value. Calls may compose without recursion.',
  examples:[{power:{params:['volts','amps'],formula:'volts * amps'}}]};
const step={type:'object',additionalProperties:false,required:['id'],properties:{
  ...call,after:{type:'array',items:name,uniqueItems:true},when:expression,value:expression,
  assert:expression,message:id,select:expression,
  body:{type:'array',minItems:1,items:{type:'object',additionalProperties:false,required:['id','tool'],properties:call},
    description:'Sequential calls per iteration. Reference local.ID.data inside the body.'},
  sweep:{type:'object',description:'Named arrays forming a Cartesian product. Reference point.AXIS.'},
  repeat:{type:'object',additionalProperties:false,required:['max'],properties:{
    max:{type:'integer',minimum:1},initial:expression,until:expression,
  }},
}};
export const workflowInput={required:['mode'],properties:{
  mode:{type:'string',enum:['validate','start','list','status','pause','resume','cancel','checkpoint','result','forget']},
  document:{type:'object',required:['version','steps'],additionalProperties:false,properties:{
    version:{type:'integer',enum:[1,2]},name:{type:'string'},parameters:{type:'object'},functions,
    concurrency:{type:'integer',minimum:1},steps:{type:'array',minItems:1,items:step},
  },description:'Version 1 is ordered. Version 2 uses dependencies from after and references. Choose one tool, body or value per step. Operators include add sub mul div min max abs pow sqrt sin cos eq ne lt le gt ge and or not if isFinite coalesce get sum mean length at slice concat range. For map/filter use args [array,expression] with $ref item or index. For reduce use [array,initial,expression] with item, index and acc. Use of_design dataset.rows to plot mapped rows. Bindings include parameters, point, iteration, previous, local and response. A repeat retains the final response, a sweep returns data.rows with point and response.'},
  id:{...id,description:'Workflow run ID returned by start or list. Required except for validate, start and list.'},
  step:{...name,description:'Completed step ID for result.'},
  offset:{type:'integer',minimum:0,description:'First sweep row. Default 0.'},
  count:{type:'integer',minimum:1,description:'Sweep page size. Default 50.'},
}};
const count={type:'integer',minimum:0},list=items=>({type:'array',items});
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required});
const utc={type:'integer',description:'UTC milliseconds'};
export const workflowStatus=object({
  id,name:{type:'string'},state:{enum:['running','pausing','paused','complete','failed','cancelled']},
  completed:count,total:count,concurrency:count,revision:id,current:{type:'boolean'},
  active:list(object({id,tool:id,iteration:count,point:count,total:count,job:id,progress:{type:'number'}},['id','tool'])),
  created:utc,updated:utc,error:object({code:id,message:id,path:{type:'string'},hint:id},['code','message']),
  recovered:{type:'boolean'},replayingJobs:count,checkpointed:{type:'boolean'},steps:list(id),
},['id','name','state','completed','total','revision','active','current']);
export const workflowOutput={anyOf:[
  workflowStatus,
  object({runs:list(workflowStatus),incompatible:{type:'boolean'}}),
  object({steps:count,tools:list(id),plan:list(object({id,after:list(id),parallel:{type:'boolean'}}))},['steps','tools']),
  object({version:{const:1},ok:{const:true},revision:id,data:{},skipped:{type:'boolean'},iterations:count,converged:{type:'boolean'}},['version','ok','revision','data']),
  object({forgotten:id}),
]};
