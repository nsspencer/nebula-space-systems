import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables,chunkFor,cellQuality} from '../public/automation-reports.mjs';
import {inputTable} from '../public/report-input.mjs';
import {checkArguments,definition} from '../public/automation-tools.mjs';
import {cameraSpec} from '../public/agent-live.mjs';
import {chartSpec,renderPlan,renderSources,validateLiveView,tableSpec} from '../public/agent-camera.mjs';
import {displayCell,drawPlot,geographicLayer,plotSeries,renderMission} from '../public/agent-render.mjs';
import {renderFigure} from '../public/report-figure.mjs';

const project={start:0,time:0,end:60000,records:[],targets:[],id:'sample'};
const table={time:'t',columns:[
  {id:'t',type:'time',unit:'ms'}, {id:'lat',type:'number',unit:'deg'},
  {id:'lon',type:'number',unit:'rad'}, {id:'alt',type:'number',unit:'km',qualityColumn:'flag'},
  {id:'ref',type:'number',unit:'km',interpolation:'hold'}, {id:'flag',type:'text'}
]};
const first=['1970-01-01T00:00:00Z',10,Math.PI/2,1.23456,2,'valid'];
const excluded=[1000,30,0,9e9,3,'excluded'];
const source={table,total:4,chunks:[
  chunkFor([first,excluded],0),
  chunkFor([{t:2000,lat:-10,lon:0,alt:4,ref:7},{t:3000,lat:15,lon:0,alt:2,ref:2e9}],2,[{},{ref:'missing'}])
]};
const panel={projection:'plot',job:'test',x:'lat',series:['alt','ref'],stroke:'points',styles:{ref:{stroke:'step',color:'#EAAD21'}}};
const map={latitude:'lat',longitude:'lon',value:'alt',unit:'m',clock:true,time:'t',shape:'cells',widthDeg:5,heightDeg:10};
const dashboard={mode:'estimate',width:800,height:520,columns:2,views:[
  {projection:'map',imagery:false,job:'test',map},
  {projection:'globe',imagery:false,job:'test',map:{...map,range:'fixed',minimum:0,maximum:5000}},
  panel,{projection:'table',job:'test',fields:['t','alt'],count:3,offset:1,digits:5}
]};

test('MCP estimates typed dashboards and WebM in the approved session with actionable errors',async()=>{
  const session=createAutomationSession({grants:['read','run','export'],worker:async(data,signal,emit)=>{
    assert.equal(data.type,'run');
    for(const chunk of source.chunks)emit({chunk,total:4,progress:1});
    return {kind:'report',total:4,table};
  }});
  try{
    const {data:{id:job}}=await session.call('of_run',{request:{id:'report'}});
    assert.equal((await session.call('of_wait',{job})).data.state,'complete');
    const views=dashboard.views.map(view=>({...view,job}));
    const args={...dashboard,views};
    const result=await session.call('of_render',args);
    assert.equal(result.data?.format,'png',JSON.stringify(result.error));
    assert.ok(result.data.scratchBytes>800*520*24+8388608);
    const {start,end}=session.snapshot();
    const movie={...args,time:start,end,frames:4,fps:3};
    assert.equal((await session.call('of_render',movie)).data.format,'apng');
    const plan=(await session.call('of_render',{...movie,format:'webm',quality:1})).data;
    assert.equal(plan.format,'webm');
    assert.equal(plan.quality,.99);
    for(const [patch,code] of [
      [{series:['alt','lat']},'INVALID_ARGUMENT'],[{limits:[5,2]},'INVALID_ARGUMENT'],
      [{series:['flag','ref']},'NO_TABLE'],[{x:'ref'},'NO_TABLE'],[{styles:{ref:{weight:0}}},'INVALID_ARGUMENT']
    ]){
      const response=await session.call('of_render',{mode:'estimate',views:[{...panel,...patch,job}]});
      assert.equal(response.error?.code,code,JSON.stringify(response));
      assert.match(response.error.path,/views\[0\]/);
    }
    const invalid=await session.call('of_render',{mode:'estimate',views:[{projection:'map',job,map:{...map,longitude:'alt'}}]});
    assert.equal(invalid.error.code,'INVALID_REPORT_MAP');
    assert.equal(invalid.error.path,'views[0].map.longitude');
  }finally{session.close()}
});

test('plotting, tables and SVG share masks for object, array and imported status columns',async()=>{
  const utc=await plotSeries(source,{column:'alt'},40,project);
  assert.equal(utc.missing,1);
  assert.equal(utc.high,4);
  assert.equal(utc.bins[0].first,0);
  assert.equal(utc.bins[1].first,1);
  const fields=tableSpec(table,{fields:['alt','t']},source.total);
  assert.equal(displayCell(excluded,{},fields[0]),'Excluded');
  assert.equal(displayCell(first,null,fields[0],4),'1.235');
  assert.equal(displayCell(first,null,fields[1]),first[0].replace('Z','.000Z'));
  assert.equal(cellQuality([1],['missing'],{id:'k',index:0}),'missing');
  assert.throws(()=>cellQuality(excluded,{alt:'valid'},fields[0]),{code:'INVALID_DATASET'});
  const {artifact}=await renderFigure(source,{series:['alt'],stroke:'line',limits:[0,5]});
  const svg=await artifact.blob.text();
  assert.doesNotMatch(svg,/524\.667,/);
  assert.match(svg,/M912\.333,/);
});

test('numeric XY paths keep source order, styles and gaps, and study inputs can use the row axis',async()=>{
  const moves=[],labels=[];
  const ctx={save(){},restore(){},fillRect(){},fillText(t){labels.push(t)},beginPath(){},rect(){},clip(){},
    setLineDash(){},moveTo(){},lineTo(x,y){moves.push([x,y])},stroke(){},strokeRect(){}};
  const plot=await drawPlot(ctx,640,240,source,panel,project);
  assert.equal(plot.start,-10);assert.equal(plot.end,30);
  assert.equal(plot.high,7);assert.equal(plot.low,1.23456);
  assert.equal(plot.missing,2);
  assert.deepEqual(plot.series.map(s=>s.valid),[3,3]);
  assert.deepEqual(plot.series.map(s=>s.stroke),['points','step']);
  assert.equal(plot.series[1].color,'#EAAD21');
  assert.deepEqual(moves.map(([x])=>x),[626,626,60,60]);
  assert.ok(labels.includes('lat (deg)'));
  const cases=[{parameters:{p:1}},{parameters:{p:8}}];
  const owner={type:'study',project,total:2,output:{rows:cases,table:{columns:[{id:'p',type:'number',unit:'s'}]}}};
  const [study]=renderSources(project,{views:[{job:'s'}]},()=>owner,()=>true);
  assert.equal(study.cases,cases);
  const values=await plotSeries(study,{column:'p'},100,project);
  assert.deepEqual([values.start,values.end,values.low,values.high],[1,2,1,8]);
});

test('geographic overlays convert angles, units and ISO times, with a stable scale across frames',async()=>{
  const layer=await geographicLayer(source,map);
  const early=layer.frame(300),late=layer.frame(1910);
  assert.equal(early.epoch,0);assert.equal(early.cells[0].west,87.5);
  assert.equal(early.cells[0].north,15);assert.ok(Math.abs(early.cells[0].value-1234.56)<1e-10);
  assert.equal(late.epoch,2000);assert.equal(late.scale,early.scale);
  assert.equal(late.scale.high,4000);assert.equal(layer.frame(900).cells[0].value,null);
  await assert.rejects(geographicLayer({...source,total:5},map),/Incomplete/);
});

test('live presentation targets a named pane and shares typed series and pagination controls',()=>{
  const view={window:'dashboard',jobId:'sample',series:['alt','ref'],x:'lat',stroke:'points',
    fields:['t','alt'],digits:3,count:2,offset:1,map};
  checkArguments(definition('of_view'),view);
  validateLiveView(view);
  assert.equal(chartSpec(table,view).series.length,2);
  assert.throws(()=>validateLiveView({...view,window:'2d'}),{code:'INVALID_ARGUMENT'});
  assert.throws(()=>validateLiveView({...view,latitudeDeg:50}),{code:'INVALID_ARGUMENT'});
  checkArguments(definition('of_view'),{window:'dismiss'});
  assert.throws(()=>checkArguments(definition('of_view'),{...view,count:501}),/range/);
  const state={workspace:{views:[{id:'main',camera:{view:'map'}},{id:'west',camera:{view:'map'}}]}};
  const request={window:'2d',viewId:'west',latitudeDeg:45,longitudeDeg:-90};
  const spec=cameraSpec(state,request);
  assert.equal(spec.activeView,'west');
  assert.deepEqual(spec.views[0].camera.map,{x:.25,y:.25,zoom:1});
  assert.throws(()=>cameraSpec(state,{...request,viewId:'missing'}),{code:'INVALID_ARGUMENT'});
});

test('published dashboard examples validate and run against the typed example data',async()=>{
  const text=await readFile(new URL('../docs/agent-platform/VISUALS.md',import.meta.url),'utf8');
  const examples=Array.from(text.matchAll(/```json\s+([\s\S]*?)```/g),m=>JSON.parse(m[1]));
  const [design,live,render,svg]=examples;
  assert.equal(examples.length,4);
  ['of_design','of_view','of_render','of_stream'].forEach((name,i)=>checkArguments(definition(name),examples[i]));
  const chunks=[],sources=design.sources.map(s=>inputTable(s.dataset,s.id));
  const result=await analyzeTables({sources,spec:design.spec},event=>{if(event.chunk)chunks.push(event.chunk)});
  const simulated={...result,chunks};
  validateLiveView(live);
  assert.equal((await geographicLayer(simulated,live.map)).frame(0).targets.length,4);
  assert.equal(chartSpec(result.table,live).series.length,2);
  assert.equal(renderPlan(project,render,render.views.map(()=>simulated)).format,'png');
  assert.equal((await renderFigure(simulated,svg.figure)).metadata.overlay,true);
});

test('invalid panels, stale sources, memory and format guards fail before drawing or exporting',async()=>{
  for(const bad of [
    {format:'webm',width:16384},{format:'apng'},{format:'png',quality:.8},
    {views:[{projection:'map',map}]},{views:[{projection:'map',column:'alt'}]},
    {views:[{projection:'table',job:'t',count:200}]},{views:[{projection:'plot',job:'t',grid:true,column:'alt'}]}
  ])assert.throws(()=>renderPlan(project,bad),{code:'INVALID_ARGUMENT'});
  assert.throws(()=>renderSources(project,dashboard,()=>({project,output:{table}}),()=>false),{code:'STALE'});
  assert.throws(()=>renderSources(project,dashboard,()=>({project:{id:'other'},output:{table}}),()=>true),{code:'STALE'});
  await assert.rejects(renderMission({project,args:dashboard,compute:{scratchMiB:1},plots:dashboard.views.map(()=>source)}),/scratchMiB/);
  await assert.rejects(plotSeries(source,{column:'alt',xLimits:[100,200]},300,project),{code:'NO_SAMPLES'});
});
