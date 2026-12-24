// Mechanical discovery is deliberately separate from the human assessment.
// Re-running this file cannot silently classify a newly added action as supported.
import {readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import * as scripts from '../analysis.mjs';
import {geoKinds} from '../public/geography.mjs';
import {deviceKinds} from '../public/studio-devices.mjs';
import {automationTools} from '../public/automation-tools.mjs';
import {commandCatalog,operationCatalog} from '../public/command-catalog.mjs';
import {operations} from '../public/component-catalog.mjs';

const output=new URL('../output/Automation/inventory/',import.meta.url);
const bundled=new URL('../examples/bundled/Automation/inventory/',import.meta.url);
const root=new URL('../',import.meta.url);
const source=module=>readFileSync(new URL('public/'+module+'.mjs',root),'utf8');
const requireCheck=(condition,message)=>{if(!condition)throw Error(message)};
const words=s=>s?.trim()?s.trim().split(/\s+/):[];
const quoted=s=>Array.from(s.matchAll(/'([^']+)'/g),m=>m[1]);
const unique=values=>Array.from(new Set(values));
function between(text,start,end){
  const a=text.indexOf(start),b=text.indexOf(end,a+start.length);
  requireCheck(a>=0&&b>a,'Update the inventory reader for '+start);
  return text.slice(a+start.length,b);
}
// Match literal registries without evaluating fragments from browser code.
export function discoverStudio(){
  const studio=source('studio-actions'),main=source('studio');
  const menu=between(studio,'const dictionary={','function objects()');
  const labels=new Map([...menu.matchAll(/(\w+)\s*:\s*\[\s*'([^']+)'/g)].map(m=>[m[1],m[2]]));
  const paths=new Map([...labels.keys()].map(key=>[key,[]]));
  function reference(key,path){
    requireCheck(labels.has(key),'Unrecognized Studio command '+key+' at '+path);
    paths.get(key).push(path);
  }
  const sections=between(studio,'const menuSections={','function show(');
  let category;
  for(const m of sections.matchAll(/(\w+)\s*:\s*(?=\[)|\[('[^\[\]]+?')\]/g)){
    if(m[1]){category=m[1];continue}
    const [title,...keys]=quoted(m[2]);
    for(const key of keys)reference(key,category+' / '+title);
  }
  const context=between(studio,'function contextMenu(','let selection');
  for(const m of context.matchAll(/section\('([^']+)',\[([^\]]+)\]\)/g)){
    for(const key of quoted(m[2]))reference(key,'Selection / '+m[1]);
  }
  for(const m of between(main,'const toolbar={','};').matchAll(/(?:'([^']+)'|(\w+))\s*:\s*'([^']+)'/g)){
    reference(m[3],'Toolbar / '+(m[1]??m[2]));
  }
  const entries=Array.from(labels,([key,label])=>({key,label,paths:unique(paths.get(key))}));
  const objectText=between(studio,'function insert(initial=',"const kind=ctx.select");
  const kinds=[];
  for(const m of objectText.matchAll(/'([^']+)'\s*:\s*\{([^}]+)\}/g)){
    const values={};
    for(const row of m[2].matchAll(/\.\.\.(\w+)|(\w+)\s*:\s*'([^']+)'/g)){
      if(row[1]){
        const spread={geoKinds,deviceKinds}[row[1]];
        requireCheck(spread,'Review new Studio insertion group '+row[1]);Object.assign(values,spread);
      }else values[row[2]]=row[3];
    }
    for(const [key,label] of Object.entries(values))kinds.push({key,label,paths:['Insert object / '+m[1]]});
  }
  const methods=between(studio,'const methods=','const method=ctx.select');
  const methodKeys=unique([...methods.matchAll(/(\w+)\s*:\s*'[^']+'|methods\.(\w+)\s*=/g)].map(m=>m[1]??m[2]));
  requireCheck(entries.length>0&&kinds.length>0&&methodKeys.length>0,'Studio inventory is empty');
  return {entries,kinds,methodKeys};
}

const coverage=new Map();
// Routes describe the closest browser entry point. A partial route cannot
// substitute for the missing control documented in the limitation column.
function route(keys,status,browser,headless,scope,check){
  for(const key of words(keys)){
    requireCheck(!coverage.has(key),'Duplicate menu assessment '+key);
    coverage.set(key,{status,browser:words(browser),scripts:words(headless),scope,check});
  }
}
route('new','direct','of_new of_import','createScenario importScenario','Create a blank workspace or import a v1 project copy.','Compare UTC bounds, epoch, mask and record IDs on an empty mission and an imported one.');
route('save copy file','direct','of_export of_import of_transfer of_status of_portable of_templates','exportScenario importScenario','Save, copy and reopen named versions in session storage. Transfer redacted or private projects and retain Studio settings.','Round-trip a redacted and a private project. Verify private station coordinates appear only in the authorized file.');
route('projects','direct','of_portable of_templates','packProject inspectProject unpackProject','Inspect, import, export and remove session versions. The operator chooses local files and folders.','Import a package twice and compare version history, contents and privacy settings.');
route('templates','direct','of_templates','captureWorkspace restoreWorkspace','Save, instantiate and export a named template in the paired session.','Instantiate two projects from one template. Confirm independent IDs and retained defaults.');
route('recovery','direct','of_draft of_import','','Export one private working copy from Recover drafts. Import it in isolation and inspect pending editor fields. Local recovery records and discard stay under operator control.','Reload an edited orbit before applying it. Recover one draft and discard the other.');
route('live','ui','','liveContext','Switching from an isolated session to Live remains local to the operator.','Return to Live and reopen the project. Verify the simulation clock and saved workspace.');
route('catalog','direct','of_satellites of_history','catalogProposal pinProposal','Search an isolated feed snapshot. Review epoch and state deltas before pinning or replacing a record.','Pin a record, change the live snapshot, and confirm the project retains its original element epoch.');
route('undo redo','direct','of_history of_status','','History covers committed automation batches in the paired workspace.','Apply two edits. Compare the project after undo and redo, then reject a stale revision.');
route('panelLayout','direct','of_live of_windows','','Inspect and arrange live panels and tabs using advertised actions with Follow enabled. Panel reset preserves mission data.','Hide and restore panels, move a window and check its position after a resize. Reject edits after Follow is disabled.');
route('connectAI','ui','of_status of_live','','The operator chooses the provider, connection and grants. The paired agent can inspect capabilities and live state.','Deny access before pairing and after disconnect. Confirm an observer cannot apply edits or inspect an unrelated session.');
route('science','direct','of_custom of_catalog of_workflow of_wait of_results of_publish','','Create, review and retain typed scientific analyses. Python execution requires independent operator consent. External Python runs only through the local SDK.','Run the transform workflow, retain its typed output and reopen it without recalculation. Reject changed inputs and review each proposed scientific edit.');
route('propertyData','direct','of_export of_transfer describe inspect','','Export applied property rows or side-by-side values, with units, linked IDs, private selection, paging and Studio file presets.','Compare filtered Studio JSON with the client. Reject stale pages, unknown IDs and missing private-data consent.');
route('data','direct','of_export of_results of_transform of_rf describe inspect','reportCSV csvTable','Choose row bounds, order, display settings, rounding, timestamps, labels, unit conversion and file format for job tables, properties, effective profiles, directories and dependencies. Visible screen capture stays local.','Compare UTC, native and display units, missing rows, precision and headers across two pages.');
route('objectTemplates','direct','templates template impact','','Shared numeric defaults with explicit membership, override, reset and detach.','Apply a height template to two points. Override one, edit the default, reset it, then compare both heights.');
route('find browser','direct','of_catalog list inspect','buildGraph','Search registered objects and retrieve IDs.','Find two objects with the same label and confirm independent stable IDs.');
route('users dependencies','direct','inspect impact','buildGraph','Inspect input links, dependents and preserved evidence. Diagram layout is visual.','Change an input of a derived quantity and compare live consumers with preserved report versions.');
route('props inspector','direct','describe inspect editProperties set replace constraints','applyActions','Inspect ownership and editable fields. Patch native settings, references, graphics, devices, studies and local or inherited limits.','Inspect units and edit a native orbit input. Reject a read-only field and preserve all dependent links.');
route('scenario','direct','of_new of_status scenario configureWorkspace','createScenario','Editable epoch, period, clock, mask, name and calculation preferences.','Adjust the mask and epoch. Confirm only inherited dependents change.');
route('rename duplicate','direct','rename duplicate impact of_history','analysisRecipe','Use the same reviewed rename and owned-object copy operations as Studio. Preview the old and new IDs before committing.','Copy a spacecraft with linked equipment. Verify independent identity, object name and owned children.');
route('remove','direct','impact remove','','Remove independent graph objects after resolving users.','Try deleting a referenced point, then detach the consumer and retry.');
route('object insertMenu','direct','of_catalog insert','applyActions','All registered object classes have creation commands. Use the insertion crosswalk below.','Insert each class in a clean project and compare typed object identities.');
route('satellite','direct','kind:vehicle kind:ephemeris','createVehicle readOrbitFile','Orbit elements, Cartesian state, explicit TLE or OMM and uploaded orbit arc. Catalog lookup is a separate workflow.','Compare element epochs, propagator, frame and state vectors at three times.');
route('constellation','direct','kind:constellation','shellRecords','Generate a Walker-style shell and group. Edit generated members individually.','Build two planes of three vehicles. Verify phasing and six unique member IDs.');
route('point','direct','kind:point','stationFile importStation','Fixed points, ITRF stations and geometry definitions.','Compare geodetic coordinates, time-tagged waypoints and validity gaps.');
route('group','direct','kind:group','','Create a named membership list.','Build a mixed selection, change membership and confirm downstream group statistics.');
route('child','direct','kind:device kind:rfAntenna','','Attach a sensor, transmitter, receiver or antenna.','Verify parent identity, inherited availability and boresight for each child.');
route('access','direct','kind:access constraints of_run','conditionIntervals','Define access and evaluate intervals with lighting or additional conditions.','Check station mask, minimum duration, clipped entry, known gaps and contact boundaries.');
route('rfLink','direct','kind:rfLink of_run','rfPaths','A direct point-to-point link with a profile. Multihop routes are separate.','Compare the link margin and usable rate of a direct path at three elevations.');
route('rfAntenna','direct','kind:rfAntenna','','Install an RF antenna under a parent.','Compare antenna model, frequency and pointing on the shared parent.');
route('chain','direct','kind:chain of_run','rfPaths','Geometry, radio or adaptive chains with alternative paths. Request routes to compare intervals.','Construct two relay paths. Compare selected path and weakest hop during handover.');
route('rfEquipment','direct','kind:rfEquipment kind:rfLink kind:chain','','Reusable transmitter, signal, front end, receiver, channel and environment IDs.','Attach a front end and receiver to two paths. Change a shared loss once and compare both paths.');
route('formula','direct','kind:provider op:calculate','providerChannel','Checked expressions over declared references.','Combine watts and kilowatts, check scaling, and reject adding distance to power.');
route('workbench analysisMenu create','direct','of_catalog kind:component kind:provider kind:reduction','operations makeNode','Public Workbench operations and live reductions. Internal operation types require their own editors.','Evaluate a vector, its norm, a threshold and event duration. Verify unit and time consistency.');
route('fields','direct','providers bindQuantity describe','buildGraph','Browse quantities on graph objects and bind available fields by key.','Search elevation from a point to a satellite, then compare the bound value with a direct elevation node.');
route('import','direct','kind:provider','providerChannel','Pass a measured series as UTC and value pairs. Parse any local file before submitting it.','Interpolate valid samples, retain null gaps and reject repeated sample timestamps.');
route('designer','direct','of_design of_transform of_results of_export of_stream','','Run a saved report definition, combine sources, derive columns, filter rows and export a table.','Replay the exported design and compare row order, units, missing data, chart settings and statistics.');
route('specialist','direct','configureStudy of_analysis of_quantity of_bind of_refresh of_catalog','','Run supported specialist sources, inspect histories, bind a field live or frozen and refresh stale dependencies.','Change the input of a live and a frozen channel, verify staleness, refresh one and compare both revisions.');
route('explore','direct','providers bindQuantity inspect of_run of_quantity of_bind of_publish of_design','studyFields','Discover and bind quantities, publish full-precision job columns and compare in saved report designs.','Select two quantities and compare linked time, statistics and saved view dependencies.');
route('useQuantity','direct','providers bindQuantity of_quantity of_bind of_design of_run replayEdit','','Bind a component, event flag or scalar for derived calculations, reports, maps and study inputs.','Compare references and units on both axes after replay and reject incompatible frames.');
route('readout','direct','bindQuantity replayEdit configureWorkspace workspace','','Attach a quantity, display units, optional interval, precision and position to one viewer.','Seek across a boundary and compare a replayed window with the authored readout.');
route('inspectValue','direct','of_run','newEngine','Request an explanation with the calculation tree at an epoch.','Compare every input value, unit and source at the exact selected UTC.');
route('definition','direct','kind:coverage','coverageDefinition coverageInputs','Save coverage definitions, assets, settings and figures. Execution is a separate capability.','Build a definition with two assets, one target and simultaneous access of two. Inspect its inputs.');
route('coverage','direct','kind:coverage kind:output kind:grid kind:reduction of_coverage of_trades','runStudy runSweep','Native runs, frozen metrics, sweeps, station reservations and delivery policies.','Compare cell counts, area-weighted coverage, revisit intervals, longest gaps and simultaneous access.');
route('report plot','direct','kind:report kind:output of_run of_results of_design of_transform of_reports','reportBlocks reportCSV','Run named reports, reuse styles, compare sources and inspect filtered values. Render in the browser with linked selections.','Compare all samples including missing values across page boundaries and synchronized UTC selections.');
route('styles','direct','of_reports of_design kind:report','','Capture a named report style in the project. Use typed roles to bind it to other objects.','Rebind a dual-axis style to two compatible reports. Reject a unit mismatch.');
route('overlay','direct','of_results of_transform of_design configureWorkspace','compareReports','Open and close synchronized overlays. Review aligned sources and restore a saved comparison view.','Align runs with different sample grids, retain gaps and compare unit-converted residuals.');
route('freeze snapshots results','direct','of_reports of_results of_transform of_export','createReport exportReport importReport','Capture a verified report or a specific sample range. Reload the snapshot for comparison and export with the original provenance.','Edit the mission after a run. Check baseline provenance, reload and compare the original samples.');
route('study','direct','of_study of_job of_results of_promote of_export','labTradePlan solveLabTrade labTradeProject','Estimate, run, pause, resume and promote Workbench trials. Specialist campaigns remain separate.','Compare seeded case indices and metrics before and after a checkpoint. Reject promotion after editing an input.');
route('estimation','direct','tracking fitPriorForces frames kind:ephemeris of_estimate of_campaign of_arc','estimateTracking replayForecasts fitPriorForces orbitOem orbitCzml','Tracking, position-fit covariance and residuals, held-out prediction, estimated-orbit proposal and insertion, withheld forecast replay, OEM and CZML.','Use a withheld arc. Compare accepted and rejected observations, fitted state, holdout errors and export metadata.');
route('lunar','direct','of_lunar op:lunarOrbit op:lunarStation op:lunarRelayValue of_run','lunarRecipe analyzeLunar','Native lunar contacts, geometry and linked Workbench command generation.','Compare orbital altitude, station visibility, Earth relay clearance and eclipse boundaries.');
route('schedule','direct','of_schedule of_results of_transform','planSchedule scheduleCSV dispatchPolicies','Run a resource schedule and inspect conflicts or publish fixed intervals.','Compete two tasks for one antenna. Verify reservations, preemption and missed requests.');
route('engineering','direct','configureStudy of_analysis of_quantity of_bind of_engineering','engineeringExperiment engineeringDesign engineeringChanges promoteEngineeringDesign','Configure, compare and resume trial campaigns. Promote a reviewed design with a current preview token.','Compare seeded system margins, constraint failures and trial indices after resume.');
route('pnt','direct','configureStudy of_analysis of_quantity of_bind of_compare op:pntClock','pntAvailabilityCeiling','Configure receiver mounts and clocks. Compare multiple profiles, links and tracking quality.','Change antenna boresight and compare satellite counts, outage duration and timing uncertainty.');
route('vehicleSystems','direct','configureStudy of_analysis of_quantity of_bind of_compare op:vehicleValue','','Configure and compare multiple systems models, inspect step refinement and publish output.','Compare battery minima, thermal peaks, step convergence and published fields.');
route('radiation','direct','configureStudy of_analysis of_quantity of_bind of_compare of_transfer','','Generate decks, verify uploaded pairs, compare inputs and dose spectra. The official environment generator is external.','Compare dose by shielding depth, source versions and unavailable model handling for two orbits.');
route('rfSpectrum','direct','of_rf replayEdit of_results','','Seek a frequency frame, inspect pass intervals and export signal bins.','Compare occupied bands, visible pass selection and sampled frequencies.');
route('rfStudy','direct','of_rf replayEdit kind:rfLink of_run','rfStudyCost','Run native RF studies and build Workbench map definitions.','Compare station service area and trial outputs after changing antenna diameter.');
route('rfOperations','direct','of_rf replayEdit of_results','rfOperationsCost','Receiver operations, reference validation, linked gates and paired uncertainty.','Check reproducible draws, valid observation times and schedule constraints.');
route('precision','direct','of_precision of_results','','Sample and event convergence, trajectory accuracy, coverage and paired trade refinements.','Halve the time step and grid spacing. Compare changed cells and report extrema.');
route('validation','direct','of_controls of_results','annualReplay compareControl compareGmat','Run reference suites, configure finite visible-tab repeats, rescore retained records and inspect individual samples.','Compare named reference epochs with a documented tolerance and an intentionally failing limit.');
route('compute','direct','of_compute of_job','','Set a temporary worker policy, estimate and run the mixed workload, cancel and inspect grid, export and playback results.','Compare results at one and two workers. Verify cancellation and scoped checkpoint deletion.');
route('units','direct','of_catalog op:convertUnit requireInput configureWorkspace','','List and convert units and apply display preferences.','Convert a known distance, change display units and confirm native raw values remain unchanged.');
route('library','direct','of_library recipe assemble','componentTemplates instantiateTemplate','Extract a Studio tool or use a supplied tool file. Validate and bind its inputs. Personal storage stays on the device.','Save, rebind and replay a calculation with changed object IDs.');
route('console','direct','of_commands of_catalog','applyActions compileRecipe','Run versioned JSON and expanded scripts. Legacy text syntax is a separate console language.','Preview a recorded script, verify no writes, commit once and compare the result after undo.');
route('graphics','direct','workspace configureWorkspace','','Set linked marker presets, class and group rules, per-window layers and object overrides.','Edit two overlapping groups and confirm the same marker has different effective sizes in two windows.');
route('settings camera compare globe map','direct','workspace configureWorkspace','cameraAt captureWorkspace restoreWorkspace','Configure saved viewers, tracked objects, keyframes, map and globe layers and comparison cameras. Open a copy to display.','Set two views to the same time with different cameras. Restore them and compare target and transform.');
route('focus show hide pin timeline','direct','workspace configureWorkspace','','Set visibility, focus, timeline lanes, clock, signed playback and camera state. Open the saved copy to use the restored view.','Hide a point in one view only. Pin access and seek its first known entry.');
route('workspaces','direct','workspace configureWorkspace','captureWorkspace restoreWorkspace','Capture a named task with timeline, windows and active view. Restore it against the current mission.','Round-trip a layout with two documents and a collapsed panel.');
route('float next','direct','of_live of_windows','','Activate, float or dock an eligible result tab in a live session with Follow enabled. Other sessions retain their own tabs.','Open two results, float and restore one tab and switch focus. Verify attempts to modify another session’s tab fail.');
route('customize messages monitors tileTools tile reset','ui','','','Local panel placement, toolbar, automatic tiling, global layout reset or notifications.','Verify keyboard access, focus retention and undisturbed project contents.');
route('palette guide shortcuts','ui','of_catalog','','Local help, keyboard shortcuts and search UI. Catalog search provides programmatic discovery.','Find a known command, verify disabled-state guidance and return focus to its origin.');

const categoryFor={
  satellite:'satellite',constellation:'constellation',point:'point',group:'group',route:'point',area:'point',line:'point',volume:'point',
  sensor:'child',transmitter:'child',receiver:'child',antenna:'child',rfAntenna:'rfAntenna',rfEquipment:'rfEquipment',rfLink:'rfLink',
  chain:'chain',component:'workbench',coverage:'definition',output:'report'
};
// These are workflows behind the menus. Each needs a stable source marker
// and a runnable GUI fixture to extend. Fixture presence is not test evidence.
const specialists=[];
flow('customAnalysis','science','science-editor','Fit example','science-studio','direct',
  'of_custom of_workflow of_results of_validate','','Bind selected quantities or datasets to a versioned calculation and inspect numerical checks.',
  'Fit the five-point example. Compare the intercept, slope and RMS against 10, 2 and sqrt(0.8), with absolute tolerance 1e-10.');
flow('retainedAnalysis','science','science-results','Inspect source','science-studio','direct',
  'of_custom of_results of_design of_publish of_portable','','Review saved source and evidence, graph typed results and capture an output as a Workbench quantity.',
  'Open the retained percentile vector after disconnect. Compare with the independent notebook result and verify exact masks, frames and valid zero after publication.');
flow('linkedAnalysis','science','science-results','Publish quantity','science-live','direct',
  'of_custom of_run of_publish','','Trace live dependencies and freeze selected results.',
  'Use a fresh measurement to change 11 to 37, detach and verify that a later measurement of 91 leaves the channel at 37.');
flow('scienceRecovery','science','science-resources','Resume study','science-resources','direct',
  'of_custom of_job','','Estimate memory, inspect cache and resume an interrupted study.',
  'Cancel after the second case, resume using the checkpoint and compare with the uninterrupted result.');
flow('scienceStudies','science','science-study-editor','Study method','science-study-editor','direct',
  'of_custom of_wait of_results','','Set up objectives, constraints and design variables.',
  'Choose a threshold with the guided editor. Verify the optimum and feasible Pareto set through MCP.');
flow('sciencePlanning','science','science-plan-editor','Preview plan','science-plan','direct',
  'of_custom of_history','','Stage targeted edits and inspect memory, dependencies, failures and affected outputs before applying.',
  'Invalidate a preview by editing over MCP. Verify refusal and acceptance of an atomic batch.');
flow('scienceComparison','science','science-results','Calculate differences','science-plan','direct',
  'of_custom','','Summarize typed outputs and compare retained records.',
  'Check the sample count and paired difference. Reject incompatible inputs.');
flow('sciencePackages','science','science-package-editor','Review package','science-package-editor','direct',
  'of_custom of_wait','','Author and preview a locked library. Run by named example or test, retain history and reuse a template.',
  'Export a multi-file Python definition with references and checks. Verify the mean, historical run, tamper rejection and passive reopen.');
flow('scienceEvidence','science','science-evidence-editor','Verify saved outputs','science-evidence-editor','direct',
  'of_custom','','Review quality coverage, tolerances and checks against immutable reference data.',
  'Change a tolerance, recheck without running the calculation, and export the assessment.');
flow('scienceEditor','science','science-code-editor','Run through cell','science-code-editor','direct',
  'of_custom of_results of_windows','','Inspect source, step through an approved local trace and review array slices.',
  'Compare edits, choose a prefix, inspect a breakpoint and jump to an error. Leave the underlying calculation unchanged.');
flow('scienceExchange','science','science-exchange-panel','Preview disclosure','science-exchange','direct',
  'of_custom of_transfer','','Review coordinate sharing and exchange typed scientific datasets.',
  'Verify redaction, download reviewed files, preview and commit a local upload, then compare the measurements.');
flow('scienceFigures','science','science-figure-editor','Add linked plot','science-figures','direct',
  'of_custom of_transfer','','Plot linked slices of arrays and export a publication figure.',
  'Select a sample, link a second plot, inspect the saved style and verify SVG and PNG exports.');
flow('scienceConsent','science','science-consent','Allow this run','science-studio','ui',
  'of_custom','','The operator reviews the exact Python execution. A tool can request a run and cannot grant approval.',
  'Decline the first request and verify no runtime download. Review a new request, then verify replay and recovery never restore permission.');
function flow(key,parent,module,marker,fixture,status,browser,headless,scope,check){
  specialists.push({key,label:marker,parent,module,fixture,status,browser:words(browser),scripts:words(headless),scope,check});
}
flow('inheritance','objectTemplates','object-template-panel','Object templates','object-browser','direct','templates template','','Bulk numeric updates, assignment, overrides, reset and detach for compatible objects.','Assign vehicles with matching units, override one and confirm an invalid bulk assignment rolls back all changes.');
flow('versions','projects','studio-library','Preview new version','automation-projects','direct','of_portable of_transfer','','Create a version in the paired workspace. Export it to Studio and open a version saved by the user.','Compare stored settings and reject requests for an unshared operator save.');
flow('overlayControl','overlay','studio-documents','Overlay reports','workspace-controls','direct','configureWorkspace of_design','','Configure an overlay and its time selection. Undo or close it without changing source data.','Compare the Studio overlay CSV with aligned report rows and reject incompatible units.');
flow('studyRf','specialist','specialist-panel','Study outputs','specialist-rf','direct','of_analysis of_bind of_refresh of_quantity','','Bind RF receiver operations, spectrum, trade and campaign outputs.','Change a transmitter and compare refreshed results with a frozen channel and the previously published report.');
flow('svgFigure','designer','report-designer','Plot SVG','report-designer','direct','of_design of_stream of_transfer','','Export a complete source as SVG in a browser worker. Choose axes, line styles and numeric channels.','Compare a styled graph with a paired replay, including all rows outside the current page.');
flow('studyDesign','specialist','specialist-panel','Report Designer…','specialist-panel','direct','of_quantity of_design','','Attach a selected history directly to the shared designer.','Choose a PNT clock series and compare aligned times and values in a second table.');
flow('exportDesign','designer','studio-export','Report Designer…','report-input','direct','of_design of_results','','Attach Studio export data or a completed workflow result to a design.','Join a frozen fit against the same exported table, then replay the portable script in a clean session.');
flow('pairedDesign','designer','automation-panel','Open in Report Designer','automation-stream','direct','of_design of_results','','Review a completed agent job as a frozen table in a copy of the original mission.','Compare the agent rows and quality flags with the operator download.');
flow('exportResume','designer','report-designer','Pause export','automation-stream','direct','of_stream of_job of_transfer','','Pause a file and release its worker. Resume on an immutable source, with a digest of the finished file.','Edit the mission between pause and resume. Compare the SHA-256 with an independently paged CSV.');
flow('reportDesign','designer','report-designer','Run design','report-designer','direct','of_design of_transform of_results','','Save and replay report designs over live sources or frozen result tables.','Compare raw and transformed values and unit conversions for the exported GUI design.');
flow('bind','specialist','specialist-panel','Bind output','specialist-registry','direct','of_analysis of_quantity of_bind of_refresh','','Publish live and frozen fields and recompute stale dependencies.','Verify two sources, stale refusal, preserved frozen samples and one refresh.');
flow('pair','console','automation-panel','Pairing code','script-editor','ui','of_status','','The person at the browser chooses the workspace and grants. Operators must retain this control.','Reject an expired code, test denial without write access and revoke a live grant mid-job.');
flow('script','console','script-editor','Expand calls','script-editor','direct','of_commands replayEdit','applyActions','Parameterized commands and recorded edits can be submitted as JSON.','Run a recorded script in a clean project, compare all selected IDs and check a failed hash precondition.');
flow('workflow','console','automation-workflow-panel','Run a workflow','automation-workflow','direct','of_status of_commands of_job of_results','','Run versioned tool calls against an isolated session. Step through jobs, inspect full outputs, open a reviewed project copy.','Read a workflow on a fresh launch, verify its exported result, then run a changed parameter without mutating the active mission.');
flow('extensions','console','extension-panel','Check package','extension-composition','direct','of_extension of_commands of_study kind:provider','readExtension compileExtension commandFor','Compile a local composition package, review the commands and commit under a separate write grant.','Install a checked formula package. Verify missing dependencies and incompatible versions stop execution.');
flow('portable','file','portable-dialog','Prepare','portable-project','direct','of_portable of_transfer','packProject inspectProject unpackProject','Inspect and open a verified archive or export with a checkpoint.','Round-trip required resources and reject a missing or hash-mismatched attachment.');
flow('sequence','satellite','mission-sequence-editor','+ Repeat block','mission-sequence','direct','kind:vehicle op:missionMass op:missionWindow','normalizeSequence sequenceSteps','Use the vehicle sequence definition and Workbench outputs.','Compare event times, impulse count, mass discontinuities and fuel after repeated burns.');
flow('targeting','satellite','mission-target-editor','Solve goals','mission-targeting','direct','of_campaign of_commands','','Solve a sequence and preview corrected inputs. Only a successful current solution can be promoted.','Solve a rendezvous against a target orbit. Compare final position error, fuel and iteration history.');
flow('calibration','satellite','force-calibration-panel','Effective density scale','force-calibration','direct','fitPriorForces kind:vehicle','parseCalibrationWeather fitPriorForces','Estimate corrections on prior data. Apply reviewed changes explicitly in the vehicle specification.','Verify the observation cutoff, re-estimated drag scale and residuals on a separate holdout arc.');
flow('tracking','estimation','tracking-panel','Estimate from stations','tracking-estimation','direct','tracking','readTracking estimateTracking trackingCsv','Submit arcs and examine the returned prediction and residuals.','Compare accepted observations, withheld station count and prediction errors with matching settings.');
flow('forecast','estimation','estimation-panel','Forecast replay','estimation','direct','of_campaign of_transfer','replayForecasts forecastCsv','Compare withheld reference arcs at independent forecast horizons.','Compare independent 1, 3 and 7 day errors and retain unavailable dates.');
flow('arcExport','estimation','estimation-panel','Export orbit OEM','frame-metadata','direct','of_arc of_transfer','orbitOem orbitCzml writeOrbitFile','Generate OEM or CZML in a browser worker with frame metadata.','Round-trip an OEM trajectory. Compare epoch, frame and vectors to a declared tolerance.');
flow('propertyEdits','props','studio-properties','Properties','property-edits','direct','inspect editProperties of_commands','','Read source and effective limits. Reset a single marker without clearing independent overrides.','In a paired session change an inherited mask and marker, restore the marker in Studio and verify the range limit remains intact.');
flow('terrain','props','studio-properties','Build from local terrain','station-coverage','direct','of_terrain constraints of_commands','','Prepare local terrain horizon in a worker. Review constraints and commit against the same station revision.','Calculate a mask on irregular terrain and compare pass boundaries at a blocked azimuth.');
flow('grid','explore','studio-study','Map','studio-spatial','direct','kind:grid of_run of_results','','Evaluate a named spatial grid and retrieve its rows.','Compare the four grid corners and ensure one altitude layer cannot overwrite another.');
flow('evidence','coverage','studio-study','Freeze copy','specialist-registry','direct','of_publish kind:reduction kind:provider','studyFields publishResultColumn','Select typed time samples by column ID or one constant. Frozen evidence keeps its origin and never follows later edits.','Edit a source orbit and compare the new live statistic with the preserved frozen sample and provenance.');
flow('coverageSweep','coverage','coverage-editor','Try a shell study','coverage-constellation','direct','of_trades of_job of_transfer','coverageExperiment runSweep','Sweep real coverage cases. Pause at case boundaries and resume a verified checkpoint.','Compare a six-member shell against twelve members for both one- and two-satellite access.');
flow('reservations','coverage','delivery-editor','Station reservation','coverage-stages','direct','of_trades','deliveryProblem','Use dispatch inputs and inspect resource capacity, conflicts, contact windows and ledger tables.','Reserve a station across a contact and verify delivered data and residual backlog.');
flow('dispatch','coverage','delivery-planning-view','Run exact reference','dispatch-journey','direct','of_trades','compareDeliveryPolicies','Compare delivery policies and a small exact reference plan.','Compare the greedy result with the exact small-case optimum and inspect lost deliveries.');
flow('resourceSchedule','schedule','studio-schedule','Update schedule','named-schedules','direct','of_schedule of_analysis of_quantity of_bind of_refresh','','Save, review, update and remove named recipes with stable task IDs. Bind durations, reservations and pooled resource histories.','Compare a changed duration and opportunity, refresh linked metrics and retain the earlier result.');
flow('studyChart','designer','study-outputs','Open selection','study-charts','direct','of_quantity of_design of_stream','','Send multiple columns on a common clock from a specialist window into the designer.','Compare task occupancy and post-task guard at a shared UTC boundary. Verify held interpolation in exported SVG.');
flow('planner','schedule','studio-schedule','Build schedule','schedule','direct','of_schedule','planSchedule scheduledFields scheduleCSV','Solve resource conflicts and publish accepted windows back to the Workbench.','Compare task priority, resource overlap and generated intervals against the same saved recipe.');
flow('lunarRecipe','lunar','lunar-panel','Commands JSON','lunar','direct','kind:component op:lunarOrbit op:lunarStation kind:report','lunarRecipe','Lunar geometry generated as a v1 document is reusable in the paired workspace.','Use the GUI command file and compare every contact column at the station and relay.');
flow('engineeringCampaign','engineering','engineering','Compare designs','engineering','direct','configureStudy of_analysis of_engineering','engineeringExperiment engineeringDesign','Seeded campaign, trial tables, checkpoint replay, revision checks and explicit design promotion.','Compare a two-design mission at a fixed seed. Interrupt after a completed batch and verify no duplicate trials.');
flow('pntComparison','pnt','pnt','Compare studies','pnt-mount','direct','of_compare configureStudy of_analysis of_quantity op:pntClock','pntAvailabilityCeiling','Receiver configurations, uncertainty and link diagnostics share the native worker.','Compare nadir and zenith antenna placements at the same orbit, noise seed and clock stability.');
flow('radiationPair','radiation','radiation','Load AE9 + AP9 pair','radiation','direct','of_compare of_transfer configureStudy','','Validate paired environment files against the mission positions and inspect spectral residuals before saving.','Compare requested quantiles, shield curves and material units. Check missing model errors.');
flow('vehicleResolve','vehicleSystems','vehicle-systems','Publish fields','vehicle-systems','direct','configureStudy of_analysis of_quantity of_bind op:vehicleValue','','Run an installed spacecraft model and publish selected output channels.','Run thermal and power at two step sizes. Inspect downstream units and the linked report.');
flow('rfRoute','chain','studio-chains','Add alternative route','instrument-chain','direct','kind:chain kind:rfEquipment of_run','rfPaths','Create multiple adaptive paths and request per-route service intervals.','Fail one route and compare alternate path selection, lock time and the limiting hop.');
flow('rfProfile','rfLink','studio-link-panel','Apply profile','rf-profile','direct','kind:rfLink of_rf of_export','','Run native pass budgets, review per-carrier rows and export signal checks.','Edit transmitter power, frequency and bandwidth. Compare all signal rows during a common pass.');
flow('rfCoverage','rfStudy','rf-studio','Run RF study','rf-study','direct','of_rf of_run','rfStudyCost','RF study execution and linked Workbench maps.','Compare grid maxima and station margins for multiple links at a fixed epoch.');
flow('rfSpectrumFrame','rfSpectrum','rf-spectrum-panel','Fit receiver band','rf-spectrum','direct','of_rf of_results of_export','','Seek by UTC and export bins from a resolved RF chain.','Inspect valid FFT bins, bandwidth and units at the same UTC before and after a filter change.');
flow('rfCampaign','rfOperations','rf-operations','Run paired study','rf-operations','direct','of_rf of_results','rfOperationsCost','Run a seeded paired receiver study, review full draws and compare operations.','Compare trial order, random draws and reported differences with a fixed seed.');
flow('styles','report','studio-manager','Set X','report-composer','direct','of_reports kind:report of_design','','Capture the chart definition and role bindings. Reuse it in another report or start a transformed comparison.','Compare X/Y selection, axis ranges, unit scaling and omitted points on a filtered plot.');
flow('streamReport','report','studio-documents','Stream…','report-stream','direct','kind:report of_run of_results of_export','reportBlocks reportCSV','Paged report rows and first-page CSV headings.','Compare first, last and boundary rows at page size seven and verify CSV header placement.');
flow('exportPreset','data','studio-export','Save preset','studio-export','direct','of_export','csvTable','Save settings as JSON from Studio and replay as a table export preset on the same columns.','Export a range using a custom delimiter, rounded units and missing value token. Reapply after reload.');
flow('studyResume','study','lab-trade-panel','Run study','lab-trade','direct','of_study of_job of_results of_export of_promote','labTradePlan labTradeProject','Workbench jobs support checkpointing, case pages and promotion by index.','Interrupt after one batch, resume and compare all case IDs and values with a continuous run.');
flow('convergence','precision','studio-precision','Save refined coverage','coverage-refinement','direct','of_precision of_results of_commands','','Compare grid decisions and numerical resolution. Review refined report or coverage definitions as ordinary insert commands.','Compare grid refinement maps and the source IDs attached to a saved result.');
flow('validation','validation','validation-panel','Schedule checks','automation-validation','direct','of_controls','','Schedule a finite session plan, page the retained history and compare selected reference samples.','Change one threshold, run the control twice and confirm consistent classification on replay.');
flow('annual','validation','annual-panel','Run control','validation-dashboard','direct','of_controls of_results','annualReplay compareControl','Run annual controls and inspect typed day-by-day residuals.','Compare the selected annual controls and report their maximum residual.');
flow('gmat','validation','gmat-panel','Show diagnostics','gmat-checks','direct','of_controls of_results','compareGmat','Compare against the supplied GMAT reference with configurable thresholds.','Check frame conventions, input hashes and along-track differences at each common time.');
flow('compute','compute','compute-panel','Run mixed load','automation-benchmark','direct','of_compute of_job of_transfer','','Compare cold and warm grid and ephemeris workloads. Optionally measure an existing comparison pane.','Start a report during a grid run. Cancel one job and verify resource recovery and unchanged results.');
flow('camera','camera','studio-camera','Capture at clock','studio-scenes','direct','workspace configureWorkspace','cameraAt','Store keyframes and tracking, query the interpolated camera at a scenario time.','Store two camera states, seek between them and compare the interpolated position and orientation.');

const layoutSources=['studio-actions','studio','studio-properties','studio-browser','studio-explore','studio-export',
  'studio-manager','studio-documents','studio-inspect','studio-timeline','studio-workspace','studio-registry','studio-guide','script-editor',
  'studio-study','studio-spatial','calculation-library','studio-data-tools','studio-catalog','rf-equipment-editor',
  'studio-library','portable-dialog','studio-devices','studio-chains','mission','coverage-editor','lab-trade-panel',
  'panel-layout','automation-panel','science-editor','science-results','science-consent','science-dependencies','science-resources',
  'science-plan-editor','science-study-editor','science-package-editor','science-evidence-editor','science-code-editor',
  'science-figure-editor','science-exchange-panel'];
const sorted=items=>[...items].sort();
function buttons(module){
  // Dynamic labels are deliberately outside the count.
  const result=Array.from(source(module).matchAll(/\b(?:btn|button|tab|action|addButton)\([^,\n]+,\s*['"]([^'"\n]{2,80})['"]/g),m=>m[1]);
  return sorted(new Set(result));
}
function counts(rows){
  return Object.fromEntries(['direct','partial','gap','ui'].map(status=>[status,rows.filter(r=>r.status===status).length]));
}
function sameKeys(values,expected,label){
  const a=new Set(values),b=new Set(expected);
  requireCheck(a.size===values.length,'Duplicate '+label);
  const changed=[...a].filter(k=>!b.has(k));
  const removed=[...b].filter(k=>!a.has(k));
  requireCheck(!changed.length&&!removed.length,label+' assessment needs review. Added ['+changed+'] removed ['+removed+']');
}
export function operationInventory(){
  const {entries,kinds,methodKeys}=discoverStudio();
  sameKeys(entries.map(e=>e.key),coverage.keys(),'Studio commands');
  sameKeys(kinds.map(e=>e.key),Object.keys(categoryFor),'Object classes');
  const v1=commandCatalog(),tools=automationTools().map(t=>t.name);
  const actions=v1.commands.map(c=>c.action),insertions=v1.kinds.map(k=>k.kind);
  const components=operationCatalog(operations).map(r=>r.op);
  const routes=new Set([...tools,...actions,...insertions.map(k=>'kind:'+k),...components.map(k=>'op:'+k)]);
  const rows=[];
  for(const entry of entries){
    requireCheck(entry.paths.length,'Unlinked command '+entry.key);
    rows.push({group:'menu',...entry,module:'studio-actions',...coverage.get(entry.key)});
  }
  for(const entry of kinds){
    const parent=categoryFor[entry.key];
    const view=entry.key==='output'?{status:'direct',browser:['kind:output','of_coverage'],scripts:[],
      scope:'Define coverage curve, figure map and table windows. Query frozen values using their coverage definition.',
      check:'Open all three kinds and check the selected figure, raw cell and curve values and settings on restore.'}:coverage.get(parent);
    rows.push({group:'object',...entry,module:'studio-actions',parent,...view});
  }
  const tests=new Set(readdirSync(new URL('tests/',root)));
  for(const item of specialists){
    const {module,parent,label,fixture}=item;
    const menu=entries.find(k=>k.key===parent);
    requireCheck(menu,'Unrecognized specialist parent '+parent);
    requireCheck(source(module).includes(label),'Review specialist anchor '+module+' / '+label);
    const path=fixture+'.browser.mjs';
    requireCheck(tests.has(path),'Review missing GUI test anchor '+path);
    rows.push({group:'workflow',...item,paths:[...menu.paths],fixture:'tests/'+path});
  }
  for(const row of rows){
    requireCheck(row.status!=='direct'||row.browser.length,'Direct entry needs a browser route '+row.key);
    for(const name of row.browser)requireCheck(routes.has(name),'Unknown browser route '+name+' on '+row.key);
    for(const name of row.scripts)requireCheck(Object.hasOwn(scripts,name),'Missing analysis.mjs export '+name+' on '+row.key);
  }
  const panels=sorted(new Set([...layoutSources,...specialists.map(s=>s.module)]));
  const surface={
    publicComponents:components,internalComponents:Object.keys(operations).filter(k=>operations[k].internal),
    actions,insertions,tools,objectMethods:methodKeys,
    consoleVerbs:unique([...source('studio-script').matchAll(/\bcmd\s*===\s*'(\w+)'/g)].map(m=>m[1])),
    headlessExports:Object.keys(scripts),
    workers:sorted(readdirSync(new URL('public/',root)).filter(f=>f.endsWith('-worker.mjs'))),
    literalButtonLabels:Object.fromEntries(panels.map(k=>[k,buttons(k)]))
  };
  return {
    version:1,
    basis:'Source-derived assessment of Studio and the browser session. Live layout controls require Follow. Planned GUI comparisons need paired execution.',
    legend:{
      direct:'A dedicated public route exists for the stated operation. Functional equivalence still requires the specified comparison.',
      partial:'Some inputs, results or substeps are accessible. A full workflow cannot be issued through the stated route.',
      gap:'No dedicated browser-session route was identified. A headless function alone does not provide it.',
      ui:'Operator-facing authorization, navigation or local interface behavior. These rows remain visible for review.'
    },
    totals:Object.fromEntries(['menu','object','workflow'].map(k=>[k,counts(rows.filter(r=>r.group===k))])),
    rows,surface
  };
}

const quote=value=>'"'+String(value??'').replaceAll('"','""')+'"';
function csv(rows){
  const columns=['group','key','label','paths','status','browser','scripts','scope','check','module','fixture'];
  return [columns.join(','),...rows.map(r=>columns.map(k=>quote(Array.isArray(r[k])?r[k].join(' | '):r[k])).join(','))].join('\r\n')+'\r\n';
}
function summary(inventory){
  const {totals,legend,surface,rows}=inventory;
  const table=Object.entries(totals).map(([group,n])=>'| '+[group,...Object.values(n)].join(' | ')+' |');
  return [
    '# Studio and automation inventory','',
    'Review the [workflow crosswalk](operation-matrix.csv) or load [inventory.json](inventory.json) for exact Studio paths, browser routes, scripts, scope and a proposed comparison per row. A row records the interface identified in source. The status does not certify a GUI run or numerical equivalence.','',
    '| Surface | Direct | Partial | Gap | Local UI |','| --- | ---: | ---: | ---: | ---: |',...table,'',
    'Menu commands include contextual selection actions and toolbar aliases. Object rows inspect the Insert object dialog. Workflow rows identify deeper controls, so totals overlap across surfaces. Do not sum them into a percentage of application coverage.','',
    ...Object.entries(legend).map(([status,text])=>'- **'+status+'** '+text),'',
    'The browser column uses of_ names for session tools, bare verbs for v1 commands, kind: for insert specifications and op: for public Workbench component operations. A route is the closest entry point for the stated scope. The scripts column lists related exports of analysis.mjs for comparison only. Those helpers never authorize a remote calculation. Generic replayEdit is counted as a settings transfer, never as a solver.','',
    '## Gaps to investigate first','',
    ...(rows.some(r=>r.status==='gap'||r.status==='partial')?
      rows.filter(r=>r.status==='gap'||r.status==='partial').map(r=>'- **'+r.label+'** '+r.scope+' '+r.check):
      ['All listed mission operations have a public route within the scope shown. Check new dynamic controls and alternate paths first. The '+totals.menu.ui+' local menu entries, pairing and Python approval stay with the operator.']),'',
    '## Scientific analysis and live controls','',
    'The tests in tests/science-workflow.test.mjs exercise the shared workflow through the browser command handler, including review, recovery and undo. tests/result-channel.test.mjs checks typed publication. sdk/test_science.py compares sample statistics with local NumPy. tests/agent-live.test.mjs and tests/panel-layout.test.mjs exercise panel authorization and placement. Inspect tests/science-studio.browser.mjs and tests/panel-layout.browser.mjs for the separate GUI comparisons.','',
    '## Drift and verification','',
    'The scan identified '+surface.tools.length+' session tools, '+surface.actions.length+' v1 actions, '+surface.insertions.length+' insert kinds, '+surface.publicComponents.length+' public Workbench operations and '+surface.workers.length+' worker modules. Literal button labels from '+Object.keys(surface.literalButtonLabels).length+' selected modules provide an additional change signal. Dynamic forms, conditional controls and workflows absent from these modules need manual review.','',
    'Run ~node --test tests/operation-inventory.test.mjs~ before refreshing. Compare changed interfaces with the affected rows. Update the assessment and tests in ~validation/operation-inventory.mjs~, then run ~node validation/operation-inventory.mjs --write~ and rerun the tests. The command without --write prints the current counts and leaves files unchanged.'.replaceAll('~',String.fromCharCode(96)),'',
    'A workflow fixture names a nearby GUI test as a starting point. To close a workflow, run that GUI path and its paired-session counterpart on clean copies with the same epoch and input files. Record command documents, revisions, units, source hashes, selections, tolerances and differences. Exercise denial, stale writes, missing resources and job interruption where applicable. A pre-existing GUI test alone does not close a gap.',''
  ].join('\n');
}
export function inventoryArtifacts(result=operationInventory()){
  return {'inventory.json':JSON.stringify(result,null,2)+'\n','operation-matrix.csv':csv(result.rows),'README.md':summary(result)};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const inventory=operationInventory();
  if(process.argv.includes('--write')){
    const artifacts=inventoryArtifacts(inventory);
    for(const directory of [bundled,output]){
      mkdirSync(directory,{recursive:true});
      for(const [file,data] of Object.entries(artifacts))writeFileSync(new URL(file,directory),data);
    }
  }
  console.log(JSON.stringify(inventory.totals));
}
