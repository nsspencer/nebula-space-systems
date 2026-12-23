import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {atlanticExample} from '../public/studio-script.mjs';
import {registry} from '../public/studio-registry.mjs';
import {analysisDraft,publishAnalysis} from '../public/studio-fields.mjs';
import {newEngine,buildGraph} from '../public/lab-engine.mjs';
import {normalizeLayout,verifyWindowRect,windowRect} from '../public/studio-layout.mjs';
import {readLayout,layoutFile,templateFile,instantiate} from '../public/studio-workspace.mjs';
const p=await atlanticExample(),r=registry(p);
const layout={tree:true,inspector:false,tools:[{id:'reports',side:'left'},{id:'explore',side:'float',rect:[0,.2,.4,.6]}],pinned:['reports']};
test('Tool and result placement reports visible bounds and rejects out-of-range rectangles',()=>{
  for(const invalid of [null,[.1,.2,.3],[1,0,1,1],[0,0,-1,1],[0,0,0,1],[0,0,1,Infinity],[0,.4,1,.7]])
    assert.throws(()=>verifyWindowRect(invalid));
  const node={getBoundingClientRect:()=>({left:-40,top:80,width:540,height:980})};
  const rect=windowRect(node,1000,800);
  assert.deepEqual(verifyWindowRect(rect),[0,.1,.5,.9]);
  assert.equal(windowRect({getBoundingClientRect:()=>({width:0,height:0})},1000,800),undefined);
  const docked={...layout,detached:true,resultSide:'right'};
  assert.deepEqual(readLayout(layoutFile('Results',docked)),{name:'Results',layout:docked});
});
test('Portable layouts store only placement and reject invalid imported sizes, sides and IDs',()=>{
  const file=layoutFile(' Team ',{...layout,private:p.targets});
  assert.deepEqual(readLayout(file),{name:'Team',layout});
  assert.throws(()=>readLayout(templateFile(p)));
  for(const invalid of [{id:'reports',side:'bogus'},{id:'<script>',side:'left'},{id:'x',side:'float',rect:[0,0,1,Infinity]}])
    assert.throws(()=>normalizeLayout({tools:[invalid]}));
  assert.throws(()=>normalizeLayout({tools:[layout.tools[0],layout.tools[0]]}));
});
test('Independent editable scenarios retain tool positions, linked inputs and analysis data without modifying the template',()=>{
  const copy=structuredClone(p);copy.workspace.desk={layout};
  const value=templateFile(copy);
  const a=instantiate(value,'Study A'),b=instantiate(value,'Study B');
  assert.notEqual(a.id,b.id);assert.notEqual(a.id,p.id);
  a.targets[0].latitude=0;assert.equal(b.targets[0].latitude,p.targets[0].latitude);
  assert.equal(b.name,'Study B');assert.deepEqual(a.workspace.desk.layout,layout);
  assert.deepEqual(buildGraph(a).items.get('available').live,r.items.get('available').live);
  assert.throws(()=>instantiate(value,' '));
});
function draft(y,x){
  const d=analysisDraft(p,r.graph),v=d.view({kind:x?'scatter':'line',name:'Check',step:300},y,x);
  const report=newEngine(lib).run(v.transient,{id:v.report.id});
  return {d,v,report};
}
test('Explorer differentiates coverage series, figure aggregate and a coverage grid from their stored live equivalents',()=>{
  for(const [id,expected] of [['coverage:station','opportunity'],['figure:station:gap','gap-value'],['by-station','powered-percent']]){
    const linked=r.quantities(id).find(f=>f.node.live?.source===id&&f.key.startsWith('linked:'));
    const component={node:r.items.get(expected)};
    const {report}=draft(linked,component);
    assert.equal(report.series.length,2);
    assert.ok(report.series[0].values.some(Number.isFinite));
    assert.deepEqual(report.series[0].values,report.series[1].values);
  }
});
test('Provider reuse respects the authored report statistic and elapsed time is a scenario quantity',()=>{
  const fields=r.quantities('survey');
  const get=stat=>fields.find(f=>f.node.live?.column==='panel-charge'&&f.node.live.stat===stat);
  const {report,v,d}=draft(get('min'),get('max'));
  assert.notEqual(v.definition.y,v.definition.x);
  assert.ok(report.series[0].values[0]<report.series[1].values[0]);
  const {project,id}=publishAnalysis(d,v,'quantity');
  assert.ok(!project.lab.nodes.find(n=>n.id===id).provider);
  const {report:clock}=draft(r.quantities('@scenario').find(f=>f.key==='elapsed'));
  assert.deepEqual(clock.series[0].values.slice(0,3),[0,300,600]);
});

import {cameraAt,captureWorkspace,restoreWorkspace} from '../public/workspace-view.mjs';
test('saved task restores clock, selection, filters, three secondary cameras and keyframes after import',()=>{
  const copy=structuredClone(p);
  const camera={view:'globe',zoom:0,rotation:[0,0,0,1]};
  const keys=[{time:copy.time,camera},{time:copy.time+10000,camera:{...camera,zoom:2,rotation:[0,1,0,0]}}];
  const table={column:'a',op:'Excluded',page:25},map={cell:{latitude:1,longitude:2},camera:{lon:30,lat:22,k:3}};
  const scenes=Array.from({length:3},(_,i)=>({view:{camera:{...camera,zoom:i},name:'View '+i},rate:8,paused:false}));
  copy.workspace.desk={layout,cameras:{keyframes:keys,animate:true,scenes},open:[{id:'a',key:'a',zoom:{table,map}}]};
  copy.workspace.desk.tasks=[captureWorkspace(copy,'Mission A','point:tx')];
  const sample=instantiate(templateFile(copy),'session');
  sample.time=sample.end;
  sample.workspace.desk.open.length=0;
  const {project,selected}=restoreWorkspace(sample,'Mission A');
  assert.equal(project.time,copy.time);assert.equal(selected,'point:tx');
  const d=project.workspace.desk;
  assert.deepEqual(d.open[0].zoom,{table,map});assert.equal(d.cameras.scenes[2].view.camera.zoom,2);
  const mid=cameraAt(d.cameras.keyframes,copy.time+5000);
  assert.equal(mid.zoom,1);assert.ok(Math.abs(mid.rotation[3]-Math.SQRT1_2)<1e-12);
  assert.ok(d.cameras.animate);
  assert.throws(()=>restoreWorkspace(copy,'missing'));
  keys[1].camera.inertial=true;assert.throws(()=>instantiate(templateFile(copy),'bad'),/projection/);
});
test('camera interpolation takes the short path across longitude wrap and antipodal quaternions',()=>{
  const key=(time,x)=>({time,camera:{view:'map',map:{x,y:0.5,zoom:2}}});
  assert.equal(cameraAt([key(1,.99),key(3,.01)],2).map.x,1);
  const q=(time,w)=>({time,camera:{view:'globe',rotation:[0,0,0,w],zoom:1}});
  assert.equal(cameraAt([q(1,1),q(3,-1)],2).rotation[3],1);
});
