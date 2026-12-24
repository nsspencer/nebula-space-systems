// Small deterministic tests. No browser, WebGL, disk images or servers.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as sat from 'satellite.js';
import {PerspectiveCamera,Vector3} from 'three';
import {createPathRenderer,samplePathPage,markerTrails,pathEventCache} from '../public/orbit-objects.mjs';
import {pathSettings,captureSettings,earthMemoryPreference,saveEarthMemory} from '../public/workspace-view.mjs';
import {movieSource,savedMovies,saveMovie,removeMovie,sizeSurface,presentationBudget,encodeViewer} from '../public/display.mjs';
import {satelliteRecord} from '../public/astro.mjs';
const epoch=Date.UTC(2026,0,1);
const row=['123','Test',epoch,15.2,.002,51.5,40,0,0,0,0,0];
const map={width:256,w:256,h:128,top:0,left:0};
test('Earth texture preference stays local and URL overrides never modify storage',()=>{
  const values=new Map(),host={localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},location:{}};
  assert.deepEqual(earthMemoryPreference(host),{saved:'auto',mode:'auto'});
  assert.deepEqual(saveEarthMemory('compact',host),{saved:'compact',mode:'compact'});
  host.location.search='?earthMemory=auto';
  assert.deepEqual(earthMemoryPreference(host),{saved:'compact',mode:'auto'});
  host.location.search='?earthMemory=invalid';
  assert.equal(earthMemoryPreference(host).mode,'compact');
  assert.throws(()=>saveEarthMemory('invalid',host),/auto or compact/);
  assert.deepEqual(earthMemoryPreference({get localStorage(){throw Error('denied');}}),{saved:'auto',mode:'auto'});
  assert.equal(values.size,1);
});
function context(){
  let draws=0,segments=0;
  const ctx={get draws(){return draws;},get segments(){return segments;},
    drawImage(){draws++;},lineTo(){segments++;},moveTo(){},save(){},restore(){},setLineDash(){},
    stroke(){},beginPath(){},setTransform(){},clearRect(){}};
  ctx.canvas={width:256,height:128,ownerDocument:{createElement:()=>({getContext:()=>ctx})}};
  return ctx;
}
test('Constrained caches still paint all pages on pause and stop work on cancel',()=>{
  const paths=[pathSettings({past:.5,future:1.2})],expected=[];
  for(const cacheBytes of [0,32768,1024*1024]){
    const renderer=createPathRenderer(sat,{cacheBytes}),ctx=context();
    renderer.prepare(null,null,row,{paths});
    for(const time of [epoch,epoch+4500000,epoch-7200000]){
      let p,n=0;
      do{
        p=renderer.render(ctx,{time,map,still:true,budget:0});
        assert.ok(renderer.retainedBytes<=cacheBytes);
        assert.ok(++n<40);
      }while(p.done!==p.total);
      assert.equal(p.errors,0);assert.ok(p.done>4);
      const segments=ctx.segments;
      renderer.render(ctx,{time,map,still:true});
      assert.equal(ctx.segments,segments);
    }
    assert.ok(ctx.segments>0);expected.push(ctx.segments);
    renderer.cancel();
    assert.equal(renderer.retainedBytes,0);
    assert.equal(renderer.render(ctx,{time:epoch,map}),null);
    renderer.clear();
  }
  assert.equal(new Set(expected).size,1);
});
test('Subdivided path fragments share endpoints and stay bounded',()=>{
  let previous=epoch,count=0;
  function accept({points}){
    assert.equal(points[0].t,previous);
    assert.ok(points.length<=512);previous=points.at(-1).t;count++;
  }
  accept(samplePathPage(satelliteRecord(row,sat),sat,epoch,epoch+600000,1000,'eci',.001,pathSettings({}),null,null,accept));
  assert.equal(previous,epoch+600000);
  assert.equal(count,2);
});
test('Guard checks both composite output and GPU footprint before any allocation',()=>{
  assert.throws(()=>presentationBudget({width:1e6,height:1e6}),/working buffers/);
  assert.throws(()=>presentationBudget({width:1280,height:720},20000,20000,4),/working buffers/);
  assert.ok(presentationBudget({width:1920,height:1080},1920,1080,4).bufferLimit<=96*1024**2);
});
test('Frame writes honor backpressure, restore buffers, and abort stream on cancellation',async()=>{
  const canvas={toBlob(fn){fn(new Blob([Uint8Array.of(82,73,70,70,0,0,0,0,87,69,66,80,86,80,56,32,1,0,0,0,1)]));}};
  const old=globalThis.document;
  globalThis.document={createElement:()=>canvas};
  try{
    const events=[],times=[];
    const sink={async write(){await Promise.resolve();events.push('write');},async close(){events.push('close');},async abort(){events.push('abort');}};
    const opts=captureSettings({format:'webm',step:-1,duration:2,width:32,height:32});
    await encodeViewer(opts,epoch,null,{writable:sink},async(_,t)=>{
      assert.equal(events.length,times.length+1);
      times.push(t);
      await assert.rejects(encodeViewer(opts,epoch,null,{},()=>{}),/Another viewer/);
    });
    assert.deepEqual(times,[epoch,epoch-1000,epoch-2000]);
    assert.deepEqual(events,['write','write','write','write','close']);
    assert.equal(canvas.width,1);
    const ctrl=new AbortController();
    await assert.rejects(encodeViewer(opts,epoch,null,{writable:sink,signal:ctrl.signal},async()=>ctrl.abort()),{name:'AbortError'});
    assert.equal(events.at(-1),'abort');assert.equal(canvas.height,1);
    events.length=0;
    await assert.rejects(encodeViewer(opts,epoch,null,{writable:sink,signal:ctrl.signal},()=>assert.fail()),{name:'AbortError'});
    assert.deepEqual(events,['abort']);
    events.length=0;
    const shots=[{name:'Approach',step:2,duration:3},{name:'Replay',offset:7,step:-2,duration:3}];
    const multi=captureSettings({...opts,shots});
    await assert.rejects(encodeViewer(multi,epoch,{start:epoch,end:epoch+6000},{writable:sink},()=>assert.fail()),/Replay/);
    assert.deepEqual(events,['abort']);
    const seen=[];
    await encodeViewer(multi,epoch,null,{writable:sink},async(_,t,f)=>seen.push([t-epoch,f.clip.name]));
    assert.deepEqual(seen,[[0,'Approach'],[2000,'Approach'],[3000,'Approach'],[7000,'Replay'],[5000,'Replay'],[4000,'Replay']]);
  }finally{if(old)globalThis.document=old;else delete globalThis.document;}
});

test('Playback signals a partial preview, then paused capture renders the entire interval',()=>{
  const renderer=createPathRenderer(sat,{cacheBytes:1}),ctx=context();
  renderer.prepare(null,null,row,{paths:[pathSettings({future:2,past:2})]});
  const partial=renderer.render(ctx,{time:epoch,map,budget:100});
  assert.equal(partial.preview,true);
  assert.equal(renderer.retainedBytes,0);
  let paused;
  do{paused=renderer.render(ctx,{time:epoch,map,still:true});}while(paused.done!==paused.total);
  assert.equal(paused.errors,0);assert.ok(paused.done>8);assert.ok(ctx.segments>0);
  assert.equal(renderer.status().pagesStreamed,paused.total);
  assert.equal(renderer.status().pagesSampled,paused.total);
  assert.equal(renderer.status().pagesReused,0);
  assert.equal(renderer.retainedBytes,0);renderer.clear();
});

test('Marker effects feed only opted-in paths and a muted source suppresses drawing',()=>{
  const id='sat:'+row[0],renderer=createPathRenderer(sat),ctx=context();
  const project={records:[row]},view={camera:{view:'map'},bindings:{[id]:{}}};
  renderer.prepare(project,view,row,{paths:[pathSettings({dataStyle:true})]});
  const appearance=(_,base)=>({...base,color:'#009999',visible:false});
  renderer.render(ctx,{map,time:epoch,appearance,budget:100});
  assert.equal(ctx.segments,0);
  renderer.prepare(project,view,row,{paths:[pathSettings({dataStyle:false})]});
  renderer.render(ctx,{map,time:epoch,appearance,budget:100});
  assert.ok(ctx.segments>0);
  renderer.clear();
});

import {pathScale,eventText} from '../public/orbit-objects.mjs';
test('Sky path colors use look angles and slant range at each sample, with unit conversions',()=>{
  const xy={x:0,y:0};
  for(const [quantity,unit,high] of [['@elevation','deg',90],['@slantRange','m',2997924.58],['@lightTime','s',.01]]){
    const spec=pathSettings({quantity,unit,low:0,high,pastColor:'#000000',futureColor:'#ffffff',missing:'hide'});
    const draw=pathScale(spec);
    for(const [a,tint] of [[0,'#000000'],[.5,'#808080'],[1,'#ffffff']]){
      const p={sky:{elevation:a*90,range:2997.92458*a}};
      assert.equal(draw(null,p,p,xy,xy),tint);
    }
    assert.equal(draw(null,{}, {},xy,xy),null);
  }
});
import {pathEventSnapshot} from '../public/workspace-view.mjs';
import {pathSolver} from '../public/compute-settings.mjs';
test('Path symbol queries keep bounded summaries across many repeats and detach returned data',()=>{
  const r=createPathRenderer(sat,{cacheBytes:0}),c=context();
  const tiny={w:6,h:3,width:6,left:0,top:0};
  let dots=0;
  Object.assign(c,{arc(){dots++;},fill(){}});
  r.prepare(null,null,row,{paths:[pathSettings({nodes:true,eventRadius:2,eventLabels:'off',past:16,future:16})]});
  const opts={map:tiny,time:epoch,still:true,budget:0,eventScale:2};
  let stats=r.render(c,opts);
  assert.equal(pathEventSnapshot(r).partial,true);
  const pending=pathEventSnapshot(r,{includeStatus:true});
  assert.equal(pending.status.time,pending.time);assert.equal(pending.status.partial,true);
  while(stats.done!==stats.total)stats=r.render(c,opts);
  const frame=pathEventSnapshot(r);
  assert.deepEqual(pathEventSnapshot(r,{includeStatus:true}),{...frame,status:r.status()});
  assert.equal(pending.status.partial,true);assert.equal('status' in frame,false);
  assert.throws(()=>pathEventSnapshot(r,{includeStatus:'false'}),/includeStatus/);
  assert.equal(frame.time,epoch);assert.equal(frame.partial,false);
  assert.equal(frame.groups.length,2);
  assert.ok(dots>=60);
  assert.equal(frame.groups.reduce((s,g)=>s+g.count,0),dots);
  assert.equal(r.retainedBytes,0);
  for(const g of frame.groups){
    assert.equal(g.caption,'');assert.equal(g.radius,2);
    const {time,member,x,y}=g.closest;
    assert.ok(g.first.time<time&&time<g.last.time);
    assert.equal(member,'sat:123');assert.ok(x<=3&&y<=1.5);
    assert.equal(pathEventSnapshot(r,{x,y}).groups[0].distance,0);
    g.closest.time=0;
  }
  assert.ok(pathEventSnapshot(r).groups.every(g=>g.closest.time>0));
  assert.deepEqual(pathEventSnapshot(r,{x:55,y:22}).groups,[]);
  for(const q of [{x:1},{radius:3},{x:1,y:0,radius:-1},{x:NaN,y:5},{bad:1}])
    assert.throws(()=>pathEventSnapshot(r,q));
  r.cancel();assert.deepEqual(pathEventSnapshot(r),{time:null,partial:false,groups:[]});
});
test('Event glyphs retain positions, timing and style while a paused path is paged, reused and cleared',()=>{
  assert.equal(eventText('Pe','relative',epoch+12200,epoch),'Pe +12 s');
  assert.equal(eventText('AN','relative',epoch-8100,epoch),'AN -8 s');
  assert.equal(eventText('DN','utc',epoch-800,epoch),'DN 2025-12-31 23:59:59Z');
  assert.equal(eventText('Δv 2','utc',epoch+12700,epoch),'Δv 2 00:00:13Z');
  assert.equal(eventText('Ap','off',epoch,epoch),'');
  for(const invalid of [{eventLabels:'x'},{eventRadius:0},{eventColor:'blue'}])assert.throws(()=>pathSettings(invalid));
  const r=createPathRenderer(sat),c=context(),dots=[];
  Object.assign(c,{arc(x,y,r){dots.push({x,y,r});},fill(){}});
  const path=pathSettings({nodes:true,apsides:true,eventRadius:4,eventColor:'#ff6498',eventLabels:'utc',past:.65,future:.65});
  r.prepare(null,null,row,{paths:[path]});
  const opts={map,time:epoch,still:true,budget:0,eventScale:1.5};
  let stats,i=0;
  do{stats=r.render(c,opts);assert.ok(++i<50);}while(stats.done!==stats.total);
  const snapshot=Array.from(r.events.values());
  assert.ok(snapshot.length>=4);
  for(const m of snapshot){
    assert.ok(dots.some(d=>m.x===d.x&&m.y===d.y&&d.r===6));
    assert.equal(m.color,'#ff6498');assert.match(m.text,/^(AN|DN|Pe|Ap) .*Z$/);
  }
  const count=dots.length;
  r.render(c,opts);
  assert.equal(dots.length,count);
  assert.deepEqual([...r.events.values()],snapshot);
  r.render(c,{...opts,still:false,budget:500,eventScale:1});
  assert.ok(r.events.size>=4&&[...r.events.values()].every(m=>m.radius===4));
  r.cancel();assert.equal(r.events.size,0);
});
import {rampStops,rampFraction,displaySettings,labelLayout} from '../public/workspace-view.mjs';
test('Caption placement respects markers, readouts and edges while allowing an explicit overlap policy',()=>{
  assert.equal(displaySettings().avoidLabels,true);
  assert.throws(()=>displaySettings({avoidLabels:1}),/collision/);
  assert.throws(()=>displaySettings({labelGap:-2}));
  const layout=labelLayout(300,200,{labelGap:8});
  layout.reserve(159,30,110,90);
  layout.reserve(145,65,10,10,0);
  const a=layout.place(150,70,5,85,15);
  assert.equal(a.left,150-5-8-85);
  const b=layout.place(150,70,5,85,15);
  assert.ok(b&&Math.abs(b.top-a.top)>=15);
  assert.equal(layout.place(300,0,3,410,15),undefined);
  const raw=labelLayout(300,200,{avoidLabels:false,labelGap:12});
  raw.reserve(0,0,300,200);
  assert.equal(raw.place(289,50,4,100,15).left,173);
  assert.equal(raw.place(289,50,4,100,15).left,173);
});
test('Readout callouts keep the projected anchor and respect reach, obstacles, disabled leaders and export scale',async t=>{
  const {registerHooks}=await import('node:module');
  if(!registerHooks)return t.skip('Node 22.15+ required to remap the browser satellite.js import');
  const hooks=registerHooks({resolve(id,ctx,next){
    return next(({'/assets/satellite.mjs':'satellite.js','/assets/astronomy.mjs':'astronomy-engine'})[id]??id,ctx);
  }});
  t.after(()=>hooks.deregister());
  const {paintLabelLeader}=await import('../public/workspace-markers.mjs');
  const build=reach=>{
    const layout=labelLayout(410,270,{labelReach:reach});
    layout.panel(120,94,170,82);
    layout.reserve(150,61,112,30);
    return layout;
  };
  assert.throws(()=>displaySettings({labelReach:-1}));
  for(const reach of [0,50])assert.equal(build(reach).place(205,135,6,100,15),undefined);
  const layout=build(52);
  assert.equal(layout.place(205,135,6,100,15,null,false),undefined);
  const hit=layout.place(205,135,6,100,15);
  assert.equal(hit.left,155);assert.equal(hit.top,186);
  assert.equal(hit.leader.y,7);assert.equal(hit.leader.dy,41);
  assert.equal(layout.place(205,135,6,100,15),undefined);
  const calls=[],c={globalAlpha:.5,fillStyle:'#fff',beginPath(){},save(){},restore(){},stroke(){},
    moveTo:(...p)=>calls.push(p),lineTo:(...p)=>calls.push(p)};
  paintLabelLeader(c,410,270,hit.leader,2);
  assert.deepEqual(calls,[[410,284],[410,366]]);
  assert.equal(c.lineWidth,2);assert.equal(c.globalAlpha,.4);
});
test('5,000 label candidates fit without overlap or a fixed label count limit',()=>{
  const layout=labelLayout(1366,768),boxes=[];
  const panel={left:343,top:255,right:594,bottom:500};
  layout.reserve(343,255,251,245);
  for(let i=0;i<5000;i++){
    const x=i*433%1366,y=i*89%768,w=50+i%73,h=14;
    const b=layout.place(x,y,5,w,h);
    if(!b)continue;
    const right=b.left+w,bottom=b.top+h;
    assert.ok(b.top>=0&&b.left>=0&&right<=1366&&bottom<=768);
    const clear=r=>b.left>=r.right||right<=r.left||b.top>=r.bottom||bottom<=r.top;
    assert.ok(clear(panel)&&boxes.every(clear));
    boxes.push({...b,right,bottom});
  }
  assert.ok(boxes.length>200&&boxes.length<5000);
});
test('Native scales and Workbench paths share exact ascending and descending band edges with legends',()=>{
  const spec=pathSettings({quantity:'@latitude',unit:'rad',low:-Math.PI/2,high:Math.PI/2,ramp:'steps',bands:3,
    pastColor:'#000000',futureColor:'#ffffff'});
  const x={x:0,y:0},y={x:100,y:0};
  const c={createLinearGradient(){return {stops:[],addColorStop(x,color){this.stops.push([x,color]);}};}};
  const lo={latitude:spec.low},hi={latitude:spec.high};
  const color=pathScale(spec);
  const stops=rampStops(spec,spec.pastColor,spec.futureColor);
  assert.equal(stops.length,6);
  for(const [a,b,reverse] of [[lo,hi,false],[hi,lo,true]]){
    const g=color(c,a,b,x,y);
    assert.equal(g.stops.length,6);
    for(const [i,[at,ink]] of g.stops.entries()){
      assert.ok(Math.abs(at-stops[i][0])<1e-12);
      assert.equal(ink,stops[reverse?5-i:i][1]);
    }
  }
  assert.equal(color(c,{latitude:0},{latitude:0},x,y),'#808080');
  assert.equal(rampFraction({...spec,ramp:'threshold'},0),1);
  assert.ok(rampStops({...spec,bands:100000000},spec.pastColor,spec.futureColor).length<260);
  assert.throws(()=>pathSettings({...spec,unit:'m'}));
  assert.throws(()=>displaySettings({paths:[{quantity:'named'}]},true));
  assert.throws(()=>pathSettings({quantity:'@bad'}));
  assert.throws(()=>pathSettings({...spec,high:spec.low}));
  assert.throws(()=>pathSettings({...spec,bands:1}));
});
test('Path readings are sampled per vertex, reused safely, converted and missing values respect policy',()=>{
  const spec=pathSettings({quantity:'range',unit:'m',low:0,high:10000,pastColor:'#000000',futureColor:'#ffffff'});
  let calls=0;
  const field=(id,key,t)=>{
    assert.equal(id,'range');
    if(key==='unit')return 'km';
    calls++;return t===0?null:t;
  };
  const c={},x={x:0,y:0},a={t:4},b={t:6};
  const scale=pathScale(spec,field);
  for(let i=0;i<2;i++)assert.equal(scale(c,a,b,x,x),'#808080');
  assert.equal(calls,2);
  assert.equal(pathScale(spec,(id,k)=>k==='unit'?'km':0)(c,a,b,x,x),'#000000');
  for(const [missing,ink] of [['base',undefined],['hide',null],['muted','#6f7e95']]){
    assert.equal(pathScale({...spec,missing},field)(c,{t:0},b,x,x),ink);
    assert.equal(pathScale({...spec,missing},null)(c,a,b,x,x),ink);
    assert.equal(pathScale({...spec,missing},()=>null)(c,a,b,x,x),ink);
  }
  assert.throws(()=>pathScale(spec,()=> 's'));
});
test('Renderer applies highlights before missing values and samples the actual trajectory on either side of epoch',()=>{
  const ctx=context(),renderer=createPathRenderer(sat);
  const path=pathSettings({quantity:'value',missing:'hide',highlight:'gate',highlightColor:'#987654',stepSeconds:40});
  renderer.prepare(null,null,row,{paths:[path]});
  const times=[],colors=[];
  ctx.stroke=()=>colors.push(ctx.strokeStyle);
  const gate={spans:[{start:epoch-5000,end:epoch+5000}],includes:t=>Math.abs(t-epoch)<5000};
  const result=renderer.render(ctx,{map,time:epoch,budget:200,band:()=>gate,field:(id,k,t)=>{times.push(t);return null;}});
  assert.ok(times.some(t=>t<epoch)&&times.some(t=>t>epoch));
  assert.ok(ctx.segments>0);
  assert.deepEqual([...new Set(colors)],['#987654']);
  assert.equal(result.errors,0);
  renderer.clear();
});

// Small control/legend smoke check without a browser, a renderer or a DOM package.
test('Path controls round-trip signed bounds and convert units. Legend navigation bounds DOM work.',async t=>{
  const {registerHooks}=await import('node:module');
  if(!registerHooks)return t.skip('Node 22.15+ required to remap the browser satellite.js import');
  const hooks=registerHooks({resolve(id,ctx,next){
    return next(({'/assets/satellite.mjs':'satellite.js','/assets/astronomy.mjs':'astronomy-engine'})[id]??id,ctx);
  }});
  const names=new Map();
  class Element{
    constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.style={};this.value='';}
    set name(key){names.set(key,this);}
    set textContent(s){this.firstChild={data:s};}
    get valueAsNumber(){return this.value===''?NaN:Number(this.value);}
    get childElementCount(){return this.children.length;}
    get options(){return this.children;}
    setCustomValidity(text){this.validationMessage=text;}
    setAttribute(key,value){this[key]=value;}
    getAttribute(key){return this[key]??null;}
    remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(n=>n!==this);}
    add(o){this.append(o);}
    addEventListener(){}
    append(...nodes){for(const n of nodes){if(typeof n==='string')continue;this.children.push(n);n.parentNode=n.parentElement=this;}}
    prepend(n){this.children.unshift(n);}
    replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  }
  const oldDoc=globalThis.document,oldOption=globalThis.Option;
  try{
    const {displayEditor,displayOverlay,compositeViewer,paintScenarioTrend}=await import('../public/workspace-markers.mjs');
    const {panelSettings,trendReader,trendSampler}=await import('../public/workspace-view.mjs');
    globalThis.document={createElement:tag=>new Element(tag),createElementNS:(namespaceURI,tag)=>Object.assign(new Element(tag),{namespaceURI})};
    globalThis.Option=class{constructor(name,value){this.value=value;}};
    const graph={objects:new Map(),items:new Map(),unit:()=>''};
    const record=[];record[16]={attitudeProgram:{schedule:{slew:{zones:[{uid:25,name:'Sun'}]}}}};
    for(const n of [{id:'sat:1',record},{id:'sensor',device:{parent:'sat:1'}},{id:'dish',op:'rfAntenna'},{id:'contact',type:'condition'}])graph.items.set(n.id,{name:n.id,...n});
    graph.objects.set('sat:1',graph.items.get('sat:1'));
    graph.objects.set('range',{id:'range',type:'scalar',op:'altitude',name:'Altitude',refs:{satellite:'sat:1'}});
    graph.objects.set('contact',{id:'contact',type:'condition',op:'threshold',refs:{value:'range'}});
    const local=displayEditor(new Element('div'),{sky:true,comparison:true,graph,
      data:displaySettings({blocks:[{text:'{observer} {minElevation|1}°'}],paths:[{highlight:'contact',past:2,future:3,
        dash:'custom',dashPattern:[8,2,1,2],dashOffset:-2,dashCap:'square'}]})});
    const config=local.read();
    assert.equal(config.paths[0].highlight,'contact');
    assert.equal(config.paths[0].future,3);
    assert.equal(config.paths[0].dashPattern,'8 2 1 2');
    assert.equal(config.paths[0].dashOffset,-2);
    assert.equal(config.paths[0].dashCap,'square');
    assert.ok(names.has('legendVisible')&&!names.has('path-frame')&&!names.has('path-projections'));
    const {formatDisplay}=await import('../public/workspace-view.mjs');
    assert.equal(formatDisplay(config.blocks[0],{time:epoch,observerName:'East',minElevation:30}),'East 30.0°');
    const chartOptions=displayEditor(new Element('div'),{graph,data:displaySettings({blocks:[{text:'Flight time'}]})});
    const controls=key=>names.get('panel-'+key);
    controls('kind').value='trend';controls('kind').onchange();
    assert.equal(controls('sampling').value,'window');
    assert.equal(controls('autoRange').checked,true);
    controls('source').value='speed';controls('source').onchange();
    controls('unit').value='m/s';controls('unit').onchange();
    assert.equal(controls('high').valueAsNumber,1000000);
    controls('sampling').value='scenario';controls('sampling').onchange();
    assert.equal(controls('seconds').parentNode.hidden,true);
    const panel=chartOptions.read().blocks[0].panel;
    assert.equal(panel.sampling,'scenario');assert.equal(panel.unit,'m/s');
    assert.equal(panel.autoRange,true);
    controls('source').value='value:range';controls('source').onchange();
    assert.equal(controls('unit').value,'');
    assert.equal(chartOptions.read().blocks[0].panel.source,'value:range');
    {
      const panel=panelSettings({kind:'trend',sampling:'scenario',source:'longitude',low:-180,high:180});
      const b={panel,precision:1,ink:'#ffffff'};
      const ctx={time:2500,project:{start:0,end:5000},record:['A'],sampleSelected:(_,t)=>[170,179,-179,-170,null,-160][t/1000]};
      const reader=trendReader(panel,ctx);
      const samples=trendSampler()(panel,ctx,5,reader.read);
      const lines=[],dots=[];
      const c={stroke(){},beginPath(){},moveTo(){},fill(){},lineTo(x,y){lines.push([x,y,this.strokeStyle]);},
        arc(x,y){dots.push([x,y]);},fillRect(){},fillText(){}};
      const footer=paintScenarioTrend(c,104,76,b,samples,-175,ctx.time,reader);
      assert.deepEqual(lines.filter(v=>v[2]===b.ink).map(v=>v[0]),[22,62]);
      assert.equal(dots.length,1);
      assert.equal(dots[0][0],52);
      assert.ok(footer.includes('-175.0 deg'));
    }
    const paths=displayEditor(new Element('div'),{graph,data:displaySettings({paths:[{quantity:'range',memberInput:'sat:1',highlight:'contact',highlightInput:'sat:1'}]})});
    assert.equal(paths.read().paths[0].highlightInput,'sat:1');
    const mode=names.get('path-eventMode');
    mode.value='outside';mode.onchange();
    assert.equal(paths.read().paths[0].eventMode,'outside');
    assert.equal(names.get('path-highlightColor').parentNode.hidden,true);
    const eventChoice=names.get('path-highlight');
    eventChoice.value='';eventChoice.onchange();
    assert.equal(paths.read().paths[0].highlightInput,'');
    assert.equal(paths.read().paths[0].eventMode,'highlight');
    assert.equal(names.get('path-highlightInput').parentNode.hidden,true);
    assert.equal(paths.read().paths[0].memberInput,'sat:1');
    const driver=names.get('path-quantity');
    driver.value='@speed';driver.oninput();
    assert.equal(paths.read().paths[0].memberInput,'');
    assert.equal(names.get('path-memberInput').parentNode.hidden,true);
    const oldWindow=globalThis.window;
    try{
      globalThis.window={};
      const base=displaySettings({capture:{format:'webm',shots:[{name:'Replay',offset:8,step:-1,duration:4,from:{view:'map',map:{x:.42,y:.5,zoom:2}}}]},
        capturePresets:[{name:'Square',settings:{width:640,height:640}}]});
      const editor=displayEditor(new Element('div'),{capture:()=>{},cameraChoices:()=>[],data:base});
      assert.deepEqual(editor.read().capture,base.capture);
      assert.deepEqual(editor.read().capturePresets,base.capturePresets);
      const draft=editor.outputDraft();editor.load(displaySettings());
      assert.equal(editor.read().capture,undefined);
      const restored=displayEditor(new Element('div'),{capture:()=>{},cameraChoices:()=>[],outputDraft:draft});
      assert.deepEqual(restored.read().capture,base.capture);
    }finally{if(oldWindow)globalThis.window=oldWindow;else delete globalThis.window;}
    const gear=displayEditor(new Element('div'),{graph,data:displaySettings({geometry:[{
      kind:'device',origin:'sensor',when:'contact',beamMode:'footprint',color:'#aabbcc',
      obstructions:false,statusTint:false,caption:'Field',width:3
    }]})});
    assert.equal(gear.read().geometry[0].beamMode,'footprint');
    assert.equal(gear.read().geometry[0].obstructions,false);
    assert.equal(names.get('geo-km').parentElement.hidden,true);
    const select=(key,value)=>{const input=names.get('geo-'+key);input.value=value;input.oninput?.();};
    select('beamMode','auto');
    assert.equal(names.get('geo-km').parentElement.hidden,false);
    select('origin','dish');
    assert.equal(names.get('geo-beamMode').parentElement.hidden,true);
    assert.equal(gear.read().geometry[0].when,'contact');
    gear.load(displaySettings({geometry:[{kind:'zone',origin:'sat:1',zoneId:'25',alarmColor:'#991122'}]}));
    assert.equal(gear.read().geometry[0].zoneId,'25');
    assert.equal(gear.read().geometry[0].alarmColor,'#991122');
    assert.equal(names.get('geo-source').parentElement.hidden,true);
    const editor=displayEditor(new Element('div'),{graph,pathCount:1});
    names.get('labelGap').value=8;
    names.get('avoidLabels').checked=false;
    assert.equal(editor.read().labelGap,8);
    assert.equal(editor.read().avoidLabels,false);
    const change=(key,value)=>{const input=names.get('path-'+key);input.value=value;input.oninput();};
    change('quantity','@latitude');
    assert.equal(editor.read().paths[0].low,-90);
    change('unit','rad');
    assert.ok(Math.abs(editor.read().paths[0].high-Math.PI/2)<1e-10);
    change('ramp','steps');
    const data=editor.read();
    editor.load(data);
    assert.deepEqual(editor.read(),data);
    const host=new Element('div'),show=displayOverlay(host,true);
    const settings=displaySettings({paths:Array.from({length:14},()=>data.paths[0]),textVisible:false});
    show(settings,{showPaths:true});
    const root=host.children[0],list=root.children[0].children[0];
    assert.equal(list.childElementCount,13);
    assert.equal(list.children[1].children[0].stops.length,10);
    list.children[0].children[1].onclick();
    assert.equal(list.childElementCount,3);
    // Exercise the actual export code with a recording context. No bitmap allocation.
    const draws=[],arcs=[],gradients=[];
    const box={x:0,y:0,left:0,top:0,width:160,height:60};
    const marker={getBoundingClientRect:()=>({...box,width:20,height:20}),classList:{contains:()=>false},id:'globe-reticle'};
    const area={getBoundingClientRect:()=>box,offsetWidth:160,querySelectorAll:q=>q.startsWith(':scope')?[list]:[]};
    const hostCanvas={id:'orbit-canvas',width:160,height:60,clientWidth:160,getBoundingClientRect:()=>box};
    const gis={...hostCanvas,id:'geometry'};
    hostCanvas.parentElement={
      querySelector:q=>q.includes('> canvas')?gis:q.includes('readouts')?area:null,
      querySelectorAll:q=>q.includes('#globe-reticle')?[marker]:[]
    };
    list.classList={contains:q=>q==='sd-bindings'};
    list.parentNode.classList={contains:()=>false};
    list.parentNode.getBoundingClientRect=()=>box;
    list.getBoundingClientRect=()=>box;
    const bar=list.children[1].children[0];
    bar.getBoundingClientRect=()=>box;
    list.querySelectorAll=q=>q==='i'?[bar]:[];
    const c={setTransform(){},translate(){},scale(){},clearRect(){},fillRect(){},save(){},restore(){},
      drawImage(n){draws.push(n.id);},beginPath(){},rect(){},clip(){},roundRect(){},fill(){},stroke(){},
      arc(...args){arcs.push(args);},createLinearGradient(){return {addColorStop:(t,ink)=>gradients.push([t,ink])};}};
    const output={width:160,height:60,getContext:()=>c};
    const oldStyle=globalThis.getComputedStyle,oldFilter=globalThis.NodeFilter;
    try{
      globalThis.document.querySelector=()=>null;
      globalThis.document.createTreeWalker=()=>({nextNode:()=>null});
      globalThis.NodeFilter={SHOW_TEXT:4};
      globalThis.getComputedStyle=()=>({opacity:1,borderTopWidth:'2px',backgroundColor:'transparent'});
      compositeViewer(output,hostCanvas,{background:'scene'},1,null,true);
      assert.deepEqual(draws,['orbit-canvas','geometry']);
      assert.deepEqual(gradients,bar.stops);
      assert.equal(arcs.length,1);assert.equal(arcs[0][2],9);
      compositeViewer(output,hostCanvas,{background:'scene'},1,null,false);
      assert.equal(arcs.length,1);assert.equal(gradients.length,bar.stops.length);
      document.querySelector=()=>assert.fail('No primary readout lookup during comparison export');
      document.getElementById=()=>assert.fail('No primary map overlays during comparison export');
      compositeViewer(output,{...hostCanvas,id:''},{background:'transparent',fit:'map'},1,{top:0,h:60,width:120},true,true);
      assert.equal(gradients.length,2*bar.stops.length);
      assert.equal(arcs.length,1);
      hostCanvas.parentElement.querySelectorAll=q=>q.includes('workspace-markers')?[marker]:[];
      globalThis.getComputedStyle=()=>({opacity:1,getPropertyValue:()=>'8px'});
      compositeViewer(output,hostCanvas,{background:'transparent'},1,null,false);
      assert.equal(arcs.length,2);assert.equal(arcs[1][2],4);
      hostCanvas.parentElement.querySelectorAll=()=>[];
      const oldResize=globalThis.ResizeObserver;
      try{
        globalThis.ResizeObserver=class{observe(){}disconnect(){}};
        document.addEventListener=document.removeEventListener=()=>{};
        document.createElementNS=(_,tag)=>document.createElement(tag);
        document.createElement=tag=>Object.assign(new Element(tag),{ownerDocument:document,getContext:()=>c,
          getBoundingClientRect:()=>box,clientWidth:160,clientHeight:60,querySelector:()=>null,
          querySelectorAll:()=>[],toBlob:fn=>fn(new Blob(['png']))});
        function el(parent,tag){const x=document.createElement(tag);parent.append(x);return x;}
        const {comparison}=await import('../public/studio-scene.mjs');
        const ctx={root:document.createElement('div'),el,btn:parent=>el(parent,'button'),mark(){},get:()=>host,
          monitorController:{list(){}},flight:()=>({active:true}),time:()=>epoch,project:{start:epoch,end:epoch+60000,
          workspace:{views:[{id:'main',layers:{track:false}}],activeView:'main'}}};
        const poses=new Map();
        ctx.graph={objects:new Map([['sat:123',{id:'sat:123',name:'Test',record:row}]]),items:new Map()};
        const views=comparison(ctx,()=>poses,(_id,s)=>s,()=>({}),()=>{},()=>[]);
        const api=ctx.monitorScenes,pane=api.add('new-globe',5);
        pane.paused=true;pane.lastEpoch=epoch+8000;pane.drawn=true;pane.dirty=false;
        const seen=[];
        const src={canvas:{width:160,height:60},controls:{},time:epoch,rate:1,now:50,
          scene:{compare:(canvas,view,flat,map,now,time)=>{seen.push(time);return {};},focusAt(){}}};
        const operation=api.capture(0,{width:160,height:60,offset:1,annotations:false});
        assert.throws(()=>api.style(0,{name:'Busy'}),/export/);
        views.frame(src);
        const blob=await operation;
        assert.equal(blob.type,'image/png');
        assert.deepEqual(seen,[epoch+9000]);assert.equal(pane.lastEpoch,epoch+8000);
        assert.equal(pane.exporting,false);assert.equal(api.describe()[0].time,epoch+8000);
        const originalFlight=ctx.flight;
        let failWarmup;
        ctx.flight=()=>({active:true,readyForCapture:()=>new Promise((_,reject)=>{failWarmup=reject;})});
        const warming=api.capture(0,{width:16,height:16});
        assert.throws(()=>api.style(0,{name:'Busy during warmup'}),/export/);
        assert.equal(pane.request,null);
        failWarmup(Error('Renderer failed'));
        await assert.rejects(warming,/Renderer failed/);
        assert.equal(pane.exporting,false);
        ctx.flight=originalFlight;
        const controller=new AbortController();
        const abort=api.capture(0,{width:16,height:16},{signal:controller.signal});
        controller.abort();
        await assert.rejects(abort,{name:'AbortError'});
        assert.equal(pane.request,null);
        const frozen=api.describe()[0];
        assert.throws(()=>api.style(0,{name:'Oops',display:{trailFade:0}}),/Display/);
        assert.throws(()=>api.style(0,{mode:'fixed',time:epoch-1}),/instant/);
        assert.throws(()=>api.style(0,{layers:{night:true}}),/layer/);
        assert.deepEqual(api.describe()[0],frozen);
        const next=api.style(0,{mode:'fixed',time:epoch+30000,name:'Held',fps:6,
          layers:{satellites:true,trails:true,labels:false},display:{trailSeconds:60,trailFade:1}});
        assert.equal(next.mode,'fixed');assert.equal(next.time,epoch+30000);
        assert.equal(pane.dirty,true);assert.equal(next.name,'Held');
        next.layers.trails=false;next.display.trailSeconds=2;
        assert.equal(api.describe()[0].layers.trails,true);
        assert.equal(api.describe()[0].display.trailSeconds,60);
        const cam=new PerspectiveCamera(42,160/60,.01,200);
        cam.position.set(0,0,3);cam.updateMatrixWorld();
        poses.set('sat:123',{fixed:{x:0,y:-7000,z:0},xyz:new Vector3(0,0,7000/6378.137),velocity:{x:7.5,y:0,z:0}});
        src.scene.compare=(canvas,v,flat,map,now,time)=>{seen.push(time);return cam;};
        const ends=[];
        c.transform=(dx,dy,a,b,x,y)=>ends.push([x+dx,y+dy]);
        c.moveTo=c.lineTo=()=>{};
        views.frame({...src,now:500});
        assert.equal(seen.at(-1),epoch+30000);assert.equal(ends.length,1);
        assert.ok(ends[0][0]<80&&Math.abs(ends[0][1]-30)<1e-6);
        assert.equal(pane.objects.length,1);
        api.style(0,{layers:{trails:false}});
        views.frame({...src,now:1000});
        assert.equal(ends.length,1);assert.equal(pane.objects.length,1);
        assert.equal(views.save()[0].view.layers.trails,false);
        const shifted=api.style(0,{mode:'offset',offsetSeconds:15});
        assert.equal(shifted.time,epoch+15000);assert.equal(shifted.mode,'offset');
        assert.equal(api.style(0,{mode:'linked'}).time,epoch);
        assert.deepEqual(ctx.project.workspace.views[0].layers,{track:false});
        api.close(pane);
        const west={id:'west',label:'West',latitude:0,longitude:-90,heightKm:0};
        const east={...west,id:'east',label:'East',longitude:90};
        ctx.project.targets=[west,east];ctx.project.records=[row];
        for(const point of ctx.project.targets)ctx.graph.objects.set('point:'+point.id,{point,name:point.label});
        ctx.flight=()=>({active:true,record:row});
        ctx.pick=id=>seen.push(id);
        const sky=api.add('new-sky',8,'point:west');
        assert.equal(sky.view.name,'Sky · West');
        assert.throws(()=>api.style(0,{minElevation:94}),/mask/);
        assert.throws(()=>api.style(0,{observer:'point:none'}),/observer/);
        assert.equal(api.describe()[0].camera.minElevation,0);
        assert.equal(api.describe()[0].camera.observer,'point:west');
        src.scene.compare=()=>assert.fail('No shared WebGL pass for a local sky window');
        src.scene.focusAt=()=>assert.fail('Sky must use the observer look angles');
        Object.assign(c,{canvas:sky.canvas,createRadialGradient:()=>({addColorStop(){}}),measureText:s=>({width:s.length*6}),fillText(){},setLineDash(){},quadraticCurveTo(){},closePath(){}});
        views.frame({...src,now:2000});
        assert.equal(sky.objects.length,1);
        assert.ok(Math.hypot(sky.objects[0].x-80,sky.objects[0].y-30)<1e-8);
        sky.canvas.onclick({offsetX:80,offsetY:30});
        assert.equal(seen.at(-1),'sat:123');
        const orig=api.describe()[0];
        api.style(0,{observer:'point:east',minElevation:30,mode:'fixed',time:epoch+5000,layers:{grid:false,moon:false}});
        views.frame({...src,now:3000});
        assert.equal(sky.objects.length,0);
        assert.equal(views.save()[0].view.camera.minElevation,30);
        assert.equal(orig.camera.minElevation,0);
        const shot=api.capture(0,{width:160,height:60,annotations:false,background:'transparent'});
        views.frame({...src,now:4000});
        assert.equal((await shot).type,'image/png');
        assert.equal(views.save()[0].time,epoch+5000);
        assert.deepEqual(ctx.project.workspace.views[0].layers,{track:false});
        api.close(sky);
      }finally{
        if(oldResize)globalThis.ResizeObserver=oldResize;else delete globalThis.ResizeObserver;
      }
    }finally{
      if(oldStyle)globalThis.getComputedStyle=oldStyle;else delete globalThis.getComputedStyle;
      if(oldFilter)globalThis.NodeFilter=oldFilter;else delete globalThis.NodeFilter;
    }
    show({...settings,legendVisible:false},{showPaths:true});
    assert.equal(root.hidden,true);
  }finally{
    hooks.deregister();
    if(oldDoc)globalThis.document=oldDoc;else delete globalThis.document;
    if(oldOption)globalThis.Option=oldOption;else delete globalThis.Option;
  }
});

test('Overlay shares a curve, skips offscreen objects and releases sampled panels when hidden',async()=>{
  const {displayOverlay}=await import('../public/workspace-markers.mjs');
  const {panelSettings}=await import('../public/workspace-view.mjs');
  const oldDoc=globalThis.document;
  const pen={setTransform(){},clearRect(){},fillRect(){},createLinearGradient:()=>({addColorStop(){}}),
    beginPath(){},stroke(){},fillText(){},moveTo(){},lineTo(){},fill(){},arc(){}};
  const create=tag=>({
    tagName:tag.toUpperCase(),ownerDocument:{defaultView:{}},children:[],dataset:{},
    style:{setProperty(name,value){this[name]=value;}},clientWidth:180,
    classList:{contains(){return false;}},getContext:()=>pen,offsetHeight:35,
    append(n){this.children.push(n);n.parentElement=this;},prepend(n){this.children.unshift(n);},
    replaceChildren(){this.children=[];},getBoundingClientRect(){return {left:0,top:0,width:400,height:300};}
  });
  try{
    globalThis.document={createElement:create};
    const host=create('div'),show=displayOverlay(host,true),root=host.children[0];
    const block=(unit,object='')=>({visible:true,anchor:'bottom-left',precision:1,text:'Range',ink:'#fff',
      panel:panelSettings({kind:'trend',sampling:'scenario',source:'value:'+(object||'r'),sampleSeconds:1,unit,object})});
    const settings={textVisible:true,legendVisible:false,blocks:[block('km'),block('m'),block('m','hidden')]};
    const context={time:1500,project:{start:0,end:3000},projectPoint:()=>null};
    const calls=[];
    function lookup(id,key,t){if(key==='unit')return 'km';calls.push([id,t]);return t/1000;}
    const finish=()=>{
      let retries=0;
      while(show(settings,context,lookup))assert.ok(++retries<8);
    };
    finish();
    assert.deepEqual(calls.map(([id,t])=>id+':'+t).sort(),['r:0','r:1000','r:1500','r:2000','r:3000']);
    const dock=root.children.find(n=>n.className==='bottom-left');
    assert.ok(dock.children[0].children[2].textContent.startsWith('1.5 km'));
    assert.ok(dock.children[1].children[2].textContent.startsWith('1500.0 m'));
    finish();
    assert.equal(calls.length,5);
    show(null,context,lookup);
    assert.equal(root.hidden,true);
    assert.equal(root.children.length,0);
    finish();
    assert.equal(calls.length,10);
    context.projectPoint=()=>({x:15,y:48});
    settings.blocks[2].panel.avoid=false;
    finish();
    const leader=root.children.find(n=>n.className==='of-leader');
    assert.equal(leader.hidden,false);
    assert.equal(leader.style.background,'#fff');
    assert.ok(parseFloat(leader.style.width)>0);
    const samples=calls.length;
    Object.assign(settings.blocks[2].panel,{leaderTip:'ring',tipDiameter:10,offscreen:'park'});
    finish();
    assert.equal(leader.dataset.tip,'ring');
    assert.equal(leader.style['--of-tip-size'],'10px');
    context.projectPoint=()=>null;
    finish();
    assert.equal(leader.hidden,true);
    context.projectPoint=()=>({x:120,y:170});
    finish();
    assert.equal(leader.hidden,false);
    assert.equal(calls.length,samples);
  }finally{if(oldDoc===undefined)delete globalThis.document;else globalThis.document=oldDoc;}
});

test('Paused color pages refresh on a changed project revision with the same callback and orbit',()=>{
  const ctx=context(),renderer=createPathRenderer(sat);
  const path=pathSettings({quantity:'reading',pastColor:'#123456',futureColor:'#654321'});
  renderer.prepare(null,null,row,{paths:[path]});
  let reading=0,calls=0;
  const opts={map,time:epoch,still:true,budget:200,source:{},field:()=>{calls++;return reading;}};
  const colors=new Set();
  ctx.stroke=()=>colors.add(ctx.strokeStyle);
  const draw=()=>{
    colors.clear();
    const p=renderer.render(ctx,opts);
    assert.equal(p.done,p.total);assert.equal(p.errors,0);
  };
  draw();assert.deepEqual([...colors],['#123456']);
  const first=calls;
  draw();assert.equal(calls,first);
  reading=1;opts.source={};
  draw();assert.deepEqual([...colors],['#654321']);assert.ok(calls>first);
  renderer.clear();
});

import {presentationPlan,presentationFrames,presentationFrame} from '../public/display.mjs';
test('One frame preview seeks without preroll, respects the cut and the final short step, and releases its canvas',async()=>{
  const old=globalThis.document;
  const canvas={toBlob(done,type){done(new Blob(['test'],{type}));}};
  globalThis.document={createElement:()=>canvas};
  try{
    const movie=captureSettings({format:'webm',width:960,height:540,shots:[
      {name:'Long shot',duration:1e7,step:.1},{name:'Cut',offset:12,duration:4.05,step:-2}]});
    const plan=presentationPlan(movie,epoch);
    assert.equal(plan.frames,100000005);
    assert.equal(presentationFrame(plan,100000002).time,epoch+12000);
    const samples=[];
    const png=await encodeViewer(movie,epoch,null,{previewFrame:plan.frames},async(c,t,{clip,index,fraction})=>{
      samples.push([index,t,clip.name,fraction,c.width,c.height]);
    });
    assert.equal(png.type,'image/png');
    assert.deepEqual(samples,[[100000004,epoch+7950,'Cut',1,960,540]]);
    assert.equal(canvas.width,1);
    for(const previewFrame of [-1,0,1.2,NaN,'2',plan.frames+1])
      await assert.rejects(encodeViewer(movie,epoch,null,{previewFrame},()=>assert.fail()),/Choose a frame/);
    await assert.rejects(encodeViewer(movie,epoch,null,{previewFrame:1,recovery:true},()=>assert.fail()),/without/);
    const ctrl=new AbortController();
    await assert.rejects(encodeViewer(movie,epoch,null,{previewFrame:2,signal:ctrl.signal},()=>ctrl.abort()),{name:'AbortError'});
    assert.equal(canvas.height,1);
  }finally{globalThis.document=old;}
});
import {shotCamera,shotSettings,captureRequest,reverseShot,shotTransitions} from '../public/workspace-view.mjs';
test('Return shots retrace camera cuts and transitions, including antipodes and the date line',()=>{
  for(const transition of Object.keys(shotTransitions))for(const x of [.75,.94,.11]){
    const from={view:'map',map:{x:.25,y:.25,zoom:1}},to={view:'map',map:{x,y:.7,zoom:3}};
    const shot=shotSettings({from,to,transition,duration:10,offset:-2.5,step:2});
    const back=reverseShot(shot);
    assert.equal(back.offset,7.5);
    assert.equal(back.step,-2);
    assert.deepEqual(reverseShot(back),shot);
    for(const u of [0,.01,.25,.5,.8,.99,1]){
      const a=shotCamera(shot,u).map,b=shotCamera(back,1-u).map;
      assert.ok(Math.abs(a.x-b.x-Math.round(a.x-b.x))<1e-11&&Math.abs(a.y-b.y)<1e-11&&Math.abs(a.zoom-b.zoom)<1e-11);
    }
  }
  const held=shotSettings({duration:0,step:-1,from:{view:'map',map:{x:0,y:.5,zoom:2}}});
  assert.deepEqual(reverseShot(held).from,held.from);
  assert.equal(reverseShot({offset:.0007,step:-1,duration:.0004}).offset,.001);
});
test('Timeline uses exact endpoints, millisecond rounding, signed steps and constant storage per shot',()=>{
  const plan=opts=>presentationPlan(captureSettings({format:'webm',...opts}),epoch);
  const times=data=>Array.from(presentationFrames(plan(data)),x=>x.time-epoch);
  assert.deepEqual(times({step:-.1,duration:.3}),[0,-100,-200,-300]);
  assert.deepEqual(times({step:2,duration:4.001}),[0,2000,4000,4001]);
  assert.deepEqual(times({step:-1,duration:0}),[0]);
  assert.deepEqual(times({step:1/3,duration:1}),[0,333,667,1000]);
  const big=plan({duration:1e7,step:.1});
  assert.equal(big.frames,100000001);assert.equal(big.clips.length,1);
  assert.equal(presentationFrames(big).next().value.time,epoch);
  assert.throws(()=>plan({shots:[{step:0}]}));
  assert.throws(()=>plan({fps:1e7}));
  const stored=displaySettings({capture:{format:'webm',shots:[{}]},capturePresets:[{name:'Photo',settings:{format:'png'}}]});
  assert.equal(captureRequest(stored,{preset:'Photo'}).shots,undefined);
  assert.equal(captureRequest(stored,{shots:[]}).shots,undefined);
  assert.throws(()=>captureRequest(stored,{preset:'Missing'}));
});
test('Shot cameras copy poses, wrap at the date line and use the shorter quaternion arc',()=>{
  const a={view:'map',map:{x:.98,y:.2,zoom:1}},b={view:'map',map:{x:.02,y:.8,zoom:4}};
  const s=shotSettings({from:a,to:b});
  a.map.x=.1;
  assert.deepEqual(shotCamera(s,.5).map,{x:1,y:.5,zoom:2});
  const g={view:'globe',zoom:0,rotation:[0,0,0,1]};
  const r=shotCamera(shotSettings({from:g,to:{...g,zoom:-4,rotation:[0,0,0,-1]}}),.5);
  assert.deepEqual(r.rotation,g.rotation);assert.equal(r.zoom,-2);
  assert.throws(()=>shotSettings({from:g,to:b}));
  assert.throws(()=>shotSettings({from:g,to:{...g,inertial:true}}));
  assert.throws(()=>shotSettings({from:{...g,rotation:[0,0,0,0]}}));
});

test('The Studio clock, globe and map consume the same physical samples. Driven fleet markers batch and remain pickable with names off',async t=>{
  const {registerHooks}=await import('node:module');
  if(!registerHooks)return t.skip('Node 22.15+ required');
  const hooks=registerHooks({resolve(id,ctx,next){
    return next(({'/assets/satellite.mjs':'satellite.js','/assets/astronomy.mjs':'astronomy-engine'})[id]??id,ctx);
  }});
  const old=Object.fromEntries(['document','ResizeObserver','CustomEvent'].map(k=>[k,globalThis[k]]));
  const glyphs=[],events=[];
  const surface={...context(),arc(x,y,r){this.last=[x,y,r];},fill(){glyphs.push([...this.last,this.fillStyle]);}};
  function el(parent,tag){
    const n={tag,style:{setProperty(){}},dataset:{},classList:{toggle(){}},setAttribute(){},
      clientWidth:256,clientHeight:128,children:[],prepend(x){this.children.unshift(x);},
      append(x){this.children.push(x);},replaceChildren(){this.children.length=0;},getContext:()=>surface};
    parent?.append(n);return n;
  }
  try{
    globalThis.document={createElement:tag=>el(null,tag),dispatchEvent:e=>events.push(e.detail)};
    globalThis.ResizeObserver=class{observe(){}disconnect(){}};
    globalThis.CustomEvent=class{constructor(type,{detail}){this.detail=detail;}};
    const {cameras}=await import('../public/studio-camera.mjs');
    const {workspaceMarkers}=await import('../public/workspace-markers.mjs');
    const {evaluateMarker}=await import('../public/studio-settings.mjs');
    const {importScenario}=await import('../public/scenarios.mjs');
    const {buildGraph}=await import('../public/lab-engine.mjs');
    const {readFileSync}=await import('node:fs');
    const p=importScenario(readFileSync(new URL('../output/Graphics-manager/Arc-equipment.json',import.meta.url),'utf8'));
    const satellite='sat:'+p.records[0][0];
    for(const op of ['latitude','longitude','altitude'])p.lab.nodes.push({
      id:'viewer-'+op,name:'Cross-check '+op,op,refs:{satellite},params:{}
    });
    const flight={setStudioView(){}};
    const ctx={root:el(null,'div'),el,btn:parent=>el(parent,'button'),mark(){},get:()=>el(null,'div'),
      monitorController:{list(){}},flight:()=>flight,time:()=>p.start,project:p,graph:buildGraph(p)};
    const camera=cameras(ctx);
    camera.changed();
    const survey=importScenario(readFileSync(new URL('../output/Graphics-manager/Survey-effects.json',import.meta.url),'utf8'));
    const second={...ctx,project:survey,graph:buildGraph(survey)};
    const linked=cameras(second);linked.changed();
    const receiver='sat:3000000403',other='sat:3000000492';
    const reference=linked.field('elevation','value',survey.start);
    const remapped=linked.field('elevation','value',survey.start,receiver,other);
    assert.ok(Number.isFinite(remapped)&&Math.abs(reference-remapped)>1);
    assert.equal(linked.field('elevation','value',survey.start),reference);
    second.project={...survey,targets:survey.targets.map(r=>({...r,latitude:r.latitude+2}))};
    second.graph=buildGraph(second.project);linked.changed();
    assert.notEqual(linked.field('elevation','value',survey.start,receiver,other),remapped);
    const id='sat:'+p.records[0][0];
    const sample=camera.markerPose(id,p.start);
    assert.ok(sample.altitude>545&&sample.altitude<560);
    assert.ok(sample.speed>7.5&&sample.speed<7.7);
    assert.ok(Math.abs(sample.radial)<.001);
    const current=camera.markerPose(id,p.start+90000);
    for(const seconds of [0,60,120,180,60,0]){
      const time=p.start+seconds*1000,pt=camera.markerPose(id,time);
      for(const op of ['latitude','longitude','altitude']){
        const reported=camera.field('viewer-'+op,'value',time);
        assert.ok(Number.isFinite(reported)&&Math.abs(pt[op]-reported)<1e-8,op+' at '+seconds+' s');
      }
    }
    const tangent=markerTrails({trailSeconds:10,trailPixels:200},{width:8192});
    for(const seconds of [60,180,120,60]){
      const at=p.start+seconds*1000;
      const delta=tangent.offset(camera.markerPose(id,at));
      const a=camera.markerPose(id,at-500),b=camera.markerPose(id,at+500);
      const error=Math.hypot(delta.x+8192/36*(b.longitude-a.longitude),delta.y-8192/36*(b.latitude-a.latitude));
      assert.ok(error<.02,'map tangent error '+error+' px');
    }
    const again=camera.markerPose(id,p.start+90000);
    assert.notEqual(sample.latitude,current.latitude);
    assert.equal(camera.markerPose(id,p.start),sample);
    assert.deepEqual(again,current);assert.equal(camera.markerPose(id,p.start+90000),again);
    const view={id:'main',camera:{view:'globe'},layers:{satellites:true,locations:false,labels:false},
      bindings:{'@satellites':{id:'@altitude',effect:'color',low:0,high:200,from:'#000000',to:'#ffffff',
        also:[{id:'@altitude',effect:'label'}]}}};
    const records=Array.from({length:193},(_,i)=>[String(i+1),'Test '+i]);
    const fleet={records,targets:[],workspace:{views:[view],activeView:'main',graphics:{}}};
    const host=el(null,'div'),overlay=workspaceMarkers(host);
    const pose=key=>{const x=Number(key.slice(4));return {longitude:x,latitude:15,altitude:x,fixed:{x,y:15,z:0}};};
    const style=(key,base,t)=>key==='sat:5'?{...base,visible:false}:evaluateMarker(fleet,view,key,base,t,()=>{},pose);
    assert.equal(overlay.load(fleet).size,0);
    const layer=host.children[0];
    assert.equal(layer.children.length,1);assert.equal(layer.children[0].tag,'canvas');
    const globe={projectSatellite:({x,y})=>({x,y})};
    const flat={project:({longitude:x,latitude:y})=>({x,y})};
    overlay.paint(epoch,true,false,flat,globe,style,null,pose);
    assert.equal(glyphs.length,192);assert.equal(glyphs.find(g=>g[0]===100)[3],'#808080');
    assert.equal(overlay.pick(5,15,.1),true);
    assert.notEqual(events.at(-1),'sat:5');
    overlay.pick(100,15,2);assert.equal(events.at(-1),'sat:100');
    const first=glyphs.splice(0);
    overlay.paint(epoch,true,true,flat,globe,style,null,pose);
    assert.deepEqual(glyphs,first);
    glyphs.length=0;
    overlay.paint(epoch,false,false,flat,globe,style,null,pose,1,'100');
    assert.equal(glyphs.length,191);assert.equal(glyphs.some(g=>g[0]===100),false);
    assert.equal(overlay.hasTrails,true);
    const tails=[],streaks={draw(c,p,pt,style){tails.push([c,pt.x,style.color]);}};
    overlay.paint(epoch,true,true,flat,globe,style,null,pose,1,null,streaks);
    assert.equal(tails.length,192);assert.deepEqual(tails.find(item=>item[1]===100),[surface,100,'#808080']);
    const canvas=layer.children[0];
    overlay.load({...fleet,records:records.slice(0,1)});
    assert.equal(canvas.width,1);assert.equal(canvas.height,1);
    overlay.paint(epoch,true,true,flat,globe,style,null,pose);
    assert.equal(layer.children[0].textContent,'');
    assert.equal(layer.children[0].hidden,false);
    const path=context();
    overlay.paint(epoch,true,true,flat,globe,style,null,pose,1,null,streaks,path);
    assert.equal(tails.length,193);assert.equal(tails.at(-1)[0],path);assert.equal(tails.at(-1)[1],1);
    overlay.paint(epoch,false,false,flat,globe,style,null,pose,1,'1',streaks,path);
    assert.equal(tails.length,193);
  }finally{
    hooks.deregister();
    for(const [k,v] of Object.entries(old))if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  }
});

import {earthGeodetic} from '../public/astro.mjs';
test('The pole convention agrees with the ellipsoid semi-minor axis for both signs',()=>{
  for(const sign of [-1,1]){
    const geo=earthGeodetic({x:0,y:0,z:sign*(6356.752314245+500)},sat);
    assert.equal(geo.longitude,0);
    assert.equal(geo.latitude,sign*Math.PI/2);
    assert.ok(Math.abs(geo.height-500)<1e-10);
  }
});

import {rideState} from '../public/astro.mjs';
test('Color and readout speed use physical velocity when the coordinate frame rotates',()=>{
  const library={...sat,sgp4:()=>({position:{x:7000,y:0,z:0},velocity:{x:0,y:7,z:0},inertialVelocity:{x:0,y:7.5,z:0}})};
  const orbit={jdsatepoch:2451545},settings=pathSettings({});
  const page=samplePathPage(orbit,library,epoch,epoch+1000,1000,'eci',1,settings);
  assert.equal(page.points[0].speed,7.5);
  assert.equal(rideState(orbit,{latitude:0,longitude:0},epoch,library,null,()=>({x:1,y:0,z:0})).speed,7.5);
});

test('Globe tangents follow a rolled camera and the selected frame including at GEO',()=>{
  const cam=new PerspectiveCamera(42,2,.01,200);
  cam.position.set(10,3,5);cam.lookAt(0,0,0);cam.rotateZ(.62);cam.updateMatrixWorld();
  const display={trailSeconds:120,trailPixels:400};
  const fixed=markerTrails(display,null,cam,1200,600,false);
  const rotating=markerTrails(display,null,cam,1200,600,true);
  function difference(pose,spin){
    const {fixed:p,velocity:v}=pose;
    function pixel(t){
      const a=new Vector3(p.x+t*(v.x-spin*p.y),p.z+t*v.z,-p.y-t*(v.y+spin*p.x));
      return a.multiplyScalar(1/6378.137).project(cam);
    }
    const d=pixel(-.5).sub(pixel(.5));
    return {x:d.x*600*120,y:-d.y*300*120};
  }
  const geo={fixed:{x:42164,y:0,z:0},velocity:{x:0,y:0,z:0}};
  assert.equal(fixed.offset(geo),undefined);
  const leo={fixed:{x:5060,y:4100,z:-2600},velocity:{x:2,y:3,z:6.7}};
  for(const [frame,spin,pose] of [[rotating,7.292115e-5,geo],[rotating,7.292115e-5,leo],[fixed,0,leo]]){
    const head=frame.offset(pose),ref=difference(pose,spin);
    assert.ok(Math.hypot(head.x-ref.x,head.y-ref.y)<1e-5);
  }
  const capped=markerTrails({...display,trailPixels:2},null,cam,1200,600,false,2).offset(leo);
  assert.ok(Math.abs(Math.hypot(capped.x,capped.y)-4)<1e-10);
});

test('Map streaks clip at the chart seam, wrap, fade and respect visibility',()=>{
  const d={trailSeconds:100,trailPixels:12,trailOpacity:40,trailFade:2};
  const chart={...map,width:1800,w:1800,h:900},streaks=markerTrails(d,chart);
  const pose={fixed:{x:-7000,y:0,z:0},velocity:{x:0,y:-7,z:0},latitude:0,altitude:621.863};
  const lines=[],colors=[],style={opacity:.5,color:'#12abef'};
  const c={...context(),clip(){},rect(){},transform(dx,dy,a,b,x,y){lines.push([x,y,x+dx,y+dy]);},createLinearGradient(...args){
    assert.deepEqual(args,[0,0,1,0]);return {addColorStop:(t,a)=>colors.push([t,a])};
  }};
  streaks.draw(c,pose,{x:3,y:450},style);
  assert.deepEqual(lines,[[1803,450,1791,450],[3,450,-9,450]]);
  assert.equal(c.globalAlpha,.2);
  assert.deepEqual(colors[0],[0,'#12abefff']);assert.deepEqual(colors[4],[.5,'#12abef40']);assert.deepEqual(colors.at(-1),[1,'#12abef00']);
  streaks.draw(c,pose,{x:3,y:450},{...style,visible:false});
  assert.equal(lines.length,2);
  streaks.draw(c,pose,{x:30,y:450},style);
  assert.equal(colors.length,9); // Same color within one frame reuses the fade.
  assert.equal(streaks.offset({...pose,fixed:{x:0,y:0,z:6800}}),undefined);
  for(const field of ['trailSeconds','trailPixels','trailOpacity'])assert.equal(markerTrails({...d,[field]:0},map),undefined);
});

test('Path scalars receive the current member across paged group draws, including the streaming branch',()=>{
  const second=[...row];second[0]='124';
  const project={records:[row,second],lab:{groups:[{id:'fleet',members:['sat:123','sat:124']}]}};
  const request=pathSettings({target:'fleet',quantity:'q',memberInput:'sat:123',past:.1,future:.1});
  const engine=createPathRenderer(sat,{cacheBytes:0});
  engine.prepare(project,null,null,{paths:[request]});
  const seen=new Set(),times=new Set();
  const field=(id,key,t,role,member)=>{
    assert.equal(id,'q');assert.equal(role,'sat:123');assert.ok(Number.isFinite(t));
    seen.add(member);times.add(t);return member==='sat:123'?0:1;
  };
  const c=context(),colors=new Set();c.stroke=()=>colors.add(c.strokeStyle);
  const stats=engine.render(c,{field,time:epoch,map,still:true,budget:250});
  assert.equal(stats.errors,0);
  assert.deepEqual([...seen],['sat:123','sat:124']);
  assert.ok(colors.has(request.pastColor)&&colors.has(request.futureColor)&&times.size>2);
  engine.clear();
  const a={t:epoch},point={x:0,y:0};
  const tint=pathScale(request,field);
  assert.equal(tint(c,a,a,point,point,'sat:123'),request.pastColor);
  assert.equal(tint(c,a,a,point,point,'sat:124'),request.futureColor);
});

test('Packed windows split exact sub-step events and share a bounded batch across viewers',async()=>{
  const a=epoch+175,b=epoch+181,c=epoch+588,d=epoch+646;
  const requests=[];
  const events=pathEventCache(async req=>{
    requests.push(req);
    return req.queries.map(q=>({bounds:Float64Array.from(q.member?[a,b,c,d]:[])}));
  },10);
  const tracked=events('gate','sat:1','sat:2');
  assert.equal(tracked,events('gate','sat:1','sat:2'));
  const fixed=events('gate','','sat:2');
  assert.equal(fixed,events('gate','','sat:3'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,1);assert.equal(requests[0].queries.length,2);
  for(const t of [a-1,a,b-1,b,c,d])assert.equal(tracked.includes(t),t>=a&&t<b||t>=c&&t<d);
  assert.equal(fixed.includes(a),false);
  const path=samplePathPage(satelliteRecord(row,sat),sat,epoch,epoch+1000,90000,'map',1,pathSettings({}),tracked);
  assert.deepEqual(path.points.map(p=>p.t),[epoch,a,b,c,d,epoch+1000]);
  events.dispose();
});

test('Paused group rendering resumes at the next member after event waits and cancellation stops further requests',async()=>{
  const records=Array.from({length:12},(_,i)=>[String(i+1),...row.slice(1)]);
  const project={records,lab:{groups:[{id:'all',members:records.map(r=>'sat:'+r[0])}]}};
  const path=pathSettings({target:'all',highlight:'active',highlightInput:'sat:1',past:.02,future:.02});
  const renderer=createPathRenderer(sat,{cacheBytes:0}),c=context();
  renderer.prepare(project,null,null,{paths:[path]});
  let calls=0;
  const seen=new Set(),colors=new Set();
  c.stroke=()=>colors.add(c.strokeStyle);
  const band=pathEventCache(async ({queries})=>{
    calls++;return queries.map(({member,role})=>{
      assert.equal(role,'sat:1');seen.add(member);
      return {bounds:Float64Array.from(member==='sat:12'?[epoch-1000000,epoch+1000000]:[])};
    });
  },10,null,{budget:64});
  const draw=()=>renderer.render(c,{map,band,time:epoch,budget:200,still:true});
  assert.equal(draw().waiting,true);
  let result;
  for(let i=0;i<22;i++){
    await new Promise(resolve=>setImmediate(resolve));
    result=draw();if(result.total===result.done)break;
  }
  assert.equal(result.total,result.done);assert.equal(result.errors,0);
  assert.equal(seen.size,12);assert.ok(colors.has(path.highlightColor));assert.ok(colors.has(path.pastColor));
  assert.equal(draw().waiting,undefined);
  renderer.clear();band.dispose();
  let finish;
  const inflight=pathEventCache(()=>new Promise(resolve=>{calls++;finish=resolve;}),10);
  renderer.prepare(project,null,null,{paths:[path]});
  renderer.render(c,{map,band:inflight,time:epoch,still:true});
  await new Promise(resolve=>setImmediate(resolve));
  const before=calls;
  renderer.cancel();inflight.dispose();finish([]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,before);assert.equal(renderer.active,false);assert.equal(renderer.retainedBytes,0);
});

test('Only the last event consumer stops a running worker. Resume discards stale replies and reuses its new snapshot',async()=>{
  const workers=[],errors=[],project={records:[row],workspace:{desk:{large:'skip me'}}};
  const solve=pathSolver(project,()=>{
    const w={calls:[],postMessage(data){this.calls.push(data);},terminate(){this.stopped=true;}};
    workers.push(w);return w;
  });
  const events=pathEventCache(solve,10,message=>errors.push(message));
  const opts={time:epoch,map,band:events,still:true,budget:150};
  const first=createPathRenderer(sat),other=createPathRenderer(sat);
  const paths=[pathSettings({highlight:'pass',past:.01,future:.01})];
  const draw=renderer=>renderer.render(context(),opts);
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  for(const r of [first,other])r.prepare(null,null,row,{paths});
  assert.equal(draw(first).waiting,true);
  first.cancel();await tick();assert.equal(workers.length,0);
  first.resume();assert.ok(draw(first).waiting);
  await tick();
  assert.ok(draw(other).waiting);
  const [w]=workers,late=w.onmessage;
  first.cancel();assert.ok(!w.stopped);
  other.clear();assert.equal(w.stopped,true);
  first.resume();assert.ok(draw(first).waiting);
  await tick();
  assert.equal(workers.length,2);
  const fresh=workers[1];
  assert.equal(fresh.calls[0].project.workspace.desk,undefined);
  assert.deepEqual(fresh.calls[0].project.records,[row]);
  late({data:{serial:w.calls[0].serial,error:'stale!'}});
  await tick();assert.ok(draw(first).waiting);
  fresh.onmessage({data:{serial:fresh.calls[0].serial,result:[{bounds:new Float64Array()}]}});
  await tick();const stats=draw(first);assert.equal(stats.done,stats.total);assert.equal(stats.errors,0);
  events('second');await tick();assert.equal(fresh.calls[1].project,null);
  events.dispose();assert.equal(fresh.stopped,true);await tick();
  assert.deepEqual(errors,[]);
});

test('Browser worker entry point transfers per-member event arrays, reuses the project, and releases stale sessions',async t=>{
  const {registerHooks}=await import('node:module');
  if(!registerHooks)return t.skip('Node 22.15+ required');
  const hooks=registerHooks({resolve(id,ctx,next){
    return next(({'/assets/satellite.mjs':'satellite.js','/assets/astronomy.mjs':'astronomy-engine'})[id]??id,ctx);
  }});
  const old=globalThis.self;
  try{
    const {importScenario}=await import('../public/scenarios.mjs');
    const {readFileSync}=await import('node:fs');
    const p=importScenario(readFileSync(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url),'utf8'));
    let deliver;
    globalThis.self={postMessage:(msg,transfer=[])=>deliver(structuredClone(msg,{transfer}))};
    await import('../public/lab-worker.mjs');
    const query=(project,member)=>new Promise(resolve=>{
      deliver=resolve;
      self.onmessage({data:{serial:5,project,request:{mode:'pathEvents',stepSeconds:10,
        queries:[{id:'high-pass',role:'sat:3000000403',member}]}}});
    });
    const first=await query(p,'sat:3000000403');
    assert.equal(first.error,undefined);
    assert.deepEqual(Array.from(first.result[0].bounds,t=>t-p.start),[0,92138]);
    const other=await query(null,'sat:3000000491');
    assert.deepEqual(Array.from(other.result[0].bounds,t=>t-p.start),[18281,114023]);
    const repeat=await query(null,'sat:3000000403');
    assert.deepEqual(repeat.result,first.result);
    self.onmessage({data:{request:{mode:'releasePathEvents'}}});
    assert.match((await query(null,'sat:3000000403')).error,/expired/);
  }finally{hooks.deregister();if(old===undefined)delete globalThis.self;else globalThis.self=old;}
});

test('Inside and outside strokes exclude unknown intervals and preserve scalar colors on short visible arcs',async()=>{
  const at=s=>epoch+1000*s;
  const band=pathEventCache(async()=>[{
    bounds:Float64Array.of(at(3),at(4)),
    known:Float64Array.of(at(2),at(5),at(8),at(9))
  }],10);
  const event=band('gate');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(event.outside(at(1)),false);assert.equal(event.outside(at(2)),true);
  assert.equal(event.outside(at(3)),false);assert.equal(event.outside(at(4)),true);
  assert.equal(event.outside(at(5)),false);assert.equal(event.outside(at(8)),true);
  const draw=eventMode=>{
    const renderer=createPathRenderer(sat),c=context(),times=new Set(),inks=new Set();
    const request=pathSettings({units:'minutes',past:0,future:1,highlight:'gate',highlightColor:'#fa7722',eventMode,
      quantity:'test',stepSeconds:90,pastColor:'#234567',futureColor:'#888888'});
    renderer.prepare(null,null,row,{paths:[request]});
    c.stroke=()=>inks.add(c.strokeStyle);
    const stats=renderer.render(c,{map,band,still:true,time:epoch,budget:100,field:(_id,_key,t)=>{
      times.add((t-epoch)/1000);return 0;
    }});
    assert.equal(stats.done,stats.total);renderer.clear();return {times,inks};
  };
  assert.deepEqual(draw('inside'),{times:new Set([3,4]),inks:new Set(['#234567'])});
  assert.deepEqual(draw('outside'),{times:new Set([2,3,4,5,8,9]),inks:new Set(['#234567'])});
  const inverse=draw('highlightOutside');
  assert.ok(inverse.inks.has('#fa7722')&&inverse.inks.has('#234567'));
  assert.throws(()=>pathSettings({eventMode:'outside'}),/event/);
  band.dispose();
});

test('Repeated map gradients retain the current fleet member at both ends of every stroke',()=>{
  const path=pathSettings({quantity:'derived',memberInput:'sat:1',past:.2,future:.2,stepSeconds:100,low:-1000,high:1000});
  const c=context(),renderer=createPathRenderer(sat);
  const members=new Set();
  let gradients=0;
  c.createLinearGradient=()=>{gradients++;return {addColorStop(){}};};
  renderer.prepare(null,null,row,{paths:[path]});
  renderer.render(c,{map:{...map,w:1024},time:epoch,still:true,budget:200,field:(_id,_key,t,role,member)=>{
    members.add(member);return (t-epoch)/1000;
  }});
  assert.ok(gradients>3);
  assert.deepEqual([...members],['sat:123']);renderer.clear();
});

test('Sky path cache separates sky masks, viewing stations and route outages in a paused window',async()=>{
  const {skyProjection}=await import('../public/orbit-objects.mjs');
  const {readFileSync}=await import('node:fs');
  const survey=JSON.parse(readFileSync(new URL('../output/Graphics-manager/Survey-sky.json',import.meta.url))).project;
  const chart={x:128,y:64,r:60},c=context(),renderer=createPathRenderer(sat,{cacheBytes:512*1024});
  const path=pathSettings({past:0,future:3,units:'minutes',stepSeconds:10,plane:true,projections:true});
  const [west,east]=survey.targets,selected=survey.records[0],time=survey.start;
  renderer.prepare(null,null,selected,{paths:[path]});
  const points=[];c.moveTo=c.lineTo=(x,y)=>points.push([x,y]);
  function draw(observer,mask){
    points.length=0;
    const sky=skyProjection(observer,time,chart,mask);
    let stats,cycles=0;
    do{
      stats=renderer.render(c,{time,sky,still:true,budget:1});
      assert.ok(++cycles<80);
    }while(stats.done!==stats.total);
    assert.equal(stats.errors,0);
    assert.ok(renderer.retainedBytes<=512*1024);
    for(const [x,y] of points)assert.ok(Math.hypot(x-chart.x,y-chart.y)<=chart.r*(1-mask/90)+1e-6);
    return points.slice();
  }
  const first=draw(west,30);
  assert.ok(first.length>5);
  assert.deepEqual(draw(west,90),[]);
  const other=draw(east,30);
  assert.ok(other.length>5);assert.notDeepEqual(first,other);
  const live={...west};
  assert.deepEqual(draw(live,30),first);
  Object.assign(live,east);
  assert.deepEqual(draw(live,30),other);
  assert.deepEqual(draw(west,30),first);
  const moving={...west,geometry:{kind:'route',vertices:[[west.longitude,west.latitude,0,time],[east.longitude,east.latitude,0,time+180000]],
    gaps:[[time+10200,time+10210]]}};
  const sky=skyProjection(moving,time,chart,0);
  assert.equal(skyProjection(moving,time+10205,chart,0).observer,undefined);
  const page=samplePathPage(satelliteRecord(selected,sat),sat,time,time+30000,10000,'sky',.01,path,null,null,null,sky);
  assert.ok(page.points.some(p=>p.t===time+10200&&!p.sky));
  assert.ok(page.points.some(p=>p.t===time+10210&&p.sky));
  renderer.clear();assert.equal(renderer.retainedBytes,0);
});

test('Canvas resize never allocates the cross-product of two long dimensions',()=>{
  // Scalar simulation only. No pixel buffer, context, or browser.
  let w=480,h=8192;
  const sizes=[];
  const model={get width(){return w;},get height(){return h;},
    set width(n){w=n;sizes.push(w*h);},set height(n){h=n;sizes.push(w*h);}};
  for(const [x,y] of [[8192,480],[480,8192],[480,8192],[16,1024],[4096,2048],[1,1]]){
    const limit=Math.max(w*h,x*y),unchanged=w===x&&h===y;
    sizes.length=0;sizeSurface(model,x,y);
    assert.equal(w,x);assert.equal(h,y);
    assert.ok(sizes.every(n=>n<=limit));
    if(unchanged)assert.equal(sizes.length,0);
  }
});

test('Recovery commits one frame with each cursor and resumes with the original shots, clock and camera',async()=>{
  // Tiny IndexedDB contract model with atomic updates. No file or browser IO.
  const tables={};
  let quota=false;
  const db={
    close(){},
    createObjectStore(name){tables[name]=new Map();},
    transaction(names){
      const copy=Object.fromEntries(names.map(name=>[name,new Map(tables[name])]));
      const pending=[];
      let stopped=false;
      const tx={
        abort(){stopped=true;},
        objectStore(name){
          const map=copy[name];
          const get=result=>{const req={result};pending.push(req);return req;};
          return {
            get(key){return get(map.get(JSON.stringify(key)));},
            getAll(){return get([...map.values()]);},
            put(v,key){map.set(JSON.stringify(key),v);},
            add(v,key){
              if(map.has(JSON.stringify(key)))throw Error('Duplicate key');
              if(name==='frames'&&quota){tx.error={name:'QuotaExceededError'};tx.abort();}
              map.set(JSON.stringify(key),v);
            },
            delete(key){
              if(name==='frames'){
                for(const k of map.keys())if(JSON.parse(k)[0]===key.lower[0])map.delete(k);
              }else map.delete(JSON.stringify(key));
            }
          };
        }
      };
      queueMicrotask(()=>{
        for(const req of pending)if(!stopped)req.onsuccess?.();
        if(stopped)tx.onabort();
        else{Object.assign(tables,copy);tx.oncomplete();}
      });
      return tx;
    }
  };
  const old={document:globalThis.document,indexedDB:globalThis.indexedDB,IDBKeyRange:globalThis.IDBKeyRange};
  const renderTimes=[];
  let payload=0;
  const canvas={toBlob(fn){
    fn(new Blob([Uint8Array.of(82,73,70,70,0,0,0,0,87,69,66,80,86,80,56,32,2,0,0,0,17,payload)]));
  }};
  const record=(_,t,f)=>{renderTimes.push([t-epoch,f.index]);payload=f.index;};
  const bytes=async blob=>Array.from(new Uint8Array(await blob.arrayBuffer()));
  try{
    globalThis.document={createElement:()=>canvas};
    globalThis.indexedDB={open(){const r={result:db};queueMicrotask(()=>{r.onupgradeneeded();r.onsuccess();});return r;}};
    globalThis.IDBKeyRange={bound:(lower,upper)=>({lower,upper})};
    const settings=captureSettings({format:'webm',width:16,height:16,fps:23.976,
      shots:[{name:'Pass',duration:3,step:2},{name:'Reverse',offset:9,duration:5,step:-2}]});
    const project={name:'West test',start:epoch,end:epoch+10000,records:[['123','craft',epoch]],time:epoch};
    const view={width:160,height:90,kind:'Studio map',camera:{view:'map',map:{x:.1,y:.2,zoom:2}},context:{display:{blocks:[]},selected:'123'}};
    const expected=await bytes(await encodeViewer(settings,epoch,project,{},record));
    renderTimes.length=0;
    const start=await movieSource({recovery:true},settings,epoch,project,view);
    const controller=new AbortController();
    await assert.rejects(encodeViewer(settings,epoch,project,{checkpoint:start,signal:controller.signal,onCheckpoint:r=>{
      if(r.count===4)controller.abort();
    }},record),{name:'AbortError'});
    assert.equal(canvas.width,1);
    const [row]=await savedMovies(),id=row.id;
    assert.equal(row.count,4);assert.equal(row.bytes,8);assert.equal(row.total,7);
    assert.deepEqual(renderTimes,[[0,0],[2000,1],[3000,2],[9000,3]]);
    const parts=[];
    await saveMovie(id,{first:3,last:4,writable:{write:b=>parts.push(b),close(){}}});
    assert.equal(parts.length,3);
    const reference=[];
    await encodeViewer(captureSettings({format:'webm',width:16,height:16,fps:23.976,duration:1,step:1}),epoch,null,
      {writable:{write:b=>reference.push(b),close(){}}},(_,t,f)=>{payload=2+f.index;});
    assert.deepEqual(await bytes(new Blob(parts)),await bytes(new Blob(reference)));
    await assert.rejects(saveMovie(id,{last:5}),/range/);
    const resume=(changes={})=>movieSource({recovery:id},captureSettings({}),epoch+7000,project,{...view,...changes});
    await assert.rejects(resume({width:180}),/size|pixels/);
    await assert.rejects(resume({kind:'Sky'}),/original/);
    await assert.rejects(resume({context:{selected:'456'}}),/selection/);
    project.records[0][1]='new';
    await assert.rejects(resume(),/scenario/);
    project.records[0][1]='craft';project.time=epoch+7400;
    const checkpoint=await resume({camera:{view:'map',map:{x:.25,y:.5,zoom:1}}});
    assert.deepEqual(checkpoint.camera,view.camera);
    assert.equal(checkpoint.startTime,epoch);
    assert.deepEqual(checkpoint.settings,settings);
    quota=true;
    await assert.rejects(encodeViewer(settings,epoch,project,{checkpoint},record),/full/);
    assert.equal((await savedMovies())[0].count,4);assert.equal(tables.frames.size,4);
    quota=false;renderTimes.length=0;
    const chunks=[];
    await encodeViewer(settings,epoch,project,{checkpoint,writable:{write:part=>chunks.push(part),close(){}}},record);
    assert.deepEqual(renderTimes,[[7000,4],[5000,5],[4000,6]]);
    assert.deepEqual(await bytes(new Blob(chunks)),expected);
    assert.deepEqual(await bytes(await saveMovie(id)),expected);
    await assert.rejects(resume(),/All frames/);
    await removeMovie(id);
    assert.equal(tables.frames.size+tables.jobs.size+tables.recipes.size,0);
    await assert.rejects(resume(),/not found/);
    const fresh=await movieSource({recovery:true},settings,epoch,project,view);
    const interrupted=new AbortController();
    await assert.rejects(encodeViewer(settings,epoch,project,{checkpoint:fresh,signal:interrupted.signal,
      onCheckpoint:r=>{if(r.count===5)interrupted.abort();}},record),{name:'AbortError'});
    const checkpoint2=await movieSource({recovery:fresh.row.id},settings,epoch,project,view);
    renderTimes.length=0;
    const result=await encodeViewer(settings,epoch,project,{checkpoint:checkpoint2},record);
    assert.equal(result.count,7);assert.deepEqual(renderTimes,[[5000,5],[4000,6]]);
    assert.deepEqual(await bytes(await saveMovie(result.id)),expected);
    await removeMovie(result.id);
  }finally{
    db.onversionchange?.();
    for(const [key,value] of Object.entries(old))if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  }
});

import {Quaternion} from 'three';
test('Exact frame counts keep the mission clock independent of the camera and give reversible timestamps',()=>{
  const from={view:'map',map:{x:.96,y:.6,zoom:1}},to={view:'map',map:{x:.04,y:.4,zoom:3}};
  for(const duration of [0,.001,.007,11.011,200.001])for(const step of [-2,1])for(const frameCount of [2,5,61,100]){
    const a=shotSettings({from,to,duration,offset:.15,step,frameCount,turns:-2,transition:'ease-in'}),b=reverseShot(a);
    assert.deepEqual(reverseShot(b),a);
    const plan=presentationPlan(captureSettings({format:'webm',shots:[a,b]}),epoch);
    const frames=Array.from(presentationFrames(plan));
    assert.equal(frames.length,frameCount*2);
    for(let i=0;i<frameCount;i++){
      const f=frames[i],r=frames.at(-1-i);
      assert.equal(f.time,r.time);
      assert.equal(f.fraction,i/(frameCount-1));
      assert.equal(presentationFrame(plan,i+1).time,f.time);
      const x=shotCamera(a,f.fraction).map,y=shotCamera(b,r.fraction).map;
      assert.ok(Math.abs(x.x-y.x-Math.round(x.x-y.x))<1e-10);
      assert.ok(Math.abs(x.y-y.y)+Math.abs(x.zoom-y.zoom)<1e-10);
      if(!duration)assert.equal(f.time,epoch+150);
    }
    assert.equal(frames[frameCount-1].time,epoch+150+Math.sign(step)*Math.round(duration*1000));
  }
  const pose=shotSettings({from,turns:2,transition:'linear',duration:0,frameCount:100000001});
  const huge=presentationPlan(captureSettings({format:'webm',shots:[pose]}),epoch,{start:epoch,end:epoch});
  const f=presentationFrame(huge,62500001);
  assert.equal(f.fraction,.625);assert.equal(shotCamera(pose,f.fraction).map.x,2.21);
  assert.deepEqual(shotCamera(pose,1),from);
  const long=shotSettings({...pose,duration:31536000.001});
  const pair=presentationPlan(captureSettings({format:'webm',shots:[long,reverseShot(long)]}),epoch);
  for(const j of [49999999,50000000,50000001,99999999]){
    const time=epoch+Number((BigInt(j)*31536000001n+50000000n)/100000000n);
    assert.equal(presentationFrame(pair,j+1).time,time);
    assert.equal(presentationFrame(pair,pair.frames-j).time,time);
  }
  for(const row of [{frameCount:1},{frameCount:1.5},{frameCount:Infinity},{turns:1},{from,turns:.2},
    {from,turns:2,transition:'hold'},{from,turns:2,duration:0},{from,turns:1,turnAxis:'up'}])assert.throws(()=>shotSettings(row));
});
test('Full globe and ride revolutions match independent Three.js rotations and mirror around every easing curve',t=>{
  const axes={north:[0,1,0],right:[1,0,0],up:[0,1,0],roll:[0,0,1]};
  const start=new Quaternion(.1,.4,-.2,.8).normalize(),end=new Quaternion(-.8,-.2,.4,-.3).normalize();
  let n=0,worst=0;
  const check=(a,b)=>{n++;worst=Math.max(worst,Math.abs(1-Math.abs(a.dot(b))));};
  for(const view of ['globe','ride'])for(const [turnAxis,axis] of Object.entries(axes)){
    const from={view,zoom:.1,rotation:start.toArray()},to={view,zoom:.35,rotation:end.toArray()};
    assert.throws(()=>shotSettings({from,turnAxis:['up'],turns:1}));
    assert.throws(()=>shotSettings({from,transition:['hold'],turns:1}));
    if(view==='ride'&&turnAxis==='north'){assert.throws(()=>shotSettings({from,turnAxis,turns:1}));continue;}
    for(const turns of [-3,-1,1,2])for(const transition of ['linear','ease-in','ease-out','smooth']){
      const shot=shotSettings({from,to,turnAxis,turns,transition,duration:0,frameCount:65});
      const back=reverseShot(shot);
      for(let j=0;j<65;j++){
        const f=j/64,u=transition==='linear'?f:transition==='ease-in'?f*f:transition==='ease-out'?f*(2-f):f*f*(3-2*f);
        const spin=new Quaternion().setFromAxisAngle(new Vector3(...axis),2*Math.PI*turns*u);
        const base=start.clone().slerp(end,u);
        const actual=new Quaternion().fromArray(shotCamera(shot,f).rotation);
        check(actual,turnAxis==='north'?base.premultiply(spin):base.multiply(spin));
        check(actual,new Quaternion().fromArray(shotCamera(back,1-f).rotation));
      }
    }
  }
  assert.ok(worst<1e-12);t.diagnostic(JSON.stringify({rotations:n,worstQuaternionDotResidual:worst}));
});
