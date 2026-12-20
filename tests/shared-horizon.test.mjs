import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {computeCoverage} from '../public/coverage.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {applyActions} from '../public/analysis-api.mjs';
import {defineAccess} from '../public/studio-catalog.mjs';
import {stationHorizon,terrainHorizon,stationKey} from '../public/station-horizon.mjs';
import {bestLink,makeSites} from '../public/engineering-orbit.mjs';
import {attachDevice} from '../public/studio-devices.mjs';
import {defineChain} from '../public/studio-chains.mjs';
import {planSchedule} from '../public/studio-schedule.mjs';

const start=Date.UTC(2026,2,20,12),end=start+86400000;
const record=['1','Demo',start,15.5,.0001,51.6,50,0,70,0,0,0];
const point={id:'a',latitude:35,longitude:-75,heightKm:0,label:'Test station'};
const horizon={profile:'0,0;45,25;90,35;135,25;180,0;270,0',liftDeg:.2};
function setup(){
  const p=createScenario({name:'Ridge',start,end,epoch:start,records:[record],targets:[point],
    coverageDefinitions:[{id:'shared',settings:{inheritStationConstraints:true,mask:5}}]});
  const {id,lab}=defineAccess(p,{name:'Passes',from:'sat:1',to:'point:a',mask:5});
  const project=applyActions({...p,lab},{version:1,commands:[{action:'constraints',id:'point:a',values:{mask:4,maxRangeKm:1950,horizon}}]},lib).project;
  return {project,id};
}
test('east ridge and range cutoff agree across access, coverage and editable scenario replay',()=>{
  const {project,id}=setup(),engine=newEngine(lib);
  const p=importScenario(exportScenario(project,{includePrivate:true}));
  const r=engine.run(p,{mode:'intervals',id,stepSeconds:1,includeRun:true});
  const c=computeCoverage(coverageInputs(p),lib).targets[0];
  assert.ok(r.run.inputs.includes('90,35'));
  assert.ok(c.intervals.length>0);
  assert.equal(c.intervals.length,r.yes.length);
  for(const [i,span] of c.intervals.entries())for(const k of ['start','end'])
    assert.ok(Math.abs(span[k]-r.yes[i][k])<=2,JSON.stringify([span,r.yes[i]]));
  const edited=structuredClone(p);
  edited.workspace.constraints['point:a'].horizon.profile='0,89;180,89';
  assert.equal(engine.run(edited,{mode:'intervals',id,stepSeconds:1}).yes.length,0);
  assert.equal(computeCoverage(coverageInputs(edited),lib).targets[0].intervals.length,0);
});
test('engineering applies directional floor and inherited range in SI units',()=>{
  const site={...point,latitude:0,longitude:0};
  const sites=makeSites([{id:'base',sourceId:'a',maskDeg:2}],[site],{'point:a':{mask:5,maxRangeKm:1500,horizon}});
  function check(east,up){
    return bestLink(sites,{position:[6378137+up,east,0],velocity:[0,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],sunProjection:1,sunCross:0,sunAngleDeg:0});
  }
  assert.equal(check(1000000,500000),null);
  assert.ok(check(-1000000,500000));
  assert.equal(check(-2000000,1000000),null);
  assert.ok(check(1000000,800000));
});
test('missing terrain, site drift and route rebinding cannot be treated as clear sky',async()=>{
  assert.throws(()=>stationHorizon({...point,latitude:34},{...horizon,site:stationKey(point)}),/location changed/);
  assert.throws(()=>stationHorizon({...point,geometry:{kind:'route'}},horizon),/fixed station/);
  await assert.rejects(terrainHorizon(point,async key=>key==='overview'?new Uint8Array(648).fill(1):new Uint8Array(0)),/incomplete/);
});
test('pointing, two mounted radios, RF service and scheduler share the underlying visibility',()=>{
  const {project:p,id}=setup();
  const sat='sat:1',ground='point:a';
  const install=(kind,parent,target)=>{
    const result=attachDevice(p,{kind,name:kind,parent,target,law:'target',mask:5,halfCone:20,gainDb:35});
    p.lab=result.lab;
    return result.id;
  };
  const tx=install('transmitter',sat,ground),rx=install('receiver',ground,sat),camera=install('sensor',sat,ground);
  const chain=defineChain(p,{name:'Service',mode:'radio',mask:5,paths:[{nodes:[sat,ground],legs:[{tx,rx}]}]});
  p.lab=chain.lab;
  const engine=newEngine(lib),read=id=>engine.run(p,{id,mode:'intervals',stepSeconds:5});
  const access=read(id);
  assert.ok(access.yes.length);
  for(const key of [tx,rx,camera,chain.id])assert.deepEqual(read(key).yes,access.yes);
  const {responses:[descriptor]}=applyActions(p,{version:1,commands:[{action:'inspect',id:chain.id}]},lib);
  assert.ok(descriptor.pathLimits.some(v=>v.mask===5&&v.maxRangeKm===1950&&v.profiles.length===1));
  const tasks=[{name:'Relay',event:chain.id,station:ground,device:rx,owner:sat,durationS:0,priority:1,powerW:0,rateMBs:0}];
  const schedule=planSchedule({start,end,budget:{},tasks,availability:new Map([[chain.id,read(chain.id)]])});
  assert.deepEqual(schedule.rows.map(({start,end})=>({start,end})),access.yes);
});
test('moving route keeps the same elevation and slant range across access and coverage',()=>{
  const {project:p,id}=setup();
  delete p.workspace.constraints['point:a'].horizon;
  p.targets[0].geometry={kind:'route',vertices:[[-75,35,0,start],[-70,36,.01,start+36000000],[-62,38,.01,end]]};
  const project=importScenario(exportScenario(p,{includePrivate:true}));
  const access=newEngine(lib).run(project,{id,mode:'intervals',stepSeconds:5});
  const coverage=computeCoverage(coverageInputs(project),lib).targets[0].intervals;
  assert.ok(coverage.length>0);
  assert.equal(access.yes.length,coverage.length);
  for(const [i,w] of coverage.entries())for(const key of ['start','end'])
    assert.ok(Math.abs(w[key]-access.yes[i][key])<=2,JSON.stringify([w,access.yes[i]]));
});
