import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {studioExample,makeNode} from '../public/studio-script.mjs';
import {computeOrbitAnalysis} from '../public/orbit-analysis.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {defineAccess,readAccess,fieldsFor,materialize,bindStyle,reportStyle} from '../public/studio-catalog.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';

const close=(x,y,epsilon)=>assert.ok(Math.abs(x-y)<=epsilon,`${x} vs ${y} within ${epsilon}`);
const intersection=(a,b)=>({start:Math.max(a.start,b.start),end:Math.min(a.end,b.end)});
const duration=({start,end})=>Math.max(0,end-start);

// Orbit Analysis shares the propagator but finds contacts and lighting independently of the Workbench graph.
function reference(p,rec,mask){
  const {access,lighting}=computeOrbitAnalysis(rec,p.targets[0],p.start,mask,lib,p.end);
  return access.filter(a=>duration(a)>=60000).flatMap(a=>lighting
    .filter(l=>l.light==='sunlight'&&duration(l)>=60000)
    .map(l=>intersection(a,l)).filter(i=>duration(i)>0));
}

test('Aurora 01 and 02 · restored North Atlantic XY styles use physical range rates and post-intersection duration',async()=>{
  const p=await studioExample();
  assert.deepEqual(p.records.slice(0,2).map(r=>r[1]),['Aurora 01','Aurora 02']);
  assert.equal(p.targets[0].label,'North Atlantic');
  const from='sat:'+p.records[0][0],to='point:atlantic';
  const {lab,id}=defineAccess(p,{name:'Sunlit contact',from,to,mask:10,light:'sunlit',seconds:60});
  p.lab=lab;
  const graph=buildGraph(p),fields=fieldsFor(graph,from,to);
  const [rate,el]=['rangeRate','elevation'].map(k=>materialize(lab,fields.find(f=>f.key==='field:'+k),graph));
  lab.reports.push({id:'passes',name:'By pass',channels:[rate,el],chart:{x:el},
    selection:{intervalId:id,eventStep:10},stepSeconds:5});
  const bound=bindStyle(p,reportStyle(p,'passes','Compare'),{[from]:'sat:'+p.records[1][0],[to]:to});
  p.lab=bound.lab;
  const q=importScenario(exportScenario(p,{includePrivate:true})),engine=newEngine(lib,astronomy);
  const site=q.targets[0],rad=Math.PI/180;
  const station={latitude:site.latitude*rad,longitude:site.longitude*rad,height:site.heightKm};
  for(const [i,key] of ['passes',bound.id].entries()){
    const rec=q.records[i],sat=satelliteRecord(rec,lib);
    const look=t=>lib.ecfToLookAngles(station,lib.eciToEcf(stateAt(sat,t,lib).position,lib.gstime(t/86400000+2440587.5)));
    const report=engine.run(q,{id:key});
    assert.deepEqual(report.series.map(s=>s.unit),['km/s','°']);
    assert.equal(q.lab.reports.find(r=>r.id===key).chart.x,report.series[1].id);
    const expected=reference(q,rec,10).filter(w=>duration(w)>=60000);
    assert.equal(expected.length,i===0?2:3);
    assert.equal(report.passes.length,expected.length);
    for(const [j,pass] of report.passes.entries()){
      close(pass.start,expected[j].start,1);
      close(pass.end,expected[j].end,1);
      for(let k=pass.first;k<pass.after;k++){
        const t=report.times[k];
        assert.equal(t,Math.min(pass.start+5000*(k-pass.first),pass.end));
        close(report.series[1].values[k],look(t).elevation/rad,1e-6);
        // Differentiate range over one second instead of using the line-of-sight velocity formula.
        close(report.series[0].values[k],look(t+500).rangeSat-look(t-500).rangeSat,1e-4);
      }
    }
  }
  // At 40 degrees both parent windows exceed one minute, but their overlap lasts only 39 s.
  const sliver=reference(q,q.records[0],40);
  assert.equal(sliver.length,1);
  assert.ok(duration(sliver[0])>38000&&duration(sliver[0])<40000);
  q.lab=defineAccess(q,{...readAccess(q,id),mask:40}).lab;
  assert.deepEqual(engine.run(q,{id:'passes'}).times,[]);
  q.lab=defineAccess(q,{...readAccess(q,id),seconds:30}).lab;
  const restored=engine.run(q,{id:'passes'}).passes;
  assert.equal(restored.length,1);
  close(duration(restored[0]),duration(sliver[0]),2);
});

test('Aurora battery in eclipse · count split shadow events in each orbital revolution against an energy balance',async()=>{
  const p=await studioExample(),e=newEngine(lib,astronomy),rec=p.records[0],satellite='sat:'+rec[0];
  // At 99.5% the threshold is crossed just before ascending node, splitting a single event across groups.
  const threshold=99.5;
  p.lab.nodes.push(makeNode('north','northern',{refs:{satellite}}),
    makeNode('shadow','eclipse',{refs:{satellite}}),
    makeNode('low','threshold',{refs:{value:'panel-charge'},params:{relation:'lte',threshold}}),
    makeNode('both','and',{refs:{a:'low',b:'shadow'}}));
  p.lab.reports.push({id:'reserve',name:'Storage',stepSeconds:60,channels:['panel-charge','both'],
    selection:{groupId:'north',eventStep:20}});
  const report=e.run(p,{id:'reserve'});
  // Integrate the source power in Wh without reading the battery channel or the threshold events.
  const cfg=p.lab.nodes.find(n=>n.id==='panel-charge').params,step=cfg.stepSeconds*1000;
  const watts=e.run(p,{id:'panel-watts',selection:{start:p.start+step/2,end:p.end-step/2},stepSeconds:cfg.stepSeconds});
  let wh=cfg.capacityWh*cfg.initialPct/100;
  const energy=watts.series[0].values.map(w=>{
    assert.ok(Number.isFinite(w));
    const before=wh,net=w-cfg.loadW;
    const effective=net>=0?net*cfg.chargePct/100:net*100/cfg.dischargePct;
    wh=Math.min(cfg.capacityWh,Math.max(0,wh+effective*step/3600000));
    return before;
  });
  // From the first complete shadow step onward the bus consumes constant power. Solve the crossing analytically.
  const {lighting}=computeOrbitAnalysis(rec,p.targets[0],p.start,10,lib,p.end);
  const windows=lighting.filter(l=>l.light==='eclipse').map(({start,end})=>{
    const i=Math.ceil((start-p.start)/step),t=p.start+i*step;
    const remaining=energy[i]-cfg.capacityWh*threshold/100;
    const crossing=t+remaining*(cfg.dischargePct/100)*3600000/cfg.loadW;
    return {start:Math.max(start,crossing),end};
  });
  // Circular two-body Aurora 01 starts exactly at its ascending node.
  const period=86400000/rec[3];
  assert.equal(report.groups.length,Math.ceil((p.end-p.start)/period));
  assert.ok(windows.some(w=>w.start<p.start+period&&w.end>p.start+period));
  for(const [i,g] of report.groups.entries()){
    const span={start:p.start+i*period,end:Math.min(p.end,p.start+(i+1)*period)};
    close(g.start,span.start,1);
    close(g.end,span.end,1);
    const milliseconds=windows.reduce((total,w)=>total+duration(intersection(span,w)),0);
    close(g.events[0].seconds*1000,milliseconds,4);
    assert.equal(g.events[0].known,g.selected);
  }
  p.lab.nodes.find(n=>n.id==='low').params.threshold=20;
  const empty=e.run(p,{id:'reserve'});
  assert.deepEqual(empty.series[1].intervals,[]);
  assert.ok(empty.groups.every(g=>g.events[0].seconds===0&&g.events[0].known===g.selected));
});
