import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {missionSummary,EARTH_MU} from '../public/trajectory.mjs';
import {sunVector} from '../public/forces.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {normalizeSequence,expandSequence,sequenceEstimate} from '../public/mission-sequence.mjs';
import {correctMission,goalValue} from '../public/mission-targeting.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
const epoch=Date.UTC(2026,0,1),id='3000000432',role='sat:'+id;
const coast=seconds=>({type:'coast',seconds});
const sequence={massKg:100,propellantKg:20,ispSeconds:310};
const design=(segments,options={})=>createVehicle({kind:'ideal',id,epoch,name:'Linden',perigeeKm:550,inclination:52,raan:100,
  sequence:{...sequence,segments},...options},library);
const profile={
  iterations:10,controls:[
    {key:'perigeeKm',min:200,max:1000,step:.01},
    {key:'inclination',min:30,max:120,step:.001},
    {key:'raan',min:0,max:360,step:.001}],
  goals:[{key:'altitudeKm',target:650,tolerance:.001},{key:'inclination',target:55,tolerance:.00001},{key:'ltan',target:3,tolerance:.00001}]};
const near=(x,y,tol=1e-6)=>assert.ok(Math.abs(x-y)<=tol,x+' vs '+y+' within '+tol);

test('nested repeat definitions retain stable UID bindings, disjoint windows and every executed impulse',()=>{
  const segments=[{type:'repeat',count:2,segments:[
    {type:'repeat',count:3,segments:[{...coast(10),uid:11},{type:'impulse',uid:12,ricMps:[0,1,0]}]},
    {...coast(30),uid:13}]}];
  const r=design(segments),plan=r[16].sequence;
  assert.equal(plan.segments.length,3);assert.equal(plan.repeats.length,2);
  assert.deepEqual(normalizeSequence(plan),plan);
  const rows=missionSummary(r);
  assert.equal(rows.length,14);
  assert.deepEqual(rows[11].passes,[2,3]);
  assert.equal(rows.at(-1).end-epoch,120000);
  assert.equal(rows.at(-1).cumulativeDeltaVMps,6);
  near(rows.at(-1).massKg,100*Math.exp(-6/(9.80665*310)));
  const p=createScenario({name:'Repeat design',start:epoch,end:epoch+240000,records:[r]});
  p.lab=buildGraph(p).lab;
  p.lab.nodes.push(makeNode('window','missionWindow',{refs:{satellite:role},params:{uid:11}}));
  const copy=importScenario(exportScenario(p,{includePrivate:true}));
  const intervals=newEngine(library).run(copy,{mode:'intervals',id:'window'}).yes;
  assert.deepEqual(intervals,[{start:epoch,end:epoch+30000},{start:epoch+60000,end:epoch+90000}]);
  const x={...plan,segments:[...plan.segments,coast(10)],repeats:[{first:11,last:12,count:2},{first:12,last:13,count:3}]};
  assert.throws(()=>expandSequence(x),/overlap/);
  const longer=normalizeSequence({...plan,repeats:plan.repeats.map(block=>({...block,count:64}))});
  assert.equal(sequenceEstimate(longer).count,64*(64*2+1));
  assert.equal(expandSequence(longer).length,sequenceEstimate(longer).count);
});
test('first of multiple expression stops wins inside one bracket and reproduces a circular-orbit latitude crossing',()=>{
  const period=2*Math.PI*Math.sqrt((6378.137+550)**3/EARTH_MU);
  const expected=Math.asin(Math.sin(20*Math.PI/180)/Math.sin(52*Math.PI/180))*period/(2*Math.PI);
  const row=missionSummary(design([{type:'coast',stop:'custom',stepSeconds:200,maxSeconds:600,
    stops:[{formula:'t',target:expected+3},{formula:'2*latitude',target:40,direction:'increasing'}]}]))[0];
  assert.equal(row.stopIndex,2);near((row.end-epoch)/1000,expected,.000001);
  near(row.stopResidual,0,.000001);assert.equal(row.crossing,'increasing');
  const bad=stops=>()=>design([{type:'coast',stop:'custom',stepSeconds:20,maxSeconds:60,stops}]);
  assert.throws(bad([{formula:'z',target:500,direction:'decreasing'}]),/No stop crossed/);
  assert.throws(bad([{formula:'1\/0',target:-1}]),/undefined/);
  assert.throws(bad([{formula:'untrusted()',target:-1}]),/Unknown function/);
});
test('coupled correction meets independent circular geometry and advanced reruns, including a repeated boundary',async()=>{
  for(const mode of ['two-body','j2','advanced']){
    const plan={...sequence,segments:[{...coast(290),uid:7}],repeats:[{first:7,last:7,count:2}],targeting:profile};
    const record=design([],{propagator:mode,sequence:plan,...(mode==='advanced'?{forces:{massKg:100,gravity:8,iau:true,inertialAxes:true,drag:true}}:{})});
    const result=await correctMission(record,profile,library);
    assert.ok(result.success,result.reason);
    assert.ok(result.history.length>1);
    assert.equal(record[16].definition.perigeeKm,550);
    const rows=missionSummary(result.record);
    for(const g of profile.goals)near(goalValue(result.record,rows,{...g,uid:7}),g.target,g.tolerance);
    if(mode==='two-body'){
      const sun=sunVector(epoch+580000);
      const targetRaan=(Math.atan2(sun.y,sun.x)*180/Math.PI+15*(3-12)+720)%360;
      near(result.x[0],650,.001);near(result.x[1],55,.00001);near(result.x[2],targetRaan,.00015);
    }
    const p=createScenario({name:'Corrected',start:epoch,end:epoch+3600000,records:[result.record]});
    const reopened=importScenario(exportScenario(p,{includePrivate:true})).records[0];
    assert.deepEqual(missionSummary(reopened),rows);assert.deepEqual(reopened[16].sequence.targeting,profile);
    console.log(mode,result.history.length-1,'iterations',result.evaluations,'evaluations',result.residuals);
  }
});
test('bounded maneuver targeting, angle wrap and an infeasible altitude provide usable diagnostics',async()=>{
  const sample=design([{type:'impulse',uid:7,ricMps:[0,10,0]},coast(60)],{raan:1});
  const solution=await correctMission(sample,{controls:[{key:'seq7_ricMps1',min:0,max:25,step:.01},profile.controls[2]],
    goals:[{key:'deltaV',target:20,tolerance:.001,uid:7},{key:'raan',target:359,tolerance:.0001}]},library);
  assert.ok(solution.success,solution.reason);
  near(solution.x[0],20,.001);near(solution.x[1],359,.0001);
  const impossible=await correctMission(design([coast(900)]),
    {...profile,controls:[{...profile.controls[0],max:600},...profile.controls.slice(1)]},library);
  assert.equal(impossible.success,false);
  assert.match(impossible.reason,/altitudeKm.*perigeeKm at maximum/);
  near(impossible.x[0],600);near(impossible.residuals[0],-50);
});
