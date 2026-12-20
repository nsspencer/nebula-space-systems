import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {resolve,angle,dot,attitudeAxes,unit,cross,scale,add} from '../public/component-math.mjs';
import {dateAxes} from '../public/forces.mjs';
import {busSolution,busSystems,geometricSun,satelliteRecord,stateAt} from '../public/astro.mjs';
import {profileAt,engineeringScalars} from '../public/mission-sequence.mjs';
import {validateProgram} from '../public/attitude-program.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {applyActions,validateCommands,commandCatalog} from '../analysis.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createEvaluator} from '../public/components.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';
import {normalizeVehicleSystems,runVehicleSystems,systemsParameters} from '../public/vehicle-systems-model.mjs';
const fixture=name=>JSON.parse(readFileSync(new URL('../validation/inputs/'+name+'.json',import.meta.url)));
const obj=([x,y,z])=>({x,y,z});
const close=(x,y,tol=1e-9)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<tol,x+' vs '+y);
const epoch=Date.UTC(2026,0,1),id='3000000772',satellite='sat:'+id;
const defaults={sizeX:2,sizeY:1,sizeZ:.5,panelArea:3,drive:'fixed',hinge0:10,law:'mission',errorX:0,errorY:0,errorZ:0};
const config={modelId:'hardware',minPanelPct:45,radiatorKeepOut:120,dragClock:'power'};
const ops=['ramArea','panelIncidence','panelCollection','radiatorSun','radiatorEarth'];
const source=(params,engineering)=>({attitudeProgram:{version:1,engineering:{...config,...engineering}},
  attitudeInputs:{geometry:{id:'hardware',params:systemsParameters({...defaults,...params})}}});
function result(kind,opt,state,sun){
  const q=profileAt(kind,epoch,state,sun,null,null,opt);
  const axes=attitudeAxes(q.primary,q.reference);
  close(dot(cross(axes[0],axes[1]),axes[2]),1);
  return {reason:q.reason,axes,m:engineeringScalars(opt,state,epoch,axes,sun)};
}
test('projected convex hulls and constrained spacecraft rotations agree with independent SciPy solutions',t=>{
  const cases=fixture('engineering-pointing').rows;
  const e={area:0,radial:0,earth:0};
  assert.equal(cases.length,12);
  for(const {size:[sizeX,sizeY,sizeZ],area,tilt,alt,radial,sun,keep,floor,drag,projection,earth} of cases){
    const opt=source({sizeX,sizeY,sizeZ,panelArea:area,hinge0:tilt},{radiatorKeepOut:keep,minPanelPct:floor*100});
    const p=scale(radial,6378.137+alt);
    const s={position:obj(p),velocity:obj(scale(unit(cross(radial,[0,0,1])),6))};
    const read=mode=>result(mode,opt,s,()=>obj(add(p,scale(sun,149597870.7))));
    const d=read('minDrag'),power=read('maxPower'),safe=read('thermalSafe');
    e.area=Math.max(e.area,Math.abs(drag-d.m.ramArea));
    e.radial=Math.max(e.radial,Math.abs(projection-dot(safe.axes[2],radial)));
    e.earth=Math.max(e.earth,Math.abs(earth-safe.m.radiatorEarth/100));
    assert.ok(safe.m.radiatorSun>=keep-1e-8);
    assert.ok(safe.m.panelIncidence>=100*floor-1e-8);
    close(power.m.panelIncidence,100);
    close(power.m.panelCollection,area);
  }
  t.diagnostic(JSON.stringify(e));
  assert.ok(e.area<1e-6);
  assert.ok(e.radial<1e-7&&e.earth<1e-7);
});
function lab(attitude,opts={},params={},extra=[]){
  const record=createVehicle({name:'Surveyor',epoch,id,kind:'ideal',perigeeKm:550,inclination:51.6,attitude,
    attitudeProgram:{version:1,engineering:{...config}},...opts},lib);
  const hardware=makeNode('hardware','vehicleBus',{name:'Surveyor hardware',refs:{satellite},params:{...defaults,...params}});
  const nodes=[hardware,...ops.map(k=>makeNode(k,k,{refs:{satellite}})),...extra];
  const project=createScenario({start:epoch,end:epoch+1200000,records:[record],lab:{nodes}});
  const g=buildGraph(project);
  const ev=createEvaluator({project,objects:g.objects,library:lib});
  return {project,g,ev,record:project.records[0],orbit:satelliteRecord(project.records[0],lib)};
}
test('design geometry is shared across saved project, command, independent systems run and Workbench',()=>{
  for(const law of ['minDrag','maxPower','thermalSafe']){
    const {project,ev,record,orbit}=lab(law);
    const sanitized=importScenario(exportScenario(project));
    assert.equal(sanitized.records[0][16].attitudeProgram,undefined);
    assert.equal(sanitized.records[0][16].attitudeInputs,undefined);
    const copy=importScenario(exportScenario(project,{includePrivate:true}));
    const again=satelliteRecord(copy.records[0],lib);
    const c=normalizeVehicleSystems({start:epoch,end:epoch+10000},defaults);
    const a=runVehicleSystems(record,c,lib).rows[0];
    close(ev.at('ramArea',epoch),a.dragArea);
    close(ev.at('panelCollection',epoch),a.panelProjected);
    close(ev.at('radiatorSun',epoch),180-a.sunAngle);
    for(const t of [epoch+500000,epoch+62000,epoch]){
      const s=busSolution(orbit,t,lib),q=busSolution(again,t,lib);
      close(angle(q.realized.axes[0],s.realized.axes[0]),0);
      if(law==='minDrag')close(ev.at('ramArea',t),.8397002318399647);
      if(law==='maxPower')close(ev.at('panelIncidence',t),100);
      if(law==='thermalSafe')assert.ok(ev.at('radiatorSun',t)>=119.99999);
    }
  }
});
test('protection takes priority when power is impossible and invalid angular limits fail validation',()=>{
  const s={position:obj([7000,0,0]),velocity:obj([0,7,0])},sun=()=>obj([1e8,0,0]);
  const a=result('thermalSafe',source({hinge0:150},{minPanelPct:95,radiatorKeepOut:150}),s,sun);
  assert.match(a.reason,/infeasible/);
  close(a.m.radiatorSun,150);
  assert.ok(a.m.panelIncidence<95);
  const b=result('thermalSafe',source({drive:'ideal'}),s,sun);
  close(b.m.panelIncidence,100);
  for(const engineering of [{minPanelPct:101},{radiatorKeepOut:45},{dragClock:'bad'}])
    assert.throws(()=>validateProgram({version:1,engineering}));
  assert.throws(()=>lab('minDrag',{attitudeProgram:{version:1,engineering:{modelId:'missing'}}}),/geometry/);
});
test('automation imports all three engineering modes and honors exact rule boundaries',()=>{
  const cmd=fixture('engineering-pointing.commands');
  assert.deepEqual(validateCommands(cmd),[]);
  const {project}=applyActions(createScenario(commandCatalog().exampleScenario),cmd,lib);
  const record=project.records[0],orbit=satelliteRecord(record,lib),start=cmd.commands[0].spec.epoch;
  const at=dt=>busSolution(orbit,start+dt,lib);
  assert.equal(at(399999).attitude,'minDrag');
  assert.equal(at(400000).segment,0);
  assert.equal(at(800000).segment,1);
  assert.equal(at(1200000).attitude,'minDrag');
});

const releaseParams={law:'tumble',spanS:360,sampleS:5,stepS:.25,gradient:'off',cpX:0,cpY:0,cpZ:0,density:0,
  inertiaX:8,inertiaY:9,inertiaZ:6,inertiaXY:.6,inertiaXZ:-.3,inertiaYZ:.8};
const released=(extra,params={})=>lab('j2000',{attitudeProgram:{version:1,dynamics:{modelId:'hardware',guards:[]},...extra}},
  {...releaseParams,...params});
test('uncontrolled tumble vs DOP853 integration of Euler equations and three inertial axes',t=>{
  for(const {name,rate,h,bias,rows} of fixture('tumble')){
    const v={};
    for(const [prefix,x] of Object.entries({rate,spin:h,bias}))
      x.forEach((a,i)=>v[prefix+'XYZ'[i]]=a);
    const {orbit,ev}=released({rules:[{kind:'thermalSafe',start:150,stop:330}]},v);
    const full=busSystems(orbit,lib),e={axisDeg:0,rateDps:0};
    assert.equal(full.rows.length,rows.length);
    for(const ref of [...rows].reverse()){
      const time=epoch+ref.t*1000;
      const s=busSolution(orbit,time,lib),row=full.rows[ref.t/5];
      assert.equal(s.realized.source,'Uncontrolled tumble');
      assert.equal(row.wheelW,0);close(row.torque,0);
      for(let i=0;i<3;i++){
        const axis=resolve(dateAxes(time),s.realized.axes[i]);
        e.axisDeg=Math.max(e.axisDeg,angle(axis,ref.axes[i]));
        e.rateDps=Math.max(e.rateDps,Math.abs(row['rate'+'XYZ'[i]]-ref.rate[i]));
      }
      close(ev.at('ramArea',time),row.dragArea,5e-5);
      close(ev.at('panelCollection',time),row.panelProjected,5e-5);
    }
    t.diagnostic(JSON.stringify({name,...e}));
    assert.ok(e.axisDeg<.0001&&e.rateDps<.0001);
    assert.equal(busSolution(orbit,epoch+360001,lib).realized.valid,false);
  }
});
test('a rapid principal-axis release remains unambiguous at reverse and substep times',()=>{
  const {orbit}=released({}, {rateX:260,spanS:12,stepS:5,sampleS:6,
    inertiaX:7,inertiaY:7,inertiaZ:7,inertiaXY:0,inertiaXZ:0,inertiaYZ:0});
  for(const ms of [12000,431,200,11000,77,5357,7309,12,9100]){
    const s=busSolution(orbit,epoch+ms,lib),a=ms/1000*260*Math.PI/180;
    close(angle(resolve(dateAxes(epoch+ms),s.realized.axes[1]),[0,Math.cos(a),Math.sin(a)]),0,1e-5);
    close(s.realized.rate,260,1e-8);
  }
  assert.throws(()=>systemsParameters({...releaseParams,magMode:'unload'}),/unloading/);
});
test('linked design participates in geometry trades and restores the original model',()=>{
  const {project,ev}=lab('minDrag');
  const trade=solveLabTrade(project,{dimensions:[{node:'hardware',key:'hinge0',values:[0,10,60]}],
    metrics:[{node:'ramArea',stat:'min',direction:'min'}],stepSeconds:60},lib);
  const min=trade.rows.map(r=>r.m0).sort((a,b)=>a-b);
  assert.equal(min.length,3);
  min.forEach((v,i)=>close(v,[.5,.8397002318399647,1][i]));
  close(ev.at('ramArea',epoch),.8397002318399647);
});

test('scripted passive release, model replacement, named output and replay agree',()=>{
  const cmd=fixture('tumble.commands');
  assert.deepEqual(validateCommands(cmd),[]);
  const {project}=applyActions(createScenario(commandCatalog().exampleScenario),cmd,lib);
  const copy=importScenario(exportScenario(project,{includePrivate:true}));
  const ev=createEvaluator({project:copy,objects:buildGraph(copy).objects,library:lib});
  const sat=satelliteRecord(copy.records[0],lib),r=busSystems(sat,lib);
  assert.equal(r.settings.law,'tumble');assert.equal(r.rows.length,241);
  assert.equal(copy.lab.reports.find(item=>item.id==='engineering').channels.length,5);
  for(const row of r.rows)close(ev.at('ramArea',row.time),row.dragArea,5e-5);
});

test('mission burn overrides, controller geometry, safety command and three attitude histories share mounted axes',()=>{
  const rules=[{kind:'maxPower',start:25,stop:40}];
  const {orbit,record}=lab('minDrag',{attitudeProgram:{version:1,rules,engineering:config,bias:[2,-4,1]},
    sequence:{massKg:100,propellantKg:10,ispSeconds:300,segments:[{type:'coast',seconds:10},
      {type:'finite',seconds:10,direction:[0,1,0],thrustN:1,attitude:'maxPower'}]}});
  for(const sec of [10,19,25,39]){
    const t=epoch+sec*1000,s=busSolution(orbit,t,lib),state=stateAt(orbit,t,lib);
    const value=history=>engineeringScalars(record[16],state,t,s[history].axes,geometricSun);
    close(value('commanded').panelIncidence,100);
    close(value('realized').panelIncidence,100);
    assert.ok(value('estimated').panelIncidence<99.9);
  }
  const dynamics={modelId:'hardware',guards:[{source:'charge',threshold:99,profile:'maxPower',delay:0}]};
  const active=lab('minDrag',{attitudeProgram:{version:1,dynamics}},{spanS:20,initialPct:10});
  const time=epoch+1000,s=busSolution(active.orbit,time,lib);
  assert.ok(s.alarm);
  const value=engineeringScalars(active.record[16],stateAt(active.orbit,time,lib),time,s.commanded.axes,geometricSun);
  close(value.panelIncidence,100);
  assert.ok(active.ev.at('panelIncidence',time)<99);
});
test('an Earth-stationary vehicle has no measurable ram area and gets an explicit deterministic fallback',()=>{
  const s={position:obj([42164,0,0]),velocity:obj([0,42164*7.292115e-5,0])};
  const a=result('minDrag',source({}),s,()=>obj([1e8,0,0]));
  assert.match(a.reason,/Undefined ram/);
  assert.equal(a.m.ramArea,null);
});
