// JSON-only descriptions are shared by MCP tools/list, the browser console
// and unattended clients. Specific command schemas are paged via of_catalog.
import {tradesTool} from './automation-trades.mjs';
import {comparisonTool} from './automation-comparison.mjs';
import {satelliteCatalogTool} from './automation-catalog.mjs';
import {estimateTool} from './automation-estimate.mjs';
import {engineeringTool} from './automation-engineering.mjs';
import {lunarTool} from './automation-lunar.mjs';
import {rfTool} from './automation-rf.mjs';
import {campaignTool} from './automation-campaign.mjs';
import {artifactTools} from './automation-artifacts.mjs';
import {workflowInput} from './workflow-schema.mjs';
import {scienceFields,description as scienceDescription} from './science-contract.mjs';
import {transformSchema} from './report-transform-schema.mjs';
import {contract} from './automation-contracts.mjs';
import {renderFields,liveViewFields} from './agent-camera.mjs';
import {rideMotionSchema} from './ride-motion.mjs';
import {plotSchema,traceOutline} from './plot-schema.mjs';
import {reportMapSchema} from './report-map.mjs';
import {anchors,panelActions,validRect} from './panel-layout.mjs';
import {queryFields,validationFields} from './automation-query.mjs';
const string=description=>({type:'string',minLength:1,description});
const enumeration=(...values)=>({type:'string',enum:values});
const int=(minimum,description)=>({type:'integer',minimum,description});
const object={type:'object'};
const job=string('Session job ID from the preceding operation. Look up available jobs with of_status.');
const revision=string('Current scenario revision returned by of_status. Required to change the scenario.');
const pagination={offset:int(0,'Zero-based start. Default 0.'),count:int(1,'Requested page size. Default 50. Follow next until null.')};
const previewRows=int(1,'Return this many first rows with metadata and quality in preview when complete. Continue with of_results at preview.next.');
const timeoutMs={type:'integer',minimum:0,maximum:2147483647,description:'Wait up to this many milliseconds. On timeout use of_wait with the returned job ID.'};
const utc={type:'integer',description:'UTC milliseconds since 1970-01-01.'};
const tools=[...artifactTools(),campaignTool(),rfTool(),tradesTool(),comparisonTool(),satelliteCatalogTool(),engineeringTool(),estimateTool(),lunarTool()];
function tool(name,scope,description,properties={},required=[]){
  tools.push({name,scope,description:'['+scope+'] '+description,inputSchema:{type:'object',properties,required,additionalProperties:false}});
}
tool('of_status','read','Start with compact:true for scenario, revision, grants, jobs, selection and visible windows in one read. Omit for workflow guidance and full job details.',{
  compact:{type:'boolean',description:'Small context snapshot. Use of_live for layers, camera and event history.'}
});
tool('of_live','read','Read Studio mode, operator selection, clock, camera, rideMotion (object rotation and source during a ride), layers, windows including hidden panels, and activity since an optional sequence. Use windows[].id and actions with of_windows. Refresh before editing.',{since:int(0,'Last activity sequence received')});
tool('of_view','write','Present results when the operator follows you. Use objectId or typed jobId for report/table/plot/dashboard or coverage. Use chart for a complete job plot (see of_catalog section charts), or flat series for one page. Set timeSec from scenario start. Use of_commands configureWorkspace for persistent layers and layouts.',{
  ...liveViewFields,
  window:enumeration('objects','properties','timeline','2d','3d','ride','coverage','report','table','plot','dashboard','dismiss'),
  motion:{...rideMotionSchema,description:'Only with window ride and objectId sat:ID. Saves this object’s display rotation in the active window. Omit to show existing motion. Read of_live.rideMotion. No change to analytical attitude.'},
  objectId:string('Graph object ID'),jobId:job,resultId:string('Saved output ID'),timeSec:{type:'number',minimum:0},
  latitudeDeg:{type:'number',minimum:-90,maximum:90},longitudeDeg:{type:'number',minimum:-180,maximum:180},zoom:{type:'number',exclusiveMinimum:0},
  revision
},['window']);
export const tabActions=[...panelActions,'compare','single','close','rename'];
tool('of_windows','write','Arrange the live workspace when Follow is enabled. Read of_live.windows for exact IDs, actions and state. Activate a view. Hide, show, minimize, restore, expand, reduce, dock, float, move or reset a panel, editor or result group. Reset without an ID resets UI panels only. Result tabs also support compare, single, move by index, close and session-only rename, and require run. Editors cannot be closed remotely. Use of_view to add results.',{
  action:enumeration('list',...tabActions),
  id:string('Full window ID from of_live. List with a session plot ID returns its current chart including user styles. Reuse with of_view placement replace or of_stream figure.chart. Omit to reset all UI panels.'),
  otherId:string('Second tab ID for compare.'),
  index:int(0,'New zero-based tab position for move.'),
  title:{...string('Session tab title for rename.'),maxLength:120},
  side:{...enumeration(...anchors,'fill'),
    description:'Dock position. Editors and results accept left, right, bottom or fill. Additional anchors are for panels.'},
  rect:{type:'array',minItems:4,maxItems:4,items:{type:'number',minimum:0,maximum:1},
    description:'[x,y,width,height] in viewport fractions from top left. Keep inside the viewport. Use with float or move, never with index. For a tab this positions the results group.'},revision
},['action']);
tool('of_render','export','Requires run. Render the isolated mission as PNG, animated PNG or WebM. Combine globe, map, geographic overlays, charts and tables in a dashboard. For plots use projection plot, job and chart as in of_catalog section charts. Use preview for PNG, of_stream file for verified bytes or of_stream start for SVG.',renderFields,['mode']);
tool('of_query','run','Summarize a typed job in the browser. Request exact percentiles or downsample to bucket extrema. Use of_transform first to filter, join, compare or group. Read of_results summary.stats.',queryFields,['job','column']);
tool('of_orbit_check','run','Screen a vehicle for model bounds, finite states, WGS84 clearance and epoch age. Check energy and angular momentum conservation only for two-body coasts. Read of_results summary.checks. Repeat at shorter steps before interpreting extrema.',{
  vehicle:string('Scenario sat: ID'),start:utc,end:utc,estimate:{type:'boolean'},
  stepSeconds:{type:'number',minimum:.001,description:'Sample interval, rounded to milliseconds. Default 60 seconds.'},
  minimumHeightKm:{type:'number',description:'WGS84 ellipsoidal height floor, default 0 km.'},
  maxEpochDistanceHours:{type:'number',minimum:0},invariantTolerance:{type:'number',minimum:0,description:'Relative drift from initial state. Default 1e-9.'}
},['vehicle']);
tool('of_validate','run','Check typed samples against limits, uncertainty margins, sampling, unit, frame and an aligned reference. Read of_results summary.checks. Also use of_precision for convergence and of_controls for independent baselines.',validationFields,['job','column']);
tool('of_session','write','Set the operator-visible objective and assumptions for this branch. Does not edit the scenario.',{
  revision,objective:{type:'string'},assumptions:{type:'array',items:string('Explicit engineering assumption')}
},['revision']);
tool('of_workflow','read','Validate or run a data-only workflow. Define reusable functions and map, filter or reduce arrays with expressions. Each step requires the same grants as a direct tool call. Use status, result and checkpoint with the returned id.',workflowInput.properties,workflowInput.required);
tool('of_wait','run','Wait up to 15 seconds by default, with progress. Set previewRows to read the first results in this call. Cancelling the wait leaves the job running.',{
  job,timeoutMs,previewRows
},['job']);
tool('of_custom','run',scienceDescription,scienceFields,['mode']);
tool('of_catalog','read','Search schemas, executable examples, Workbench operations, live objects and study axes. Query text matches identifiers and labels.',{
  section:enumeration('commands','kinds','operations','units','objects','inputs','outputs','request','examples','tools','transform','extension','science','specialists','sources','bindings','studyConfig','map','figure','charts','layers','guides'),
  query:{type:'string'},id:string('Exact action, kind, operation, unit, tool name or object ID.'),
  detail:enumeration('summary','full'),...pagination},['section']);
tool('of_new','write','Start an empty mission in the approved workspace. Replacing an existing live mission needs operator confirmation. Use a duration of at least 60000 ms.',{
  revision,name:string('Scenario title'),start:utc,end:utc,epoch:utc,mask:{type:'number',minimum:0,exclusiveMaximum:90}},['revision','name','start','end']);
tool('of_commands','read','Run version 1 Console commands as an atomic batch. inspect mode is read only. preview, validate or commit edits with write grant and revision. Computed requests also require run. Use of_run for long or paged output.',{
  mode:enumeration('inspect','validate','preview','commit'),revision,
  document:{type:'object',required:['version','commands'],additionalProperties:false,description:'Find action fields via of_catalog or nebula://reference/commands/<action>. Functions may substitute {$param:name} before command validation.',properties:{
    version:{type:'integer',enum:[1]},commands:{type:'array',items:{type:'object',properties:{
      action:{type:['string','object']},call:{type:'string'},args:object}}},
    args:object,functions:{type:'object',additionalProperties:{type:'object',required:['params','commands'],properties:{
      params:{type:'array',items:{type:'string'},uniqueItems:true},commands:{type:'array',items:object}}}},
    request:{type:['object','null'],properties:{id:{type:['string','object']},mode:{type:['string','object']},
      time:{type:['integer','object','null']},stepSeconds:{type:['number','object','null']},block:object,includeRun:{type:['boolean','object']}}}}}
},['mode','document']);
tool('of_library','read','Use Studio calculation tool files without reading the operator library. Extract a component or report by id. Verify a supplied tool, or bind its inputs to produce a new of_commands document. No edits until a reviewed batch is committed.',{
  action:enumeration('extract','validate','bind'),id:string('Workbench component or report ID'),tool:object,
  name:string('Portable tool name'),description:{type:'string'},expose:{type:'array',items:string('Additional graph input to expose')},
  labels:object,bindings:object,overrides:object
},['action']);
tool('of_terrain','run','Sample the local ETOPO relief tiles around a fixed point, every degree in azimuth at 2 to 180 km. Returns a proposed station constraints document for review through of_commands. Excludes nearby obstructions and buildings.',{
  id:string('Station ID, including point: prefix'),liftDeg:{type:'number',minimum:0,maximum:90}
},['id']);
tool('of_publish','write','Freeze a numeric column from a completed job as a reusable Workbench measurement or one row as a constant. Requires run. Use IDs from summary.table.columns. No display rounding. Series require a typed clock and explicit interpolation across gaps. Set allowHistorical only to publish an older result from this mission.',{
  mode:enumeration('preview','commit'),job,revision,id:string('New component ID'),column:string('Numeric column ID'),
  row:int(0,'Zero-based row. Supply only to publish one constant.'),name:string('Quantity name'),time:string('Clock column ID'),
  interpolation:enumeration('exact','hold','linear','nearest'),gapSeconds:{type:'number',minimum:0},allowHistorical:{type:'boolean'}
},['mode','job','revision','id','column']);
tool('of_reports','read','Manage Studio report styles and frozen evidence in the session. List with optional id for details. Use read with a frozen id to return a job. Write actions require mode preview or commit and revision. saveStyle requires report ID and name. bindStyle needs a saved id and role-to-object bindings. freeze requires a current sampled job and run grant, verifies values against its original inputs. offset/count can specify a subset. Remove by id.',{
  action:enumeration('list','saveStyle','bindStyle','freeze','remove','read'),mode:enumeration('preview','commit'),revision,job,...pagination,
  report:string('Report ID'),id:string('Style or snapshot ID'),name:string('New name'),bindings:object
},['action']);
tool('of_history','write','Undo or redo one committed batch. A stale revision is never overwritten.',{revision,direction:enumeration('undo','redo')},['revision','direction']);
tool('of_run','run','Run a report, grid, calculation, position, access or explanation. Prefer previewRows:5 to run, wait up to 15 seconds and read in one call. Without previewRows or timeoutMs returns immediately. Continue running jobs with of_wait.',{
  previewRows,timeoutMs,
  request:{type:'object',properties:{id:string('Object ID'),mode:enumeration('at','explain','run','intervals','routes'),time:utc,stepSeconds:{type:'number',minimum:.1,maximum:86400}},required:['id'],additionalProperties:false},
  fresh:{type:'boolean',description:'Skip reuse of an identical finished result.'},blockSize:int(1,'Report rows per worker batch. Default 2048.')
},['request']);
const numeric={type:'number'};
tool('of_passes','run','Compute the same geometric access or illumination intervals as the Studio Analysis panel. Access requires a station. Includes peak geometry or shadow state. No terrain mask, refraction or link constraints. Pass the completed job to of_results, of_design or of_stream.',{
  vehicle:string('Scenario vehicle sat: ID'),station:string('Target point: ID for access'),
  table:enumeration('access','lighting'),minElevation:{type:'number',minimum:0,exclusiveMaximum:90,description:'Geometric elevation mask in degrees. Defaults to scenario mask.'},start:utc,end:utc
},['vehicle','table']);
tool('of_precision','run','Run Studio convergence tests. Use mode sampling for a report or component ID (axis sample, event or both), integration for an advanced spacecraft and time, coverage for coverage:<id> (axis spacing, time or refine), or trade with a finished study job and axis. Inspect trade axes with mode axes. Use mode table with this precision job to access secondary tables. Use proposal with a job and fresh id to generate a refined coverage or report insert command.',{
  mode:enumeration('axes','sampling','integration','coverage','trade','table','proposal'),job,id:string('Workbench ID'),time:utc,
  axis:string('Refinement axis'),stepSeconds:numeric,eventStep:numeric,boundaryTolerance:numeric,uncertainty:{type:'boolean'},saveCells:{type:'boolean'},
  table:enumeration('rows','changes','events','cells')
},['mode']);
tool('of_controls','run','Run the same pinned external reference checks as Studio. These are controls, not an accuracy estimate for the current mission. Mode catalog lists suite IDs, thresholds, annual horizons and source fingerprints. For regression use validation with baseline set to an earlier validation job. Plan runs session checks immediately and can repeat a finite number of times while visible. Page history by job. Record creates a new metrics job with optional rescoring. Samples uses job, runId and metric for the latest full run. Profile exchanges portable Studio settings.',{
  mode:enumeration('catalog','validation','gmat','annual','plan','history','record','profile','samples'),baseline:job,job,...pagination,
  runId:string('Retained validation run ID from history'),metric:string('Metric ID from a validation record'),
  runs:int(1,'Explicit total checks including the first, required with repeat'),profile:{type:'object',description:'Studio settings JSON. Automatic runs default to off.'},
  options:{type:'object',additionalProperties:false,properties:{
    auto:enumeration('off','open','repeat'),minutes:{...int(5,'Repeat interval in whole minutes'),maximum:10080},keep:{...int(1,'Runs to retain'),maximum:30},
    selected:{type:'array',minItems:1,items:string('Suite identifier')},limits:object,frameLimits:object,regress:{type:'boolean'},allowancePct:numeric,label:{type:'string'},
    id:string('Annual reference case'),day:int(1,'Reference horizon in days'),refine:{type:'boolean'},maxStepSeconds:numeric,rtol:numeric,
    positionM:numeric,crossingMs:numeric,exactIgnition:{type:'boolean'},source:object}}
},['mode']);
tool('of_compute','run','Inspect compute preferences or set a temporary worker policy in the paired workspace. Setting preferences requires write permission and the current revision. No changes to device-wide settings. The Studio scheduler remains the upper bound. Estimate or run a mixed workload using mode mixed. Comparison requires a live Studio pane. Use table with the mixed job to read secondary results or oem to download an ephemeris with export permission.',{
  mode:enumeration('inspect','configure','reset','estimate','mixed','table','oem'),revision,job,table:enumeration('summary','grid','export','cancellation'),
  workload:{type:'object',additionalProperties:false,properties:{
    ...Object.fromEntries(['days','stepSeconds','hours','spacing','fps'].map(key=>[key,{type:'number',exclusiveMinimum:0}])),
    measureCancellation:{type:'boolean'},comparison:{type:'boolean'}
  }},settings:{type:'object',additionalProperties:false,properties:{
    engine:enumeration('auto','wasm','js','gpu'),parallel:enumeration('auto','always','never'),workers:int(0,'Worker count. Zero means automatic.'),
    tileSize:int(32,'Cells per batch'),cacheMiB:int(0,'Cache allowance'),scratchMiB:int(1,'Working set'),stateCache:int(0,'Orbit state count'),
    verify:{type:'boolean'},studyBatch:int(1,'Trade batch size')
  }}
},['mode']);
const scheduleTask={type:'object',required:['name','event'],additionalProperties:false,properties:{
  id:string('Stable task ID in a saved recipe'),name:string('Task name'),event:string('Availability condition or interval ID'),owner:{type:'string',description:'Spacecraft ID or pool'},
  station:{type:'string'},device:{type:'string'},priority:numeric,durationS:{type:'number',minimum:0,description:'Zero requests the entire window.'},
  powerW:numeric,rateMBs:{type:'number',description:'Positive generates data. Negative drains storage.'}
}};
const scheduleBudget={type:'object',additionalProperties:false,properties:{capacityWh:numeric,initialWh:numeric,reserveWh:numeric,chargeW:numeric,
  maxW:numeric,capacityMB:numeric,initialMB:numeric,guardS:numeric,stepS:numeric,chargeGate:{type:'string'},policy:enumeration('priority','deadline')}};
tool('of_schedule','run','Estimate or build an interruptible resource schedule with a recipe or saved source. Use list to inspect saved recipes. Use previewSave/save with name, recipe and source, previewRemove/remove with source. Editing needs write permission and revision. Bind live outputs via of_analysis with id resource-schedule. After completion use preview and commit with the job, prefix and revision to publish accepted intervals with write permission.',{
  mode:enumeration('estimate','run','preview','commit','save','previewSave','remove','previewRemove','list'),job,revision,
  name:string('Schedule name'),source:string('Saved schedule ID such as @schedule:ops'),taskIndex:int(0,'Optional task index. Omit for all scheduled activities.'),
  prefix:string('Unique ID prefix for the new scheduled windows'),recipe:{type:'object',required:['tasks'],additionalProperties:false,
    properties:{format:enumeration('orbital-field.resource-schedule.v1'),budget:scheduleBudget,tasks:{type:'array',items:scheduleTask,minItems:1}}}
},['mode']);
tool('of_coverage','run','Estimate or run a configured coverage definition using id coverage:<definition>. After completion read the table inventory in of_results. Use mode table and the original job to page another frozen table without rerunning.',{
  mode:enumeration('estimate','run','table'),id:string('Coverage definition object ID'),job,
  table:enumeration('summary','figures','targets','cells','timeline','intervals','assets'),
  cellIntervals:{type:'boolean',description:'Keep access intervals for individual grid cells as well as explicit targets.'}
},['mode']);
tool('of_analysis','run','Run a saved specialist study as an interruptible browser job. Discover request types under specialists, available inputs under sources. Read field metadata with of_results.',{
  request:object
},['request']);
tool('of_quantity','run','Create a frozen table from of_analysis. Use quantity for a value column or quantities for columns identified by path. Histories must share each UTC time. Constants repeat alongside histories. See of_results for paths.',{
  job,quantity:string('Quantity path, e.g. history/phaseSigmaNs'),quantities:{type:'array',minItems:1,uniqueItems:true,items:string('Quantity path')}
},['job']);
tool('of_bind','write','Add a specialist output as a named Workbench calculation. Requires run. Use the same request as of_analysis. Live channels reject stale inputs until refreshed.',{
  revision,mode:enumeration('preview','commit'),request:object,quantity:string('Quantity path from of_analysis'),id:string('New component ID'),name:string('Display label'),behavior:enumeration('live','frozen')
},['revision','mode','request','quantity','id','name','behavior']);
tool('of_refresh','write','Recompute stale live outputs. Omit ids to refresh all. Use of_catalog bindings to inspect states. Requires run.',{
  revision,mode:enumeration('preview','commit'),ids:{type:'array',items:string('Channel ID')}
},['revision','mode']);
tool('of_extension','run','Compile a data-only provider package in an isolated worker. Inspect the returned document and use of_commands preview then commit to install it. Discover of_catalog section extension.',{
  package:object,bindings:{type:'object',description:'Map each external input to a graph ID.'},action:enumeration('insert','replace'),previewTime:utc,
  budgetMiB:{type:'number',minimum:1},timeSeconds:{type:'number',minimum:0.01}
},['package']);
const figureSchema={
  type:'object',description:'Options for the complete SVG plot. The source design supplies defaults.',
  properties:{
    chart:plotSchema,
    name:{type:'string'},x:{type:'string',description:'Numeric horizontal field. Defaults to primary UTC or row index.'},
    overlay:{type:'boolean'},series:{type:'array',items:{type:'string'},minItems:1,uniqueItems:true},
    limits:{type:'array',items:{type:'number'},minItems:2,maxItems:2},
    columns:{type:'object',additionalProperties:{type:'object',properties:{
      color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},stroke:{enum:['auto','line','points','step','dash','both']},...traceOutline,
      weight:{type:'number',minimum:0.5,maximum:6},scale:{type:'array',items:{type:'number'},minItems:2,maxItems:2}
    }}}
  }
};
const inputDataset={type:'object',additionalProperties:false,required:['version','columns','rows'],properties:{
  version:{type:'integer',enum:[1]},name:string('Source label'),epoch:utc,time:string('Alignment column ID with increasing UTC epochs'),metadata:object,
  columns:{type:'array',minItems:1,items:{type:'object',required:['id'],properties:{
    id:string('Field ID'),name:textFieldSpec(),type:enumeration('number','scalar','time','boolean','text'),unit:textFieldSpec(),
    frame:textFieldSpec(),interpolation:textFieldSpec(),qualityColumn:textFieldSpec()}}},
  rows:{type:'array',items:{},description:'Rows as column-ordered values or objects keyed by field ID. Use null for missing values.'},
  quality:{type:'array',items:{},description:'Optional per-row cell flags, valid, excluded or missing.'}
}};
function textFieldSpec(){return {type:'string'}}
tool('of_design','run','Run a Report Designer command. Each source has one live Workbench request, completed typed job, or frozen dataset. Include allowHistorical for a superseded job. Dataset version 1 uses typed values and preserves metadata. Time joins require spec.align. Use of_catalog section transform for the shared schema.',{
  sources:{type:'array',minItems:1,items:{type:'object',properties:{
    id:string('Source alias'),request:{type:'object',properties:{id:string('Workbench ID'),mode:enumeration('at','explain','run','intervals','routes'),time:utc,stepSeconds:{type:'number',minimum:.1,maximum:86400}},required:['id'],additionalProperties:false},
    job,allowHistorical:{type:'boolean'},dataset:inputDataset,capture:string('Frozen attachment bound locally by the designer. Use dataset for portable scripts.')
  },required:['id'],oneOf:[{required:['request']},{required:['job']},{required:['dataset']},{required:['capture']}],additionalProperties:false}},
  spec:transformSchema(),view:{...figureSchema,properties:{...figureSchema.properties,map:reportMapSchema()},description:'Optional chart, map, table and export settings saved by Studio.'}
},['sources','spec']);
tool('of_transform','run','Preview or start a table from reports, grids, studies and other tables. Use of_catalog section transform for a schema and examples. Get column IDs from of_results summary.table.columns. Refer to secondary columns by alias.field. A job is frozen at its original revision.',{
  mode:enumeration('preview','run'),
  sources:{type:'array',minItems:1,items:{type:'object',properties:{id:string('Unique source alias'),job,
    allowHistorical:{type:'boolean',description:'Use the frozen table from an earlier revision of this project. Required for superseded inputs.'}
  },required:['id','job'],additionalProperties:false}},
  spec:transformSchema()
},['mode','sources','spec']);
tool('of_study','run','Estimate, start or resume a deterministic parameter study using the same planner and resume data as Studio. Discover valid dimensions in inputs and metrics in outputs. A resumable run retains one checkpoint per workspace scenario.',{
  mode:enumeration('estimate','start','resume'),
  recipe:{type:'object',description:'Study definition. Use explicit values for a grid. Each metric needs a statistic from outputs. Include at least one direction.',properties:{
    method:{type:'string',default:'grid'},seed:{type:'integer',minimum:0,maximum:4294967295},samples:int(1,'Draws for sampled methods'),
    dimensions:{type:'array',items:{type:'object',properties:{node:string('Input owner ID'),key:string('Parameter key'),values:{type:'array'},min:{type:'number'},max:{type:'number'}},required:['node','key']}},
    metrics:{type:'array',items:{type:'object',properties:{node:string('Output ID'),stat:string('Statistic key'),direction:{enum:['min','max','target',null]},relation:{type:'string'},threshold:{type:'number'}},required:['node','stat']}},
    stepSeconds:{type:'number'},eventStep:{type:'number'}},required:['dimensions','metrics']},
  transfer:string('Completed checkpoint upload ID. Use in resume mode instead of checkpoint.'),
  checkpoint:{...object,description:'Previously exported checkpoint for a matching, freshly imported mission.'},
  keep:{type:'boolean',description:'Keep checkpoints during this run. Default true.'},
  pauseAfter:int(1,'Pause after at least this many additional cases at a batch boundary.')
},['mode']);
tool('of_stream','export','Export a complete result without assembling all rows in memory. Requires run. Start with a typed source job. Poll or cancel through of_job. CSV and JSONL can also pause and resume in this session using the new job ID. SVG renders all rows with the design settings and optional figure overrides. Use spec.select for unit conversions. File returns an of_transfer download descriptor. JSONL includes typed rows, quality flags, scenario inputs and settings for each page.',{
  mode:enumeration('start','resume','file'),job:string('Start with a completed typed result from of_run, of_design, of_transform or another producer. Resume with the paused download ID. Request file with the completed download ID.'),format:enumeration('csv','jsonl','svg'),figure:figureSchema,
  pageRows:int(1,'CSV and JSONL start only. Rows per page, default 512.'),pauseAfter:int(1,'CSV and JSONL start or resume only. Pause after at least this many additional rows at a page boundary.')
},['mode','job']);
tool('of_job','run','Check progress, pause a resumable study or file export, cancel or forget a finished job. Resume with of_study or of_stream.',{job,action:enumeration('status','pause','cancel','forget')},['job']);
tool('of_results','run','Read frozen results, input revision, units and timing. For streaming jobs partial returns a snapshot of finished blocks while running.',{job,...pagination,partial:{type:'boolean'}},['job']);
tool('of_promote','write','Review or apply a design using its original zero-based case index. Requires run and matching inputs. The original remains undoable.',{job,index:int(0,'Case index'),revision,mode:enumeration('preview','commit')},['job','index','revision','mode']);
tool('of_transfer','read','Verified large transfers. Begin a project (write) or checkpoint (run) upload with byte length and SHA-256 hexadecimal digest. Append base64 chunks sequentially, finish, then use transfer with of_import or of_study. For chunked exports read bytes until next is null, verify SHA-256 and drop the transfer.',{
  action:enumeration('begin','append','finish','status','read','drop'),kind:enumeration('project','checkpoint','portable','reference','science'),transfer:string('Transfer ID'),
  bytes:int(0,'File length in bytes'),sha256:string('SHA-256 in hexadecimal'),offset:int(0,'Byte position'),count:int(1,'Bytes to read'),base64:string('Padded base64 of a chunk')
},['action']);
const toggle={type:'boolean'},textField={type:'string'},styleNumber={description:'Number or decimal string.'};
const exportStyle={type:'object',additionalProperties:false,description:'Portable Studio table preset. Select columns by zero-based index. Rows first and last are one-based within this page. Use count equal to job.total for sorting or filtering the full table.',properties:{
  format:enumeration('json','html','csv','tsv','txt'),title:textField,columns:{type:'array',items:int(0,'Column index')},
  labels:{type:'array',items:textField},header:toggle,precision:styleNumber,missing:textField,decimal:enumeration('.',','),grouping:enumeration('','auto','space'),
  perColumn:{type:'object',description:'Index to {notation,precision,time,unit}. Choose notation fixed, exact or scientific. Units must convert from the source.'},
  parseNumbers:toggle,showUnits:toggle,delimiter:enumeration(',',';','|','\t'),lineEnding:enumeration('lf','crlf'),bom:toggle,guard:toggle,
  time:enumeration('original','iso','seconds','utc','ms','elapsed','custom'),epoch:textField,pattern:textField,includeMeta:toggle,
  first:styleNumber,last:styleNumber,stride:styleNumber,field:styleNumber,contains:textField,low:styleNumber,high:styleNumber,
  sort:enumeration('source','asc','desc'),complete:toggle
}};
tool('of_export','export','Return local file contents. Project JSON is redacted unless private is true. Pass job to export the original scenario behind a result. Checkpoints and job files may contain private inputs and require run. Results are paged. CSV includes column headers on the first page. Use kind table with job and preset for Studio formatting. Each formatted page is a standalone file. For applied properties, require private true, set selection, and pass the original revision for each subsequent page. Layout wide compares objects. Coordinates and model settings may be sensitive.',{
  kind:enumeration('project','checkpoint','json','csv','audit','table','properties'),preset:exportStyle,
  revision,selection:{type:'object',additionalProperties:false,properties:{
    view:enumeration('properties','scenario','objects','dependencies','profiles'),
    ids:{type:'array',minItems:1,items:string('Object ID in desired order')},
    scope:enumeration('all','main','hardware','links','points','vehicles','results'),
    name:string('Filter by object name or ID'),search:string('Match property names, units and references'),
    layout:enumeration('long','wide')
  }},chunked:{type:'boolean',description:'Read the exported bytes using of_transfer.'},private:{type:'boolean'},job,...pagination
},['kind']);
tool('of_draft','read','Inspect the parameters.draft supplied by a private Recover drafts workflow. Omit index to list unfinished editors. Select a zero-based index for the uncommitted data. These are inert inputs. Review before converting to commands. No access to local browser storage.',{
  draft:{type:'object',properties:{version:{enum:[1]},updated:utc,selected:{},editors:{type:'array',items:{type:'object',
    properties:{title:{type:'string'},kind:{type:'string'},data:{}},required:['title','kind'],additionalProperties:false}}},
    required:['version','updated','editors'],additionalProperties:false},index:int(0,'Editor position'),...pagination
},['draft']);
tool('of_import','write','Open a scenario exported by of_export in the approved workspace, with a fresh identity.',{revision,text:string('Nebula Space Systems scenario JSON'),transfer:string('Completed project upload ID')},['revision']);
// Preserve the input definitions consumed by the specialist validators.
const advertised=tools.map(entry=>({...entry,...contract(entry)}));
export const automationTools=()=>structuredClone(advertised);
export function definition(name){return tools.find(t=>t.name===name)}
export function problem(code,message,path='',hint='Check of_catalog and correct the indicated field.'){
  return Object.assign(Error(message),{code,path,hint});
}
// A window's group and permitted actions come only from the connected tab.
// Check the whole request before activating, revealing or repositioning it.
export function windowTarget(args,windows){
  const {action,id,side,rect,index,otherId,title}=args;
  const fail=(path,message)=>{throw problem('INVALID_ARGUMENT',message,path,'Refresh of_live.windows for IDs and supported actions.')};
  const target=windows.find(w=>w.id===id);
  const resetAll=action==='reset'&&id===undefined;
  if(action!=='list'&&!resetAll&&!target)fail('id','Choose a window ID from of_live.');
  if(action!=='list'&&target?.actions&&!target.actions.includes(action))fail('action','This window does not support '+action+'.');
  const tab=target?.group==='tab';
  if(side!==undefined){
    if(action!=='dock')fail('side','Use side only with dock.');
    if(target?.group!=='panel'&&!['left','right','bottom','fill'].includes(side))
      fail('side','Editors and results dock left, right, bottom or fill.');
  }
  if(index!==undefined&&(!tab||action!=='move'||rect!==undefined))
    fail('index','Use index only to reorder a result tab. Omit rect.');
  if(rect!==undefined){
    if(!['move','float'].includes(action))fail('rect','Use rect only with move or float.');
    if(!validRect(rect))
      fail('rect','Use [x,y,width,height] with positive dimensions entirely inside the viewport.');
  }else if(action==='move'&&index===undefined)fail('rect','Provide a viewport rectangle or a tab index.');
  if(action==='compare'){
    const second=windows.find(w=>w.id===otherId&&w.group==='tab');
    if(!tab||!second||id===otherId||second.actions&&!second.actions.includes('compare'))
      fail('otherId','Choose a second accessible result tab.');
  }else if(otherId!==undefined)fail('otherId','Use otherId only with compare.');
  if(action==='rename'){
    if(!tab||!target.session||!title?.trim())fail('title','Supply a title for a session tab.');
  }else if(title!==undefined)fail('title','Use title only with rename.');
  return target;
}
export function checkArguments(tool,args){
  if(!tool)throw problem('UNKNOWN_TOOL','Unknown operation.','name','Call tools/list.');
  const fail=(path,msg)=>{throw problem('INVALID_ARGUMENT',msg,path)};
  const walk=(v,path)=>{
    if(v===null||typeof v==='boolean'||typeof v==='string'||Number.isFinite(v))return;
    if(Array.isArray(v)){v.forEach((x,i)=>walk(x,path+'['+i+']'));return}
    if(!v||typeof v!=='object'||Object.getPrototypeOf(v)!==Object.prototype)fail(path,'Use JSON data.');
    for(const [k,x] of Object.entries(v)){
      if(['__proto__','prototype','constructor'].includes(k))fail(path,'Unsafe key.');
      walk(x,path+'.'+k);
    }
  };
  walk(args,'arguments');
  function check(s,v,path){
    const type=v===null?'null':Array.isArray(v)?'array':typeof v;
    const allowed=Array.isArray(s.type)?s.type:[s.type];
    if(s.type&&!allowed.includes(type)&&!(allowed.includes('integer')&&Number.isSafeInteger(v)))
      fail(path,'Expected '+allowed.join(' or ')+'.');
    if(Object.hasOwn(s,'const')&&v!==s.const)fail(path,'Expected '+s.const+'.');
    if(type==='string'&&v.length>s.maxLength)fail(path,'Provide at most '+s.maxLength+' characters.');
    if(s.enum&&!s.enum.includes(v))fail(path,'Choose '+s.enum.join(', ')+'.');
    if(v?.length<s.minItems)fail(path,'Provide at least '+s.minItems+' items.');
    if(v?.length>s.maxItems)fail(path,'Provide at most '+s.maxItems+' items.');
    if(s.uniqueItems&&Array.isArray(v)&&new Set(v).size!==v.length)fail(path,'Choose distinct items.');
    if(s.pattern&&!new RegExp(s.pattern).test(v))fail(path,'Value does not match '+s.pattern+'.');
    if(v<s.minimum||v>s.maximum||v<=s.exclusiveMinimum||v>=s.exclusiveMaximum||v?.length<s.minLength)fail(path,'Value out of range.');
    if(type==='object'&&(s.properties||s.additionalProperties!==undefined||s.required)){
      for(const k of s.required??[])if(!Object.hasOwn(v,k))fail(path+'.'+k,'Missing '+k+'.');
      for(const k of Object.keys(v)){
        if(Object.hasOwn(s.properties??{},k))check(s.properties[k],v[k],path+'.'+k);
        else if(s.additionalProperties===false)fail(path+'.'+k,'Unknown field '+k+'.');
        else if(s.additionalProperties?.type)check(s.additionalProperties,v[k],path+'.'+k);
      }
    }
    if(type==='array')v.forEach((item,i)=>check(s.items??{},item,path+'['+i+']'));
  }
  check(tool.inputSchema,args,'arguments');
}
