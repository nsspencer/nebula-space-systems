// Offline coverage of the Studio -> MCP boundary. Use the public registries
// as the inventory, so adding an operation without exposing it fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as modules from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as satellite from 'satellite.js';
import {publicReferences} from '../bridge/reference.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {automationTools,definition} from '../public/automation-tools.mjs';
import {chunkFor} from '../public/automation-reports.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {computeOrbitAnalysis} from '../public/orbit-analysis.mjs';
import {intervalRun} from '../public/analysis-panel.mjs';
import {commandCatalog,scriptExamples,unitCatalog} from '../public/command-catalog.mjs';
import {operations} from '../public/component-catalog.mjs';
import {specialistCatalog} from '../public/specialist-dispatch.mjs';
import {studyConfigCatalog} from '../public/specialist-config.mjs';
import {transformSchema} from '../public/report-transform-schema.mjs';
import {reportMapSchema} from '../public/report-map.mjs';
import {extensionContract} from '../public/extension-contract.mjs';
import {exportPlan} from '../public/studio-export.mjs';
import {visualDefaults,pathDefaults,geometryDefaults,geometryKinds,panelDefaults,panelKinds,
  captureDefaults,resultTypes,viewDefaults,supportsStudioLayer} from '../public/workspace-view.mjs';

const grants=['read','write','run','export'];
const registry=commandCatalog();
const json=value=>JSON.parse(JSON.stringify(value));
const schema=name=>definition(name).inputSchema.properties;
const source=name=>readFileSync(new URL('../public/'+name+'.mjs',import.meta.url),'utf8');
function sameIds(actual,expected,label){
  assert.deepEqual([...actual].sort(),[...expected].sort(),label);
}
async function call(session,name,args={}){
  const reply=json(await session.call(name,json(args)));
  assert.equal(reply.ok,true,name+' '+JSON.stringify(reply.error));
  return reply.data;
}
async function catalog(session,section){
  const rows=[];
  let offset=0;
  do{
    const page=await call(session,'of_catalog',{section,offset,count:23,detail:'full'});
    assert.equal(page.offset,rows.length);
    rows.push(...page.rows);
    offset=page.next;
    if(offset===null)assert.equal(rows.length,page.total);
    else assert.ok(offset===rows.length&&page.rows.length>0,'Non-advancing catalog '+section);
  }while(offset!==null);
  return rows;
}

test('MCP covers the Studio command, object, operation, study and query registries',async t=>{
  const session=createAutomationSession({grants});
  t.after(()=>session.close());
  const tools=automationTools();
  const dispatched=Array.from(source('automation-session').matchAll(/\bcase\s+['"](of_\w+)['"]\s*:/g),m=>m[1]);
  sameIds(tools.map(r=>r.name),dispatched,'Tool schemas and session routes');
  assert.equal(new Set(dispatched).size,tools.length);
  const sections=new Map();
  for(const section of schema('of_catalog').section.enum)sections.set(section,await catalog(session,section));
  sameIds(sections.get('layers').map(r=>r.id),Object.keys(viewDefaults),'Viewer layers');
  for(const {id,enabled,projections} of sections.get('layers')){
    assert.equal(enabled,viewDefaults[id]);
    sameIds(projections,['map','globe'].filter(view=>supportsStudioLayer(view,id)),id);
  }
  const references=publicReferences();
  for(const [section,key] of [['commands','action'],['kinds','kind']]){
    const entries=sections.get(section);
    assert.deepEqual(entries,json(registry[section]),section);
    for(const row of entries)assert.deepEqual(row,json(references[section+'/'+row[key]]));
  }
  const ops=sections.get('operations');
  sameIds(ops.map(o=>o.op),Object.keys(operations).filter(k=>!operations[k].internal),'Authorable Workbench operations');
  for(const {op,inputSchema} of ops){
    assert.equal(inputSchema.properties.op.const,op);
    sameIds(Object.keys(inputSchema.properties.params.properties),operations[op].params.map(p=>p.key),op);
    for(const slot of operations[op].slots)assert.ok(inputSchema.properties.refs.properties[slot.key],op+'.'+slot.key);
  }
  for(const [section,expected] of Object.entries({
    tools,units:unitCatalog(),specialists:specialistCatalog(),studyConfig:studyConfigCatalog(),
    request:[registry.requestSchema],extension:[extensionContract()],transform:[transformSchema()],
    map:[reportMapSchema()],figure:[schema('of_stream').figure]
  }))assert.deepEqual(sections.get(section),json(expected),section);
  for(const input of [schema('of_run').request,schema('of_design').sources.items.properties.request]){
    sameIds(input.properties.mode.enum,registry.requestSchema.properties.mode.enum,'Workbench request modes');
  }
  for(const tool of ['of_design','of_transform'])assert.deepEqual(schema(tool).spec,transformSchema());
  assert.deepEqual(schema('of_design').view.properties.map,reportMapSchema());
  t.diagnostic([['tools',tools],...['commands','kinds','operations','specialists','studyConfig','units'].map(k=>[k,sections.get(k)])]
    .map(([name,rows])=>rows.length+' '+name).join(', '));
});

test('each Studio menu entry has a reviewed MCP route or a documented UI boundary',t=>{
  // One menu can lead to several tools. These are entry points, not a claim
  // that opening a browser dialog is itself automatable.
  const menu=source('studio-actions').split('const dictionary={')[1].split('function objects()')[0];
  const actions=Array.from(menu.matchAll(/\b(\w+):\s*\[['"]/g),m=>m[1]);
  const routes={
    'of_catalog.section.kinds':'insertMenu object','of_catalog.section.operations':'analysisMenu workbench behavior',
    'of_catalog.section.objects':'find explore','of_catalog.section.units':'units',
    'of_results':'results','of_new':'new','of_export.kind.project':'file',
    'of_export.kind.table':'data','of_export.kind.properties':'propertyData',
    'of_history.direction.undo':'undo','of_history.direction.redo':'redo','of_satellites.mode.search':'catalog',
    'of_commands':'console','of_design':'designer import','of_study.mode.start':'study','of_custom':'science',
    'of_reports.action.saveStyle':'styles','of_reports.action.freeze':'freeze','of_reports.action.read':'snapshots',
    'of_library.action.bind':'library','of_run':'inspectValue plot','of_view.window.timeline':'timeline',
    'of_view.window.objects':'browser','of_view.window.properties':'inspector',
    'of_view.window.3d':'globe','of_view.window.2d':'map',
    'of_windows.action.activate':'next','of_windows.action.compare':'tile','of_windows.action.float':'float',
    'of_windows.action.dock':'panelLayout',
    'of_coverage.mode.run':'coverage','of_estimate.mode.run':'estimation','of_lunar.mode.run':'lunar',
    'of_schedule.mode.run':'schedule','of_precision.mode.sampling':'precision',
    'of_engineering.mode.run':'engineering','of_controls.mode.validation':'validation','of_compute.mode.mixed':'compute',
    'of_rf.domain.operations':'rfOperations','of_rf.domain.study':'rfStudy','of_rf.domain.spectrum':'rfSpectrum',
    'of_analysis':'specialist','of_bind':'useQuantity',
    'commands.editProperties':'props','commands.scenario':'scenario','commands.rename':'rename',
    'commands.duplicate':'duplicate','commands.remove':'remove','commands.impact':'users dependencies',
    'commands.providers':'fields','commands.template':'objectTemplates',
    'commands.configureWorkspace':'graphics settings readout camera compare workspaces',
    'controls.focus':'focus','controls.show':'show','controls.hide':'hide','controls.pin':'pin','controls.overlay':'overlay',
    'kinds.vehicle':'satellite','kinds.constellation':'constellation','kinds.device':'child',
    'kinds.point':'point','kinds.group':'group','kinds.coverage':'definition','kinds.access':'access',
    'kinds.component':'create','operations.calculate':'formula','kinds.report':'report',
    'kinds.chain':'chain','kinds.rfAntenna':'rfAntenna','kinds.rfEquipment':'rfEquipment','kinds.rfLink':'rfLink',
    'specialists.spacecraft-systems':'vehicleSystems','specialists.pnt':'pnt','specialists.radiation':'radiation'
  };
  // MCP sessions have their own projects, templates and audit events. The
  // operator must supply a recovery draft explicitly.
  const scoped={'of_portable.action.save':'save','of_portable.action.copy':'copy',
    'of_portable.action.versions':'projects','of_templates':'templates','of_draft':'recovery','of_live':'messages'};
  const local='customize live connectAI monitors tileTools palette guide reset shortcuts'.split(' ');
  const controls=registry.commands.find(c=>c.action==='configureWorkspace').inputSchema.properties.spec.properties.controls;
  const ids={commands:registry.commands.map(c=>c.action),kinds:registry.kinds.map(k=>k.kind),
    specialists:specialistCatalog().map(s=>s.id),operations:Object.keys(operations).filter(k=>!operations[k].internal),
    controls:controls.items.oneOf.flatMap(({properties:{action}})=>action.enum??[action.const])};
  const assigned=[];
  for(const [route,names] of Object.entries({...routes,...scoped})){
    const [group,key,choice]=route.split('.');
    if(group.startsWith('of_')){
      assert.ok(definition(group),route);
      if(key)assert.ok(schema(group)[key].enum.includes(choice),route);
    }else assert.ok(ids[group].includes(key),route);
    assigned.push(...names.split(' '));
  }
  sameIds([...assigned,...local],actions,'Classify new Studio actions and check their MCP entry points');
  t.diagnostic(actions.length+' Studio entries, '+Object.keys(scoped).length+' session-scoped and '+local.length+' operator controls');
});

test('Studio visual settings, chart strokes and table formats have MCP inputs',()=>{
  const spec=registry.commands.find(c=>c.action==='configureWorkspace').inputSchema.properties.spec.properties;
  const display=spec.views.items.properties.display.anyOf[0].properties;
  const panel=display.blocks.items.properties.panel.properties;
  const geometry=display.geometry.items.properties;
  for(const [defaults,properties] of [[visualDefaults,display],[pathDefaults,display.paths.items.properties],
    [captureDefaults,display.capture.properties],[panelDefaults,panel],[geometryDefaults,geometry]]){
    for(const key of Object.keys(defaults))assert.ok(Object.hasOwn(properties,key),'Missing display setting '+key);
  }
  sameIds(geometry.kind.enum,Object.keys(geometryKinds),'Geometry');
  sameIds(panel.kind.enum,Object.keys(panelKinds),'Annotations');
  sameIds(registry.kinds.find(k=>k.kind==='output').inputSchema.properties.kind.enum,Object.keys(resultTypes),'Coverage outputs');
  const render=schema('of_render'),views=render.views.items.properties;
  for(const format of display.capture.properties.format.enum)assert.ok(render.format.enum.includes(format),format);
  for(const projection of ['map','globe','plot','table'])assert.ok(views.projection.enum.includes(projection),projection);
  const {globe,...mapFields}=reportMapSchema().properties;
  assert.deepEqual(views.map.properties,mapFields);
  const strokes=source('report-designer').match(/choose\(custom,'Stroke','stroke'\+i,\{([^}]+)\}/)?.[1];
  assert.ok(strokes,'Locate the Report Designer stroke menu');
  const choices=Array.from(strokes.matchAll(/(\w+):'/g),m=>m[1]);
  for(const view of [schema('of_design').view,schema('of_stream').figure]){
    const options=view.properties.columns.additionalProperties.properties.stroke.enum;
    for(const id of choices)assert.ok(options.includes(id),'Missing chart stroke '+id);
  }
  for(const style of [views,schema('of_view')])for(const id of choices)assert.ok(style.stroke.enum.includes(id),id);
  const formats=source('studio-export').match(/const dataTypes=\{([^}]+)\}/)?.[1];
  assert.ok(formats,'Locate the Studio formatter registry');
  sameIds(schema('of_export').preset.properties.format.enum,Array.from(formats.matchAll(/(\w+):'/g),m=>m[1]),'Table exports');
});

// Remap only the two browser dependency URLs, then run the actual worker's
// message handler serially in this test process. No browser or network.
async function localWorker(t){
  const aliases=new Map([['/assets/satellite.mjs','satellite.js'],['/assets/astronomy.mjs','astronomy-engine']]);
  const original=globalThis.self;
  globalThis.self={};
  t.after(()=>{if(original===undefined)delete globalThis.self;else globalThis.self=original});
  const hook=modules.registerHooks({resolve:(key,ctx,next)=>next(aliases.get(key)??key,ctx)});
  await import('../public/automation-worker.mjs').finally(()=>hook.deregister());
  return async(data,signal,notify)=>{
    let reply;
    self.postMessage=message=>{
      signal.throwIfAborted();
      if('progress' in message)notify?.(message);
      else reply=message;
    };
    await self.onmessage({data:structuredClone(data)});
    if(reply.failure)throw Object.assign(Error(reply.failure.message),reply.failure);
    return reply.result;
  };
}

test('MCP session to Studio analysis worker',{skip:!modules.registerHooks&&'Node 22.15+ needed for browser import aliases'},async t=>{
  const worker=await localWorker(t);
  const session=createAutomationSession({worker,grants,initial:createScenario(registry.exampleScenario)});
  t.after(()=>session.close());
  const invoke=(name,args)=>call(session,name,args);
  const {revision}=await session.call('of_status');
  const batch=(commands,mode='preview')=>invoke('of_commands',{mode,revision,document:{version:1,commands}});
  const finish=async(name,args)=>{
    const {id:job}=await invoke(name,args);
    let status=await invoke('of_wait',{job,timeoutMs:10});
    if(status.state==='running')status=await invoke('of_wait',{job});
    assert.equal(status.state,'complete',JSON.stringify(status.error??status));
    return job;
  };
  const result=async(name,args)=>invoke('of_results',{job:await finish(name,args)});
  const run=request=>result('of_run',{request});
  const transform=(job,spec={})=>result('of_transform',{mode:'run',sources:[{id:'main',job}],spec:{version:1,...spec}});
  await t.test('all typed inputs require current dependencies or explicit same-project historical consent',async t=>{
    const start=Date.UTC(2026,0,1),initial=createScenario({start,end:start+60000,workspace:{},
      lab:{nodes:[makeNode('alt','constant',{params:{value:0,unit:'km'}})]}});
    let edit;
    const live={mode:'live',read:()=>({}),follow:()=>false,subscribe:fn=>{edit=fn}};
    const isolated=createAutomationSession({worker,grants,initial,live});
    t.after(()=>isolated.close());
    const ok=(name,args)=>call(isolated,name,args);
    const run=async(name,args)=>{
      const {id:job}=await ok(name,args);
      const status=await ok('of_wait',{job});
      assert.equal(status.state,'complete',JSON.stringify(status.error??status));
      return job;
    };
    const request={id:'alt',stepSeconds:1},spec={version:1};
    const job=await run('of_run',{request});
    const source={job,id:'base'},column='alt';
    const plan={mode:'run',sources:[source],spec};
    const derived=await run('of_transform',plan);
    const renamed={...initial,name:'Same mission, unrelated edit'};
    edit('rename',renamed);
    assert.equal((await ok('of_job',{job:derived})).current,true);
    const revised=structuredClone(renamed);
    revised.lab.nodes[0].params.value=120;
    edit('change',revised);
    const revision=async()=>(await isolated.call('of_status')).revision;
    const publication={mode:'preview',job,column,id:'frozen',revision:await revision()};
    const probes=[
      ['of_transform',plan],['of_transform',{...plan,mode:'preview'}],
      ['of_design',{sources:[source],spec}],['of_query',{job,column}],
      ['of_validate',{job,column,maximum:0}],['of_publish',publication]
    ];
    for(const [name,args] of probes){
      const reply=await isolated.call(name,args);
      assert.equal(reply.error?.code,'STALE',name+' '+JSON.stringify(reply.error));
    }
    const prior={...source,allowHistorical:true};
    const compare={...plan,sources:[prior]};
    const history=await run('of_transform',compare);
    const frozen=await ok('of_results',{job:history});
    assert.equal(frozen.job.current,false);
    assert.equal(frozen.rows[0].alt,0);
    assert.equal((await isolated.call('of_query',{job:history,column})).error?.code,'STALE');
    await ok('of_publish',{...publication,allowHistorical:true});
    edit('switch',createScenario({start,end:start+60000,workspace:{},lab:initial.lab}));
    for(const [name,args] of probes){
      const underOtherProject=args.sources?{...args,sources:[prior]}:
        {...args,allowHistorical:true,...(name==='of_publish'&&{revision:await revision()})};
      const reply=await isolated.call(name,underOtherProject);
      assert.equal(reply.error?.code,'STALE',name+' '+JSON.stringify(reply.error));
    }
    assert.equal((await ok('of_results',{job})).job.current,false);
    edit('restore',initial);
    assert.equal((await ok('of_job',{job:derived})).current,true);
  });
  await t.test('every Console example previews through of_commands without changing the mission',async()=>{
    const examples=scriptExamples();
    assert.equal(examples.length,registry.commands.length+registry.kinds.length);
    for(const {label,program} of examples){
      const reply=await session.call('of_commands',{revision,mode:'preview',document:json(program())});
      assert.ok(reply.ok,label+' '+JSON.stringify(reply.error));
      assert.equal(reply.data.committed,false,label);
      assert.equal(reply.revision,revision,label);
    }
    const layers=Object.fromEntries(Object.keys(viewDefaults).map(key=>[key,!viewDefaults[key]]));
    await batch([{action:'configureWorkspace',spec:{views:[{id:'layers',name:'Layers',camera:{view:'globe'},layers}]}}]);
  });
  const chain=registry.kinds.find(k=>k.kind==='chain');
  const commands=mode=>registry.examples.find(e=>e.document.request.mode===mode).document.commands;
  const initial=[...chain.setup,chain.example,...commands('at').filter(c=>!chain.setup.some(k=>k.id===c.id)),...commands('intervals')];
  await batch(initial,'commit');
  await t.test('MCP geometric passes and lighting reproduce the panel over the selected interval',async()=>{
    const {records,targets,start}=session.snapshot(),end=start+900000;
    const record=records[0],point=targets.find(p=>p.id==='gs');
    const vehicle='sat:'+record[0],station='point:'+point.id,minElevation=5;
    const expected=computeOrbitAnalysis(record,point,start,minElevation,satellite,end);
    const access=await result('of_passes',{vehicle,station,start,end,minElevation,table:'access'});
    assert.equal(access.summary.table.revision,intervalRun(expected,record,point,false).revision);
    assert.ok(access.rows.length>0);
    assert.deepEqual(access.rows.map(({durationSeconds,latitude,longitude,heightKm,...row})=>row),expected.access);
    const summary=await transform(access.job.id,{aggregates:[{id:'elevation',column:'peakElevation',op:'max'}]});
    assert.equal(summary.rows[0].elevation,Math.max(...expected.access.map(row=>row.peakElevation)));
    const figure={x:'peakTime',series:['peakElevation'],columns:{peakElevation:{stroke:'points'}}};
    const plot=await finish('of_stream',{job:access.job.id,mode:'start',format:'svg',figure});
    const file=await invoke('of_stream',{job:plot,mode:'file'});
    const transfer=await invoke('of_transfer',{action:'read',transfer:file.transfer,offset:0});
    assert.equal(transfer.next,null);
    const bytes=Buffer.from(transfer.base64,'base64');
    assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);
    assert.match(bytes.toString(),/<svg\b.*peakElevation/s);
    await invoke('of_transfer',{action:'drop',transfer:file.transfer});
    const lighting=await result('of_passes',{vehicle,start,end,table:'lighting'});
    assert.deepEqual(lighting.rows.map(({durationSeconds,...row})=>row),expected.lighting);
    assert.equal(Object.values(lighting.summary.lightingTotals).reduce((a,b)=>a+b),end-start);
    const none=await result('of_passes',{vehicle,station,table:'access',start,end,minElevation:89.99});
    assert.equal(none.total,0);
    assert.ok(none.summary.table.columns.some(c=>c.id==='peakTime'&&c.type==='time'));
    const signal=new AbortController().signal;
    for(const args of [{vehicle,table:'access'},{vehicle,station,table:'access',start:start-1}]){
      await assert.rejects(worker({type:'passes',project:session.snapshot(),args},signal),/station|UTC span/);
    }
  });
  await t.test('interval, route, scalar, vector, boolean and explanation results feed the designer',async()=>{
    const period=await run({mode:'intervals',id:'available',stepSeconds:1});
    assert.equal(period.summary.table.time,undefined,'Overlapping domains have no alignment clock');
    assert.equal(period.summary.table.columns.find(c=>c.id==='start').type,'time');
    const grouped=await transform(period.job.id,{groupBy:['set'],aggregates:[{id:'seconds',column:'durationSeconds',op:'sum'}]});
    assert.deepEqual(Object.fromEntries(grouped.rows.map(r=>[r.set,r.seconds])),{yes:30,known:60});
    const routes=await run({mode:'routes',id:chain.example.id,stepSeconds:10});
    const links=await transform(routes.job.id,{filters:[{column:'set',op:'eq',value:'route'}]});
    assert.ok(links.rows.some(r=>r.route===1&&r.durationSeconds===(r.end-r.start)/1000));
    for(const id of ['el','available','sat:3000000701']){
      const r=await run({id,mode:'at'}),typed=await transform(r.job.id);
      const row=typed.rows[0];
      assert.equal(row.time,registry.exampleScenario.epoch);
      if(id==='el')assert.ok(Math.abs(row.value-85.19339454)<1e-6);
      if(id==='available')assert.equal(row.value,false);
      if(id.startsWith('sat:'))assert.deepEqual([row.x,row.y,row.z],r.rows[0].value);
    }
    const tree=await run({id:'el',mode:'explain'});
    const flat=await transform(tree.job.id);
    assert.deepEqual(flat.rows.map(r=>JSON.parse(r.valueText)),tree.rows.map(r=>r.value));
    assert.ok(tree.rows.some(r=>Array.isArray(r.details)));
    const direct=await result('of_design',{sources:[{id:'main',request:{mode:'intervals',id:'available',stepSeconds:1}}],
      spec:{version:1,filters:[{column:'set',op:'eq',value:'yes'}]}});
    assert.equal(direct.rows[0].durationSeconds,30);
  });
  await t.test('MCP query extrema can be conditioned again and exported with each Studio formatter',async()=>{
    const dataset={version:1,columns:[{id:'signal',type:'number',unit:'W'}],rows:[[7],[1000],[3],[6]],quality:[{},['excluded'],{},{}]};
    const table=await result('of_design',{sources:[{id:'measure',dataset}],spec:{version:1}});
    const query=await result('of_query',{job:table.job.id,column:'signal',buckets:1});
    assert.equal(query.summary.stats.excluded,1);
    assert.equal(query.summary.table.run.sourceRevision,table.summary.table.revision);
    const sorted=await transform(query.job.id,{sort:[{column:'value',direction:'asc'}]});
    assert.deepEqual(sorted.rows.map(r=>r.value),[3,7]);
    for(const format of schema('of_export').preset.properties.format.enum){
      const preset={format,title:'Extrema'},expected=exportPlan([['index','value'],[2,3],[0,7]],{...preset,units:[undefined,'W']});
      const exported=await invoke('of_export',{job:sorted.job.id,kind:'table',preset});
      assert.equal(exported.text,Array.from(expected.records()).join(''),format);
      assert.equal(exported.mime,expected.type);
    }
  });
  await t.test('statistics, percentiles and checks can be transformed and exported while the default stays compact',async()=>{
    const dataset={version:1,columns:[{id:'power',type:'number',unit:'W'}],rows:[[0],[10],[20],[null]]};
    const input=await result('of_design',{sources:[{id:'main',dataset}],spec:{version:1}});
    const args={job:input.job.id,column:'power',percentiles:[0,25,50,100]};
    const plain=await result('of_query',args);
    assert.equal(plain.total,0);
    const stats=await result('of_query',{...args,output:'statistics'});
    assert.equal(stats.rows[0].mean,10);
    assert.equal(stats.rows[0].missing,1);
    assert.equal(stats.summary.table.columns.find(c=>c.id==='max').unit,'W');
    assert.deepEqual(stats.summary.stats,plain.summary.stats);
    const percentiles=await result('of_query',{...args,output:'percentiles'});
    assert.deepEqual((await transform(percentiles.job.id)).rows,[{p:0,value:0},{p:25,value:5},{p:50,value:10},{p:100,value:20}]);
    const checks=await result('of_validate',{job:input.job.id,column:'power',maximum:15,unit:'W',output:'checks'});
    const states=Object.fromEntries((await transform(checks.job.id)).rows.map(r=>[r.name,r.passed]));
    assert.deepEqual(states,{completeness:0,unit:1,limits:0,'aligned reference':null});
    const csv=await invoke('of_export',{job:checks.job.id,kind:'csv'});
    assert.match(csv.text,/"limits","fail",0/);
    for(const bad of [{...args,output:'statistics',buckets:2},{...args,output:'percentiles',percentiles:[]}]){
      const reply=await session.call('of_query',bad);
      assert.equal(reply.error.code,'INVALID_ARGUMENT');
    }
  });
  await t.test('flagged samples stay unavailable during query, validation and publication',async()=>{
    const epoch=registry.exampleScenario.epoch,signal=new AbortController().signal;
    const columns=[{id:'t',type:'time',unit:'ms'},{id:'v',type:'number',unit:'km',frame:'GCRF',qualityColumn:'q'},
      {id:'q',type:'text'},{id:'ref',type:'number',unit:'km',frame:'GCRF'}];
    const source={table:{time:'t',epoch,revision:'frozen',columns},total:4,chunks:[
      chunkFor([[epoch,1,'valid',1],[epoch+1000,234,'excluded',2]],0),
      chunkFor([{t:epoch+2000,v:345,ref:3},{t:epoch+3000,v:4,ref:456}],2,[[null,'missing'],{ref:'excluded'}])]};
    const args={id:'clean',column:'v'};
    const data={type:'publishTable',project:session.snapshot(),origin:'origin',source,args};
    const published=await worker(data,signal);
    const csv=published.project.lab.nodes.find(n=>n.id===args.id).params.csv;
    assert.deepEqual(csv.split('\n').map(line=>line.split(',')[1]),['1','EXCLUDED','NA','4']);
    for(const mode of ['at','explain']){
      let chunk;
      const result=await worker({type:'run',project:published.project,request:{id:args.id,mode,time:epoch+1000}},
        signal,m=>{if(m.chunk)chunk=m.chunk});
      const {quality}=JSON.parse(await chunk.blob.text());
      assert.equal(quality[0][mode==='at'?'value':'valueText'],'excluded');
      if(mode==='at')assert.equal(result.table.columns.find(c=>c.id==='value').frame,'GCRF');
    }
    for(const row of [1,2])await assert.rejects(worker({...data,args:{...args,row}},signal),/no numeric value/);
    const check=await worker({type:'query',validate:true,compute:{scratchMiB:1},source,args:{column:'v',reference:'ref',tolerance:0}},signal);
    assert.equal(check.stats.excluded,1);
    assert.equal(check.stats.missing,1);
    assert.equal(check.stats.mean,2.5);
    assert.equal(check.checks.find(c=>c.name==='aligned reference').observed.compared,1);
  });
});
