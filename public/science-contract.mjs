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
const rule=schema({id:str,output:str,column:str,unit:str,atol:number,rtol:number,minCoverage:number,
  kind:{enum:['series','statistic','invariant','convergence','uncertainty']},
  metric:{enum:['maxAbs','mae','rmse','bias','min','max','mean','sd','rms']},
  reference:schema({control:str,digest:str,citation:str}),ratio:number,sigma:str,multiplier:number,expected:number
},['id','output','column','unit','atol','kind']);
const example={id:str,name:str,parameters:obj};
const library=schema({id:str,version:str,documentation:str,
  modules:list(schema({id:str,source:str},['id','source'])),
  lock:schema({id:str,digest:str,python:str,packages:obj},['id','digest']),
  examples:list(schema(example,Object.keys(example))),
  tests:list(schema({...example,checks:list(test)},[...Object.keys(example),'checks'])),
  references:list(schema({title:str,citation:str,sha256:str},['title','citation'])),
  templates:list(schema({id:str,name:str,output:str,settings:schema(presentationFields)},['id','name','output','settings']))
},['id','version','documentation','modules','examples','tests','references','templates']);
const limits=schema({timeoutMs:pos,memoryMiB:pos,outputBytes:pos});
const natural={type:'integer',minimum:0};
const tracing={breakpoints:list(pos),watches:list(str),offset:natural,count:pos,maxEvents:pos};
const editor=schema({...tracing,layout:{enum:['below','beside']},highlight:flag,lineNumbers:flag,completion:flag,
  fontSize:{type:'number',minimum:10,maximum:32}});
const figure=schema({kind:{enum:['contour','surface','vector','covariance','distribution']},
  x:str,y:str,z:str,u:str,v:str,color:str,title:str,palette:{enum:['viridis','thermal','diverging','ocean']},
  width:pos,height:pos,levels:pos,bins:pos,azimuth:number,elevation:number,sigma:number,min:number,max:number,
  slice:natural,sliceBy:{type:['string','null']},selection:natural});
export const exchangeFormats=['arrow','parquet','hdf5','netcdf','npy','npz','mat','oem','aem','ipynb'];
const definition=schema({id:str,version:{const:1},name:str,description:str,engine:{enum:['python','transform','external']},
  editor,
  failurePolicy:{enum:['block','warn','allow'],description:'Response to failed checks anywhere upstream. Defaults to warn.'},
  defaults:schema({study:studySchema,limits,checkpointEvery:pos}),
  vectorBatch:{type:'integer',minimum:2,description:'Python batch cases per vector. Receives parameter arrays plus __caseIndices and __caseSeeds.'},
  source:str,spec:obj,packages:list(str),mode:{enum:['batch','stream']},seed:{type:'integer',minimum:0,maximum:4294967295},
  parameters:list(parameter),inputs:list(port),outputs:list(output),checks:list(test),library,rules:list(rule)},['id','name','version','engine','outputs']);
export const scienceFields={
  mode:{enum:['list','inspect','environment','validate','define','capture','run','open','retain','style','remove','reclaim','graph','link','refresh','detach','estimate','storage','purge','resume','plan','batch','patch','summary','compare','package','controls','verify','code','debug','show','figure','disclosure','encode','decode','controllerPlan','controllerRun','controllerApply'],
    description:'For custom Python step controllers see of_catalog guides python-controller. Plan or run by behavior ID. Preview then commit controllerApply with job and revision.'},
  dataOnly:flag,figure:{...figure,type:['object','null'],required:[]},format:{enum:[...exchangeFormats,'svg','png']},transfer:str,disclosure:str,includeCode:flag,
  datasetId:str,
  objectId:str,variable:str,arc:natural,
  source:{type:'string'},engine:{enum:['transform','python']},cursor:natural,highlight:flag,against:{type:'string'},
  debug:schema({...tracing,through:pos}),tab:{enum:['Definition','Plan','Results','Dependencies','Execution','Library','Figures','Exchange']},line:pos,
  testId:str,exampleId:str,
  edits:{type:'array',items:obj,description:'Ordered of_custom edits. Use capture, define, patch, style, remove, link or detach. No per-item commit, revision, job or execution.'},
  changes:{type:'array',minItems:1,items:schema({op:{enum:['set','remove']},path:str,value:{}},['op','path']),
    description:'Paths start at the saved definition. Use array IDs or zero-based indices. Example parameters.gain.value.'},
  otherRunId:str,otherOutput:str,otherId:str,
  all:flag,checkpointEvery:{...pos,description:'Save browser recovery records every N completed study cases, rounded up to a full vector group.'},
  focus:{...str,description:'Graph ID such as analysis:trend or wb:angle for impact and dependency paths.'},
  refresh:{...flag,description:'Run with an explicit upstream live-link refresh. Reuse current numerical values.'},
  column:str,row:{type:'integer',minimum:0},time:str,interpolation:{enum:['exact','linear','hold','nearest']},
  gapSeconds:{type:'number',minimum:0},
  id:{...str,description:'Analysis or dataset ID. Use runId for retained runs, job for session results.'},
  runId:str,output:str,job:str,name:str,definition,parameters:obj,
  dataset:{...obj,description:'Inline typed v1 dataset for capture. For large results use job.'},
  ...layout,columns:list(str),allowHistorical:flag,revision:str,study:studySchema,
  includeAxes:{...flag,description:'Explicitly include coordinate vectors when inspecting, plotting or sharing a dataset or selected output.'},
  commit:{...flag,description:'Omit or false for preview. Mutations require write and the current revision.'},
  useDefaultStudy:flag,limits,settings:schema(presentationFields)
};
export const description='Create portable scientific analyses. Prefer native of_run, then a transform. Use of_catalog section science for bindings. Preview then commit capture (job or dataset), define, retain (completed custom job), style or remove with revision and write. Run by id, or replay by runId with exact inputs. Python requires operator consent. Open a dataset, runId or completed custom job with output to create a typed job for of_results, of_design, of_publish or of_view. Never pass approval in arguments.';
export function scienceGuide(){
  return {id:'custom',name:'Scientific analysis',definition,
    instructions:[
      'Use list for current checks, storage and affected dependencies. Inspect runId for the historical run and its present assessment. A definition can set failurePolicy to block, warn or allow. A new run reuses eligible upstream values but checks current rules. Set useDefaultStudy:true for its saved study. Preview reclaim to see unreachable bytes, then commit at the same revision to free unused data.',
      'Use capture to retain a typed job as a named dataset or bind input.request to a Workbench run. Bind previous outputs with analysis and output. Limit data with columns.',
      'Use graph with optional focus analysis:ID or wb:ID for impact and staleness. For frozen quantities use of_publish. For a live quantity preview then commit link with new Workbench id, saved default runId, output and column. Include row for a constant or time, interpolation and gapSeconds for a series. Preview then commit detach with its Workbench id to freeze it.',
      'Run refresh with a Workbench link id, or run an analysis with refresh:true. Wait and retain the completed job to apply updated channels and outputs together. Rereading never authorizes Python.',
      'Preview memory with estimate. Set checkpointEvery on a study run. Inspect local checkpoints via storage. Resume by checkpoint id with fresh permission. Preview then commit purge with checkpoint id or all:true to clear local browser cache and checkpoints for the active project. Portable files remain intact.',
      'Use plan with an analysis id and optional edits before running. Check plan.valid, issues, costs, dependencies and required approvals. A batch applies the edits as one revision. Preview then commit at the same revision. For targeted changes use patch with changes such as [{op:"set",path:"parameters.gain.value",value:2}].',
      'Use summary for compact statistics by runId and output or dataset id. Use compare with otherRunId and otherOutput or otherId to show paired deltas (other minus first). Choose columns to limit the response.',
      'Use package with a definition containing library and no lock to preview a locked package. Inspect returned definition and digest, then define explicitly. Use package with saved id for history. Use run with id and testId or exampleId. Apply a reviewed template with style. A new package is never granted permission to execute.',
      'Use controls for built-in reference metadata. Add rules to a definition for series discrepancies, statistics, invariants, convergence and uncertainty. Use verify with a retained runId to recalculate checks from saved output pages. User-supplied references are always labeled user-reference.',
      'Use code with id or supplied source plus cursor for completions, syntax, cells and optional against text. Use show with saved id, tab or line only in live Follow mode. Patch editor for layout and breakpoints. Debug is an explicit, temporary browser Python job requiring operator approval. Use debug.through for cell prefixes, then of_wait and of_results for trace rows. No trace is automatically retained.',
      'Use figure on a dataset id or runId and output. Set figure parameters or use saved style with id figure/ANALYSIS/OUTPUT or figure/dataset/ID. Add format svg or png for a publication download. With dataOnly:true retrieve masked plotting data.',
      'Use disclosure with id or runId, output, format and optional columns, includeAxes and includeCode. Review preview before passing its digest as disclosure to encode with identical arguments. Download file via of_transfer. For import upload kind science, call decode with transfer, format and a new dataset id, then preview and commit with revision. Notebook import never executes cells.',
      'Use define then run, wait for of_job completion, inspect of_results and retain by job. A completed analysis exposes its first output. Select additional outputs with open.',
      'Save dashboard defaults with style and id output/ANALYSIS/OUTPUT or output/dataset/DATASET. Use of_view for live presentation. Reopening a result does not rerun the analysis.',
      'Use estimate to inspect study cases and peak memory. Study modes include grid, monteCarlo, latin, sobol, centralComposite, sensitivity, gradient, pattern and differentialEvolution. Adaptive search requires sequential evaluations of continuous parameters. Supply solver controls and count for its evaluation budget.',
      'An objective takes output, column and direction. Use statistic:rmse with aligned reference and optional weights for fitting. Alternatively supply unit and a workflow expression referencing parameters.ID, outputs.PORT.COLUMN, series.PORT.COLUMN and quality.PORT.COLUMN. Define shared study.functions. Constraints take min or max. additionalObjectives marks the feasible Pareto front. Inspect run.statistics for uncertainty and convergence.',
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
