// The bridge, WebMCP and Studio advertise the same data-only description.
import {studySchema} from './science-study-schema.mjs';
import {liveViewFields} from './agent-camera.mjs';
const str={type:'string',minLength:1},number={type:'number'},flag={type:'boolean'},obj={type:'object'};
const pos={type:'integer',minimum:1};
const list=items=>({type:'array',items});
const schema=(properties,required=[])=>({type:'object',properties,additionalProperties:false,required});
export const presentationFields=Object.fromEntries(['series','x','color','stroke','weight','styles','limits','xLimits','digits','fields','count','map']
  .map(k=>[k,liveViewFields[k]]));
const column={type:'object',required:['id'],properties:{id:str,type:{enum:['number','time','boolean','text']},unit:str,frame:str}};
const port=schema({id:str,dataset:str,analysis:str,output:str,request:obj,columns:list(str),units:obj,frames:obj,
  includeAxes:{...flag,description:'Include the coordinate vectors of this dataset in the Python input.'}},['id']);
const layout={kind:{enum:['scalar','series','vector','matrix','array','event','interval','grid','table']},
  shape:list({type:'integer',minimum:0}),axes:list({})};
const output=schema({id:str,name:str,...layout,columns:list(column),time:str,epoch:number},['id']);
const parameter=schema({id:str,name:str,description:str,type:{enum:['number','integer','string','boolean']},
  unit:str,min:number,max:number,options:list({}),value:{}},['id','value']);
const test=schema({output:str,row:{type:'integer',minimum:0},column:str,expected:number,atol:number,rtol:number},['output','column','expected']);
const definition=schema({id:str,version:{const:1},name:str,description:str,engine:{enum:['python','transform','external']},
  source:str,spec:obj,packages:list(str),mode:{enum:['batch','stream']},seed:{type:'integer',minimum:0,maximum:4294967295},
  parameters:list(parameter),inputs:list(port),outputs:list(output),checks:list(test)},['id','name','version','engine','outputs']);
export const scienceFields={
  mode:{enum:['list','inspect','environment','validate','define','capture','run','open','retain','style','remove']},
  id:{...str,description:'Analysis or dataset ID. Use runId for retained runs, job for session results.'},
  runId:str,output:str,job:str,name:str,definition,parameters:obj,
  dataset:{...obj,description:'Inline typed v1 dataset for capture. For large results use job.'},
  ...layout,columns:list(str),allowHistorical:flag,revision:str,study:studySchema,
  includeAxes:{...flag,description:'Inspect only. Explicitly return coordinate vectors of a dataset or selected output, within limits.outputBytes.'},
  commit:{...flag,description:'Omit or false for preview. Mutations require write and the current revision.'},
  limits:schema({timeoutMs:pos,memoryMiB:pos,outputBytes:pos}),settings:schema(presentationFields)
};
export const description='Create portable scientific analyses. Prefer native of_run, then a transform. Use of_catalog section science for bindings. Preview then commit capture (job or dataset), define, retain (completed custom job), style or remove with revision and write. Run by id, or replay by runId with exact inputs. Python requires operator consent. Open a dataset, runId or completed custom job with output to create a typed job for of_results, of_design, of_publish or of_view. Never pass approval in arguments.';
export function scienceGuide(){
  return {id:'custom',name:'Scientific analysis',definition,
    instructions:[
      'Use capture to retain a typed job as a named dataset or bind input.request to a Workbench run. Bind previous outputs with analysis and output. Limit data with columns.',
      'Use define then run, wait for of_job completion, inspect of_results and retain by job. A completed analysis exposes its first output. Select additional outputs with open.',
      'Save dashboard defaults with style and id output/ANALYSIS/OUTPUT or output/dataset/DATASET. Use of_view for live presentation. Reopening a result does not rerun the analysis.',
      'Supply study to validate for a case count and memory estimate. Supply the same study to run for a constrained grid or seeded Monte Carlo. The returned study table contains each objective, feasibility and selected optimum.',
      'Specify includeAxes:true on an input to transfer its coordinate values to the script. Script pages carry a zero-based offset.',
      'Use transform spec v1 and {"$parameter":"gain"} in numeric fields. Python source defines analyze(inputs, parameters). Each input has columns, rows, quality, optional time and epoch. Include numpy for column(dataset, id), which preserves alignment and marks invalid numeric readings as NaN.',
      'Return a dictionary of declared outputs. Use a number, array or {"rows":[[...]],"quality":[{}]}. Each row has one cell per declared column. Stream mode calls analyze once per aligned page of one input, in order. Global state and random sequences persist across pages of the approved run. Every run gets a fresh interpreter.',
      'Python source and data require operator review. Approval cannot be passed by an agent. External computation requires the separate SDK.'
    ],example:fitExample(),dataset:fitData(),workflow:scienceWorkflow()};
}
export function fitExample(){
  return {version:1,id:'trend',name:'Linear trend and residuals',engine:'python',packages:['numpy'],
    inputs:[{id:'observations',dataset:'sample',columns:['seconds','angle'],units:{seconds:'s',angle:'°'}}],
    parameters:[{id:'order',name:'Polynomial order',type:'integer',value:1,min:0,max:3}],
    source:`import numpy as np

def analyze(inputs, parameters):
    data = inputs["observations"]
    t = column(data, "seconds")
    y = column(data, "angle")
    good = np.isfinite(t) & np.isfinite(y)
    degree = parameters["order"]
    if good.sum() <= degree:
        raise ValueError("Insufficient usable samples for this order")
    fit = np.polyval(np.polyfit(t[good], y[good], degree), t)
    error = y - fit
    rows, quality = [], []
    for i, usable in enumerate(good):
        flag = data["quality"][i]
        rows.append([t[i] if np.isfinite(t[i]) else None, y[i] if usable else None,
                     fit[i] if usable else None, error[i] if usable else None])
        q = flag.get("angle", "valid") if np.isfinite(t[i]) else flag.get("seconds", "missing")
        quality.append({k:q for k in ("angle", "fit", "residual")} if not usable else {})
    return {"history":{"rows":rows,"quality":quality}, "rms":np.sqrt(np.mean(error[good]**2))}`,
    outputs:[{id:'history',kind:'series',columns:['seconds','angle','fit','residual'].map(id=>({id,type:'number',unit:id==='seconds'?'s':'°'}))},
      {id:'rms',kind:'scalar',columns:[{id:'value',unit:'°'}]}],
    checks:[{output:'rms',column:'value',expected:Math.sqrt(.8),atol:1e-10}]};
}
export function fitData(){
  return {version:1,name:'Sample observations',columns:[{id:'seconds',unit:'s'},{id:'angle',unit:'°'}],
    rows:[11,11,14,15,19].map((v,i)=>[i,v])};
}

// Data-only, reproducible example for the MCP resource and WebMCP catalog.
// Validation is read-only. Running it deliberately commits the named objects.
export function scienceWorkflow(){
  const ref=$ref=>({$ref}),custom=(id,args,wait=false)=>({id,tool:'of_custom',args,...(wait&&{wait})});
  const capture={mode:'capture',id:'sampleTelemetry',dataset:fitData(),revision:ref('status.revision')};
  const definition={version:1,id:'doubleAngle',name:'Calibrated angles',engine:'transform',
    inputs:[{id:'source',dataset:capture.id}],outputs:[{id:'history'}],
    spec:{version:1,derive:[{id:'calibrated',unit:'°',refs:{a:'angle'},formula:'2*a'}]}};
  return {version:2,name:'Reusable custom analysis',steps:[
    {id:'status',tool:'of_status',args:{compact:true}},
    custom('capturePreview',capture),
    custom('capture',{...capture,revision:ref('capturePreview.revision'),commit:true}),
    custom('definitionPreview',{mode:'define',definition,revision:ref('capture.revision')}),
    custom('define',{mode:'define',definition,revision:ref('definitionPreview.revision'),commit:true}),
    custom('compute',{mode:'run',id:definition.id,revision:ref('define.revision')},true),
    custom('inspect',{mode:'inspect',job:ref('compute.data.id')}),
    custom('retain',{mode:'retain',job:ref('compute.data.id'),revision:ref('inspect.revision'),commit:true}),
    {id:'output',tool:'of_results',after:['retain'],args:{job:ref('compute.data.id')}}
  ]};
}
