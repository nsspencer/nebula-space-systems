import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {applyActions,createScenario} from '../analysis.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {validateCommands} from '../public/command-catalog.mjs';
import {activeWindow,markerSettings,playbackSettings,seekRange,timelinePins} from '../public/workspace-view.mjs';
import {initial,controls,edit,start,end,at,site,sat,document} from './workspace-control-case.mjs';

const run=(p,...cmd)=>applyActions(p,document(cmd),lib);
const original=()=>run(createScenario({start,end,epoch:start,workspace:{},lab:{}}),...initial).project;
test('Ordered visibility, timeline and overlay controls persist and round-trip without mutating the submitted project',()=>{
  const p=original(),prior=structuredClone(p);
  const command=edit(controls,{task:{mode:'save',name:'Review'}});
  assert.deepEqual(validateCommands(document([...initial,command])),[]);
  const {project,selected}=run(p,command);
  assert.deepEqual(p,prior);
  assert.equal(selected,site);
  assert.deepEqual(activeWindow(project).camera.map,{x:.375,y:.375,zoom:4});
  assert.equal(markerSettings(project,site).visible,true);
  assert.equal(markerSettings(project,site,project.workspace.views[0]).visible,false);
  const saved=importScenario(exportScenario(project,{includePrivate:true}));
  assert.deepEqual(saved.workspace.desk,project.workspace.desk);
  assert.equal(saved.time,at);
  assert.equal(saved.workspace.desk.active,'rangePair');
  const cleared=run(saved,edit([{action:'closeOverlay',key:'rangePair'},{action:'unpin',ids:['vis']}])).project;
  assert.deepEqual(cleared.workspace.desk.open,[]);
  assert.deepEqual(cleared.workspace.desk.lanes,[]);
  const restored=run(cleared,{action:'configureWorkspace',spec:{task:{mode:'restore',name:'Review'}}});
  assert.equal(restored.selected,site);
  assert.deepEqual(restored.project.workspace.desk.open,saved.workspace.desk.open);
  assert.deepEqual(restored.project.workspace.desk.lanes,['vis']);
});
test('Hidden or missing controls, report unit mismatches and invalid timeline pins roll back the whole transaction',()=>{
  const p=original(),prior=structuredClone(p);
  const attempts=[
    [[{action:'hide',ids:[site]},{action:'focus',id:site}],/Show point/],
    [[{action:'focus',id:'sat:999'}],/Invalid ID/],
    [[{action:'focus',window:'missing',id:sat}],/valid window/],
    [[{action:'pin',ids:['distance']}],/interval or condition/],
    [[{action:'seek',time:start-1}],/UTC millisecond/],
    [[{action:'playback',rate:0}],/playback rate/],
    [[{action:'overlay',key:'bad',reports:['quick','anglePlot']}],/matching Y units/],
    [[{action:'overlay',key:'bad',reports:['quick','quick']}],/different reports/]
  ];
  for(const [actions,match] of attempts){
    assert.throws(()=>run(p,edit(controls),edit(actions)),match);
    assert.deepEqual(p,prior);
  }
  assert.ok(validateCommands(document([edit([{action:'focus',id:sat,arbitraryWindow:true}])])).length);
  assert.throws(()=>run(p,edit([{action:'focus',id:site}],{views:[{id:'main',layers:{locations:false}}]})),/locations layer/);
});
test('Satellite focus respects epoch, frame, projection, and active tracking',()=>{
  const p=original();
  const focus=[{action:'seek',time:start},{action:'focus',id:sat}];
  const earth=run(p,edit(focus,{cameras:{tracking:{to:site,up:'north'}}})).project;
  assert.equal(earth.selectedId,sat.slice(4));
  assert.equal(earth.workspace.desk.cameras.tracking,null);
  assert.equal(earth.camera.zoom,0);
  assert.ok(Math.abs(earth.camera.yaw+lib.gstime(start/86400000+2440587.5))<1e-12);
  const eci=run(p,edit(focus,{views:[{id:'main',camera:{inertial:true}}]})).project;
  assert.ok(Math.abs(eci.camera.yaw)<1e-12);
  const map=run(p,edit(focus,{activeView:'paper'})).project;
  assert.equal(map.camera.map.zoom,2);
  assert.ok(Math.abs(map.camera.map.x-(.5+earth.camera.yaw/(2*Math.PI)))<1e-12);
  const later=run(p,edit([{action:'seek',time:at},{action:'focus',id:sat}])).project;
  assert.ok(Math.abs(later.camera.yaw-earth.camera.yaw)>.01);
});
test('Timeline controls match step, seek, bounds and direction semantics',()=>{
  const p=original();
  assert.deepEqual(playbackSettings(),{rate:120,stepSeconds:5});
  for(const rate of [.125,12.75,7200])assert.equal(playbackSettings({rate}).rate,rate);
  for(const rate of [-1,Infinity,NaN])assert.throws(()=>playbackSettings({rate}),/playback rate/);
  assert.deepEqual(seekRange(p,start,start+30000,at),{start:at-15000,end:at+15000});
  assert.equal(timelinePins([],Array.from({length:80},(_,k)=>'item'+k),()=>true).length,80);
  const back=run(p,edit([{action:'seek',time:start},{action:'playback',transport:'reverse',rate:24}])).project;
  assert.equal(back.time,end);
  const next=run(back,edit([{action:'playback',transport:'forward'}])).project;
  assert.equal(next.time,start);
  const paused=run(next,edit([{action:'seek',time:at}])).project;
  assert.equal(paused.workspace.desk.playback.transport,'pause');
});

test('Window graphics, Workbench text and trail timing survive partial edits, export and task restore',()=>{
  const p=original();
  const view=display=>({action:'configureWorkspace',spec:{views:[{id:'paper',display}]}});
  const config=view({pastMinutes:15,futureMinutes:0,trailSeconds:90,markerScale:2,
    blocks:[{text:'Access {value:vis} · {utc}',anchor:'top-right',ink:'#C0FFEE'}]});
  config.spec.activeView='paper';
  config.spec.task={mode:'save',name:'Display'};
  assert.deepEqual(validateCommands(document([config])),[]);
  const a=run(p,config).project;
  assert.equal(a.workspace.views[0].display,undefined);
  const copy=importScenario(exportScenario(a,{includePrivate:true}));
  assert.deepEqual(activeWindow(copy).display,activeWindow(a).display);
  const b=run(copy,view({pastMinutes:10})).project;
  assert.equal(activeWindow(b).display.pastMinutes,10);
  assert.equal(activeWindow(b).display.blocks[0].ink,'#C0FFEE');
  assert.equal(activeWindow(b).display.futureMinutes,0);
  const c=run(b,{action:'configureWorkspace',spec:{task:{mode:'restore',name:'Display'}}}).project;
  assert.equal(activeWindow(c).display.pastMinutes,15);
  assert.throws(()=>run(c,view({trailOpacity:101})));
  assert.throws(()=>run(c,view({blocks:[{text:'test',precision:19}]})));
  assert.equal(activeWindow(run(c,view(null)).project).display,undefined);
});
