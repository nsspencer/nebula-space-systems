import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {applyActions,buildGraph,createScenario,graphicsThemes,markerInheritance,markerConflictIds,markerConflicts} from '../analysis.mjs';
import {windowMarkerEdits,graphicsRoles,readoutLookup,trendSchedule,formatDisplay,readoutReferences} from '../public/workspace-view.mjs';
import {validateViewGraphics} from '../public/lab-engine.mjs';
import {exportScenario,importScenario,validateScenario} from '../public/scenarios.mjs';
import {validateCommands} from '../public/command-catalog.mjs';
import {activeWindow,markerSettings,renderedRecords} from '../public/workspace-view.mjs';
import {createDisplayPreset,applyDisplayPreset,parseDisplayPreset,presetInputs} from '../public/workspace-view.mjs';
import {skyMarkerPlan,skyMarkerColor,skyMarkerRadius,validAppearance,colorLegend,matchesFilters,DEFAULT_FILTERS} from '../public/display.mjs';
import {prepareCatalog,skyFrame,skyInterval} from '../public/astro.mjs';
import {skyEncoder,decodeSky} from '../public/sky-packet.mjs';
import {initial,start,end,site,sat,document} from './workspace-control-case.mjs';
const run=(p,...cmd)=>applyActions(p,document(cmd),lib).project;
const group=id=>({action:'insert',kind:'group',id,spec:{name:id,members:[sat]}});
const edit=spec=>({action:'configureWorkspace',spec});
const original=()=>run(createScenario({start,end,epoch:start,workspace:{},lab:{}}),...initial,group('red'),group('blue'),
  edit({views:[{id:'second',name:'Side',camera:{view:'globe'}}]}));
test('Comparison patches isolate marker overrides and validate group stacks before commit',()=>{
  const p=original(),g=buildGraph(p),v={...activeWindow(p),graphics:{[site]:{size:9}}};
  const before=structuredClone(v),patch={graphics:{[sat]:{size:17}},bindings:{red:{
    id:'distance',effect:'label',unit:'km',memberInput:sat,when:'vis',also:[{id:'@speed',effect:'size'}]}}};
  const next={...v,...windowMarkerEdits(v,patch,g)};
  validateViewGraphics(next,g);
  assert.equal(next.graphics[site].size,9);
  assert.equal(next.bindings.red.also[0].effect,'size');
  assert.deepEqual(windowMarkerEdits(next,{graphics:{[sat]:null},bindings:null},g),{graphics:v.graphics,bindings:{}});
  for(const bad of [{graphics:{red:{size:8}}},{graphics:{[sat]:{typo:8}}},{bindings:{missing:null}},
    {graphics:{constructor:{size:8}}},{bindings:{red:{id:'@speed',effect:'size',also:[{also:[]}]}}}])
    assert.throws(()=>windowMarkerEdits(next,bad,g));
  for(const bad of [{unit:'ms'},{when:'distance'},{memberInput:'point:missing'}])
    assert.throws(()=>validateViewGraphics({...next,...windowMarkerEdits(next,{bindings:{red:{...patch.bindings.red,...bad}}},g)},g));
  assert.deepEqual(v,before);
});
test('Marker themes move linked rules, overrides and gated stacks between windows without changing unrelated styles',()=>{
  const from=run(original(),edit({defaults:{map:{label:false}},graphics:{[site]:{globe:{visible:false}}},
    appearance:{presets:[{id:'shared',name:'Fleet',style:{size:16}}],rules:[
      {target:'red',view:'main',preset:'shared',style:{label:false}},{target:'@locations',projection:'map',preset:'shared'}]},
    views:[{id:'main',graphics:{[sat]:{size:17}},bindings:{red:{id:'distance',unit:'km',effect:'size',when:'vis',memberInput:sat,
      also:[{id:'vis',effect:'pulse',period:3}]}}}]}));
  const theme=graphicsThemes.create(from,'Fleet styling');
  assert.equal(theme.units.distance,'km');
  assert.deepEqual(graphicsThemes.parse(JSON.stringify(theme)),theme);
  assert.deepEqual(theme.views.map(v=>v.id),['main']);
  assert.deepEqual(new Set(graphicsThemes.inputs(theme).map(row=>row.id)),new Set([sat,site,'red','distance','vis']));
  assert.deepEqual(graphicsThemes.inputs(theme,['defaults']),[]);
  const dest=run(original(),edit({appearance:{presets:[{id:'shared',name:'Other',style:{size:3}}],
    rules:[{target:'red',preset:'shared'},{target:'blue',view:'second',style:{size:22}}]},
    views:[{id:'second',graphics:{[sat]:{label:true}},bindings:{blue:{id:'@speed',effect:'label'}}}]}));
  const options={windows:{main:'second'},remap:{red:'blue'}};
  const cmd=graphicsThemes.command(theme,options);
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const moved=run(dest,cmd),w=moved.workspace,view=w.views.find(v=>v.id==='second');
  const meters=structuredClone(theme);
  delete meters.views[0].bindings.red.unit;
  meters.units.distance='m';
  const adapted=run(dest,graphicsThemes.command(meters,options));
  assert.equal(adapted.workspace.views.find(v=>v.id==='second').bindings.blue.unit,'m');
  meters.units.distance='s';
  assert.throws(()=>run(dest,graphicsThemes.command(meters,options)),/dimensions differ/);
  assert.equal(w.defaults.map.label,false);assert.equal(w.graphics[site].globe.visible,false);
  assert.equal(w.appearance.presets.length,2);assert.equal(w.appearance.rules.length,3);
  assert.equal(w.appearance.rules[0].preset,'shared');assert.equal(w.appearance.rules[1].preset,'shared-2');
  assert.equal(w.appearance.rules[2].preset,'shared-2');assert.equal(w.appearance.rules[1].view,'second');
  assert.deepEqual(view.graphics[sat],{label:true,size:17});
  assert.equal(view.bindings.blue.memberInput,sat);assert.equal(view.bindings.blue.when,'vis');
  assert.equal(view.bindings.blue.also[0].period,3);
  assert.deepEqual(run(moved,cmd).workspace,w);
  assert.deepEqual(importScenario(exportScenario(moved,{includePrivate:true})).workspace.views,w.views);
  const appended=run(dest,graphicsThemes.command(theme,{...options,append:true,sections:['effects']}));
  const b=appended.workspace.views.find(v=>v.id==='second').bindings.blue;
  assert.deepEqual([b.id,...b.also.map(s=>s.id)],['@speed','distance','vis']);
  assert.deepEqual(appended.workspace.appearance,dest.workspace.appearance);
  for(const remap of [{red:sat},{distance:'vis'},{vis:'distance'},{[sat]:site},{missing:sat},{distance:'angle'}])
    assert.throws(()=>run(dest,graphicsThemes.command(theme,{remap})));
  assert.throws(()=>run(dest,graphicsThemes.command(theme,{windows:{main:'missing'}})));
  const partial=graphicsThemes.create(from,'Only group',{targets:['red'],views:['main'],sections:['rules','effects']});
  assert.equal(partial.appearance.rules.length,1);assert.equal(partial.views[0].graphics,undefined);
  const bad=structuredClone(partial);bad.views[0].bindings.red.also[0].period=-10;
  assert.throws(()=>graphicsThemes.parse(bad));
  assert.equal(dest.workspace.appearance.presets.length,1);
});
test('A portable display preset remaps named objects, quantities, event roles and attachments in a Studio command',()=>{
  const project=original(),base=project.workspace.views.find(v=>v.id==='second'),camera=structuredClone(base.camera);
  const source={camera:{view:'map'},layers:{clouds:false,track:true,night:false},display:{
    trailSeconds:76,markerScale:1.4,pathWidth:3,paths:[{target:'fleet',quantity:'old-range',memberInput:'sat:999',highlight:'pass',highlightInput:'sat:999',
      dash:'custom',dashPattern:[11,3,1,3],dashCap:'butt',dashOffset:-7}],
    geometry:[{kind:'distance',origin:'sat:999',source:'point:old',when:'pass'}],
    blocks:[{text:'old-range  {title:old-range} {value:old-range|3} {unit:old-range}',when:'pass',
      panel:{kind:'trend',source:'value:old-range',object:'sat:999',condition:'pass',sampling:'window',
        offscreen:'park',parkX:73,parkY:35,followHidden:true,
        crowding:'shrink',minScale:62,priority:-1,priorityBoost:4,leaderPattern:'dashed',leaderInk:'accent'}}]}};
  const preset=createDisplayPreset('Pass review',source,['motion','paths','geometry','annotations','layers']);
  source.display.paths[0].target='edited';
  assert.equal(preset.display.paths[0].target,'fleet');
  assert.equal(preset.display.pathWidth,undefined);assert.equal(preset.camera,undefined);
  assert.deepEqual(parseDisplayPreset(JSON.stringify(preset)),preset);
  const refs=presetInputs(preset);
  assert.equal(refs.length,5);
  assert.deepEqual(new Set(refs.find(r=>r.id==='sat:999').roles),new Set(['vehicle','origin','attachment']));
  const remap={fleet:'red','old-range':'distance','sat:999':sat,pass:'vis','point:old':site};
  const change=displayPreset=>edit({views:[{id:'second',displayPreset,display:{pathWidth:2},layers:{track:false}}]});
  assert.throws(()=>run(project,change({preset})),/compatible replacement/);
  assert.throws(()=>run(project,change({preset,remap:{...remap,pass:'distance'}})),/compatible replacement/);
  const cmd=change({preset,remap});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const next=run(project,cmd);
  const view=next.workspace.views.find(v=>v.id==='second');
  assert.deepEqual(view.camera,camera);assert.equal(view.layers.clouds,false);assert.equal(view.layers.track,false);
  assert.equal(view.layers.night,base.layers?.night);
  const d=view.display;
  assert.equal(d.blocks[0].text,'old-range  {title:distance} {value:distance|3} {unit:distance}');
  assert.equal(d.blocks[0].panel.object,sat);assert.equal(d.blocks[0].panel.source,'value:distance');
  assert.equal(d.blocks[0].panel.condition,'vis');assert.equal(d.blocks[0].when,'vis');
  assert.equal(d.blocks[0].panel.priorityBoost,4);assert.equal(d.blocks[0].panel.minScale,62);
  assert.equal(d.blocks[0].panel.offscreen,'park');assert.equal(d.blocks[0].panel.parkX,73);
  assert.equal(d.blocks[0].panel.parkY,35);assert.equal(d.blocks[0].panel.followHidden,true);
  assert.equal(d.blocks[0].panel.leaderPattern,'dashed');assert.equal(d.blocks[0].panel.leaderInk,'accent');
  assert.equal(d.geometry[0].origin,sat);assert.equal(d.geometry[0].source,site);assert.equal(d.geometry[0].when,'vis');
  assert.equal(d.paths[0].target,'red');assert.equal(d.paths[0].highlightInput,sat);
  assert.equal(d.paths[0].dashPattern,'11 3 1 3');assert.equal(d.paths[0].dashOffset,-7);assert.equal(d.paths[0].dashCap,'butt');
  assert.equal(d.trailSeconds,76);assert.equal(d.pathWidth,2);
  assert.deepEqual(importScenario(exportScenario(next,{includePrivate:true})).workspace.views,next.workspace.views);
  assert.equal(project.workspace.views.find(v=>v.id==='second').display,undefined);
});
test('Selected sections append or replace independently and portable JSON cannot import machine or export state',()=>{
  const p=createDisplayPreset('Briefing',{display:{trailSeconds:48,blocks:[{text:'{utc}'}],paths:[{target:'sat:50'}],
    objects:{50:{size:8}},capture:{width:900,height:600}},layers:{stars:false,clouds:false}},
    ['annotations','motion','paths','layers','catalog']);
  const base={display:{blocks:[{text:'Keep'}],capture:{width:600,height:500}},layers:{clouds:true}};
  assert.equal(p.display.capture,undefined);
  assert.throws(()=>applyDisplayPreset(p,base,{},{live:true,projection:'map'}),/compatible replacement/);
  const out=applyDisplayPreset(p,base,{append:true,remap:{'sat:50':'@selected'}},{projection:'map',live:true,layerKeys:['clouds']});
  assert.deepEqual(out.layers,{clouds:false});assert.equal(out.display.paths[0].target,'@selected');
  assert.equal(out.display.objects[50].size,8);assert.equal(out.display.capture.width,600);
  assert.deepEqual(out.display.blocks.map(b=>b.text),['Keep','{utc}']);
  assert.equal(applyDisplayPreset(p,base,{sections:['annotations']}).display.blocks.length,1);
  assert.equal(applyDisplayPreset(p,base,{sections:['motion']}).display.blocks[0].text,'Keep');
  assert.throws(()=>applyDisplayPreset(p,base,{sections:['motion'],remap:{ghost:'@selected'}}));
  assert.throws(()=>applyDisplayPreset(p,base,{sections:['paths']},{projection:'ride'}));
  assert.throws(()=>parseDisplayPreset({...p,display:{...p.display,earthMemory:'auto'}}));
  assert.throws(()=>parseDisplayPreset({...p,display:{...p.display,capture:{}}}));
  assert.throws(()=>parseDisplayPreset({...p,layers:{bogus:false}}));
  assert.throws(()=>parseDisplayPreset({...p,sections:['__proto__']}));
  assert.throws(()=>createDisplayPreset('Empty',base,[]));
  assert.equal(base.display.blocks.length,1);
});
const appearance={presets:[{id:'sea',name:'Ocean',style:{color:'#217282',size:11}}],rules:[
  {target:'@locations',style:{label:false}},{target:'@satellites',style:{size:9}},
  {target:'red',preset:'sea'},{target:'blue',style:{size:13}},{target:'red',projection:'map',style:{size:17}},
  {target:'blue',view:'second',style:{visible:false}}]};
test('Static history follows winning assignments, reports competing peers and separates direct preset overrides',()=>{
  const rules=[...appearance.rules,{target:'blue',view:'second',preset:'sea',style:{color:'#222222'}},
    {target:'red',view:'second',style:{color:'#2244aa'}},{target:'blue',style:{color:'#217282'}}];
  const spec={appearance:{...appearance,rules},defaults:{globe:{size:6}},
    graphics:{[sat]:{color:'#abcdef',size:18,globe:{size:19},map:{size:20}}},
    views:[{id:'second',graphics:{[sat]:{color:'#cc1122'}}}]};
  assert.deepEqual(validateCommands(document([edit(spec)])),[]);
  const p=run(original(),edit(spec)),[main,paper,side]=p.workspace.views;
  const a=markerInheritance(p,sat,side);
  assert.deepEqual(a.style,markerSettings(p,sat,side));
  assert.deepEqual(a.chains.size.map(s=>s.value),[7,6,9,11,13,18,19,11]);
  assert.deepEqual(a.chains.color.slice(-5).map(s=>s.scope),['object','rule','rule','rule','window']);
  assert.equal(a.chains.color.at(-4).preset,'sea');assert.equal(a.chains.color.at(-4).overridden,true);
  assert.doesNotMatch(a.chains.color.at(-3).source,/Ocean/);
  assert.deepEqual(a.conflicts,[
    {property:'color',tier:'windowGroup',rules:[6,7],winner:7,superseded:true},
    {property:'size',tier:'allGroup',rules:[2,3],winner:3,superseded:true}
  ]);
  const audit=explainMarker(p,side,sat,p.start,()=>null,()=>null);
  assert.deepEqual(audit.chains,a.chains);assert.deepEqual(audit.conflicts,a.conflicts);
  assert.equal(audit.base.color,'#cc1122');
  assert.equal(markerInheritance(p,sat,main).conflicts.length,1);
  assert.equal(markerInheritance(p,sat,paper).style.size,20);
  assert.equal(markerInheritance(p,site,side).conflicts.length,0);
  const restored=importScenario(exportScenario(p,{includePrivate:true}));
  assert.deepEqual(markerInheritance(restored,sat,restored.workspace.views[2]),a);
  a.chains.color.at(-1).value='#888888';a.style.color='#888888';
  assert.equal(markerSettings(p,sat,side).color,'#cc1122');
});
test('Object defaults can be cleared one property at a time without removing projection or window overrides',()=>{
  const set=edit({appearance,graphics:{[sat]:{size:16,color:'#eaeaea',label:false,globe:{size:17},map:{visible:false}}},
    views:[{id:'second',graphics:{[sat]:{size:22}}}]});
  const clear=edit({graphics:{[sat]:{size:null,color:null,label:null}}});
  const clearMap=edit({graphics:{[sat]:{map:null}}});
  assert.deepEqual(validateCommands(document([set,clear,clearMap])),[]);
  const p=run(original(),set),q=run(p,clear);
  assert.deepEqual(q.workspace.graphics[sat],{globe:{size:17},map:{visible:false}});
  const [a,b,c]=q.workspace.views;
  assert.equal(markerSettings(q,sat,a).color,'#217282');
  assert.equal(markerSettings(q,sat,c).size,22);
  assert.equal(markerSettings(q,sat,b).visible,false);
  const r=run(q,clearMap);
  assert.deepEqual(r.workspace.graphics[sat],{globe:{size:17}});
  assert.equal(markerSettings(r,sat,r.workspace.views[1]).visible,true);
  assert.equal(markerSettings(p,sat).label,false);
  assert.throws(()=>run(p,edit({graphics:{[sat]:{size:0}}})));
  assert.throws(()=>run(p,edit({graphics:{[sat]:{other:true}}})));
});
test('Equivalent peer colors and cross-scope changes do not report spurious conflicts',()=>{
  const p=run(original(),edit({appearance:{presets:[],rules:[
    {target:'red',style:{color:'#abcdef'}},{target:'blue',style:{color:'#ABCDEF'}},
    {target:'@satellites',style:{color:'#555555'}},{target:'red',projection:'globe',style:{color:'#444444'}}
  ]}}));
  const a=markerInheritance(p,sat);
  assert.deepEqual(a.conflicts,[]);
  assert.equal(a.style.color,'#444444');
  assert.deepEqual(a.chains.color.map(s=>s.ruleIndex),[undefined,2,0,1,3]);
});
test('Conflict filter shares peer comparisons across memberships and keeps object-level reporting independent',()=>{
  // Compact IDs and styles only. No ephemeris, WebGL, real-time load or
  // thousands of persistent DOM nodes are needed to test index cost.
  const records=Array.from({length:4096},(_,i)=>[String(10000+i),'Arc '+i]);
  const all=records.map(r=>'sat:'+r[0]),half=all.filter((_,i)=>i%2===0);
  const p={records,targets:[{id:'pole',label:'Pole'}],lab:{groups:[{id:'fleet',name:'Fleet',members:all},
    {id:'even',name:'Even',members:half}]},workspace:{appearance:{presets:[],rules:[
    {target:'fleet',style:{color:'#112233'}},{target:'even',style:{color:'#ffd392'}},
    {target:'@locations',style:{label:true}},{target:'@locations',style:{label:false}},
    {target:'even',view:'main',style:{size:6}},{target:'fleet',view:'main',style:{size:14}}]}}};
  const v={id:'main',name:'Review',camera:{view:'globe'},graphics:{[all[0]]:{size:9}}};
  const ids=markerConflictIds(p,v);
  assert.deepEqual([...ids],[...half,'point:pole']);
  const few=Array.from(markerConflicts(p,v,new Set([all[0],all[1],all[2],'point:pole'])));
  assert.deepEqual(few.map(r=>r.staticValue),['#ffd392',9,'#ffd392',14,false]);
  assert.deepEqual(few.map(r=>r.superseded),[false,true,false,false,false]);
  assert.deepEqual(few[1].candidates.map(c=>c.value),[6,14]);
  assert.equal(few[1].winner,5);
  assert.equal(markerConflictIds(p,{camera:{view:'sky'}}).size,2048);
  const original=p.lab.groups;
  p.lab.groups=[original[0],{...original[1],members:[all[1]]}];
  assert.deepEqual([...markerConflictIds(p,v)],[all[1],'point:pole']);
  p.lab.groups=original;
  const run=fn=>{
    const ms=[];
    for(let i=0;i<12;i++){
      const before=performance.now(),n=fn();
      assert.equal(n,2049);
      if(i>=2)ms.push(performance.now()-before);
    }
    ms.sort((a,b)=>a-b);return {median:(ms[4]+ms[5])/2,max:ms[9]};
  };
  const naive=run(()=>records.filter((r,i)=>markerInheritance(p,all[i],v,r).conflicts.length).length+
    Number(markerInheritance(p,'point:pole',v,null).conflicts.length>0));
  const shared=run(()=>markerConflictIds(p,v).size);
  console.log('Marker conflict scan ms',JSON.stringify({node:process.version,arch:process.arch,naive,shared}));
});
test('Each property resolves independently across classes, linked presets, overlapping groups and viewer overrides',()=>{
  const q=original(),cmd=edit({appearance});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const p=run(q,cmd),[main,paper,side]=p.workspace.views;
  assert.equal(q.workspace.appearance,undefined);
  const sources={};
  assert.deepEqual(markerSettings(p,sat,main,'window',undefined,sources),{color:'#217282',size:13,label:true,visible:true});
  assert.match(sources.color,/red.*Ocean/);
  assert.match(sources.size,/blue/);
  assert.equal(markerSettings(p,site).label,false);
  assert.equal(markerSettings(p,sat,paper).size,17);
  assert.equal(markerSettings(p,sat,side).visible,false);
  const saved=importScenario(exportScenario(p,{includePrivate:true}));
  assert.deepEqual(saved.workspace.appearance,appearance);
  const hidden=run(saved,edit({activeView:'second'}));
  assert.deepEqual(renderedRecords(hidden),[]);
  const shown=run(hidden,edit({views:[{id:'second',graphics:{[sat]:{visible:true}}}]}));
  assert.equal(renderedRecords(shown).length,1);
  assert.equal(activeWindow(shown).graphics[sat].size,undefined);
});
test('Copied spacecraft retain local marker overrides independently across equal projections and deletion',()=>{
  const copy='sat:3000000832';
  const source=run(original(),edit({appearance,
    graphics:{[sat]:{size:15,label:false,globe:{size:21}}},
    views:[{id:'main',graphics:{[sat]:{color:'#20cfea'}}},
      {id:'second',graphics:{[sat]:{color:'#df3eac',visible:true}}}]}));
  const p=run(source,{action:'duplicate',id:sat,newId:copy,name:'Twin'});
  const [main,map,side]=p.workspace.views;
  assert.equal(main.camera.view,side.camera.view);
  for(const v of [main,side]){
    assert.deepEqual(markerSettings(p,copy,v),markerSettings(p,sat,v));
    assert.notEqual(v.graphics[copy],v.graphics[sat]);
  }
  assert.equal(markerSettings(p,copy,map).size,15);
  assert.equal(markerSettings(p,copy,main).size,21);
  const edited=run(p,edit({views:[{id:'second',graphics:{[copy]:{visible:false}}}]}));
  const loaded=importScenario(exportScenario(edited,{includePrivate:true}));
  const [a,,b]=loaded.workspace.views;
  assert.equal(markerSettings(loaded,copy,b).visible,false);
  assert.equal(markerSettings(loaded,sat,b).visible,true);
  assert.equal(markerSettings(loaded,copy,a).color,'#20cfea');
  assert.equal(markerSettings(loaded,sat,b).color,'#df3eac');
  const dropped=run(loaded,{action:'remove',id:copy});
  assert.equal(dropped.workspace.graphics[copy],undefined);
  for(const v of dropped.workspace.views){
    assert.equal(v.graphics?.[copy],undefined);
    assert.deepEqual(markerSettings(dropped,sat,v),markerSettings(source,sat,source.workspace.views.find(x=>x.id===v.id)));
  }
});
test('Library edits propagate, group and viewer deletion prune only dangling rules',()=>{
  const p=run(original(),edit({appearance}));
  const update=structuredClone(appearance);
  update.presets[0].style.color='#1155bb';
  const q=run(p,edit({appearance:update}),edit({removeViews:['second']}));
  assert.equal(markerSettings(q,sat).color,'#1155bb');
  assert.equal(markerSettings(p,sat).color,'#217282');
  q.lab.groups=q.lab.groups.filter(g=>g.id!=='blue');
  const clean=validateScenario(q);
  assert.equal(clean.workspace.appearance.rules.length,4);
  assert.equal(markerSettings(clean,sat).size,11);
  assert.equal(run(clean,edit({appearance:null})).workspace.appearance,undefined);
});
test('Broken graphics references and invalid styles fail before committing commands',()=>{
  const p=original();
  for(const patch of [{target:'missing'},{view:'gone'},{projection:'orbit'},{view:'main',projection:'globe'},{preset:'lost'},{style:{size:-1}},{style:{label:1}}]){
    const bad=structuredClone(appearance);
    Object.assign(bad.rules[0],patch);
    assert.throws(()=>run(p,edit({appearance:bad})));
  }
  assert.throws(()=>run(p,edit({appearance:{...appearance,presets:[...appearance.presets,...appearance.presets]}})),/duplicate/);
});

import {drivenStyle} from '../public/studio-settings.mjs';
test('Composed data graphics convert units, quantize, validate all sources and survive reload',()=>{
  const p=original();
  const binding={id:'distance',effect:'color',low:0,high:10000,unit:'m',ramp:'steps',bands:3,from:'#000000',to:'#ffffff',
    also:[{id:'angle',effect:'opacity',low:-90,high:90,min:30,max:90},{id:'angle',effect:'label',digits:3},{id:'vis',effect:'pulse',period:2}]};
  const spec=def=>edit({views:[{id:'main',bindings:{[sat]:def}}]});
  const saved=run(p,spec(binding));
  const b=activeWindow(importScenario(exportScenario(saved,{includePrivate:true}))).bindings[sat];
  assert.equal(b.also.length,3);
  const base={color:'#fff',size:8,visible:true};
  const s=drivenStyle(base,b,5,'km');
  assert.equal(s.color,'#808080');
  const next=drivenStyle(s,b.also[0],0,'°');
  assert.equal(next.opacity,.6);
  assert.equal(drivenStyle(next,b.also[1],12.345,'°').suffix,' · 12.3 °');
  assert.ok(Math.abs(drivenStyle(next,b.also[2],true,'',1000).opacity-.192)<1e-8);
  assert.equal(drivenStyle(next,b.also[2],true,'',2000).opacity,.6);
  assert.equal(drivenStyle(next,{...b,missing:'hide'},NaN,'km').visible,false);
  assert.throws(()=>run(p,spec({...binding,unit:'s'})),/convert|dimensions/);
  assert.throws(()=>run(p,spec({...binding,also:[{id:'no-such-id',effect:'size'}]})));
  assert.throws(()=>run(p,spec({...binding,also:[{id:'vis',effect:'size'}]})));
});

import {graphicGeometry,geometryStyle,explainGeometry} from '../public/studio-settings.mjs';
import {liveGeometryRenderer,explainLiveGeometry} from '../public/studio-settings.mjs';
import {catalogPins} from '../public/orbit-catalog.mjs';
import {pathTargets} from '../public/orbit-objects.mjs';
test('Live pin lookup coalesces paths and links, batches IDs and invalidates stale work without keeping the whole catalog',async t=>{
  const requests=[],pins=catalogPins(batch=>new Promise(resolve=>requests.push({batch,resolve})));
  const resolve=(job,rev,skip)=>job.resolve(job.batch.map(id=>id===skip?null:[id,rev]));
  const fleet={name:'Flight',members:Array.from({length:3073},(_,i)=>String(i+20000))};
  const d={fleets:[fleet],paths:[{target:'fleet:Flight',visible:true},{target:'norad:20001',visible:true}],
    geometry:[{kind:'distance',origin:'norad:20001',source:'norad:20000',visible:true}]};
  const old=pins.sync(d);await Promise.resolve();
  assert.equal(requests.length,1);assert.equal(requests[0].batch.length,256);
  const next=pins.refresh();await Promise.resolve();
  resolve(requests[0],1);await old;
  assert.equal(pins.rows.size,0);
  let i=1;
  while(pins.status().pending){
    const job=requests[i++];assert.ok(job&&job.batch.length<=256);
    resolve(job,2);await Promise.resolve();
  }
  await next;
  const verify=await pins.ready();
  const targets=pathTargets(d.paths,pins.project,null);
  assert.equal(targets.size,3073);assert.equal(targets.get('sat:20001').specs.length,2);
  assert.ok([...pins.rows.values()].every(r=>r[1]===2));
  const project=pins.project;await pins.sync(structuredClone(d));assert.equal(pins.project,project);
  assert.equal(requests.length,14);
  t.diagnostic(JSON.stringify({ids:targets.size,requests:i-1}));
  const one={paths:[{target:'norad:20000',visible:true}]};
  await pins.sync(one);assert.equal(pins.rows.size,1);assert.throws(verify,/changed/);
  const missing=pins.refresh();await Promise.resolve();resolve(requests.at(-1),3,'20000');await missing;
  await assert.rejects(pins.ready(),/20000/);assert.deepEqual(pins.status().missing,['20000']);
  const retry=pins.refresh();await Promise.resolve();const tail=requests.at(-1);
  const abort=new AbortController(),waiting=pins.ready(abort.signal);abort.abort();await assert.rejects(waiting,{name:'AbortError'});
  pins.cancel();await assert.rejects(pins.ready(),/canceled/);resolve(tail,4);await retry;
  assert.equal(pins.rows.size,0);await pins.sync(null);assert.equal(pins.status().total,0);
});
test('Live pins swap element batches atomically and cancel waiting exports before the worker replies',async()=>{
  const requests=[],pins=catalogPins(batch=>new Promise(resolve=>requests.push(rev=>resolve(batch.map(id=>[id,rev])))));
  const d={fleets:[{name:'Test',members:Array.from({length:257},(_,i)=>String(i+1))}],paths:[{target:'fleet:Test',visible:true}]};
  const first=pins.sync(d);await Promise.resolve();requests.shift()(1);await Promise.resolve();requests.shift()(1);await first;
  const project=pins.project;
  const refresh=pins.refresh();await Promise.resolve();requests.shift()(2);await Promise.resolve();
  assert.equal(pins.status().processed,256);assert.equal(pins.project,project);
  assert.equal(pins.rows.get('1')[1],1);assert.equal(pins.rows.get('257')[1],1);
  requests.shift()(2);await refresh;assert.notEqual(pins.project,project);
  assert.ok(pins.project.records.every(row=>row[1]===2));
  pins.refresh();await Promise.resolve();
  const waiting=assert.rejects(pins.ready(),/changed/);
  pins.cancel();await waiting;
  pins.refresh();await Promise.resolve();pins.refresh();await Promise.resolve();
  assert.equal(requests.length,1);
  requests.shift()(3);await Promise.resolve();assert.equal(requests.length,1);
  requests.shift()(4);await Promise.resolve();requests.shift()(4);await pins.ready();
  assert.ok(pins.project.records.every(row=>row[1]===4));
});
test('NORAD group presets preserve distinct membership, reject collisions and remap to existing Studio groups',()=>{
  const live={live:true,projection:'globe'},fleet={name:'Lark',members:[73001,'73002',73001]};
  const d=displaySettings({fleets:[fleet],paths:[{target:'fleet:Lark'}]},true);
  assert.deepEqual(d.fleets[0].members,['73001','73002']);
  const preset=createDisplayPreset('Lark',{display:d},['paths']);
  assert.deepEqual(applyDisplayPreset(preset,{},{},live).display.fleets,d.fleets);
  const sky={projection:'sky',liveGeometry:true};
  const local=applyDisplayPreset(preset,{},{},sky).display;
  assert.deepEqual(local.fleets,d.fleets);
  local.paths[0].quantity='@slantRange';
  const horizon=createDisplayPreset('Passes',{display:local},['paths']);
  assert.equal(applyDisplayPreset(horizon,{},{},sky).display.paths[0].quantity,'@slantRange');
  assert.throws(()=>applyDisplayPreset(horizon,{},{},live),/sky view/);
  assert.equal(displaySettings({catalog:{}},true,'sky').catalog.LEO.scale,1);
  assert.throws(()=>applyDisplayPreset(preset,{display:{fleets:[{name:'Lark',members:['999']}] }},{},live),/different members/);
  assert.throws(()=>displaySettings({...d,fleets:[]},true),/catalog group/);
  for(const target of ['norad:0','norad:-2','norad:1.5','sat:73544','fleet:Unknown'])
    assert.throws(()=>displaySettings({paths:[{target}]},true));
  const graph=buildGraph(original());
  const out=applyDisplayPreset(preset,{},{remap:{'fleet:Lark':'red'}},{graph,projection:'globe'});
  assert.equal(out.display.paths[0].target,'red');assert.equal(out.display.fleets,undefined);
});
test('Pinned origins use their own vector bases, quantities and link endpoints independent of selection',()=>{
  const a=['81001','A',start,14,.01,40,75,5,32,0,0,0],b=['81002','B',start,14,.01,64,32,5,170,0,0,0];
  const rows=new Map([a,b].map(row=>[row[0],row]));
  const site={latitude:38,longitude:-76,heightKm:0};
  let calls=0;
  const render=liveGeometryRenderer({...lib,sgp4(...args){calls++;return lib.sgp4(...args);}});
  const specs=displaySettings({geometry:[...['81001','81002'].map(id=>({origin:'norad:'+id,kind:'axes',frame:'VNB',
    effects:[{id:'@live:range',effect:'label'}]})),{kind:'distance',origin:'norad:81001',source:'norad:81002'}]},true).geometry;
  const parts=render(specs,null,site,start,'globe',null,null,rows);
  assert.equal(calls,2);assert.equal(parts.length,7);
  for(const [i,row] of [a,b].entries()){
    const axis=parts[3*i],other=render([geometrySettings({...specs[i],origin:'@selected'})],row,site,start,'globe')[0];
    assert.deepEqual(axis,other);
    assert.deepEqual(axis.points[0],parts[6].points[i]);
    assert.equal(explainLiveGeometry(render,specs,b,site,'map',i,start,null,rows).recordId,row[0]);
  }
  assert.notEqual(parts[0].text,parts[3].text);
  assert.equal(render(specs,b,site,start,'globe',null,null,new Map()).length,0);
});
import {displaySettings,liveFrames,liveVectors} from '../public/workspace-view.mjs';
import {visualDefaults,catalogStyleMap,explainCatalogMarker} from '../public/workspace-view.mjs';
import {catalogPage,matchFleets,fleetTracker,catalogGate} from '../public/orbit-catalog.mjs';
import {createGlobeObjects,createOrbitObjects} from '../public/orbit-objects.mjs';
import * as THREE from 'three';
test('Saved catalog searches combine filters, preserve valid empty sets and protect against a failed feed',()=>{
  const sample={name:'Aster',orbit:'LEO',type:'payload',owner:'USA',purposes:['Weather','Imaging']};
  const catalog=new Map([['11',{...sample,id:'11'}],['2',{...sample,id:'2'}],
    ['3',{...sample,id:'3',owner:'',purposes:[]}],['4',{...sample,id:'4',type:'debris'}]]);
  const match={query:'AST',orbit:'LEO',owner:'USA',purpose:'Imaging',type:'payload'};
  const result=matchFleets(catalog,[match,match,{query:'empty'},{owner:'unknown',purpose:'unknown'}],7);
  assert.equal(result.sets[0],result.sets[1]);
  assert.deepEqual(result.sets,[['2','11'],['2','11'],[],['3']]);
  assert.deepEqual(catalogPage(catalog,match).items.map(r=>r.id),['11','2']);
  assert.throws(()=>matchFleets(new Map(),[match],8),/unavailable/);
  const row=['83001','Aster',start,14,.01,40,75,5,32,0,0,0];
  const layers=catalogLayers(lib);layers.refresh({version:7,elements:[row]},true);
  assert.throws(()=>layers.refresh({version:8,elements:[]},true),/no usable/);
  assert.equal(layers.metadata.version,7);assert.equal(layers.live.size,1);
  const display={fleets:[{name:'Track',members:[],match}],paths:[{target:'fleet:Track'}]};
  const next=displaySettings(display,true,'sky');
  assert.deepEqual(next.fleets[0].match,match);
  for(const bad of [null,{type:'bad'},{owner:2},{orbit:'low'},{test:true}]){
    assert.throws(()=>displaySettings({...display,fleets:[{...display.fleets[0],match:bad}]},true));
  }
  assert.throws(()=>displaySettings({fleets:[{name:'Manual',members:[]}]},true));
  const preset=createDisplayPreset('Auto',{display},['paths']);
  const base={display:{fleets:[{...display.fleets[0],members:['11']}]}},ctx={live:true,projection:'globe'};
  assert.deepEqual(applyDisplayPreset(preset,base,{},ctx).display.fleets[0].members,['11']);
  assert.throws(()=>applyDisplayPreset(preset,{display:{fleets:[{name:'Track',members:['2']}]}},{},ctx),/different/);
});
test('A catalog search cannot overwrite a different projection or a later edit, even on retry',async()=>{
  const requests=[],commits=[];
  const display={fleets:[{name:'Survey',members:['1'],match:{query:'probe'}}]};
  const tracker=fleetTracker(queries=>new Promise((resolve,reject)=>requests.push({resolve,reject,queries})),(group,view)=>{
    const fleets=Array.from(group.values());commits.push([view,fleets[0].members]);
    tracker.sync({fleets},view);
  });
  const old=tracker.sync(display,'map');
  const current=tracker.sync(display,'globe');
  const ready=tracker.ready();
  requests[1].resolve({version:9,sets:[['2','3']]});
  await current;
  assert.deepEqual((await ready).changes,[{name:'Survey',total:2,added:['2','3'],removed:['1']}]);
  requests[0].resolve({version:8,sets:[['99']]});await old;
  assert.deepEqual(commits,[['globe',['2','3']]]);
  const retry=tracker.refresh();
  requests[2].reject(Error('No catalog'));
  await assert.rejects(retry,/No catalog/);
  assert.equal(commits.length,1);
  const stale=tracker.refresh();
  await tracker.sync({},'globe');
  requests[3].resolve({version:10,sets:[['4']]});
  await stale;
  assert.equal(commits.length,1);
  assert.equal(tracker.status().automatic,0);
});
test('Recording keeps one catalog generation across concurrent notifications and cancellation',async()=>{
  let release;const events=[],errors=[];
  const gate=catalogGate(async version=>{
    events.push(version);
    if(version===4)await new Promise(resolve=>release=resolve);
    if(version===9&&errors.length===0)throw Error('interrupted');
  },error=>errors.push(error.message));
  gate.offer(4);
  const movie=gate.hold(async()=>{
    assert.deepEqual(events,[4]);
    gate.offer(6);gate.offer(8);gate.offer(7);
    assert.ok(gate.deferred);
    await assert.rejects(gate.retry(),/export/);
    throw new DOMException('stop','AbortError');
  });
  await Promise.resolve();assert.ok(gate.busy);release();
  await assert.rejects(movie,{name:'AbortError'});await gate.idle();
  assert.deepEqual(events,[4,8]);assert.equal(gate.busy,false);
  gate.offer(9);await gate.idle();assert.deepEqual(errors,['interrupted']);
  await gate.retry();assert.deepEqual(events,[4,8,9,9]);
});
test('Live catalog rules retain per-property precedence, group dependencies and remapped presets',()=>{
  const fleets=[{name:'Blue',members:[10,20,30]},{name:'Pair',members:[20,30]}];
  const fleetStyles=[{target:'fleet:Blue',color:'#2244ff',size:10,visible:false},
    {target:'fleet:Pair',visible:true},{target:'fleet:Pair',size:5,enabled:false}];
  const d=displaySettings({fleets,fleetStyles,objects:{30:{size:14,color:'#000000'}}},true,'map');
  const map=catalogStyleMap(d),why=explainCatalogMarker(d,'norad:20','LEO');
  assert.equal(map.get(10).visible,false);
  assert.deepEqual(map.get(20),{visible:true,color:'#2244ff',size:10});
  assert.equal(map.get(30).size,14);
  assert.deepEqual(why.sources,{color:'fleet:Blue',size:'fleet:Blue',visible:'fleet:Pair'});
  assert.equal(why.steps.length,2);
  const ctx={live:true,projection:'globe'};
  const preset=createDisplayPreset('Group test',{display:d},['catalog']);
  const copy=parseDisplayPreset(JSON.stringify(preset));
  assert.deepEqual(copy.fleets,d.fleets);
  assert.deepEqual(catalogStyleMap(applyDisplayPreset(copy,{},{},ctx).display),map);
  const conflict={display:{fleets:[{name:'Pair',members:['5']},{name:'Others',members:['10']}]}};
  assert.throws(()=>applyDisplayPreset(copy,conflict,{},ctx),/different members/);
  const out=applyDisplayPreset(copy,conflict,{remap:{'fleet:Pair':'fleet:Others'}},ctx);
  assert.equal(catalogStyleMap(out.display).get(10).visible,true);
  assert.equal(catalogStyleMap(out.display).get(20).visible,false);
  assert.throws(()=>applyDisplayPreset(copy,{}, {remap:{'fleet:Pair':'norad:10'}},ctx),/compatible/);
  for(const bad of [{target:'fleet:Missing'},{size:NaN},{visible:'false'},{color:'red'},{unknown:1}]){
    assert.throws(()=>displaySettings({fleets,fleetStyles:[{...fleetStyles[0],...bad}]},true));
  }
  assert.deepEqual(catalogStyleMap(applyDisplayPreset(copy,{},{},{live:true,projection:'ride'}).display),map);
  assert.throws(()=>displaySettings({rideLighting:'false'},true,'ride'),/sunlight/);
  assert.deepEqual(catalogStyleMap(applyDisplayPreset(copy,{},{},{liveGeometry:true,projection:'sky'}).display),map);
  assert.throws(()=>applyDisplayPreset(copy,{},{},{projection:'sky'}),/Live/);
  assert.throws(()=>displaySettings({fleetStyles}));
  const solo=createDisplayPreset('Solo',{display:{fleets,fleetFilter:'fleet:Pair'}},['catalog']);
  assert.deepEqual(solo.fleets.map(g=>g.name),['Pair']);
  const filtered=applyDisplayPreset(solo,conflict,{remap:{'fleet:Pair':'fleet:Others'}},ctx).display;
  assert.equal(explainCatalogMarker(filtered,10).visible,true);
  assert.equal(explainCatalogMarker(filtered,20).excluded,true);
  assert.throws(()=>displaySettings({fleets,fleetFilter:'fleet:Missing'},true));
});
test('Live sky resolves orbit scales and group overrides independently of other filters',()=>{
  const fleets=[{name:'A',members:['21','22','23']},{name:'B',members:['22','23','24']}];
  const d=displaySettings({catalog:{LEO:{color:'#0123ef',scale:2}},markerScale:1.25,fleets,fleetFilter:'fleet:A',
    fleetStyles:[{target:'fleet:B',color:'#ff3022',size:8,visible:false},{target:'fleet:A',visible:true}],
    objects:{23:{visible:false,color:'#e70aba',size:16}}},true,'sky');
  const saved=structuredClone(d);
  const markers=skyMarkerPlan(d),filters={...DEFAULT_FILTERS,markerMask:structuredClone(markers.mask)};
  const appearance={...d,markers,...validAppearance({color:'orbit',size:'equal'})};
  const p=id=>({id:String(id),orbit:'LEO',elevation:21,purposes:[],sunlit:false});
  assert.deepEqual([21,22,23,24,25].map(i=>matchesFilters(p(i),filters)),[true,true,false,false,false]);
  assert.equal(matchesFilters(p(22),{...filters,elevation:22}),false);
  assert.deepEqual(skyMarkerColor(p(21),appearance),[1,35,239]);
  assert.deepEqual(colorLegend('orbit',[p(21)],{},false,0,markers).items[0],['LEO',[1,35,239]]);
  assert.deepEqual(skyMarkerColor(p(22),{...appearance,color:'sunlight'},true),[255,48,34]);
  assert.deepEqual(skyMarkerColor(p(23),appearance),[231,10,186]);
  assert.equal(skyMarkerRadius(p(21),appearance,1.2),3.75);
  assert.equal(skyMarkerRadius(p(22),appearance,1.2),5);
  assert.equal(skyMarkerRadius(p(23),appearance,.85),10);
  assert.deepEqual(d,saved);
  const empty=skyMarkerPlan({...d,fleets:[{name:'A',members:[]}]});
  assert.equal(matchesFilters(p(21),{...filters,markerMask:empty.mask}),false);
  assert.equal(skyMarkerPlan({}).mask,null);
});
test('Sky captures and packed intervals exclude hidden automatic selections and their trails',()=>{
  const records=[21,22,23].map((id,i)=>[String(id),'Wing '+id,start,14.7,.001,53,15,0,12+i,0,0,0]);
  const catalog=prepareCatalog(records,lib);
  const sub=lib.eciToGeodetic(stateAt(catalog.get('21').satrec,start,lib).position,lib.gstime(start/864e5+2440587.5));
  const observer={latitude:sub.latitude*180/Math.PI-2,longitude:sub.longitude*180/Math.PI+3};
  const d=displaySettings({fleets:[{name:'Survey',members:['21','23']}],fleetFilter:'fleet:Survey',
    objects:{21:{visible:false}},skyAppearance:{color:'type',size:'equal'}},true,'sky');
  const filters={...DEFAULT_FILTERS,markerMask:skyMarkerPlan(d).mask};
  const at=(t,automatic,margin)=>({...skyFrame(catalog,observer,t,lib,{trails:true,chosen:'21',filters,automatic,margin}),bodies:[]});
  const exact=at(start,false,0);
  assert.equal(exact.featured,undefined);
  assert.equal(exact.points.length,3);
  assert.deepEqual(exact.visible.map(p=>p.id),['23']);
  assert.deepEqual(exact.paths.map(p=>p.target.id),['23']);
  const encode=skyEncoder(),dictionary=[];
  const packed=t=>decodeSky(encode(at(t,true,1.5)),dictionary);
  const interp=skyInterval(packed(start),packed(start+1000),filters);
  for(const dt of [0,500,1000]){
    const f=interp(start+dt);
    assert.equal(f.featured.id,'23');
    assert.deepEqual(f.visible.map(p=>p.id),['23']);
    assert.deepEqual(f.paths.map(p=>p.target.id),['23','23']);
  }
  const preset=createDisplayPreset('Sky',{display:d},['catalog']);
  assert.deepEqual(applyDisplayPreset(preset,{},{},{live:true,projection:'sky'}).display.skyAppearance,d.skyAppearance);
  assert.equal(applyDisplayPreset(preset,{},{},{live:true,projection:'map'}).display.skyAppearance,undefined);
  assert.throws(()=>displaySettings({skyAppearance:{color:'bad',size:'equal'}},true,'sky'),/sky color/);
});
test('Group marker buffers, picking, counts and labels share visibility and update on membership change',()=>{
  const scene=new THREE.Scene(),globe=createGlobeObjects(scene,lib);
  const data={time:start,ids:new Uint32Array([10,20,30]),heads:new Float32Array([
    1.1,0,0,0,0,0,1, 0,0,1.1,0,0,0,1, 0,0,-1.1,0,0,0,2]),counts:[3,2,1,0,0,0]};
  globe.set(data);
  const rect={left:0,top:0,width:800,w:800,h:400};
  const display=displaySettings({fleets:['A','B','C'].map((name,i)=>({name,members:[10*(i+1)]})),
    fleetStyles:[{target:'fleet:A',visible:false},{target:'fleet:B',size:12},{target:'fleet:C',color:'#000000'}]},true);
  const draw=(d,band=0)=>globe.update(start,800,400,2,band,true,false,null,d);
  assert.equal(draw(display),2);assert.equal(draw(display,1),1);
  assert.equal(globe.pickMap(rect,400,200,4),null);
  assert.equal(globe.pickMap(rect,200,200,4),'20');
  const ids=[];globe.visitHeads(id=>ids.push(id));assert.deepEqual(ids,[20]);
  const {markerDiameter,projectTint}=scene.children[0].geometry.attributes;
  assert.deepEqual([...markerDiameter.array.slice(0,3)],[-1,12,0]);
  assert.deepEqual([...projectTint.array.slice(4,12)],[0,0,0,0,0,0,0,255]);
  const version=projectTint.version;draw(display);
  assert.equal(projectTint.version,version);
  const subset=(...keys)=>{
    const out=[];
    globe.visitHeads((id,...xyz)=>out.push([id,...xyz.map(v=>Math.round(v)||0)]),new Set(keys));
    return out;
  };
  assert.deepEqual(subset(10,30),[[30,0,7016,0]]);
  draw(display,1);
  assert.deepEqual(subset(10,30),[]);
  assert.deepEqual(subset(20,900),[[20,0,-7016,0]]);
  globe.set({...data,ids:new Uint32Array([30,20,10])});
  assert.equal(draw(display,1),2);assert.equal(draw(display,2),0);
  draw(display,1);
  assert.deepEqual(subset(30),[[30,7016,0,0]]);
  assert.deepEqual(subset(10),[]);
  assert.equal(draw({...display,fleets:[{name:'A',members:['10','30']},...display.fleets.slice(1)]}),1);
  assert.equal(draw(visualDefaults),3);assert.equal(globe.pickMap(rect,400,200,4),'30');
  const filtered=displaySettings({fleets:display.fleets,fleetFilter:'fleet:B'},true);
  assert.equal(draw(filtered),1);assert.equal(globe.pickMap(rect,400,200,4),null);
  assert.deepEqual([...markerDiameter.array.slice(0,3)],[-1,0,-1]);
  assert.equal(draw(visualDefaults),3);
  assert.deepEqual([...markerDiameter.array.slice(0,3)],[0,0,0]);
});
test('Label-free Studio heads pick out to the scaled disk edge in both projections and clear on return to Live',()=>{
  const scene=new THREE.Scene(),globe=createGlobeObjects(scene,lib);
  const camera=new THREE.PerspectiveCamera(50,1,.001,300);
  camera.position.z=3;camera.updateMatrixWorld();
  const data={time:start,ids:new Uint32Array([10,20]),heads:new Float32Array([
    0,0,1.1,0,0,0,1, 0,0,-1.2,0,0,0,1]),counts:[2,2,0,0,0,0]};
  const rect={left:0,top:200,width:800,w:800,h:800};
  const draw=scale=>globe.update(start,800,800,3,0,false,false,null,{...visualDefaults,markerScale:scale});
  globe.setCustomRecords([],new Map([[10,{size:24,label:false,color:'#ff0088'}],[20,{size:37,label:true}]]));
  globe.set(data);draw(2);
  const flat=globe.mapLayer({value:new THREE.Vector3()});
  assert.equal(flat.material.uniforms.studioHeads.value,true);
  for(const d of [0,9,23.5,25]){
    assert.equal(globe.pickMap(rect,200+d,400,9),d<24?'10':null);
    assert.equal(globe.pick(camera,400,400-d,9),d<24?'10':null);
  }
  draw(.5);
  assert.equal(globe.pick(camera,400,408,9),'10');
  assert.equal(globe.pickMap(rect,211,400,9),null);
  globe.setCustomRecords([],undefined);globe.set(data);draw(2);
  assert.equal(flat.material.uniforms.studioHeads.value,false);
  assert.equal(globe.pick(camera,400,422,9),null);
});
test('Ride styles stay bound to IDs, including empty trails, variable line counts and reused buffers',()=>{
  const scene=new THREE.Scene(),ride=createOrbitObjects(scene,1);
  const display=displaySettings({fleets:[{name:'Wing',members:['12','13']}],fleetFilter:'fleet:Wing',rideLighting:false,
    catalog:{LEO:{scale:1.75,color:'#00ff00'}},fleetStyles:[{target:'fleet:Wing',size:11,color:'#ff00ff'}],
    objects:{13:{color:'#ff0000',size:15}}},true,'ride');
  const preset=createDisplayPreset('Ride',{display},['catalog']);
  assert.equal(applyDisplayPreset(preset,{},{},{live:true,projection:'ride'}).display.rideLighting,false);
  const draw=(d=display)=>ride.update(start,new THREE.Vector3(1,0,0),true,1,d);
  const set=keys=>ride.set({time:start,heads:new Float32Array(keys.length/3*7),lines:new Float32Array(6*7),rideKeys:new Uint32Array(keys)});
  set([11,1,0,12,1,0,13,2,4]);draw();
  const attr=i=>scene.children[i].geometry.attributes.rideStyle;
  const rows=(i,n)=>Array.from(attr(i).array.slice(0,n*4));
  const pink=[1,0,1,11],red=[1,0,0,15],green=[0,1,0,0];
  assert.deepEqual(rows(0,3),[...green,...pink,...red]);
  assert.deepEqual(rows(1,6),[...pink,...pink,...pink,...pink,...red,...red]);
  const revision=attr(1).version;
  draw();assert.equal(attr(1).version,revision);
  set([13,2,0,11,1,2,12,1,6]);draw();
  assert.deepEqual(rows(1,6),[...red,...red,...green,...green,...green,...green]);
  draw({...display,fleetFilter:''});
  assert.deepEqual(rows(0,3).slice(4,8),[0,1,0,-1.75]);
  draw(visualDefaults);
  assert.ok(rows(0,3).concat(rows(1,6)).every(v=>v===-1));
  ride.clear();draw();assert.ok(scene.children.every(layer=>!layer.visible));
});
test('Ride propagation reports the correct ID and segment offsets without duplicating the host vehicle',()=>{
  const catalog=new Map([10,11,12].map((key,i)=>{
    const id=String(key),r=[id,'Wing '+id,start,14.7,.001,53,15,0,12+i,0,0,0];
    return [id,{id,satrec:satelliteRecord(r,lib),orbit:i===1?'LEO':'MEO'}];
  }));
  const position=[0,0,0],view={position,forward:[0,0,1],right:[1,0,0],up:[0,1,0],tanX:10,tanY:10};
  const a=orbitalSnapshot(catalog,start,'10',view,true,lib);
  assert.ok(a.lines.length>0);
  assert.deepEqual([...a.rideKeys],[11,1,0,12,2,a.lines.length/14]);
  const b=orbitalSnapshot(catalog,start,'10',view,false,lib);
  assert.equal(b.lines.length,0);
  assert.deepEqual([...b.rideKeys],[11,1,0,12,2,0]);
});
test('Bulk catalog search and group assignment use one ID list and reuse compiled styles for large fleets',()=>{
  const catalog=new Map();
  for(let i=0;i<6400;i++){
    const id=String(10000+i);
    catalog.set(id,{id,name:'Survey '+i,orbit:i%4?'LEO':'MEO',type:'payload'});
  }
  const begin=performance.now(),filters={query:'SURVEY',orbit:'LEO',type:'payload'};
  const members=catalogPage(catalog,{...filters,idsOnly:true});
  assert.equal(members.length,4800);assert.equal(members.length,catalogPage(catalog,filters).total);
  const d=displaySettings({fleets:[{name:'Survey',members}],fleetStyles:[{target:'fleet:Survey',size:10}]},true);
  const map=catalogStyleMap(d);
  assert.equal(map.size,4800);assert.equal(map.get(10001),map.get(10002));
  console.log(JSON.stringify({catalog:catalog.size,styled:map.size,lookupAndCompileMs:performance.now()-begin}));
});
test('Readouts resolve the data satellite separately from the attachment, selection and preset remapping',async()=>{
  const a='norad:81001',b='norad:81002';
  const display=displaySettings({blocks:[{subject:a,text:'{name}',panel:{object:b}},
    {visible:false,text:'unused',subject:'norad:81003'}]},true);
  assert.deepEqual(new Set(readoutReferences(display.blocks[0])),new Set([a,b]));
  const pins=catalogPins(async ids=>ids.map(id=>[id,id]));
  await pins.sync(display);
  assert.deepEqual(new Set(pins.rows.keys()),new Set(['81001','81002']));
  await pins.sync({...display,textVisible:false});
  assert.equal(pins.rows.size,0);
  const preset=createDisplayPreset('Tracking',{display:{...display,blocks:display.blocks.slice(0,1)}},['annotations']);
  const graph=buildGraph(original());
  const out=applyDisplayPreset(preset,{},{remap:{[a]:sat,[b]:site}},{graph,projection:'map'});
  assert.equal(out.display.blocks[0].subject,sat);assert.equal(out.display.blocks[0].panel.object,site);
  assert.throws(()=>applyDisplayPreset(preset,{},{remap:{[a]:site,[b]:sat}},{graph,projection:'map'}),/compatible/);
  assert.throws(()=>validateViewGraphics({display},graph),/readout spacecraft/);
  const map={inputMap:{[sat]:'@member'},...out.display.blocks[0]};
  assert.equal(readoutLookup(map,{record:['other']},(...args)=>args.at(-1),new Map())('x','value'),sat);
  for(const block of [{when:'@live:range'},{subject:'bad'},{text:'{value:unknown}'},{panel:{kind:'trend',sampling:'scenario'}},
    {panel:{kind:'trend',source:'value:@live:visible'}},{panel:{kind:'gauge',source:'value:@live:delay',unit:'km'}}])
    assert.throws(()=>displaySettings({blocks:[{text:'Test',...block}]},true));
});
test('Live plots isolate satellites, element changes and observers across clock seeks and unit conversions',()=>{
  const schedule=trendSchedule(()=>0),render=liveGeometryRenderer(lib);
  let tested=0,worst=0;
  for(const [delta,lon,anomaly] of [[0,10,85],[1,10,85],[1,10,22],[1,30,22],[-60,30,22]]){
    const time=start+delta*1000+133,site={latitude:30,longitude:lon,heightKm:1};
    const rows=new Map([['81001','A',start,14,.01,40,75,5,32,0,0,0],['81002','B',start,14,.01,64,32,5,anomaly,0,0,0]].map(r=>[r[0],r]));
    const read=render.readouts(rows.get('81001'),site,time,rows),cache=new Map(),jobs=[];
    assert.equal(read('norad:81003').focus,undefined);
    for(const row of rows.values()){
      const subject='norad:'+row[0],ctx={...read(subject),time};
      const orbit=satelliteRecord(row,lib),r=Math.PI/180;
      const look=t=>lib.ecfToLookAngles({latitude:30*r,longitude:lon*r,height:1},
        lib.eciToEcf(stateAt(orbit,t,lib).position,lib.gstime(t/864e5+2440587.5)));
      for(const [source,unit,scale] of [['value:@live:delay','ms',1/299.792458],['value:@live:delay','s',1/299792.458],['range','km',1]]){
        const [b]=displaySettings({blocks:[{text:'{name} {value:@live:visible}',subject,panel:{
          source,unit,kind:'trend',sampling:'window',seconds:900,ahead:50,condition:'@live:approaching'}}]},true).blocks;
        const get=readoutLookup(b,ctx,ctx.lookup,cache),reader=trendReader(b.panel,ctx,get);
        assert.equal(formatDisplay(b,ctx,get),row[1]+(look(time).elevation>=0?' True':' False'));
        jobs.push({p:b.panel,context:ctx,reader,pixels:50,paint(samples,cursor){
          const check=(t,v)=>{tested++;worst=Math.max(worst,Math.abs(v-look(t).rangeSat*scale));};
          check(time,cursor);samples.each(check);
        }});
      }
    }
    assert.equal(schedule({time},jobs),false);
  }
  console.log(JSON.stringify({liveTelemetrySamples:tested,worstKmOrTime:worst}));
  assert.ok(tested>1500&&worst<1e-7,JSON.stringify({tested,worst}));
  const p={sampling:'window',seconds:10,sampleSeconds:1,ahead:50,source:'speed'};
  trendSampler()(p,{time:-500,live:true},10,t=>t).each((t,v)=>assert.equal(t,v));
});
test('Live guides share SGP4 samples, rotate with the observer, update elements and suppress missing objects',t=>{
  const row=['70001','Test',start,14,.113,64,53,80,220,0,0,0];
  const origin='@selected',observer={latitude:37,longitude:-77,heightKm:1.5};
  const siteFixed=lib.geodeticToEcf({latitude:observer.latitude*Math.PI/180,longitude:observer.longitude*Math.PI/180,height:1.5});
  const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i])),arr=p=>[p.x,p.y,p.z];
  let calls=0,worst=0,siteError=0;
  const render=liveGeometryRenderer({...lib,sgp4(...args){calls++;return lib.sgp4(...args);}});
  const guides=displaySettings({geometry:[
    {kind:'distance',origin,source:'@observer'},
    {kind:'vector',origin,source:'@acceleration',km:1000},
    ...Object.keys(liveFrames(origin)).map(frame=>({kind:'axes',frame,origin,km:1000})),
    ...Object.keys(liveVectors(origin)).map(source=>({kind:'vector',origin,source,km:1000})),
    {kind:'axes',origin:'@observer',km:1000}
  ]},true).geometry;
  for(const r of [row,[...row.slice(0,8),37,...row.slice(9)]]){
    for(const offset of [0,2500,4571000,-7000,0]){
      const time=start+offset;
      calls=0;
      const [link,...rest]=render(guides,r,observer,time,'globe');
      assert.equal(calls,3);
      const readout=render.readouts(r,observer,time)();
      assert.ok(Number.isFinite(readout.focus.altitude));
      assert.equal(calls,3,'telemetry reuses the displayed guide state');
      const expected=lib.eciToEcf(stateAt(satelliteRecord(r,lib),time,lib).position,lib.gstime(time/864e5+2440587.5));
      worst=Math.max(worst,dist(link.points[0],arr(expected)));
      siteError=Math.max(siteError,dist(link.points[1],arr(siteFixed)));
      assert.equal(rest.length,1+3*Object.keys(liveFrames(origin)).length+Object.keys(liveVectors(origin)).length+3);
      for(const {points:[a,b]} of rest)assert.ok(Math.abs(dist(a,b)-1000)<1e-8);
      const [east,north,up]=rest.slice(-3).map(p=>lib.ecfToLookAngles({latitude:37*Math.PI/180,longitude:-77*Math.PI/180,height:1.5},
        Object.fromEntries(p.points[1].map((v,i)=>['xyz'[i],v]))));
      assert.ok(Math.abs(east.azimuth-Math.PI/2)<1e-10&&Math.cos(north.azimuth)>.999999);
      assert.ok(Math.abs(up.elevation-Math.PI/2)<1e-7);
    }
  }
  // satellite.js rounds the WGS84 polar radius to 6356.7523142 km.
  t.diagnostic(JSON.stringify({satelliteKm:worst,siteKm:siteError}));
  assert.ok(worst<1e-8&&siteError<1e-7);
  assert.equal(render(guides,null,observer,start,'sky').length,3);
  assert.equal(render(guides,null,null,start,'sky').length,0);
  const audit=explainLiveGeometry(render,guides,row,observer,'globe',0,start);
  assert.equal(audit.recordId,row[0]);assert.equal(audit.primitives.length,1);
  assert.throws(()=>explainLiveGeometry(render,guides,row,observer,'map',0,NaN));
});
test('Live guide effects and gates follow direct look angles through eclipse, rise, rewind and an absent selection',t=>{
  const row=['70002','Test',start,15.4,.001,50,20,10,12,0,0,0],orbit=satelliteRecord(row,lib);
  const observer={latitude:25,longitude:15,heightKm:.51};
  const fixed={latitude:25*Math.PI/180,longitude:15*Math.PI/180,height:.51};
  const render=liveGeometryRenderer(lib);
  const origin='@selected',spec={kind:'distance',origin,source:'@observer',when:'@live:visible',effects:[
    {effect:'color',id:'@live:elevation',low:0,high:90,from:'#155676',to:'#47fecc'},
    {effect:'label',id:'@live:delay',unit:'ms'},
    {effect:'label',id:'@live:rangeRate',unit:'m/s'},
    {effect:'label',id:'@live:sunlight'},
    {effect:'highlight',id:'@live:eclipse',to:'#8877ff'},
    {effect:'pulse',id:'@live:approaching',when:'@live:visible'}
  ]};
  const guides=displaySettings({geometry:[spec]},true).geometry;
  const look=time=>lib.ecfToLookAngles(fixed,lib.eciToEcf(stateAt(orbit,time,lib).position,lib.gstime(time/864e5+2440587.5)));
  let passes=0,eclipses=0,peak=0;
  for(let i=0;i<580;i++){
    const time=start+(i<290?i:579-i)*300000;
    const result=explainLiveGeometry(render,guides,row,observer,'map',0,time);
    const {elevation,rangeSat}=look(time);
    const [angle,delay,rate,fraction,shadow,approaching]=result.steps;
    assert.equal(result.enabled,elevation>=0);
    if(result.enabled){
      passes++;assert.equal(approaching.value,rate.value<0);
      assert.ok(result.primitives[0].text.includes('ms'));
    }else assert.equal(approaching.status,'outside gate');
    assert.ok(Math.abs(angle.value-elevation*180/Math.PI)<1e-6);
    assert.ok(Math.abs(delay.value-rangeSat/299.792458)<1e-8);
    // Finite differences include SGP4 short-period position terms.
    const estimate=(look(time+500).rangeSat-look(time-500).rangeSat)*1000;
    peak=Math.max(peak,Math.abs(estimate-rate.value));
    assert.equal(shadow.value,fraction.value===0);
    if(shadow.value){eclipses++;assert.equal(result.style.color,'#8877ff');}
  }
  t.diagnostic(JSON.stringify({passes,eclipses,maxRangeRateErrorMS:peak}));
  assert.ok(passes>0&&eclipses>0&&peak<.5,JSON.stringify({passes,eclipses,peak}));
  const missing=explainLiveGeometry(render,guides,null,observer,'map',0,start);
  assert.equal(missing.enabled,false);assert.equal(missing.steps[0].status,'unavailable');
  const preset=createDisplayPreset('Signal',{display:{geometry:guides}},['geometry']);
  const next=applyDisplayPreset(preset,{},{},{projection:'sky',liveGeometry:true});
  assert.deepEqual(next.display.geometry,guides);
  assert.throws(()=>displaySettings({geometry:[{...spec,effects:[{effect:'label',id:'@live:range',unit:'deg'}]}]},true));
});
test('Live and Studio exchange geometry by typed origins without accepting invalid frames or hidden calculations',()=>{
  const graph=buildGraph(original()),live={projection:'map',live:true};
  const link={kind:'distance',origin:sat,source:site};
  const preset=createDisplayPreset('Track',{display:{geometry:[link]}},['geometry']);
  assert.throws(()=>applyDisplayPreset(preset,{},{},live),/compatible/);
  const target=applyDisplayPreset(preset,{},{remap:{[sat]:'@selected',[site]:'@observer'}},live);
  const back=createDisplayPreset('Live',target,['geometry']);
  const settings=applyDisplayPreset(back,{},{remap:{'@selected':sat,'@observer':site}},{graph,projection:'globe'});
  assert.deepEqual(settings.display.geometry,[geometrySettings(link)]);
  const origin='@observer';
  for(const g of [{origin,kind:'axes',frame:'RIC'},{origin,kind:'distance',source:origin},
    {origin,kind:'vector',source:'@velocity'},{origin,kind:'device'},{origin,kind:'axes',ride:{mode:'diagram'}},
    {origin,kind:'vector',source:'@sun',when:'nope'},{origin:'nonsense',kind:'axes'}])
    assert.throws(()=>displaySettings({geometry:[g]},true));
});
test('Draft Live inspection diagnoses selection and pins without editing a saved layer',()=>{
  const render=liveGeometryRenderer(lib),observer={latitude:25,longitude:15,heightKm:0};
  const shape={origin:'@observer',kind:'cone',frame:'ENU',source:'@z',when:'@live:visible',
    effects:[{id:'@live:latitude',effect:'turn',low:-90,high:90,missing:'muted'}]};
  const original=structuredClone(shape),saved=[geometrySettings({kind:'axes',origin:'@selected',km:90})];
  const inspect=s=>explainLiveGeometry(render,saved,null,observer,'sky',s,start);
  const a=inspect(shape);
  assert.ok(a.draft);assert.equal(a.index,null);assert.equal(a.enabled,false);assert.equal(a.gateAvailable,false);
  assert.match(a.diagnostic,/No spacecraft selected/);
  assert.equal(a.steps[0].output.color,'#6f7e95');assert.equal(a.steps[0].fallback,'muted');
  assert.deepEqual(a.steps,JSON.parse(JSON.stringify(a.steps)));
  a.base.effects[0].axis[0]=123;assert.deepEqual(shape,original);
  assert.equal(saved.length,1);assert.equal(saved[0].km,90);
  const pinned=inspect({...shape,origin:'norad:12345',frame:'RIC'});
  assert.match(pinned.diagnostic,/NORAD 12345/);
  assert.throws(()=>inspect({...shape,frame:'model'}),/Live ride/);
  assert.throws(()=>inspect({...shape,effects:[{effect:'opacity',id:'unknown'}]}),/compatible Live/);
});
test('Guide audit snapshots intermediate percentages and distinguishes gates from missing samples',()=>{
  const p=original(),v=activeWindow(p);
  const effects=[{id:'distance',effect:'opacity',min:10,max:90,time:'start'},
    {id:'distance',effect:'opacity',min:25,max:75,when:'vis'},
    {id:'distance',effect:'opacity',min:20,max:60,when:'vis',invert:true}];
  const spec=geometrySettings({kind:'axes',origin:sat,when:'vis',effects});
  const at=gate=>explainGeometry(p,{...v,display:{geometry:[spec]}},0,start+5000,
    (id,key,t)=>key==='unit'?'km':id==='vis'?gate:t===start?.25:.5);
  const yes=at(true),no=at(false),missing=at(undefined);
  assert.equal(yes.steps[0].time,start);assert.equal(yes.steps[0].output.opacity,30);
  assert.equal(yes.steps[1].output.opacity,50);assert.equal(yes.style.opacity,50);
  assert.deepEqual(yes.contributors.opacity,[1]);assert.equal(yes.steps[2].status,'outside gate');
  assert.equal(no.gateAvailable,true);assert.equal(no.gate,false);assert.equal(no.steps[2].output.opacity,40);
  assert.deepEqual(no.contributors.opacity,[2]);assert.equal(missing.gateAvailable,false);
  assert.equal(missing.steps[1].fallback,'base');assert.equal(missing.steps[1].status,'unavailable');
  assert.deepEqual(missing.contributors.opacity,[0]);assert.equal(missing.enabled,false);
});
test('Geometry effects use actual link light time through a preset, reverse seeks and scenario round trip',()=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const doc=JSON.parse(read('Survey-link.commands')),base=importScenario(read('Survey-passes'));
  assert.deepEqual(validateCommands(doc),[]);
  const p=importScenario(exportScenario(applyActions(base,doc,lib).project,{includePrivate:true}));
  const v=activeWindow(p),[shape]=v.display.geometry,g=buildGraph(p);
  assert.deepEqual(base.lab.nodes,p.lab.nodes);
  const e=createEvaluator({project:p,objects:g.objects,library:lib}),sample=memberSampler(g,e);
  const field=(id,key,t,role,member)=>key==='unit'?g.unit(id):sample(id,t,role,member);
  const orbit=satelliteRecord(p.records.find(r=>'sat:'+r[0]===shape.origin),lib);
  const station=p.targets.find(x=>x.id==='east');
  const fixed={latitude:station.latitude*Math.PI/180,longitude:station.longitude*Math.PI/180,height:station.heightKm};
  const snapshot=JSON.stringify(shape),colors=new Set(),events=new Set();
  for(const seconds of [0,34.21,34.211,60,122,179.999,180,122,0]){
    const t=p.start+seconds*1000;
    const obs=lib.ecfToLookAngles(fixed,lib.eciToEcf(stateAt(orbit,t,lib).position,lib.gstime(t/864e5+2440587.5)));
    const ms=obs.rangeSat/299.792458,x=Math.min(1,Math.max(0,(ms-2)/2));
    const audit=explainGeometry(p,v,0,t,field);
    assert.ok(audit.enabled&&audit.labelEnabled);
    assert.ok(Math.abs(audit.steps[0].value-ms)<1e-7);
    // Solved intervals exclude the right endpoint, even during a pass.
    assert.equal(audit.steps[3].value,t<p.end&&obs.elevation>=Math.PI/4);
    const expected=90*(audit.steps[3].value?.66+.34*Math.cos(seconds*Math.PI/2):1);
    assert.ok(Math.abs(audit.style.opacity-expected)<.0001);
    const style=geometryStyle(shape,p,t,field);
    assert.deepEqual(audit.style,style);
    const [line]=graphicGeometry(style,e,t,g,true);
    assert.deepEqual(line.points,graphicGeometry(shape,e,t,g)[0].points);
    assert.ok(line.text.endsWith(' · '+Number(ms.toPrecision(6))+' ms'));
    assert.ok(Math.abs(line.width-(8-6*x))<1e-6);
    const expectedColor='#'+[69+186*x,239-130*x,255-86*x].map(c=>Math.round(c).toString(16).padStart(2,'0')).join('');
    assert.equal(line.color,expectedColor);
    events.add(audit.steps[3].value);colors.add(line.color);
    audit.style.effects[0].id='changed';
  }
  assert.equal(events.size,2);assert.ok(colors.size>=3);assert.equal(JSON.stringify(shape),snapshot);
  const preset=createDisplayPreset('Dynamic link',v,['geometry']);
  const ids=presetInputs(preset);
  assert.deepEqual(ids.find(x=>x.id==='survey-light-time').roles,['scalar']);
  assert.deepEqual(ids.find(x=>x.id==='high-pass').roles,['event']);
  const other=p.lab.groups[0].members.find(x=>x!==shape.origin);
  const applied=run(p,edit({views:[{id:v.id,displayPreset:{preset,remap:{[shape.origin]:other,'high-pass':'west-pass'}}}]}));
  const rebound=activeWindow(applied).display.geometry[0];
  assert.equal(rebound.origin,other);
  assert.equal(rebound.effects[3].id,'west-pass');
  assert.equal(rebound.effects[0].inputMap[shape.origin],'@member');
  const moved=explainGeometry(applied,activeWindow(applied),0,p.start,field);
  assert.equal(moved.steps[0].inputs[shape.origin],other);
  assert.ok(Math.abs(moved.steps[0].value-sample('survey-light-time',p.start,shape.effects[0].inputMap,other)*1000)<1e-9);
  assert.equal(JSON.stringify(shape),snapshot);
});
test('Guide effects respect gates, scale, missing data, hidden labels and protected endpoints',()=>{
  const p=original(),v=activeWindow(p),g=buildGraph(p),e=createEvaluator({project:p,objects:g.objects,library:lib});
  const guide={kind:'axes',origin:sat,frame:'LVLH'};
  const drive=(...effects)=>geometrySettings({...guide,effects});
  const driver={id:'distance',effect:'length',low:0,high:1000,min:50,max:300,when:'vis',time:'start',unit:'m'};
  const shape=drive(driver,{id:'distance',effect:'opacity',low:0,high:1,ramp:'threshold',min:10,max:80},
    {id:'distance',effect:'label'},{id:'vis',effect:'highlight',to:'#abcdef'});
  const field=(id,k,t)=>k==='unit'?'km':id==='vis'?t>p.start:t===p.start?.25:.5;
  const at=t=>geometryStyle(shape,p,t,field);
  const early=at(p.start),late=at(p.start+1000);
  assert.equal(early.km,shape.km);assert.equal(early.opacity,10);
  assert.equal(late.km,112.5);assert.equal(late.opacity,80);
  assert.equal(new Set(graphicGeometry(early,e,p.start).map(x=>x.color)).size,3);
  for(const {text,points:[a,b],color} of graphicGeometry(late,e,p.start+1000)){
    assert.equal(color,'#abcdef');assert.ok(text.endsWith(' · 0.5 km'));
    assert.ok(Math.abs(Math.hypot(...b.map((v,i)=>v-a[i]))-112.5)<1e-6);
  }
  assert.ok(graphicGeometry({...late,label:false},e,p.start).every(x=>!x.text));
  for(const missing of ['base','hide','muted']){
    const style=geometryStyle(drive({...driver,missing}),p,p.start,()=>null);
    assert.equal(style.visible,missing!=='hide');assert.equal(style.color,missing==='muted'?'#6f7e95':null);
  }
  for(const bad of [{effect:'size'},{min:0},{ramp:'steps',bands:1},{id:'typo'},{id:'vis'},{unit:'s'},{inputMap:{[sat]:site}},{when:'distance'},{unknown:true}]){
    assert.throws(()=>validateViewGraphics({...v,display:{geometry:[drive({...driver,...bad})]}},g));
  }
  for(const kind of ['distance','device','polyline'])assert.throws(()=>geometrySettings({kind,origin:sat,source:site,vertices:[[0,0,0],[1,2,3]],effects:[driver]}));
});
import {geometrySettings,geometryInView,rotateGuide} from '../public/workspace-view.mjs';
test('Ride modes round-trip without enabling legacy geometry, leaking diagrams to other riders or losing the source through presets',()=>{
  const project=original(),old={kind:'axes',origin:sat};
  const local={...old,ride:{mode:'diagram',spanKm:2800,only:true}};
  const scene={kind:'distance',origin:site,source:sat,ride:{mode:'scene'}};
  const cmd=geometry=>edit({views:[{id:'main',display:{geometry}}]});
  const action=cmd([old,local,scene]);
  assert.deepEqual(validateCommands(document([action])),[]);
  const p=importScenario(exportScenario(run(project,action),{includePrivate:true}));
  const v=activeWindow(p),[base,axes,link]=v.display.geometry;
  assert.equal(Object.hasOwn(base,'ride'),false);
  assert.deepEqual(axes.ride,local.ride);assert.deepEqual(scene.ride,link.ride);
  for(const [id,expected] of [[null,[true,false,true]],[sat,[false,true,true]],['sat:999',[false,false,true]]]){
    assert.deepEqual(v.display.geometry.map(s=>geometryInView(s,id)),expected);
    assert.deepEqual(v.display.geometry.map((s,index)=>explainGeometry(p,v,index,start,()=>null,id).enabled),expected);
  }
  const preset=createDisplayPreset('Ride axes',v,['geometry']);
  assert.deepEqual(parseDisplayPreset(JSON.stringify(preset)).display.geometry,v.display.geometry);
  assert.equal(geometrySettings({...old,ride:{mode:'diagram'}}).ride.spanKm,3600);
  const occluded={...scene,ride:{mode:'scene',occlude:true,only:true}};
  assert.deepEqual(validateCommands(document([cmd([occluded])])),[]);
  const reopened=importScenario(exportScenario(run(project,cmd([occluded])),{includePrivate:true}));
  assert.deepEqual(activeWindow(reopened).display.geometry[0].ride,occluded.ride);
  assert.throws(()=>geometrySettings({...local,ride:{mode:'diagram',occlude:true}}),/occlusion/);
  assert.throws(()=>geometrySettings({...scene,ride:{mode:'scene',occlude:1}}),/occlusion/);
  for(const ride of [{mode:'wrong'},{mode:'scene',spanKm:100},{mode:'diagram',spanKm:0},{mode:'scene',only:'yes'},{mode:'diagram',unexpected:1}])
    assert.throws(()=>geometrySettings({...old,ride}));
  assert.throws(()=>run(project,cmd([{...scene,ride:{mode:'diagram'}}])),/diagram origin/);
});
import {createEvaluator} from '../public/components.mjs';
test('Active display rotations preserve time-dependent inputs, source vectors and plane preset remapping',()=>{
  const component={action:'insert',kind:'component',id:'toSite',spec:{name:'Track station',op:'vector',refs:{from:sat,to:site}}};
  const project=run(original(),component),graph=buildGraph(project);
  const engine=createEvaluator({project,objects:graph.objects,library:lib});
  const base=geometrySettings({origin:sat,source:'toSite',kind:'vector',frame:'RIC',km:700});
  const plane={...base,kind:'plane',source:'old-normal',rotation:{axis:[0,0,1],degrees:20}};
  const preset=createDisplayPreset('Pointing plane',{display:{geometry:[plane]}},['geometry']);
  assert.ok(presetInputs(preset).some(r=>r.id==='old-normal'&&r.roles.includes('vector')));
  const update=edit({views:[{id:'main',displayPreset:{preset,remap:{'old-normal':'toSite'}}}]});
  const saved=run(project,update);
  assert.equal(activeWindow(saved).display.geometry[0].source,'toSite');
  assert.deepEqual(activeWindow(saved).display.geometry[0].rotation,plane.rotation);
  const delta=({points:[a,b]})=>new THREE.Vector3(...sub(b,a));
  const vec=v=>new THREE.Vector3(...v);
  const axes=[[[0,0,2],90],[[1,2,3],-53.5],[[0,1,0],180],[[1,0,1],75.2]];
  const shape=axes.reduce((g,[axis,deg])=>rotateGuide(g,axis,deg),base);
  const rotatedAngle=rotateGuide({...base,kind:'angle',secondary:'@velocity'},[1,0,0],-45,'secondary');
  assert.equal(rotatedAngle.rotation,undefined);
  const cmd=edit({views:[{id:'main',display:{geometry:[shape,rotatedAngle]}}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const loaded=importScenario(exportScenario(run(project,cmd),{includePrivate:true}));
  assert.deepEqual(activeWindow(loaded).display.geometry,[shape,rotatedAngle]);
  let worst=0;
  for(const time of [start,start+30000,start+740000,end,start]){
    const orig=engine.at('toSite',time).slice();
    const basis=engine.axes(sat,'RIC',time);
    const expected=vec(resolve(basis,orig)).normalize().multiplyScalar(700);
    for(const [axis,deg] of axes)expected.applyAxisAngle(vec(axis).normalize(),deg*Math.PI/180);
    const toFixed=v=>vec(resolve(engine.axes(sat,'ECEF',time),v.toArray()));
    const ric=basis.map(v=>toFixed(vec(v)));
    const result=delta(graphicGeometry(shape,engine,time)[0]);
    const local=vec(ric.map(axis=>axis.dot(result)));
    worst=Math.max(worst,expected.distanceTo(local));
    const triad=graphicGeometry({...shape,kind:'axes'},engine,time).map(line=>delta(line).normalize());
    assert.ok(triad[0].clone().cross(triad[1]).distanceTo(triad[2])<1e-12);
    const arms=graphicGeometry(rotatedAngle,engine,time)[0].points;
    const first=vec(sub(arms[0],arms[1])),second=vec(sub(arms[2],arms[1]));
    assert.ok(first.distanceTo(delta(graphicGeometry(base,engine,time)[0]))<1e-9);
    const v=delta(graphicGeometry({...base,source:'@velocity'},engine,time)[0]);
    assert.ok(second.distanceTo(v.applyAxisAngle(ric[0],-Math.PI/4))<1e-9);
    assert.deepEqual(engine.at('toSite',time),orig);
  }
  console.log({worstRotatedEndpointKm:worst});
  assert.ok(worst<1e-9);assert.equal(base.rotation,undefined);
  assert.equal(rotateGuide(rotateGuide(base,[0,1,0],34),[0,1,0],-34).rotation,undefined);
  for(const extra of [{rotation:{axis:[0,0,0],degrees:30}},{rotation:{axis:[1,2,3],degrees:NaN}},
    {secondaryRotation:plane.rotation},{kind:'distance',rotation:plane.rotation},{kind:'device',rotation:plane.rotation}]){
    assert.throws(()=>geometrySettings({...base,...extra}));
  }
  assert.throws(()=>run(project,edit({views:[{id:'main',display:{geometry:[{...shape,origin:site}]}}]})),/orbital or body frame/);
});
test('Stacked guide turns, independent arms and cone aperture track time without accumulating on rewind',()=>{
  const project=original(),graph=buildGraph(project),engine=createEvaluator({project,objects:graph.objects,library:lib});
  const base={origin:sat,frame:'RIC',source:'@x',km:12,rotation:{axis:[0,1,0],degrees:28}};
  const d={id:'distance',unit:'m',low:0,high:1000};
  const turn={...d,effect:'turn',min:-70,max:90,axis:[0,0,2]};
  const second={...turn,axis:[1,-1,2],min:75,max:15,ramp:'smooth',when:'vis'};
  const aperture={...d,effect:'aperture',min:8,max:48};
  const cone=geometrySettings({...base,kind:'cone',effects:[turn,second,aperture]});
  const arms=geometrySettings({...base,kind:'angle',secondary:'@z',effects:[turn,second,
    {...turn,effect:'turnSecondary',axis:[0,1,0],time:'start'}]});
  const cmd=edit({views:[{id:'main',display:{geometry:[cone,arms]}}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const saved=importScenario(exportScenario(run(project,cmd),{includePrivate:true}));
  const view=activeWindow(saved);
  assert.deepEqual(view.display.geometry,[cone,arms]);
  const preset=createDisplayPreset('Sweep',view,['geometry']);
  assert.deepEqual(parseDisplayPreset(JSON.stringify(preset)).display.geometry,[cone,arms]);
  const field=(id,key,t)=>key==='unit'?'km':id==='vis'?t>start:(t-start)/100000;
  const v=a=>new THREE.Vector3(...a);
  const apply=(p,axis,deg)=>p.applyAxisAngle(v(axis).normalize(),deg*Math.PI/180);
  let worst=0;
  const before=structuredClone(view.display.geometry);
  for(const dt of [0,25000,50000,75000,100000,125000,25000,0]){
    const time=start+dt,f=Math.min(1,dt/100000);
    const local=apply(apply(v([1,0,0]),[0,1,0],28),[0,0,1],-70+160*f);
    if(dt)apply(local,[1,-1,2],75-60*f*f*(3-2*f));
    const a=explainGeometry(saved,view,0,time,field);
    assert.deepEqual(a.contributors.rotation,dt?[0,1]:[0]);
    assert.equal(a.sources.degrees,2);
    assert.equal(a.steps[2].outputDegrees,8+40*f);
    const ric=engine.axes(sat,'RIC',time).map(axis=>v(resolve(engine.axes(sat,'ECEF',time),axis)));
    const direction=(p,o)=>v(ric.map(axis=>axis.dot(v(sub(p,o))))).normalize();
    const b=explainGeometry(saved,view,1,time,field);
    assert.deepEqual(b.contributors.secondaryRotation,[2]);
    const [first,origin,last]=graphicGeometry(b.style,engine,time)[0].points;
    worst=Math.max(worst,direction(first,origin).distanceTo(local),direction(last,origin).distanceTo(apply(v([0,0,1]),[0,1,0],-70)));
    const edge=graphicGeometry(a.style,engine,time).find(x=>x.role==='edge');
    for(const q of edge.points)worst=Math.max(worst,Math.abs(direction(q,origin).angleTo(local)-(8+40*f)*Math.PI/180));
  }
  console.log({worstGuideDirectionOrApertureRad:worst});
  assert.ok(worst<1e-9);
  assert.deepEqual(view.display.geometry,before);
});
test('Driven guide angles honor unavailable samples, cancellation, step ramps and gates',()=>{
  const p=original(),v=activeWindow(p);
  const base={origin:sat,frame:'RIC',source:'@x',kind:'cone',degrees:30,rotation:{axis:[0,0,1],degrees:25}};
  const driver={id:'distance',effect:'turn',min:-25,max:45};
  for(const missing of ['base','hide','muted']){
    const spec=geometrySettings({...base,effects:[{...driver,missing},{...driver,effect:'aperture',min:5,when:'vis',missing}]});
    const a=explainGeometry(p,{...v,display:{geometry:[spec]}},0,start,()=>null);
    assert.equal(a.style.degrees,30);assert.deepEqual(a.style.rotation,base.rotation);
    assert.equal(a.enabled,missing!=='hide');assert.equal(a.style.color==='#6f7e95',missing==='muted');
    assert.ok(a.steps.every(s=>s.fallback===missing));
  }
  const spec=geometrySettings({...base,effects:[driver,{...driver,effect:'aperture',min:15,max:65,ramp:'threshold'}]});
  const at=n=>geometryStyle(spec,p,start,(_,key)=>key==='unit'?'km':n);
  assert.equal(at(0).rotation,undefined);
  assert.equal(at(.4).degrees,15);assert.equal(at(.6).degrees,65);
});
test('Reject incompatible driven guide axes, frames, dimensions and sensor edits',()=>{
  const p=original(),drive={id:'distance',effect:'turn'},base={origin:sat,kind:'cone',source:'@nadir'};
  for(const bad of [{axis:[0,0,0]},{axis:[1,NaN,2]},{axis:null},{high:0},{effect:'turnSecondary'},
    {effect:'aperture',min:0},{effect:'aperture',max:180},{effect:'length',axis:[1,0,0]}])
    assert.throws(()=>geometrySettings({...base,effects:[{...drive,...bad}]}));
  for(const kind of ['zone','distance','device','polyline'])
    assert.throws(()=>geometrySettings({...base,kind,vertices:[[1,2,3],[3,2,1]],effects:[drive]}),/does not apply/);
  assert.throws(()=>geometrySettings({...base,kind:'plane',effects:[{...drive,effect:'aperture'}]}));
  const invalid={kind:'vector',origin:site,frame:'RIC',source:'@sun',effects:[drive]};
  assert.throws(()=>run(p,edit({views:[{id:'main',display:{geometry:[invalid]}}]})),/orbital or body frame/);
});
import {surfaceVertex,measureSurface} from '../analysis.mjs';
test('WGS84 survey geometry agrees across commands, stored projects, presets, changing display units and clock seeks',()=>{
  const project=original(),graph=buildGraph(project);
  const engine=createEvaluator({project,objects:graph.objects,library:lib});
  const vertices=[[10,179],[40,-154],[23,-165]].map(p=>surfaceVertex(...p));
  const base={kind:'polyline',origin:'earth',frame:'ECEF',surface:true,vertices,closed:true};
  const spec=geometrySettings({...base,geodesic:true,measure:'both',measureUnit:'nmi',measureDigits:3});
  const cmd=edit({views:[{id:'main',display:{geometry:[spec]}}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const saved=run(project,cmd);
  const reloaded=importScenario(exportScenario(saved,{includePrivate:true})),view=activeWindow(reloaded);
  assert.deepEqual(view.display.geometry,[spec]);
  const preset=createDisplayPreset('Survey',view,['geometry']);
  assert.deepEqual(parseDisplayPreset(JSON.stringify(preset)).display.geometry,[spec]);
  const [line]=graphicGeometry(spec,engine,start);
  const metrics=measureSurface(spec);
  assert.equal(line.text,(metrics.lengthKm/1.852).toFixed(3)+' nmi · '+(metrics.areaKm2/1.852**2).toFixed(3)+' nmi²');
  assert.ok(line.points.length>vertices.length*10);
  assert.deepEqual(line.points.at(-1),line.points[0]);
  for(const t of [start+60000,end,start]){
    const [next]=graphicGeometry({...spec,measure:'length',measureUnit:'km'},engine,t);
    assert.equal(next.points,line.points);assert.equal(next.text,metrics.lengthKm.toFixed(3)+' km');
  }
  assert.equal(graphicGeometry(geometrySettings(base),engine,start)[0].points.length,4);
  for(const bad of [{surface:false},{measure:'angle'},{measureUnit:'deg'},{measureDigits:-1},{closed:false,measure:'area'}])
    assert.throws(()=>geometrySettings({...spec,...bad}));
  assert.throws(()=>measureSurface({vertices:[surfaceVertex(10,20),surfaceVertex(-10,-160)]}),/antipodal/);
});
test('The circular acceleration arrow is radial at both scenario boundaries and after a reverse seek',t=>{
  const project=original(),graph=buildGraph(project);
  const engine=createEvaluator({project,objects:graph.objects,library:lib});
  const spec=geometrySettings({kind:'vector',origin:sat,source:'@acceleration',km:500});
  let worst=0;
  for(const time of [start,start+499,start+500,end,end-1,end-500,start]){
    const [from,to]=graphicGeometry(spec,engine,time,graph)[0].points;
    const chord=norm(sub(unit(sub(from,to)),unit(from)));
    worst=Math.max(worst,chord);
    assert.ok(chord<1e-7,String(chord));
  }
  const gap={...engine,graphicsState:(id,time)=>time===start+250?null:engine.graphicsState(id,time)};
  assert.deepEqual(graphicGeometry(spec,gap,start,graph),[]);
  t.diagnostic('Maximum radial unit chord error '+worst);
});
test('Geometry agrees with report distances, orthogonal LVLH and explicit access conditions',()=>{
  const project=original(),graph=buildGraph(project);
  const engine=createEvaluator({project,objects:graph.objects,library:lib});
  const geometry=[{origin:sat,kind:'axes',frame:'LVLH',km:100},{origin:sat,kind:'distance',source:site},
    {origin:sat,kind:'angle',source:'@velocity',secondary:'@nadir'},{origin:sat,kind:'cone',source:'@nadir',km:2000}].map(geometrySettings);
  const cmd=edit({views:[{id:'main',display:{geometry}}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const p=run(project,cmd);
  assert.deepEqual(activeWindow(p).display.geometry,geometry);
  const [axes,distance,angle,cone]=geometry.map(s=>graphicGeometry(s,engine,start));
  const delta=({points:[a,b]})=>b.map((x,i)=>x-a[i]);
  assert.equal(axes.length,3);
  for(const a of axes)assert.ok(Math.abs(Math.hypot(...delta(a))-100)<1e-6);
  assert.ok(Math.abs(delta(axes[0]).reduce((s,x,i)=>s+x*delta(axes[2])[i],0))<1e-6);
  assert.ok(Math.abs(Math.hypot(...delta(distance[0]))-engine.at('distance',start))<1e-6);
  assert.equal(angle.at(-1).text,'90.00°');
  const poly=geometrySettings({origin:sat,kind:'polyline',frame:'LVLH',vertices:[[0,0,0],[100,0,0],[0,200,0]],closed:true,caption:'Local'});
  const outline=graphicGeometry(poly,engine,start)[0];
  assert.equal(outline.text,'Local');
  assert.deepEqual(outline.points[0],outline.points.at(-1));
  assert.ok(Math.abs(Math.hypot(...delta(outline))-100)<1e-6);
  assert.deepEqual(validateCommands(document([edit({views:[{id:'main',display:{geometry:[poly]}}]})])),[]);
  assert.throws(()=>geometrySettings({...poly,vertices:[[0,0,0],[3,2,1]]}));
  assert.equal(cone.length,13);
  for(const [x,y,z] of cone.at(-1).points)assert.ok(Math.abs((x*x+y*y)/6378.137**2+(z/6356.752314245)**2-1)<1e-8);
  assert.equal(graphicGeometry({...geometry[1],when:'vis'},engine,start).length,Number(engine.at('vis',start)));
  assert.throws(()=>run(project,edit({views:[{id:'main',display:{geometry:[{origin:site,kind:'axes',frame:'LVLH'}]}}]})));
});

import {cameraAt,panelSettings,captureSettings} from '../public/workspace-view.mjs';
test('Camera transitions, readout validation and export settings round-trip in project commands',()=>{
  const project=original();
  const frame=x=>({view:'map',map:{x,y:.5,zoom:1}});
  const keys=[{time:start,camera:frame(.2),transition:'hold'},{time:start+4000,camera:frame(.6)}];
  const display={avoidLabels:false,labelGap:9.75,capture:{format:'webm',width:1280,height:720,step:-2,floatingPlacement:'frame'},blocks:[{text:'test',panel:{kind:'table',free:true,x:10,y:10}}]};
  const command=edit({views:[{id:'main',display}],cameras:{keyframes:keys}});
  assert.deepEqual(validateCommands(document([command])),[]);
  const p=run(project,command);
  assert.equal(p.workspace.desk.cameras.keyframes[0].transition,'hold');
  const v=activeWindow(importScenario(exportScenario(p,{includePrivate:true})));
  assert.equal(v.display.capture.step,-2);
  assert.equal(v.display.capture.floatingPlacement,'frame');
  assert.equal(captureSettings({}).floatingPlacement,'auto');
  assert.throws(()=>captureSettings({floatingPlacement:'unknown'}));
  assert.equal(v.display.avoidLabels,false);
  assert.equal(v.display.labelGap,9.75);
  assert.equal(v.display.blocks[0].panel.x,10);
  for(const [mode,x] of [['hold',.2],['linear',.3],['smooth',.2625],['ease-in',.225],['ease-out',.375]]){
    keys[0].transition=mode;
    assert.ok(Math.abs(cameraAt(keys,start+1000).map.x-x)<1e-8);
  }
  assert.throws(()=>panelSettings({image:'https://example.invalid/thing.png'}));
  assert.throws(()=>captureSettings({format:'webm',step:0}));
  assert.throws(()=>captureSettings({panelPlacement:'unrecognized'}));
  for(const panelMargin of [-1,50,Infinity])assert.throws(()=>captureSettings({panelMargin}));
});

import {registry} from '../public/studio-registry.mjs';
test('Path scalar, readout dependencies and per-view legend settings survive the scripting and project boundaries',()=>{
  const project=original();
  const path={target:'red',quantity:'distance',unit:'m',low:0,high:5000000,ramp:'steps',bands:7,missing:'muted'};
  const command=def=>edit({views:[{id:'main',display:{paths:[def],legendVisible:false,
    blocks:[{text:'{value:angle|3} {title:angle}',panel:{object:site,condition:'vis',source:'value:distance'}}]}}]});
  assert.deepEqual(validateCommands(document([command(path)])),[]);
  const p=importScenario(exportScenario(run(project,command(path)),{includePrivate:true}));
  const v=activeWindow(p);
  assert.equal(v.display.legendVisible,false);
  for(const key in path)assert.equal(v.display.paths[0][key],path[key]);
  const inputs=registry(p).items.get('@view:main').inputs;
  for(const id of ['red','distance','angle','vis',site])assert.ok(inputs.includes(id),id);
  for(const bad of [{quantity:'vis'},{quantity:'deleted'},{unit:'deg'}])assert.throws(()=>run(project,command({...path,...bad})));
});

import {attachDevice} from '../public/studio-devices.mjs';
import {beamCurves,beamDisplayEndpoint,fieldMargin} from '../public/instrument-math.mjs';
import {norm,angle,unit,sub,dot,resolve,attitudeAxes} from '../public/component-math.mjs';
const earth=6378.137,b=earth*(1-1/298.257223563);
const ellipsoid=q=>(q[0]**2+q[1]**2)/earth**2+(q[2]/b)**2;
const up=q=>unit([q[0],q[1],q[2]*(earth/b)**2]);
test('Ground intersection follows WGS84, wide-beam horizon, range and elevation instead of distance to target',()=>{
  const origin=[earth+600,0,0],axes=attitudeAxes([-1,0,0],[0,1,0]);
  const setup={origin,axes,config:{shape:'circle',halfCone:85},volume:false};
  const limb=beamCurves(setup);
  assert.deepEqual(limb.map(c=>c.role),['limit']);
  for(const q of limb[0].points){
    assert.ok(Math.abs(ellipsoid(q)-1)<1e-12);
    assert.ok(Math.abs(q[0]-earth**2/origin[0])<1e-7);
    assert.ok(Math.abs(dot(up(q),unit(sub(origin,q))))<1e-11);
  }
  assert.deepEqual(beamCurves({...setup,range:599}),[]);
  for(const [mode,limit] of [['mask',22],['range',880]]){
    const boundary=beamCurves({...setup,[mode]:limit});
    assert.equal(boundary.length,1);
    for(const q of boundary[0].points){
      const diff=sub(origin,q);
      assert.ok(Math.abs(ellipsoid(q)-1)<1e-12);
      assert.ok(Math.abs((mode==='range'?norm(diff):90-angle(up(q),diff))-limit)<.001);
    }
  }
  const theta=26*Math.PI/180,ray=[-Math.cos(theta),Math.sin(theta),0];
  const hit=beamDisplayEndpoint(origin,ray,0,600);
  assert.ok(norm(sub(hit,origin))>600);
  assert.ok(Math.abs(ellipsoid(hit)-1)<1e-12);
  assert.ok(Math.abs(norm(sub(beamDisplayEndpoint(origin,ray,620,600),origin))-620)<1e-10);
});
test('Partially occulted rectangle and obstructed optical axis do not close gaps with false chords',()=>{
  const origin=[earth+600,0,0],axes=attitudeAxes([-1,0,0],[0,1,0]);
  const config={shape:'rectangle',halfCone:30,halfHeight:12};
  const curves=beamCurves({origin,axes,config,blockers:[{angle:5,direction:[0,0,1]}],body:axes});
  assert.ok(!curves.some(c=>c.role==='axis'));
  assert.ok(curves.some(c=>c.role==='obstruction'));
  for(const c of curves.filter(c=>c.surface))for(const q of c.points){
    const ray=sub(q,origin);
    assert.ok(Math.abs(ellipsoid(q)-1)<1e-10);
    if(c.role==='footprint')assert.ok(Math.abs(fieldMargin(axes[2],axes[0],ray,config))<1e-9);
    else assert.ok(Math.abs(angle(ray,axes[2])-5)<1e-9);
  }
  const tilted=attitudeAxes([-.5,Math.sqrt(.75),0],[0,0,1]);
  const partial=beamCurves({origin,axes:tilted,config,volume:false});
  assert.ok(partial.some(c=>c.role==='footprint')&&partial.some(c=>c.role==='limit'));
  for(const c of partial)for(const q of c.points){
    assert.ok(Math.abs(ellipsoid(q)-1)<1e-9);
    assert.ok(fieldMargin(tilted[2],tilted[0],sub(q,origin),config)>-1e-6);
  }
});
test('Instrument pins use the Workbench boresight, time gates, visibility, reference frame and saved style on both projections',()=>{
  const project=original();
  const sensor=attachDevice(project,{parent:sat,target:site,kind:'sensor',name:'Survey camera',law:'nadir',
    shape:'ellipse',tiltDeg:9,halfCone:13,halfHeight:6},'camera');
  project.lab=sensor.lab;
  const spec=geometrySettings({kind:'device',origin:sensor.id,caption:'Survey',color:'#68d0d0',statusTint:false,width:2.5});
  const cmd=def=>edit({views:[{id:'main',display:{geometry:[def]}}]});
  assert.deepEqual(validateCommands(document([cmd(spec)])),[]);
  const p=importScenario(exportScenario(run(project,cmd(spec)),{includePrivate:true}));
  assert.deepEqual(activeWindow(p).display.geometry,[spec]);
  const g=buildGraph(p),e=createEvaluator({project:p,objects:g.objects,library:lib});
  for(const t of [start,start+78000,start+12000]){
    const all=graphicGeometry(spec,e,t,g),map=graphicGeometry(spec,e,t,g,true);
    assert.equal(map.length,1);
    assert.equal(map[0].role,'footprint');assert.equal(map[0].text,'Survey');
    assert.deepEqual(all.filter(c=>c.surface),map);
    assert.deepEqual(graphicGeometry({...spec,beamMode:'footprint'},e,t,g),map);
    const [origin,tip]=all.find(c=>c.role==='axis').points;
    const basis=e.axes(sat,'ECEF',t),expected=resolve(basis,e.at(sensor.id+'-axis',t));
    assert.ok(angle(expected,sub(tip,origin))<1e-8);
    assert.ok(map[0].points.every(q=>Math.abs(ellipsoid(q)-1)<1e-10));
    assert.equal(map[0].color,spec.color);
    assert.equal(map[0].width,2.5);
    assert.equal(!!graphicGeometry({...spec,when:'vis'},e,t,g,true).length,e.at('vis',t));
  }
  assert.throws(()=>run(project,cmd({...spec,when:'distance'})),/condition/);
  assert.throws(()=>geometrySettings({...spec,beamMode:'unknown'}));
});

test('A sensor display respects gimbal travel on both sides of saturation and after rewind',t=>{
  let worst=0;
  for(const travel of [0,4,12,18]){
    const project=original();
    const sensor=attachDevice(project,{parent:sat,target:site,kind:'sensor',name:'Camera',law:'target',
      tiltDeg:12,gimbalDeg:travel,halfCone:5},'camera');
    project.lab=sensor.lab;
    const graph=buildGraph(project),engine=createEvaluator({project,objects:graph.objects,library:lib});
    const spec=geometrySettings({kind:'device',origin:sensor.id,beamMode:'volume'});
    for(const time of [start,start+85000,start+30000,start]){
      const lines=graphicGeometry(spec,engine,time,graph);
      const [base,tip]=lines.find(c=>c.role==='axis').points;
      const direction=unit(sub(tip,base));
      const target=resolve(engine.axes(sat,'ECEF',time),engine.at(site,time));
      const ray=unit(sub(target,base));
      // A 12° installation error is recoverable only up to the joint limit.
      const expected=Math.max(0,12-travel)*Math.PI/180;
      const error=norm(sub(direction,ray))-2*Math.sin(expected/2);
      worst=Math.max(worst,Math.abs(error));
      assert.ok(Math.abs(error)<1e-9,JSON.stringify({travel,time,error}));
    }
  }
  t.diagnostic('Maximum unit chord error '+worst);
});

test('Scheduled keep-out and keep-in overlays use realized axes, stable UIDs and signed post-reserve clearance',()=>{
  const project=original(),body=[1,0,0],direction=[.5,Math.sqrt(.75),0];
  const zone={body,direction,source:'inertial',name:'Glare',uid:31,angle:22};
  project.records[0][16].attitudeProgram={version:1,epoch:start,schedule:{
    mode:'priority',start,end:start+30000,step:2,
    slew:{mode:'sCurve',rate:12,acceleration:4,jerk:3,step:.5,reserve:3,
      zones:[zone,{...zone,name:'Link',mode:'contain',angle:62,uid:9}]}
  },rules:[{kind:'fixed',frame:'TEME',start:0,stop:30}]};
  const draw=geometrySettings({kind:'zone',origin:sat,zoneId:'31',km:120,alarmColor:'#ff4e55'});
  const cmd=def=>edit({views:[{id:'main',display:{geometry:[def]}}]});
  assert.deepEqual(validateCommands(document([cmd(draw)])),[]);
  const p=importScenario(exportScenario(run(validateScenario(project),cmd(draw)),{includePrivate:true}));
  const g=buildGraph(p),engine=createEvaluator({project:p,objects:g.objects,library:lib});
  const curves=graphicGeometry(draw,engine,start+1000,g);
  assert.equal(curves.length,4);assert.equal(curves.at(-1).text,'Glare · Keep out · +35.00°');
  const [rim,arc,axis,arrow]=curves,origin=arrow.points[0];
  const vector=p=>sub(p,origin);
  for(const pt of rim.points){
    assert.ok(Math.abs(norm(vector(pt))-120)<1e-8);
    assert.ok(Math.abs(angle(vector(axis.points[1]),vector(pt))-25)<1e-8);
  }
  assert.ok(norm(sub(arc.points.at(-1),arrow.points[1]))<1e-9);
  const blocked=graphicGeometry({...draw,zoneId:'9'},engine,start+5000,g);
  assert.equal(blocked.at(-1).text,'Link · Keep in · -1.00°');
  assert.ok(blocked.every(c=>c.color===draw.alarmColor));
  assert.equal(graphicGeometry({...draw,zoneId:''},engine,start+8000,g).length,8);
  assert.deepEqual(graphicGeometry(draw,engine,start+30000,g),[]);
  assert.throws(()=>run(p,cmd({...draw,zoneId:'1'})),/constraint/);
});

import {readFileSync} from 'node:fs';
import {serviceAt,serviceWindows,routeId,windowTimeline} from '../public/chain-model.mjs';
test('the Studio sample and a filtered interval use the same event cadence',()=>{
  const add=(id,op,refs={},params={})=>({action:'insert',kind:'component',id,spec:{name:id,op,refs,params}});
  const project=run(createScenario({start,end:start+60000,epoch:start,workspace:{},lab:{}}),
    add('clock-sec','elapsed'),add('offset','formula',{a:'clock-sec'},{formula:'abs(a-1.125)',unit:'s'}),
    add('brief','threshold',{value:'offset'},{relation:'lte',threshold:.08}),
    add('filtered','minDuration',{source:'brief'},{seconds:.1}));
  const options={project,library:lib,objects:buildGraph(project).objects};
  const e=createEvaluator({...options,eventStepSeconds:.025});
  const rows=e.intervalSets('filtered',.025).yes;
  assert.equal(rows.length,1);
  assert.equal(e.at('filtered',start+1125),true);
  for(const t of [rows[0].start-1,rows[0].start,rows[0].end-1,rows[0].end])
    assert.equal(e.at('filtered',t),!!serviceAt(rows,t));
  const legacy=createEvaluator(options);
  assert.equal(legacy.at('filtered',start+1125),!!serviceAt(legacy.intervalSets('filtered',10).yes,start+1125));
});
test('relay palette survives normalization without altering old projects',()=>{
  const base={kind:'device',origin:'relay'};
  assert.ok(!Object.hasOwn(geometrySettings(base),'routeColors'));
  const data={...base,routeLabels:true,routeColors:['#45c1a3','#08abac']};
  assert.deepEqual(validateCommands(document([edit({views:[{id:'second',display:{geometry:[data]}}]})])),[]);
  const saved=geometrySettings(data);
  data.routeColors[0]='#111111';
  assert.equal(saved.routeColors[0],'#45c1a3');
  assert.deepEqual(geometrySettings(JSON.parse(JSON.stringify(saved))),saved);
  for(const routeColors of [[],[1],null,['#123456',''],Array(1),'#ffffff']){
    assert.throws(()=>geometrySettings({...base,routeColors}),/hex colors/);
  }
  assert.throws(()=>geometrySettings({...data,kind:'axes'}),/hex colors/);
  assert.throws(()=>geometrySettings({...data,routeLabels:'false'}),/route numbers/);
  assert.throws(()=>geometrySettings({...data,routeLabel:true}),/property/);
});
test('history keeps missing time distinct from outages and priority handovers',()=>{
  const bounds={start:0,end:100};
  const known=[{start:5,end:32},{start:33,end:80},{start:80,end:90}];
  const windows=[{start:-1,end:20,path:0},{start:20,end:40,path:1},{start:70,end:89,path:0}];
  const h=windowTimeline(bounds,{known,windows});
  assert.equal(h.activeMs,53);assert.equal(h.knownMs,84);assert.equal(h.handovers,1);
  assert.deepEqual(h.segments.map(r=>r.start),[0,5,20,32,33,40,70,89,90]);
  for(let t=100;t>=0;t--){
    const row=serviceAt(h.segments,t);
    const w=serviceAt(windows,t);
    assert.equal(row?.state,t===100?undefined:!serviceAt(known,t)?'unknown':w?'active':'inactive');
    if(row?.state==='active')assert.equal(row.path,w.path);
  }
  assert.equal(serviceAt(h.segments,20).handover,true);
  assert.equal(serviceAt(h.segments,33).handover,false);
  assert.deepEqual(windowTimeline(bounds,{known:[],windows:[]}).segments,[{...bounds,state:'unknown'}]);
});
import {equipmentParent} from '../public/workspace-view.mjs';
test('Pinned beams and routes retain physical geometry and antenna gain semantics across saved views',()=>{
  const p=importScenario(readFileSync(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url),'utf8'));
  const [v]=p.workspace.views,shapes=structuredClone(v.display.geometry);
  const [camera,dish,relay]=shapes,arc='sat:3000000403';
  const inputMap={[arc]:'@member','point:west':'point:east'};
  const scalar={id:'survey-light-time',unit:'ms',low:2,high:4,inputMap};
  camera.effects=[{...scalar,effect:'width',min:1,max:3},{...scalar,effect:'label'}];
  dish.effects=[{...scalar,effect:'opacity',min:50,max:100},{id:'high-angle',effect:'visible',inputMap}];
  relay.effects=[{id:'west-pass',effect:'highlight',to:'#dddddd'}];
  const save=geometry=>run(p,edit({views:[{id:v.id,display:{geometry}}],cameras:{scenes:[{rate:4,paused:true,time:p.start,
    view:{name:'Device check',camera:{view:'globe'},display:{geometry}}}]}}));
  const q=importScenario(exportScenario(save(shapes),{includePrivate:true}));
  const saved=q.workspace.desk.cameras.scenes[0].view;
  const g=buildGraph(q),e=createEvaluator({project:q,library:lib,objects:g.objects}),sampler=memberSampler(g,e);
  const field=(id,k,t,role,member)=>k==='member'?equipmentParent(g.items.get(id)):k==='unit'?g.unit(id):sampler(id,t,role,member);
  for(const view of [q.workspace.views[0],saved]){
    const a=explainGeometry(q,view,0,p.start,field),b=explainGeometry(q,view,1,p.start,field);
    assert.equal(a.steps[0].inputs[arc],arc);assert.equal(b.steps[0].inputs[arc],arc);
    assert.equal(b.enabled,false);assert.equal(explainGeometry(q,view,1,p.start+60000,field).enabled,true);
    assert.equal(explainGeometry(q,view,2,p.start,field).style.color,'#dddddd');
    for(const map of [true,false]){
      const lines=graphicGeometry(a.style,e,p.start,g,map);
      assert.deepEqual(lines.map(c=>c.points),graphicGeometry(camera,e,p.start,g,map).map(c=>c.points));
      assert.ok(lines.some(c=>c.text.endsWith('3.0812 ms')));
      assert.ok(lines.every(c=>Math.abs(c.width-2.08124333)<1e-6));
    }
  }
  assert.throws(()=>save([{...dish,effects:[{...scalar,effect:'color'}]}]),/gain colors/);
  assert.throws(()=>save([{...relay,effects:[{...scalar,effect:'width'}]}]),/same type/);
});
test('Arc equipment example runs from a blank scenario and serializes both projections',()=>{
  const doc=JSON.parse(readFileSync(new URL('../output/Graphics-manager/Arc-equipment.commands.json',import.meta.url),'utf8'));
  assert.deepEqual(validateCommands(doc),[]);
  const p=createScenario({name:'Arc equipment',start,end:start+180000,epoch:start,workspace:{},lab:{}});
  const draft=applyActions(p,doc,lib).project;
  const saved=exportScenario(draft,{includePrivate:true});
  const q=importScenario(saved);
  const example=importScenario(readFileSync(new URL('../output/Graphics-manager/Arc-equipment.json',import.meta.url),'utf8'));
  assert.deepEqual(example.workspace.views,q.workspace.views);
  assert.equal(q.workspace.views.length,2);
  assert.equal(q.workspace.views[0].camera.zoom,-1.98);
  const g=buildGraph(q),e=createEvaluator({project:q,objects:g.objects,library:lib});
  assert.equal(e.at('west-pass',start),true);
  const qualified=e.intervalSets('relay',10).yes;
  const paths=[e.intervalSets(routeId('relay',0),10).yes];
  const contacts=serviceWindows(qualified,paths);
  assert.equal(serviceAt(contacts,start)?.path,0);
  assert.equal(serviceAt(contacts,start+180000),null);
  for(const v of q.workspace.views){
    const map=v.camera.view==='map';
    const geometry=v.display.geometry;
    assert.ok(graphicGeometry(geometry[0],e,start,g,map).some(c=>c.role==='footprint'));
    assert.equal(g.items.get(geometry[1].origin).op,'rfAntenna');
    assert.equal(g.items.get(geometry[2].origin).chain.paths[0].nodes.length,3);
    if(!map)assert.equal(graphicGeometry(geometry[3],e,start+1000,g).at(-1).text,'Bright source · Keep out · +36.00°');
  }
});

test('Relay priority and exact handovers agree with a direct point query in either time direction',()=>{
  const spans=(...pairs)=>pairs.map(([start,end])=>({start,end}));
  const windows=spans([75,100],[0,50],[35,40],[50,50]);
  const routes=[spans([20,25],[10,15],[15,22],[43,50],[75,80]),spans([0,50],[75,95]),spans([0,100])];
  const active=serviceWindows(windows,routes);
  const contains=(rows,t)=>rows.some(r=>r.start<=t&&t<r.end);
  for(let t=101;t>=-1;t-=.25){
    const index=contains(windows,t)?routes.findIndex(r=>contains(r,t)):-1;
    assert.equal(serviceAt(active,t)?.path??-1,index);
  }
  assert.equal(serviceAt(active,10).handover,true);
  assert.equal(serviceAt(active,25).path,1);
  assert.equal(serviceAt(active,75).handover,false);
  assert.deepEqual(serviceWindows([],routes),[]);
});

import {comparisonClock} from '../public/workspace-view.mjs';
test('Comparison clocks preserve UTC and signed offsets, constrain seeks and validate independent graphics',()=>{
  const p=original(),master=start+60000;
  const cfg={rate:5.5,paused:true,time:master+8800,offsetSeconds:-15.125,
    view:{name:'Shifted',camera:{view:'map'},display:{paths:[{quantity:'distance',unit:'m',low:0,high:2000000}]}}};
  const cmd=data=>edit({cameras:{scenes:[data]}});
  assert.deepEqual(validateCommands(document([cmd(cfg)])),[]);
  const q=importScenario(exportScenario(run(p,cmd(cfg)),{includePrivate:true}));
  const saved=q.workspace.desk.cameras.scenes[0];
  assert.equal(saved.time,cfg.time);assert.equal(saved.rate,5.5);
  assert.equal(saved.offsetSeconds,-15.125);
  assert.equal(saved.view.display.paths[0].quantity,'distance');
  const pane={...saved,lastEpoch:saved.time};
  assert.deepEqual(comparisonClock(pane,end,q,360),{rate:0,time:cfg.time,clipped:false});
  pane.paused=false;
  assert.deepEqual(comparisonClock(pane,master,q,-24),{rate:-24,time:master-15125,clipped:false});
  assert.deepEqual(comparisonClock(pane,start,q,-24),{rate:0,time:start,clipped:true});
  pane.offsetSeconds=20.4;
  assert.deepEqual(comparisonClock(pane,end,q,3),{rate:0,time:end,clipped:true});
  assert.throws(()=>run(p,cmd({...cfg,rate:0})));
  const invalid=structuredClone(cfg);invalid.view.display.paths[0].unit='s';
  assert.throws(()=>run(p,cmd(invalid)),/convert|dimensions/);
});

test('Reusable camera shots round-trip through workspace commands and portable project files',()=>{
  const from={view:'globe',inertial:true,rotation:[0,0,0,1],zoom:0};
  const settings={format:'webm',shots:[{name:'Pass',step:5,duration:23,from,to:{...from,zoom:-1},transition:'ease-out'}]};
  const display={capture:settings,capturePresets:[{name:'Review',settings}]};
  const cmd=edit({views:[{id:'second',display}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const p=run(original(),cmd);
  const q=importScenario(exportScenario(p,{includePrivate:true}));
  const d=q.workspace.views.find(x=>x.id==='second').display;
  assert.deepEqual(d.capturePresets[0].settings,d.capture);
  assert.deepEqual(d.capture.shots[0],{...settings.shots[0],offset:0});
  assert.equal(q.workspace.views[0].display?.capturePresets,undefined);
});

import {presentationPlan} from '../public/display.mjs';
test('Arc review script reproduces both saved viewer playlists and stays inside the mission clock',()=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const doc=JSON.parse(read('Arc-review.commands'));
  assert.deepEqual(validateCommands(doc),[]);
  const result=applyActions(importScenario(read('Arc-equipment')),doc,lib).project;
  const saved=importScenario(read('Arc-review'));
  assert.deepEqual(result.workspace.views,saved.workspace.views);
  for(const view of result.workspace.views){
    const {capture,capturePresets}=view.display;
    const plan=presentationPlan(capture,result.time,result);
    assert.equal(plan.frames,122);
    assert.equal(plan.clips[1].last,result.start+60000);
    assert.equal(plan.clips[0].shot.from.view,view.camera.view);
    assert.deepEqual(capturePresets[0].settings,capture);
    assert.equal(presentationPlan(capturePresets[1].settings,result.time,result).clips[0].first,result.start+90000);
  }
});

import {markerBindings,markerQuantities} from '../public/workspace-view.mjs';
import {evaluateMarker,explainMarker} from '../public/studio-settings.mjs';
test('Class, group and individual effects compose per member. Pinned samples do not freeze viewer-time gates',()=>{
  const color={id:'@altitude',effect:'color',from:'#000000',to:'#ffffff',low:0,high:1000000,unit:'m'};
  const bindings={'@satellites':color,red:{id:'@latitude',effect:'size',low:-90,high:90,min:4,max:16},
    blue:{id:'@speed',effect:'opacity',low:0,high:10,time:'epoch',when:'vis',invert:true},
    [sat]:{id:'@longitude',effect:'label',digits:3},'@locations':{id:'@altitude',effect:'label',unit:'m'}};
  const cmd=edit({views:[{id:'main',bindings}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const scenario=run(original(),cmd),p=importScenario(exportScenario(scenario,{includePrivate:true}));
  const v=activeWindow(p);
  assert.deepEqual(markerBindings(p,v,sat).map(x=>x.id),['@altitude','@latitude','@speed','@longitude']);
  assert.equal(markerBindings(p,v,site).length,1);
  assert.equal(markerBindings(p,p.workspace.views[1],sat).length,0);
  assert.equal(renderedRecords(p).length,0);
  const clock=p.start+1000,calls=[];
  const pose=(id,t)=>{calls.push([id,t]);return {altitude:id===site?0.182:500,latitude:45,longitude:-73.255,speed:7.6};};
  const read=(id,k,t)=>{assert.equal(id,'vis');return t===p.start;};
  const base=markerSettings(p,sat,v);
  const a=evaluateMarker(p,v,sat,base,clock,read,pose);
  assert.equal(a.color,'#808080');assert.equal(a.size,13);assert.equal(a.opacity,.76);
  assert.equal(a.suffix,' · -73.3 deg');assert.deepEqual(calls.map(c=>c[1]),[clock,clock,p.epoch,clock]);
  assert.equal(evaluateMarker(p,v,sat,base,p.start,read,pose).opacity,undefined);
  assert.equal(evaluateMarker(p,v,site,base,clock,read,pose).suffix,' · 182 m');
  const audit=explainMarker(p,v,sat,clock,read,pose);
  assert.deepEqual(audit.style,a);
  assert.deepEqual(audit.steps.map(s=>s.target),['@satellites','red','blue',sat]);
  assert.deepEqual(audit.steps.map(s=>s.value),[500000,45,7.6,-73.255]);
  assert.equal(audit.steps[0].unit,'m');assert.equal(audit.sources.color,0);
  assert.equal(audit.steps[2].gate,false);assert.equal(audit.steps[2].time,p.epoch);assert.equal(audit.sources.opacity,2);
  assert.equal(audit.sources.suffix,3);assert.equal(audit.enabled,true);
  const pair=explainMarker(p,{...v,bindings:{...v.bindings,red:{id:'@latitude',effect:'label'}}},sat,clock,read,pose);
  assert.deepEqual(pair.contributors.suffix,[1,3]);
  assert.equal(pair.style.suffix,' · 45 deg · -73.3 deg');
  const gated=explainMarker(p,v,sat,p.start,read,pose);
  assert.equal(gated.steps[2].status,'outside gate');assert.equal(gated.sources.opacity,undefined);
  assert.throws(()=>explainMarker(p,v,sat,p.start-1,read,pose));
  const missing=explainMarker(p,{...v,bindings:{[sat]:{id:'@altitude',effect:'size',missing:'muted',
    also:[{id:'@speed',effect:'label',missing:'hide'}]}}},sat,clock,read,()=>null);
  assert.equal(missing.enabled,false);assert.equal(missing.sources.color,0);assert.equal(missing.sources.visible,1);
  assert.equal(missing.steps[0].status,'unavailable');
  assert.deepEqual(markerBindings({...p,lab:{groups:[]}},v,sat).map(x=>x.id),['@altitude','@longitude']);
  const bad=b=>()=>run(p,edit({views:[{id:'main',bindings:b}]}));
  assert.throws(bad({red:{...color,unit:'s'}}));
  assert.throws(bad({red:{...color,when:'angle'}}));
  assert.throws(bad({red:{...color,id:'@fake'}}));
  assert.throws(bad({typo:color}));
  assert.throws(bad({red:{...color,effect:'pulse'}}));
  assert.equal(Object.keys(markerQuantities).length>=5,true);
  const clean=run(p,edit({views:[{id:'main',bindings:Object.fromEntries(Object.keys(bindings).map(key=>[key,null]))}]}));
  assert.equal(renderedRecords(clean).length,1);
});

import {viewerCatalog} from '../public/workspace-view.mjs';
import {catalogLayers,orbitalSnapshot,searchGlobe} from '../public/orbit-catalog.mjs';
test('Driven spacecraft stay searchable and available for ride selection without a static duplicate head',()=>{
  const p=run(original(),edit({views:[{id:'main',bindings:{red:{id:'@latitude',effect:'color',low:-90,high:90}}}]}));
  const packet=viewerCatalog(p);
  const layers=catalogLayers(lib),catalog=layers.scenario(packet.records,packet.isolated);
  assert.equal(catalog.size,1);assert.equal(layers.record(p.records[0][0])[1],'Arc');
  assert.equal(searchGlobe(catalog,'arc')[0].id,p.records[0][0]);
  const view={globe:true,overlayIds:new Set(packet.markerIds)};
  assert.equal(orbitalSnapshot(catalog,p.time,null,view,false,lib).ids.length,0);
  assert.equal(orbitalSnapshot(catalog,p.time,null,{globe:true},false,lib).ids.length,1);
  const changed=run(p,edit({activeView:'paper'}));
  assert.deepEqual(viewerCatalog(changed).markerIds,[]);
});

test('Survey fleet replays on Arc review with independent vehicle attributes and an inverted access effect',()=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const doc=JSON.parse(read('Survey-effects.commands'));
  assert.deepEqual(validateCommands(doc),[]);
  const project=applyActions(importScenario(read('Arc-review')),doc,lib).project;
  const saved=exportScenario(project,{includePrivate:true});
  const p=importScenario(saved),g=buildGraph(p);
  const e=createEvaluator({project:p,objects:g.objects,library:lib});
  const field=(id,k,t)=>k==='unit'?g.unit(id):e.at(id,t);
  const pose=(id,time)=>{
    const {position:q,velocity:v}=e.graphicsState(id,time);
    const geodetic=lib.eciToGeodetic({x:q[0],y:q[1],z:q[2]},lib.gstime(time/864e5+2440587.5));
    return {altitude:geodetic.height,latitude:geodetic.latitude*180/Math.PI,speed:Math.hypot(...v)};
  };
  for(const view of p.workspace.views){
    const at=t=>p.records.map(row=>{
      const id='sat:'+row[0];
      return evaluateMarker(p,view,id,markerSettings(p,id,view),t,field,pose);
    });
    const first=at(p.start);
    assert.equal(new Set(first.map(x=>x.color)).size,3);
    assert.ok(first[1].size>first[0].size&&first[0].size>first[2].size);
    assert.equal(first[0].opacity,undefined);
    assert.ok(first.every(x=>x.suffix.endsWith(view.camera.view==='map'?'deg':'km')));
    const last=at(p.end);
    assert.ok(last[0].opacity<.6);
    assert.deepEqual(at(p.start),first);
  }
  const fixture=importScenario(read('Survey-effects'));
  assert.deepEqual(fixture.workspace.views,p.workspace.views);
  assert.deepEqual(fixture.lab.groups,p.lab.groups);
  assert.deepEqual(fixture.records,p.records);
});

import {graphicsManager} from '../public/studio-settings.mjs';
test('Graphics manager controller changes the shared stack in a draft, converts limits, previews without seeking and applies only to the chosen view',async()=>{
  // Only the element operations that the manager uses for these edits.
  const previous=globalThis.Option;
  globalThis.Option=class{constructor(text,value){this.textContent=text;this.value=value;}};
  const fields=new Map(),buttons=new Map();
  function el(parent,tag,label,cls){
    const n={tagName:tag.toUpperCase(),className:cls,parentNode:parent,children:[],dataset:{},style:{},classList:{toggle(){}},
      textContent:label,addEventListener(type,handler){this[type]=handler;},setAttribute(){},
      replaceChildren(...nodes){this.children=nodes;if(tag==='select')this.value=nodes[0]?.value??'';},
      add(node){this.children.push(node);},get options(){return this.children;},
      get valueAsNumber(){return Number(this.value);},
      changeValue(value){this.value=value;this.onchange?.();for(let host=this.parentNode;host;host=host.parentNode)host.change?.({target:this});}};
    parent?.children.push(n);return n;
  }
  const input=(parent,title,name,value,type,opts)=>{
    const x=el(el(parent,'label',title),'input');Object.assign(x,{name,value,type},opts);
    fields.set(name,x);return x;
  };
  const select=(parent,title,name,options,value)=>{
    const x=el(el(parent,'label',title),'select');x.name=name;
    x.replaceChildren(...Object.entries(options).map(([v,t])=>new Option(t,v)));
    if(Object.hasOwn(options,value))x.value=value;
    fields.set(name,x);return x;
  };
  const btn=(parent,name,fn)=>{buttons.set(name,fn);return el(parent,'button',name);};
  const project=original(),graph=buildGraph(project);
  let result,closed=false;
  const epochs=[];
  const ctx={project,graph,snapshot:()=>structuredClone(project),time:()=>start,el,input,btn,select,multiple:()=>[],
    windowFor(){return {body:el(null,'div'),shell:el(null,'div'),close:()=>{closed=true;}};},
    camera:{field:()=>true,markerPose:(id,time)=>{epochs.push(time);return {altitude:550};}}};
  try{
    graphicsManager(ctx,p=>{result=validateScenario(p);},'red');
    fields.get('driver').changeValue('@altitude');
    assert.equal(fields.get('high').valueAsNumber,1000);
    fields.get('driverUnit').changeValue('m');
    assert.equal(fields.get('high').valueAsNumber,1000000);
    assert.equal(fields.get('memberInput').parentNode.hidden,true);
    fields.get('effectGate').changeValue('vis');
    const choice=fields.get('memberInput');
    assert.equal(choice.parentNode.hidden,false);
    assert.deepEqual(choice.options.map(opt=>opt.value),['',sat]);
    choice.changeValue(sat);
    fields.get('effectPreview').changeValue(new Date(start+1000).toISOString().slice(0,-1));
    assert.equal(epochs.at(-1),start+1000);
    assert.equal(project.time,start);
    assert.equal(project.workspace.views[0].bindings,undefined);
    await buttons.get('Apply graphics')();
    assert.equal(closed,true);
    const b=result.workspace.views[0].bindings.red;
    assert.equal(b.id,'@altitude');assert.equal(b.unit,'m');assert.equal(b.when,'vis');assert.equal(b.memberInput,sat);
    assert.equal(result.workspace.views[1].bindings,undefined);
    assert.equal(result.time,project.time);
  }finally{if(previous)globalThis.Option=previous;else delete globalThis.Option;}
});

import {memberSampler} from '../public/studio-spatial.mjs';
test('One formula follows each satellite and each station in both views, including per-member access intervals',()=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const doc=JSON.parse(read('Survey-light-time.commands'));
  assert.deepEqual(validateCommands(doc),[]);
  const project=applyActions(importScenario(read('Survey-effects')),doc,lib).project;
  const p=importScenario(exportScenario(project,{includePrivate:true})),g=buildGraph(p);
  const fixture=importScenario(read('Survey-light-time'));
  assert.deepEqual(fixture.workspace.views,p.workspace.views);
  assert.deepEqual(fixture.records,p.records);
  assert.deepEqual(fixture.lab.nodes,p.lab.nodes);
  const e=createEvaluator({project:p,objects:g.objects,library:lib}),sample=memberSampler(g,e);
  const field=(id,key,t,role,member)=>key==='unit'?g.unit(id):sample(id,t,role,member);
  const variants=[...p.lab.groups[0].members,'point:west','point:east'];
  const original=JSON.stringify(p.lab.nodes);
  const results=new Set(),gates=new Set(),summary=[];
  for(const member of variants){
    const role=member.startsWith('sat:')?sat:'point:west';
    const changed=structuredClone(p);
    for(const n of changed.lab.nodes)for(const k of Object.keys(n.refs))if(n.refs[k]===role)n.refs[k]=member;
    const independent=createEvaluator({project:changed,library:lib,objects:new Map(changed.lab.nodes.map(n=>[n.id,n]))});
    for(const seconds of [0,60,180,120,0]){
      const t=p.start+1000*seconds;
      const expected=independent.at('survey-light-time',t);
      const access=independent.at('west-pass',t);
      assert.equal(typeof access,'boolean');
      gates.add(access);
      const a=e.graphicsState(role===sat?member:sat,t).position;
      const b=e.graphicsState(role===sat?'point:west':member,t).position;
      const direct=Math.hypot(...a.map((v,i)=>v-b[i]))/299792.458;
      assert.ok(Math.abs(expected-direct)<1e-11);
      if(!seconds&&summary.length===variants.indexOf(member))summary.push([member,Number((expected*1000).toFixed(5)),access]);
      assert.equal(sample('survey-light-time',t,role,member),expected);
      assert.equal(sample('west-pass',t,role,member),access);
      for(const v of p.workspace.views){
        const style=evaluateMarker(p,v,member,markerSettings(p,member,v),t,field,()=>null);
        assert.equal(style.suffix,' · '+Number((expected*1000).toPrecision(5))+' ms');
        assert.equal(style.opacity===undefined,access);
        if(!seconds&&role===sat)results.add(style.color);
      }
    }
  }
  assert.equal(results.size,3);assert.equal(gates.size,2);
  console.log(JSON.stringify({surveyStartMs:summary}));
  assert.equal(JSON.stringify(p.lab.nodes),original);
  assert.equal(sample('survey-light-time',p.start,sat,'point:east'),null);
  assert.equal(e.at('survey-light-time',p.start),sample('survey-light-time',p.start,sat,sat));
  const bad=memberInput=>()=>run(p,edit({views:[{id:'main',bindings:{'@locations':{id:'elevation',memberInput,effect:'label'}}}]}));
  assert.throws(bad('point:east'),/input/i);
  assert.throws(bad(sat),/type/i);
});

test('Changing the station re-resolves inherited masks and ranges and keeps interval history isolated across eviction',()=>{
  const p=importScenario(readFileSync(new URL('../output/Graphics-manager/Survey-light-time.json',import.meta.url),'utf8'));
  p.workspace.constraints={'point:west':{mask:0,maxRangeKm:1}};
  p.lab.nodes.find(n=>n.id==='west-pass-geometry').inheritConstraints=true;
  const members=[];
  for(let i=0;i<10;i++){
    const id='subpoint'+i;
    p.targets.push({...p.targets[0],id,label:id});
    members.push('point:'+id);
    if(i%2)p.workspace.constraints['point:'+id]={mask:0,maxRangeKm:1};
  }
  const g=buildGraph(p);
  for(const intervalBytes of [0,4096,4*1024*1024]){
    const e=createEvaluator({project:p,objects:g.objects,library:lib}),sample=memberSampler(g,e,{intervalBytes});
    assert.equal(e.at('west-pass-geometry',p.start),false);
    for(const id of [...members,...members.slice().reverse()]){
      const good=members.indexOf(id)%2===0;
      assert.equal(sample('west-pass-geometry',p.start,'point:west',id),good);
      const active=sample('west-pass',p.start,'point:west',id);
      assert.equal(active,good);
      assert.equal(sample('west-pass',p.end,'point:west',id),false);
    }
    assert.equal(e.at('west-pass',p.start),false);
  }
});

import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {pathEventSession,newEngine as eventEngine} from '../public/lab-engine.mjs';
test('Duplicating a spacecraft keeps the original role in shared formulas and maps copied driver roles',()=>{
  const base=importScenario(readFileSync(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url),'utf8'));
  const arc='sat:3000000403',other='sat:3000000823',east={'point:west':'point:east'};
  const path={...activeWindow(base).display.paths[0],target:arc,inputMap:east,highlightMap:east};
  const binding={id:'survey-light-time',memberInput:arc,inputMap:east,effect:'label',
    also:[{id:'elevation',inputMap:{[arc]:'@member',...east},effect:'size'},
      {id:'camera-angle',memberInput:arc,effect:'label'},
      {id:'survey-light-time',memberInput:arc,when:'camera-visible',effect:'label'}]};
  const source=run(base,edit({views:[{id:'main',bindings:{[arc]:binding},display:{paths:[path]}}]}));
  for(const attached of [false,true]){
    const copy=run(source,{action:'duplicate',id:arc,newId:other,attached});
    const v=activeWindow(copy),b=v.bindings[other],track=v.display.paths.find(x=>x.target===other);
    assert.equal(b.memberInput,arc);
    assert.deepEqual(b.inputMap,east);
    assert.deepEqual(b.also[0].inputMap,{[arc]:'@member',...east});
    assert.equal(b.also[1].memberInput,attached?other:arc);
    assert.equal(b.also[1].id==='camera-angle',!attached);
    assert.equal(b.also[2].memberInput,arc);
    assert.deepEqual(b.also[2].inputMap,attached?{[other]:'@member'}:undefined);
    assert.equal(track.memberInput,arc);
    assert.equal(track.highlightInput,arc);
    assert.deepEqual(track.inputMap,east);
    assert.deepEqual(track.highlightMap,east);
    assert.notEqual(track.inputMap,v.display.paths[0].inputMap);
    validateViewGraphics(v,buildGraph(copy));
  }
});
test('Simultaneous panel input maps isolate chart samples, cached text and changing or missing selections',()=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const doc=JSON.parse(read('Survey-east.commands')),base=importScenario(read('Survey-passes'));
  const p=applyActions(base,doc,lib).project;
  const g=buildGraph(p),e=createEvaluator({project:p,objects:g.objects,library:lib}),sample=memberSampler(g,e);
  const field=(id,key,t,role,member)=>key==='unit'?g.unit(id):sample(id,t,role,member);
  const view=activeWindow(p),[west,east]=view.display.blocks,arc='sat:3000000403';
  const follow={...east,inputMap:{...east.inputMap,[arc]:'@member'}};
  const pinned={...follow,panel:{...follow.panel,object:'sat:3000000492'}};
  assert.ok(readoutReferences(follow).includes('point:east'));
  assert.ok(!readoutReferences(follow).includes('@member'));
  const display=createDisplayPreset('Two stations',view,['annotations'],g);
  const remap={'point:west':'point:east','point:east':'point:west'};
  const swapped=applyDisplayPreset(display,view,{remap},{graph:g,projection:'map'});
  assert.deepEqual(swapped.display.blocks[1].inputMap,{'point:east':'point:west'});
  const schedule=trendSchedule(()=>0);
  let tested=0,worst=0;
  for(const [i,delta] of [[0,0],[1,60],[2,180],[1,120],[0,0]]){
    const ctx={time:p.start+1000*delta,record:p.records[i],project:p},cache=new Map();
    const jobs=[west,east,follow,pinned].map((block,j)=>{
      const get=readoutLookup(block,ctx,field,cache);
      const reader=trendReader(block.panel,ctx,get);
      const record=p.records[j===2?i:j===3?2:0],orbit=satelliteRecord(record,lib);
      const point=p.targets.find(x=>x.id===(j?'east':'west'));
      const station={latitude:point.latitude*Math.PI/180,longitude:point.longitude*Math.PI/180,height:point.heightKm};
      const observe=t=>lib.ecfToLookAngles(station,lib.eciToEcf(stateAt(orbit,t,lib).position,lib.gstime(t/864e5+2440587.5)));
      const value=formatDisplay(block,ctx,get);
      assert.ok(value.endsWith((observe(ctx.time).elevation*180/Math.PI).toFixed(1)+'°'),value);
      return {p:block.panel,pixels:64,reader,paint(samples,cursor){
        const check=(t,v)=>{tested++;worst=Math.max(worst,Math.abs(v-observe(t).rangeSat/299.792458));};
        check(ctx.time,cursor);
        samples.each(check);
      }};
    });
    assert.equal(schedule(ctx,jobs),false);
  }
  const ctx={time:p.start,project:p};
  assert.match(formatDisplay(follow,ctx,readoutLookup(follow,ctx,field,new Map())),/—/);
  assert.ok(tested>1000&&worst<1e-7,JSON.stringify({tested,worst}));
  console.log(JSON.stringify({panelSamples:tested,maxErrorMs:worst}));
});
test('Survey East changes marker, gate, scalar and worker event endpoints together without changing authored inputs',()=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const base=importScenario(read('Survey-passes')),doc=JSON.parse(read('Survey-east.commands'));
  assert.deepEqual(validateCommands(doc),[]);
  const p=importScenario(exportScenario(applyActions(base,doc,lib).project,{includePrivate:true}));
  assert.deepEqual(p.lab.nodes,base.lab.nodes);
  const g=buildGraph(p),e=createEvaluator({project:p,objects:g.objects,library:lib}),sample=memberSampler(g,e);
  const field=(id,key,t,role,member)=>key==='unit'?g.unit(id):sample(id,t,role,member);
  const [globe,map]=p.workspace.views,west='point:west',east='point:east',arc='sat:3000000403';
  const path=map.display.paths[0],members=p.lab.groups[0].members;
  const role=graphicsRoles(path,true);
  assert.deepEqual(role,{[west]:east,[arc]:'@member'});
  assert.deepEqual(graphicsRoles(path),role);
  const events=pathEventSession(p,lib);
  const results=events({stepSeconds:10,queries:members.map(member=>({id:'high-pass',member,role}))});
  const ranges=[],windows=[];
  for(const [i,member] of members.entries()){
    const changed=structuredClone(base);
    for(const v of changed.workspace.views){delete v.bindings;v.display.paths=[];}
    for(const n of changed.lab.nodes)for(const [k,id] of Object.entries(n.refs)){
      if(id===arc)n.refs[k]=member;
      if(id===west)n.refs[k]=east;
    }
    const report=eventEngine(lib).run(changed,{id:'high-pass',mode:'intervals',stepSeconds:10});
    assert.equal(results[i].error,undefined);
    assert.deepEqual([...results[i].bounds],report.yes.flatMap(x=>[x.start,x.end]));
    windows.push([...results[i].bounds].map(t=>t-p.start));
    const orbit=satelliteRecord(p.records.find(r=>'sat:'+r[0]===member),lib);
    const station=p.targets.find(x=>x.id==='east');
    const fixed={latitude:station.latitude*Math.PI/180,longitude:station.longitude*Math.PI/180,height:station.heightKm};
    const observe=t=>lib.ecfToLookAngles(fixed,lib.eciToEcf(stateAt(orbit,t,lib).position,lib.gstime(t/864e5+2440587.5)));
    for(const [index,t] of results[i].bounds.entries())if(t!==p.start&&t!==p.end){
      assert.equal(observe(t-1).elevation>=Math.PI/4,index%2===1);
      assert.equal(observe(t).elevation>=Math.PI/4,index%2===0);
    }
    for(const seconds of [0,60,180,120,0]){
      const t=p.start+seconds*1000,expected=observe(t).rangeSat/299792.458;
      const audit=explainMarker(p,map,member,t,field,()=>null);
      assert.deepEqual(audit.steps[1].inputs,{[west]:east,[arc]:member});
      assert.ok(Math.abs(audit.steps[1].value/1000-expected)<1e-10);
      assert.ok(Math.abs(sample(path.quantity,t,graphicsRoles(path),member)-expected)<1e-10);
      const other=explainMarker(p,globe,member,t,field,()=>null);
      assert.notEqual(other.style.suffix,audit.style.suffix);
      if(!seconds&&ranges.length===i)ranges.push(audit.steps[1].value);
    }
  }
  assert.ok(windows.some(a=>a.length));
  console.log(JSON.stringify({eastDelayMs:ranges,windows}));
  const theme=graphicsThemes.create(p,'Eastern',{sections:['effects'],views:['surface']});
  assert.ok(graphicsThemes.inputs(theme).some(x=>x.id===east&&x.role==='location'));
  const preset=createDisplayPreset('Eastern',map,['paths'],g);
  const swap={[west]:east,[east]:west};
  const restored=applyDisplayPreset(preset,map,{remap:swap},{graph:g,projection:'map'}).display.paths[0];
  assert.deepEqual(restored.highlightMap,{[east]:west});
  assert.deepEqual(restored.inputMap,{[east]:west});
  assert.deepEqual(path.inputMap,{[west]:east});
  const change=inputMap=>run(base,edit({views:[{id:'surface',bindings:{survey:{id:'survey-light-time',memberInput:arc,inputMap,effect:'label'}}}]}));
  for(const bad of [{[east]:west},{[west]:arc},{[arc]:arc},{[west]:'point:gone'},{[west]:'@member'},[]])
    assert.throws(()=>change(bad));
});
test('Rebound path intervals match separate reports and retain fixed named highlights by default',()=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const doc=JSON.parse(read('Survey-passes.commands'));
  assert.deepEqual(validateCommands(doc),[]);
  const p=applyActions(importScenario(read('Survey-light-time')),doc,lib).project;
  const saved=importScenario(read('Survey-passes'));
  assert.deepEqual(saved.lab.nodes,p.lab.nodes);
  assert.deepEqual(saved.workspace.views,p.workspace.views);
  const role='sat:3000000403',id='high-pass',members=p.lab.groups[0].members;
  const events=pathEventSession(p,lib);
  const stepSeconds=10,queries=members.map(member=>({role,id,member}));
  const results=events({queries,stepSeconds});
  const windows=[];
  for(let i=0;i<members.length;i++){
    const modified=structuredClone(p);
    modified.lab.nodes.find(n=>n.id==='elevation').refs.to=members[i];
    for(const view of modified.workspace.views){
      delete view.bindings;
      view.display.paths=[];
    }
    const report=eventEngine(lib).run(modified,{id,mode:'intervals',stepSeconds});
    const actual=results[i].bounds;
    assert.equal(results[i].error,undefined);
    assert.deepEqual(Array.from(actual),report.yes.flatMap(x=>[x.start,x.end]));
    windows.push(Array.from(actual,t=>t-p.start));
    const orbit=satelliteRecord(p.records.find(r=>'sat:'+r[0]===members[i]),lib);
    const west=p.targets.find(s=>s.id==='west');
    const site={latitude:west.latitude*Math.PI/180,longitude:west.longitude*Math.PI/180,height:west.heightKm??0};
    const above=t=>{
      const location=lib.eciToEcf(stateAt(orbit,t,lib).position,lib.gstime(t/86400000+2440587.5));
      return lib.ecfToLookAngles(site,location).elevation>=Math.PI/4;
    };
    for(let j=0;j<actual.length;j++){
      const t=actual[j];
      if(t===p.start||t===p.end)continue;
      assert.equal(above(t-1),j%2===1);assert.equal(above(t),j%2===0);
    }
  }
  assert.equal(new Set(windows.map(arr=>JSON.stringify(arr))).size,3);
  console.log(JSON.stringify({eventOffsetsMs:windows}));
  const again=events({stepSeconds,queries:[queries[2],{id,member:members[1]},queries[0],
    {id,role:'point:west',member:members[0]}, {...queries[2],id:'elevation'}]});
  assert.deepEqual(again[0],results[2]);assert.deepEqual(again[1],results[0]);
  assert.deepEqual(again[2],results[0]);assert.match(again[3].error,/input/);assert.match(again[4].error,/interval/);
  const path=p.workspace.views[0].display.paths[0];
  const patch=x=>()=>run(p,edit({views:[{id:'main',display:{paths:[{...path,...x}]}}]}));
  assert.throws(patch({highlightInput:members[2]}),/input/);
  assert.throws(patch({highlightInput:'point:west'}),/input/);
  assert.throws(patch({highlight:''}),/input/);
});

import {skyProjection,samplePathPage} from '../public/orbit-objects.mjs';
import {referenceRotation} from './sky-pass-fixture.mjs';
test('Sky comparisons persist named geometry, portable presets and effect inputs',()=>{
  const p=original(),graph=buildGraph(p);
  const geometry=[{kind:'distance',origin:sat,source:site,effects:[{id:'distance',effect:'label',unit:'m'}]}];
  const preset=createDisplayPreset('Station link',{display:{geometry}},['geometry']);
  const display=applyDisplayPreset(preset,{},{},{graph,projection:'sky'}).display;
  const view={name:'Ground station',camera:{view:'sky',observer:site,minElevation:15},display};
  const cmd=edit({cameras:{scenes:[{rate:6,view}]}});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const saved=importScenario(exportScenario(run(p,cmd),{includePrivate:true}));
  assert.deepEqual(saved.workspace.desk.cameras.scenes[0].view.display.geometry,display.geometry);
  assert.throws(()=>applyDisplayPreset(preset,{},{},{live:true,projection:'sky'}),/Studio/);
});
test('Survey sky replays on West, saves, and traces pass crossings at each observer',t=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const doc=JSON.parse(read('Survey-sky.commands'));
  assert.deepEqual(validateCommands(doc),[]);
  const base=importScenario(read('Survey-passes'));
  const p=applyActions(base,doc,lib).project;
  const saved=importScenario(read('Survey-sky'));
  const scenes=p.workspace.desk.cameras.scenes;
  assert.deepEqual(saved.workspace.desk.cameras.scenes,scenes);
  assert.deepEqual(importScenario(exportScenario(p,{includePrivate:true})).workspace.desk.cameras.scenes,scenes);
  const view=scenes[0].view;
  const deps=registry(p).items.get('@comparison:0').inputs;
  for(const id of ['point:west','survey','survey-light-time','high-pass'])assert.ok(deps.includes(id));
  assert.equal(view.camera.minElevation,30);
  assert.equal(view.camera.observer,'point:west');
  assert.equal(view.display.paths[0].highlight,'high-pass');
  assert.equal(view.bindings.survey.memberInput,'sat:3000000403');
  for(const bad of [{minElevation:-1},{minElevation:91},{observer:'point:unknown'},{observer:'sat:3000000403'}]){
    const wrong=structuredClone(doc);
    Object.assign(wrong.commands[1].spec.cameras.scenes[0].view.camera,bad);
    assert.throws(()=>applyActions(base,wrong,lib));
  }
  let crossings=0,worst=0,angle=0,rounded=0;
  for(const point of p.targets){
    const sky=skyProjection(point,p.start,{x:160,y:160,r:130},45);
    const site={latitude:point.latitude*Math.PI/180,longitude:point.longitude*Math.PI/180,height:point.heightKm??0};
    for(const row of p.records){
      const orbit=satelliteRecord(row,lib);
      function reference(t,gmst=referenceRotation(t)){
        return lib.ecfToLookAngles(site,lib.eciToEcf(stateAt(orbit,t,lib).position,gmst)).elevation*180/Math.PI;
      }
      const spec=view.display.paths[0];
      const data=samplePathPage(orbit,lib,p.start,p.end,10000,'sky',.002,spec,null,null,null,sky);
      const samples=data.points;
      for(let i=0;i<samples.length;i++){
        const {t,sky:q}=samples[i];
        angle=Math.max(angle,Math.abs(reference(t)-q.elevation));
        rounded=Math.max(rounded,Math.abs(reference(t,lib.gstime(t/86400000+2440587.5))-q.elevation));
        if(i===0||samples[i-1].sky.visible===q.visible)continue;
        crossings++;
        let lo=samples[i-1].t-10,hi=t+10;
        const starts=reference(lo)>=45;
        assert.notEqual(starts,reference(hi)>=45);
        while(hi-lo>.001){
          const mid=(hi+lo)/2;
          if((reference(mid)>=45)===starts)lo=mid;else hi=mid;
        }
        worst=Math.max(worst,Math.abs((hi+lo)/2-t));
      }
    }
  }
  t.diagnostic(JSON.stringify({skyCrossings:crossings,worstMs:worst,peakDeg:angle,roundedJdDeg:rounded}));
  assert.ok(crossings>=4&&worst<=1&&angle<1e-6);
});

import {trendSampler,trendReader} from '../public/workspace-view.mjs';
test('Survey timeline charts round-trip through commands and match direct range over light speed',()=>{
  const read=name=>readFileSync(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url),'utf8');
  const doc=JSON.parse(read('Survey-timeline.commands'));
  assert.deepEqual(validateCommands(doc),[]);
  const base=importScenario(read('Survey-sky')),project=applyActions(base,doc,lib).project;
  const saved=importScenario(read('Survey-timeline'));
  assert.deepEqual(project.workspace.views,saved.workspace.views);
  assert.deepEqual(project.workspace.desk.cameras.scenes,saved.workspace.desk.cameras.scenes);
  assert.equal(project.time,saved.time);
  const p=importScenario(exportScenario(project,{includePrivate:true}));
  const graph=buildGraph(p),engine=createEvaluator({project:p,library:lib,objects:graph.objects});
  const field=(id,key,t)=>key==='unit'?graph.unit(id):engine.at(id,t);
  const options=p.workspace.views[0].display.blocks.at(-1).panel;
  assert.equal(options.sampling,'scenario');assert.equal(options.unit,'ms');
  const sampler=trendSampler();
  for(const offset of [0,90,180,60]){
    const ctx={project:p,time:p.start+1000*offset};
    const reader=trendReader(options,ctx,field);
    const sample=sampler(options,ctx,226,reader.read);
    assert.equal(sample.count,91);
    sample.each((t,value)=>{
      const a=engine.graphicsState('sat:3000000403',t).position,b=engine.graphicsState('point:west',t).position;
      assert.ok(Math.abs(value-Math.hypot(...a.map((v,i)=>v-b[i]))/299.792458)<1e-8);
    });
  }
  for(const patch of [{unit:'deg'},{source:'value:high-pass'},{source:'value:no-longer-here'}]){
    const wrong=structuredClone(doc);
    Object.assign(wrong.commands[1].spec.views[0].display.blocks.at(-1).panel,patch);
    assert.throws(()=>applyActions(base,wrong,lib));
  }
});

test('Along-track effects support commands, preset input replacement, dependency rejection and object duplication',()=>{
  const base=importScenario(readFileSync(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url),'utf8'));
  const arc='sat:3000000403',other='sat:3000000823',west='point:west',east='point:east';
  const inputMap={[arc]:'@member',[west]:east},whenMap={[arc]:'@member'};
  const effects=[{id:'survey-light-time',inputMap,unit:'ms',low:1,high:7,effect:'width',min:1,max:7,when:'high-pass',whenMap},
    {id:'high-pass',effect:'visible',inputMap:whenMap,invert:true},{id:'@latitude',effect:'color',low:-40,high:40}];
  const change=effects=>edit({views:[{id:'main',display:{paths:[{target:arc,effects}]}}]});
  assert.deepEqual(validateCommands(document([change(effects)])),[]);
  const p=importScenario(exportScenario(run(base,change(effects)),{includePrivate:true}));
  const view=activeWindow(p),g=buildGraph(p);
  const src=view.display.paths[0].effects;
  assert.deepEqual(src[0].inputMap,inputMap);assert.deepEqual(src[0].whenMap,whenMap);
  const preset=createDisplayPreset('Segment response',view,['paths'],g);
  const refs=presetInputs(preset);
  for(const id of [arc,west,east,'survey-light-time','high-pass'])assert.ok(refs.some(r=>r.id===id),id);
  assert.equal(refs.some(r=>r.id==='@latitude'),false);
  const result=run(p,edit({views:[{id:'surface',displayPreset:{preset,remap:{'high-pass':'west-pass',[east]:west}}}]}));
  const next=result.workspace.views[1].display.paths[0].effects;
  assert.equal(next[1].id,'west-pass');assert.equal(next[0].when,'west-pass');
  assert.equal(next[0].inputMap[west],west);
  assert.equal(src[0].inputMap[west],east);
  const copy=run(p,{action:'duplicate',id:arc,newId:other,attached:true});
  const copied=activeWindow(copy).display.paths.find(q=>q.target===other);
  assert.deepEqual(copied.effects[0].whenMap,whenMap);
  assert.notEqual(copied.effects[0],activeWindow(copy).display.paths[0].effects[0]);
  for(const bad of [{id:'missing'},{id:'high-pass'},{unit:'km'},{when:'survey-light-time'},{whenMap:{[west]:'@member'}},
      {inputMap:{[east]:west}},{id:'@elevation',inputMap:undefined}]){
    assert.throws(()=>run(base,change([{...effects[0],...bad}])));
  }
});

test('Legend placement, typography and dash travel survive independent workspace, preset and project round trips',()=>{
  const style={legendAnchor:'bottom-right',legendWidth:270,legendBackground:77,legendInk:'#ffdc9e'};
  const display={...style,paths:[{dash:'custom',dashPattern:[12,6,3,6],dashRate:-6.75,dashEpoch:'2026-12-15T00:00Z'}]};
  const change=edit({views:[{id:'main',display}]});
  assert.deepEqual(validateCommands(document([change])),[]);
  const p=importScenario(exportScenario(run(original(),change),{includePrivate:true}));
  const view=activeWindow(p);
  const preset=createDisplayPreset('Lower key',view,['annotations','paths']);
  assert.deepEqual(parseDisplayPreset(JSON.stringify(preset)),preset);
  const restored=applyDisplayPreset(preset,{}).display;
  for(const [k,v] of Object.entries(style))assert.equal(restored[k],v);
  assert.equal(restored.paths[0].dashRate,-6.75);
  assert.equal(restored.paths[0].dashEpoch,'2026-12-15T00:00:00.000Z');
  assert.equal(displaySettings({}).legendAnchor,'top-left');
  assert.equal(displaySettings({}).legendWidth,420);
  for(const bad of [{legendAnchor:'constructor'},{legendAnchor:'top'},{legendWidth:0},{legendInk:'black'},{legendBackground:101}]){
    assert.throws(()=>displaySettings(bad));
  }
});

test('Independent station substitutions isolate marker, geometry and readout conditions at interval boundaries',t=>{
  const p0=importScenario(readFileSync(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url),'utf8'));
  const arc='sat:3000000403',west='point:west',east='point:east';
  const whenMap={[arc]:'@member',[west]:east};
  const driver={id:'survey-light-time',effect:'color',unit:'ms',low:1,high:6,when:'high-pass',whenMap};
  const shape={kind:'distance',origin:arc,source:west,effects:[{...driver,inputMap:{[arc]:'@member'}}]};
  const b={subject:arc,text:'East delay {value:survey-light-time|5}',when:'high-pass',
    inputMap:{[west]:east},whenMap:{},conditionMap:whenMap,panel:{condition:'high-pass'}};
  const change=(effect=driver,block=b,geometry=shape)=>edit({views:[{id:'main',bindings:{survey:{memberInput:arc,...effect}},
    display:{geometry:[geometry],blocks:[block]}}]});
  assert.deepEqual(validateCommands(document([change()])),[]);
  const p=importScenario(exportScenario(run(p0,change()),{includePrivate:true}));
  assert.deepEqual(p.lab.nodes,p0.lab.nodes);
  const g=buildGraph(p),v=activeWindow(p),sample=memberSampler(g,createEvaluator({project:p,objects:g.objects,library:lib}));
  const field=(id,key,time,role,member)=>key==='unit'?g.unit(id):sample(id,time,role,member);
  const theme=graphicsThemes.create(p,'Separate stations',{sections:['effects'],views:['main']});
  assert.deepEqual(theme.views[0].bindings.survey.whenMap,whenMap);
  assert.ok(graphicsThemes.inputs(theme).some(r=>r.id===east));
  const preset=createDisplayPreset('Independent windows',v,['geometry','annotations'],g);
  const again=applyDisplayPreset(parseDisplayPreset(JSON.stringify(preset)),v,{},{graph:g,projection:'globe'});
  assert.deepEqual(again.display.geometry[0].effects[0].whenMap,whenMap);
  const block=again.display.blocks[0];
  assert.deepEqual(block.whenMap,{});assert.deepEqual(block.conditionMap,whenMap);
  assert.ok(readoutReferences({...block,inputMap:undefined}).includes(east));
  const sites=['west','east'].map(name=>{
    const f=p.targets.find(x=>x.id===name);
    return {latitude:f.latitude*Math.PI/180,longitude:f.longitude*Math.PI/180,height:f.heightKm};
  });
  let checks=0,worst=0,different=0;
  for(const member of p.lab.groups[0].members){
    const record=p.records.find(r=>'sat:'+r[0]===member),orbit=satelliteRecord(record,lib);
    for(const dt of [0,34210,34211,60000,84697,84698,104342,104343,122000,179999,60000,0]){
      const time=p.start+dt;
      const position=lib.eciToEcf(stateAt(orbit,time,lib).position,lib.gstime(time/864e5+2440587.5));
      const [w,e]=sites.map(s=>lib.ecfToLookAngles(s,position)),enabled=e.elevation>=Math.PI/4;
      const audit=explainMarker(p,v,member,time,field,()=>null);
      const row=audit.steps.find(r=>r.target==='survey'&&r.effect==='color');
      assert.deepEqual(row.inputs,{[arc]:member});assert.deepEqual(row.whenInputs,{[arc]:member,[west]:east});
      assert.equal(row.gate,enabled);assert.equal(row.status,enabled?'applied':'outside gate');
      if(enabled)worst=Math.max(worst,Math.abs(row.value-w.rangeSat/299.792458));
      if(enabled!==(w.elevation>=Math.PI/4))different++;
      if(member===arc){
        const style=explainGeometry(p,v,0,time,field).steps[0];
        assert.equal(style.gate,enabled);assert.equal(style.value,row.value);
        const ctx={record,time},cache=new Map();
        const get=map=>readoutLookup(block,ctx,field,cache,map);
        const value=get()('survey-light-time','value',time);
        worst=Math.max(worst,Math.abs(value*1000-e.rangeSat/299.792458));
        assert.equal(get(block.whenMap)('high-pass','value',time),w.elevation>=Math.PI/4);
        assert.equal(get(block.conditionMap)('high-pass','value',time),enabled);
        assert.equal(get(block.whenMap)('high-pass','value',time),w.elevation>=Math.PI/4);
      }
      checks++;
    }
  }
  assert.ok(different>0&&worst<1e-7);
  t.diagnostic(JSON.stringify({checks,different,maxErrorMs:worst}));
  const missing=explainMarker(p,v,arc,p.start,(id,key,...rest)=>id==='high-pass'?null:field(id,key,...rest),()=>null);
  assert.equal(missing.steps.find(r=>r.target==='survey').status,'unavailable');
  for(const bad of [{when:''},{whenMap:{[west]:'@member'}},{whenMap:{[west]:arc}},{whenMap:{'point:none':west}}])
    assert.throws(()=>run(p0,change({...driver,...bad})));
  for(const bad of [{when:''},{panel:{}},{conditionMap:{[west]:'point:missing'}}])
    assert.throws(()=>run(p0,change(driver,{...b,...bad})));
  assert.throws(()=>displaySettings({blocks:[{text:'Test',when:'@live:visible',whenMap:{}}]},true));
});

test('Readout inspector separates disabled, unavailable, skipped, offscreen and crowded states without resampling',async()=>{
  const {readoutDiagnostic,readoutTest}=await import('../public/workspace-view.mjs');
  let reads=0;
  const b={text:'{name}',visible:true,when:'pass',ink:'#ffffff',inputMap:{[sat]:'@member'},
    whenMap:{},panel:{kind:'text',object:'sat:743',accent:'#ffff00',condition:'qualified'}};
  const row={decisionRecord:42,priority:7},hidden={visible:false};
  const inspect=(sample=hidden)=>readoutDiagnostic(b,0,true,row,sample);
  const missing=()=>{reads++;throw Error('missing');};
  row.visibility=readoutTest(missing,'pass',320);
  assert.equal(inspect().state,'unavailable');assert.equal(inspect().accent.state,'skipped');
  assert.equal(readoutTest(()=>undefined,'pass',0),null);
  assert.equal(readoutTest(()=>0,'pass',0),null);
  row.visibility=readoutTest(()=>false,'pass',0);
  assert.equal(inspect().state,'outside');assert.equal(inspect().priority,null);
  assert.equal(readoutDiagnostic(b,0,false).state,'layerOff');
  assert.equal(readoutDiagnostic({...b,visible:false},0,true).state,'disabled');
  assert.equal(readoutDiagnostic({...b,text:''},0,true).state,'empty');
  row.visibility=true;row.accent=null;
  assert.equal(inspect().state,'offscreen');
  assert.equal(inspect().accent.state,'unavailable');
  assert.equal(inspect({crowded:true}).state,'crowded');
  row.accent=true;
  const card=inspect({visible:true,text:'Arc',scale:.8,parked:true});
  assert.equal(card.state,'parked');assert.equal(card.scale,.8);assert.equal(card.ink,'#ffff00');
  assert.equal(card.priority,7);assert.equal(card.accent.shared,true);
  assert.deepEqual(card.accent.inputs,{[sat]:'sat:743'});assert.deepEqual(card.visibility.inputs,{});
  b.subject='@selected';assert.deepEqual(inspect().inputs,{[sat]:'sat:42'});
  b.subject='sat:99';assert.deepEqual(inspect().inputs,{[sat]:'sat:99'});
  assert.equal(reads,1);
});

test('Cartography can be applied separately from map layer switches, motion and annotations',()=>{
  const preset=createDisplayPreset('Atlas',{display:{gridLabels:true,gridSpacing:.125,gridLabelSize:9,gridLabelColor:'#5588ee',
    statesWidth:1.25,gridLabelOpacity:81,coastsColor:'#11bbad',bordersOpacity:0,trailSeconds:80},layers:{states:true}},['cartography']);
  assert.equal(preset.display.trailSeconds,undefined);assert.equal(preset.layers,undefined);
  const v={id:'second',camera:{view:'map'},layers:{states:false},display:{trailSeconds:17,gridWidth:3.2}};
  const doc=document([edit({views:[v]}),edit({views:[{id:v.id,displayPreset:{preset}}]})]);
  validateCommands(doc);
  const project=applyActions(original(),doc,lib).project;
  const result=importScenario(exportScenario(project,{includePrivate:true})).workspace.views.find(w=>w.id===v.id);
  assert.equal(result.layers.states,false);assert.equal(result.display.trailSeconds,17);
  for(const [key,value] of Object.entries(preset.display))assert.equal(result.display[key],value,key);
  assert.throws(()=>applyDisplayPreset(preset,{},{},{projection:'globe'}),/2D Earth/);
  for(const change of [{gridSpacing:181},{gridSpacing:-1},{gridLabelSize:0},{gridLabelColor:'bad'},{gridLabels:'yes'},
    {coastsOpacity:101},{statesWidth:-1},{bordersColor:'bad'}]){
    assert.throws(()=>run(original(),edit({views:[{...v,display:change}]})));
  }
});

test('Camera sweeps, frozen shots and count timing persist through command validation and scenario reload',()=>{
  const a={view:'globe',inertial:true,zoom:0,rotation:[0,0,0,1]};
  const keys=[{camera:a,time:start,turns:-1,turnAxis:'north',transition:'linear'},{camera:a,time:start+4000}];
  const shot={name:'Frozen',from:a,duration:0,frameCount:19,turns:2,turnAxis:'roll',step:-1};
  const spec={views:[{id:'main',display:{capture:{format:'webm',shots:[shot]}}}],cameras:{keyframes:keys}};
  assert.deepEqual(validateCommands(document([edit(spec)])),[]);
  const p=run(original(),edit(spec)),saved=importScenario(exportScenario(p,{includePrivate:true}));
  const sequence=saved.workspace.desk.cameras.keyframes;
  assert.equal(sequence[0].turns,-1);assert.equal(sequence[0].turnAxis,'north');
  assert.ok(Math.abs(cameraAt(sequence,start+1000).rotation[1]+Math.SQRT1_2)<1e-12);
  const out=activeWindow(saved).display.capture.shots[0];
  assert.equal(out.turnAxis,'roll');assert.equal(out.turns,2);assert.equal(out.frameCount,19);
  const invalid=k=>edit({cameras:{keyframes:[{...keys[0],...k},keys[1]]}});
  for(const k of [{turns:1.2},{turnAxis:'pole'},{transition:'hold'}])assert.throws(()=>run(p,invalid(k)));
  assert.ok(validateCommands(document([invalid({turns:1.2})])).length>0);
});

test('Ground ranges round-trip through command documents, display presets and project reload. Centers follow scenario time.',()=>{
  const observer=geometrySettings({kind:'range',origin:'@observer'});
  assert.equal(observer.frame,'ECEF');
  assert.deepEqual(geometrySettings(observer),observer);
  const p=original(),graph=buildGraph(p);
  const base={kind:'range',origin:sat,km:540,range:{startDeg:280,sweepDeg:90,levels:[50]}};
  const spec=geometrySettings({...base,effects:[{id:'distance',effect:'length',low:0,high:15000,min:15,max:450}]});
  const cmd=edit({views:[{id:'main',display:{geometry:[spec]}}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const saved=run(p,cmd),reloaded=importScenario(exportScenario(saved,{includePrivate:true})),view=activeWindow(reloaded);
  assert.deepEqual(view.display.geometry,[spec]);
  const preset=createDisplayPreset('Range',view,['geometry']);
  assert.deepEqual(parseDisplayPreset(JSON.stringify(preset)).display.geometry,[spec]);
  const e=createEvaluator({project:p,objects:graph.objects,library:lib});
  const [a]=graphicGeometry(spec,e,start),[b]=graphicGeometry(spec,e,end);
  assert.notDeepEqual(a.center,b.center);
  assert.deepEqual(a.center,graphicGeometry(spec,e,start)[0].center);
  const fixed=geometrySettings({...base,origin:site});
  const [f]=graphicGeometry(fixed,e,start);
  assert.ok(Math.abs(f.center[0]-22.5)<1e-7&&Math.abs(f.center[1]+45)<1e-7);
  for(const range of [null,{start:0},{startDeg:500},{sweepDeg:0},{edges:0},{levels:[100]},{levels:[55,50]},{levels:[10,10]},{unit:'px'},{digits:-1}])
    assert.throws(()=>geometrySettings({...base,range}));
  for(const bad of [{frame:'RIC'},{origin:'earth'},{km:20001},{effects:[{...spec.effects[0],max:20001}]}])
    assert.throws(()=>geometrySettings({...base,...bad}));
});

test('Overlay plots preserve independent subjects, input roles and compatible unit axes through commands and portable presets',()=>{
  const p=run(original(),{action:'insert',id:'point:east',kind:'point',spec:{label:'East',latitude:12,longitude:60,heightKm:0}});
  const g=buildGraph(p),east='point:east';
  const panel={kind:'trend',sampling:'scenario',source:'value:distance',seriesName:'Harbor',unit:'m',series:[
    {source:'value:distance',name:'Other site',ink:'#ffdd88',inputMap:{[site]:east}},
    {source:'altitude',subject:sat,pattern:'dotted'}]};
  const cmd=edit({views:[{id:'main',display:{blocks:[{text:'Compare',panel}]}}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const project=run(p,cmd),view=activeWindow(importScenario(exportScenario(project,{includePrivate:true})));
  const saved=view.display.blocks[0];
  assert.deepEqual(saved.panel.series[0].inputMap,{[site]:east});
  assert.ok([sat,east,site,'distance'].every(key=>readoutReferences(saved).includes(key)));
  const portable=parseDisplayPreset(JSON.stringify(createDisplayPreset('Two sites',view,['annotations'],g)));
  const swap=applyDisplayPreset(portable,view,{remap:{[east]:site,[site]:east}},{graph:g});
  assert.deepEqual(swap.display.blocks[0].panel.series[0].inputMap,{[east]:site});
  const verify=change=>{
    const display=displaySettings({blocks:[{text:'Check',panel:{...panel,series:[change]}}]});
    validateViewGraphics({...view,display},g);
  };
  for(const invalid of [{source:'value:distance',inputMap:{[east]:site}},{source:'value:vis'},{source:'speed'},
    {source:'altitude',subject:'sat:missing'},{source:'altitude',inputMap:{[sat]:'@member'}},{source:'value:bad'},
    {source:'altitude',pattern:'broken'},{source:'altitude',ink:'red'},{source:'elevation'},{source:'altitude',unsupported:true}])
    assert.throws(()=>verify(invalid));
  verify({source:'value:distance',subject:sat,inputMap:{[sat]:'@member'}});
  const live=series=>displaySettings({blocks:[{text:'Live',panel:{kind:'trend',source:'range',sampling:'window',series}}]},true);
  live([{source:'altitude',subject:'norad:25544'}]);
  assert.throws(()=>live([{source:'value:@live:delay'}]),/compatible units/);
  assert.throws(()=>live([{source:'range',subject:sat}]));
});

test('Independent path times and endpoint events survive commands, project reload and path presets',()=>{
  const spec=[{target:sat,units:'minutes',past:5,futureUnits:'orbits',future:1.25,endpoints:true},
    {target:'red',units:'scenario',futureUnits:'utc',endUTC:new Date(start+60789).toISOString(),endpoints:true}];
  const cmd=edit({views:[{id:'main',display:{paths:spec}}]});
  assert.deepEqual(validateCommands(document([cmd])),[]);
  const project=run(original(),cmd),g=buildGraph(project);
  const view=activeWindow(importScenario(exportScenario(project,{includePrivate:true})));
  for(const [i,s] of spec.entries())for(const key in s)assert.equal(view.display.paths[i][key],s[key]);
  const preset=parseDisplayPreset(JSON.stringify(createDisplayPreset('Clock edges',view,['paths'],g)));
  const next=applyDisplayPreset(preset,{...view,display:{paths:[]}},{},{graph:g});
  assert.deepEqual(next.display.paths,view.display.paths);
  const wrong=edit({views:[{id:'main',display:{paths:[{target:sat,futureUnits:'invalid'}]}}]});
  assert.ok(validateCommands(document([wrong])).length>0);
});
