import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {fieldsFor} from '../public/studio-catalog.mjs';
import {nativeParameters,assignNative} from '../public/studio-data.mjs';
import {previewMountedSequence} from '../public/mission-target-editor.mjs';
import {dateAxes} from '../public/forces.mjs';
import {sub,compose,resolve,angle,norm,attitudeAxes} from '../public/component-math.mjs';
import {busSolution,satelliteRecord} from '../public/astro.mjs';
import {normalizeSequence,resolveMission} from '../public/mission-sequence.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {applyActions,validateCommands,commandCatalog} from '../analysis.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createEvaluator} from '../public/components.mjs';
import {normalizeVehicleSystems,runVehicleSystems} from '../public/vehicle-systems-model.mjs';
const fixture=name=>JSON.parse(readFileSync(new URL('../validation/inputs/'+name+'.json',import.meta.url)));
const xyz=({x,y,z})=>[x,y,z],obj=([x,y,z])=>({x,y,z});
const aligned=(a,b,tol=1e-8)=>assert.ok(angle(a,b)!=null&&angle(a,b)<tol,JSON.stringify({a,b,angle:angle(a,b)}));
const close=(x,y,tol=1e-10)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<tol,x+' vs '+y);
const epoch=Date.UTC(2026,0,1),id='3000000771';
const burn={type:'finite',seconds:180,direction:[.3,1,-.2],thrustN:3};
const plan=(details={},delay=30)=>({massKg:100,propellantKg:4,ispSeconds:300,
  segments:[...(delay?[{type:'coast',seconds:delay}]:[]),{...burn,...details}]});
const cases=fixture('thrust-pointing');
const mission=(sequence,r=cases[0].rows[0])=>resolveMission({position:obj(r.p),velocity:obj(r.v)},epoch,
  {propagator:'two-body',sequence},{start:epoch,end:epoch+2000000});
test('compare four inertial trajectories, RIC force and all three clocked body axes to Orekit and Hipparchus',t=>{
  const results={};
  for(const {name,segment,rows} of cases){
    const m=mission(plan({...segment,attitude:'thrust'}),rows[0]);
    const e=results[name]={m:0,mps:0,kg:0,forceDeg:0,bodyDeg:0};
    for(const r of rows.toReversed()){
      const time=epoch+Math.round(r.t*1000),s=m.propagate(time),active=m.burning(time);
      assert.equal(!!active,!!r.force);
      e.m=Math.max(e.m,1000*norm(sub(xyz(s.position),r.p)));
      e.mps=Math.max(e.mps,1000*norm(sub(xyz(s.velocity),r.v)));
      e.kg=Math.max(e.kg,Math.abs(m.at(time).massKg-r.mass));
      if(!active)continue;
      const q=m.pointingAt(time),axes=attitudeAxes(q.primary,q.reference);
      e.forceDeg=Math.max(e.forceDeg,angle(active.direction,r.force));
      aligned(compose(axes,segment.thrustAxis),active.direction);
      for(let i=0;i<3;i++)e.bodyDeg=Math.max(e.bodyDeg,angle(axes[i],r.axes[i]));
    }
    t.diagnostic(JSON.stringify({name,...e}));
  }
  for(const e of Object.values(results)){
    assert.ok(e.m<.01&&e.mps<.0001&&e.kg<1e-8);
    assert.ok(e.forceDeg<1e-6&&e.bodyDeg<1e-6);
  }
});

const vehicle=(sequence,opts={})=>createVehicle({name:'Bus',epoch,id,kind:'ideal',perigeeKm:590,inclination:51.6,sequence,...opts},lib);
test('finite mount validation, clocking singularity and exact half-open active interval',()=>{
  for(const item of [{thrustAxis:[0,0,0]},{thrustAxis:[0,0,2]}, {thrustSecondary:[0,0,0]},
    {thrustReference:'invalid'},{thrustRoll:Infinity},{type:'coast'}])
    assert.throws(()=>normalizeSequence(plan({attitude:'thrust',...item})));
  assert.throws(()=>normalizeSequence(plan({thrustReference:'sun'})),/Align engine/);
  const sequence=plan({direction:[1,0,0],attitude:'thrust',thrustReference:'nadir'});
  const m=mission(sequence);
  const sat=satelliteRecord(vehicle(sequence),lib);
  for(const sec of [210,209.999,30,29.999,50,30,21,211,100]){
    const t=epoch+Math.round(sec*1000),p=m.burning(t),q=busSolution(sat,t,lib);
    if(sec<30||sec>=210){assert.equal(p,null);assert.equal(m.at(t).thrustAxis,undefined);continue;}
    assert.match(q.reason,/parallel/);
    const g=m.pointingAt(t),axes=attitudeAxes(g.primary,g.reference);
    aligned(axes[0],p.ric[0]);aligned(axes[2],p.ric[1]);
    const a=m.at(t);a.thrustAxis[0]=77;assert.equal(m.at(t).thrustAxis[0],1);
  }
});
test('commanded attitude and clocking remain independent of the RIC force integration',()=>{
  const original=mission(plan());
  for(const ref of ['normal','along','nadir','sun','auto']){
    const rotated=mission(plan({attitude:'thrust',thrustAxis:[.1,1,2],thrustRoll:-40,thrustReference:ref,...(ref==='sun'&&{solarReference:'apparent'})}));
    for(const sec of [40,150,60,209,210,300,30]){
      const t=epoch+sec*1000;
      assert.deepEqual(rotated.propagate(t),original.propagate(t));
      assert.equal(rotated.at(t).massKg,original.at(t).massKg);
      const active=rotated.burning(t);
      if(active){
        const g=rotated.pointingAt(t);
        aligned(compose(attitudeAxes(g.primary,g.reference),active.row.thrustAxis),active.direction);
      }
    }
  }
});
function evaluator(record,start){
  const refs={satellite:'sat:'+record[0]};
  const nodes=[makeNode('planned','missionThrustDirection',{refs})];
  for(const history of ['realized','commanded','estimated']){
    nodes.push(makeNode(history,'missionThrustError',{refs,params:{history}}));
    nodes.push(makeNode(history+'Axis','missionEngineDirection',{refs,params:{history}}));
  }
  const project=createScenario({records:[record],start,end:start+600000,lab:{nodes}});
  return createEvaluator({project,objects:buildGraph(project).objects,library:lib});
}
test('saved scripting and Workbench use independent force and pointing histories even on reverse seeks',()=>{
  const cmd=fixture('thrust-pointing.commands');
  assert.deepEqual(validateCommands(cmd),[]);
  const {project}=applyActions(createScenario(commandCatalog().exampleScenario),cmd,lib);
  const record=importScenario(exportScenario(project)).records[0],start=cmd.commands[0].spec.epoch;
  const ev=evaluator(record,start),orbit=satelliteRecord(record,lib);
  const keys=fieldsFor(buildGraph(project),'sat:'+record[0]).map(f=>f.key);
  for(const name of ['missionEngineDirection','missionThrustError'])for(const suffix of ['',':estimated',':commanded'])
    assert.ok(keys.includes('field:'+name+suffix));
  for(const t of [start+30000,start+195000,start+38000,start+85000,start+30000]){
    const planned=ev.at('planned',t),pose=busSolution(orbit,t,lib);
    for(const history of ['realized','commanded','estimated']){
      aligned(ev.at(history+'Axis',t),pose[history].axes[1]);
      close(ev.at(history,t),angle(planned,pose[history].axes[1]));
    }
    close(ev.at('commanded',t),0);
  }
  assert.ok(ev.at('realized',start+30000)>80);
  assert.ok(ev.at('realized',start+195000)<.01);
  for(const dt of [29999,210000])for(const k of ['planned','realized','commandedAxis'])assert.equal(ev.at(k,start+dt),null);
  const unmounted=evaluator(vehicle(plan()),epoch);
  close(norm(unmounted.at('planned',epoch+45000)),1);
  assert.equal(unmounted.at('realized',epoch+45000),null);
  assert.equal(unmounted.at('realizedAxis',epoch+45000),null);
});
test('mission systems torque uses mounted force sense, magnitude and offset without requiring engine alignment',()=>{
  const c=normalizeVehicleSystems({start:epoch,end:epoch+10000},{propulsion:'mission',law:'drift',mountX:.01,mountY:0,mountZ:0,
    thrustAxisX:1,thrustAxisY:0,thrustAxisZ:0,gradient:'off',density:0,cpX:0,cpY:0,cpZ:0});
  const torque=details=>runVehicleSystems(vehicle(plan(details,0)),c,lib).rows[0].externalZ;
  const base=torque({});
  close(torque({thrustAxis:[0,2,0]})-base,.03);
  close(torque({thrustAxis:[0,-1,0],attitude:'thrust'})-base,-.03);
});

const command={attitude:'thrust',thrustAxis:[0,1,0],thrustReference:'normal',direction:[0,1,0],thrustRoll:12};
const limits={busRateDegS:1.5,busAcceleration:.3,busEpoch:epoch,busStepSeconds:1};
test('lead is held in inertial axes, predicts at each actual ignition and never starts thrust early',()=>{
  const sequence=plan({...command,thrustLeadSeconds:113.125},300);
  sequence.segments=[{type:'repeat',count:3,segments:sequence.segments}];
  const m=mission(sequence);
  assert.deepEqual(m.boundaries().map(t=>t-epoch),[0,186875,300000,480000,666875,780000,960000,1146875,1260000,1440000]);
  for(const row of m.segments.filter(s=>s.type==='finite').reverse()){
    const at=row.start,early=at-113125,final=m.pointingAt(at);
    assert.equal(row.prepareAt,early);
    assert.equal(m.at(early-1).preparingIgnition,undefined);
    for(const t of [at-1,early,at-83723]){
      assert.equal(m.burning(t),null);
      assert.equal(m.at(t).thrustN,0);
      assert.equal(m.at(t).preparingIgnition,at);
      assert.equal(m.at(t).massKg,m.at(at).massKg);
      const g=m.pointingAt(t);
      for(const k of ['primary','reference'])aligned(resolve(dateAxes(t),g[k]),resolve(dateAxes(at),final[k]));
    }
  }
});
test('reject lead outside preceding coast and disallow inactive settings',()=>{
  for(const s of [-.1,.0001,NaN,Infinity])assert.throws(()=>mission(plan({...command,thrustLeadSeconds:s})),/lead/);
  for(const delay of [0,12,29.999])assert.throws(()=>mission(plan({...command,thrustLeadSeconds:30},delay)),/preceding coast/);
  assert.throws(()=>mission(plan({thrustLeadSeconds:1})),/Align engine/);
  const m=mission(plan({...command,thrustLeadSeconds:30}));
  assert.equal(m.at(epoch).preparingIgnition,epoch+30000);
});
test('worker preview, trade parameters and saved Workbench yield the same ignition pointing errors',()=>{
  const record=vehicle(plan(command,300),limits),custom=record[16];
  const fields=nativeParameters({id:'sat:'+record[0],name:'Bus',record}).map(p=>p.key);
  for(const k of ['thrustLeadSeconds','thrustAxis1','thrustSecondary2','thrustRoll'])
    assert.ok(fields.includes('seq2_'+k),k);
  for(const [lead,min,max] of [[0,89,91],[10,65,89],[120,0,.001]]){
    assignNative(custom.definition,'seq2_thrustLeadSeconds',lead,custom);
    const saved=importScenario(exportScenario(createScenario({records:[record],start:epoch,end:epoch+600000}))).records[0];
    const row=previewMountedSequence(saved,lib).at(-1);
    close(row.commandedIgnitionErrorDeg,0);
    assert.ok(row.realizedIgnitionErrorDeg>=min&&row.realizedIgnitionErrorDeg<max,String(row.realizedIgnitionErrorDeg));
    const ev=evaluator(saved,epoch);
    for(const k of ['realized','estimated','commanded'])close(row[k+'IgnitionErrorDeg'],ev.at(k,row.start));
  }
});
