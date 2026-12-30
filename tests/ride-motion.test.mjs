import assert from 'node:assert/strict';
import test from 'node:test';
import {Quaternion,Vector3} from 'three';
import {freeSpin,rotationSampler} from '../public/free-spin.mjs';
import {motionClass,createRideMotion,validateMotion} from '../public/ride-motion.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {configureWorkspace,withRideMotion} from '../public/workspace-view.mjs';

const identity=[0,0,0,1],epoch=Date.UTC(2026,0,1),size=[1,1.3,2];
const vehicle=(id,name,type='payload')=>Object.assign([id,name],{12:type});
const fragment=vehicle('23455','TEST DEB'),stage=vehicle('222','STAGE','rocket-body');
const active=vehicle('25544','ISS (ZARYA)'),inactive=vehicle('27386','ENVISAT');
const quaternion=q=>new Quaternion().fromArray(q);
function close(actual,expected,tolerance=2e-7){
  assert.ok(Math.abs(Math.hypot(...actual)-1)<1e-10);
  const error=quaternion(actual).angleTo(expected);
  assert.ok(error<tolerance,error+' rad');
}

// Independent midpoint integration with conserved world angular momentum.
// No elliptic functions, geometric phases or quaternion tables.
function reference(J,q,w,t){
  const attitude=quaternion(q),moments=new Vector3(...J);
  const world=new Vector3(...w).multiply(moments).applyQuaternion(attitude);
  const n=Math.ceil(Math.abs(t)*2000),dt=t/n;
  function delta(p,step){
    const rate=world.clone().applyQuaternion(p.clone().invert()).divide(moments);
    const angle=rate.length()*step;
    return new Quaternion().setFromAxisAngle(rate.normalize(),angle);
  }
  for(let i=0;i<n;i++){
    const mid=attitude.clone().multiply(delta(attitude,dt/2));
    attitude.multiply(delta(mid,dt)).normalize();
  }
  return attitude;
}

test('free rotation agrees with conserved-momentum integration in both directions',()=>{
  const q=quaternion([.3,-.5,.4,.65]).normalize().toArray();
  for(const [J,w] of [
    [[1,1,1],[1,2,3]],[[1,1,1.8],[.3,-.8,.7]],[[3,2,3],[-1,.2,.3]],
    [[1,2,2.5],[.1,-.2,1]],[[1,2,2.5],[-.8,.2,-.01]],[[2,1.6,1],[.22,.1,-.45]],
    [[1,1.5,2],[Math.SQRT2,.4,1]],[[1,1.5,2],[-Math.SQRT2,.4,1]],
    [[1,1.5,2],[Math.SQRT2+.00000001,.4,1]],[[1,1.5,2],[Math.SQRT2-.00000001,.4,1]]
  ]){
    const spin=freeSpin(J,q,w);
    for(const t of [8.5,-6.7,.1])close(spin(t),reference(J,q,w,t),2e-6);
  }
});

test('a bounded torque pulse accelerates from rest then coasts without seek history',()=>{
  const spin=rotationSampler([1,1,1],identity,[0,0,0],[0,0,.1],2);
  for(const [t,a] of [[5,.8],[-1,0],[2,.2],[1.3,.0845],[5,.8]])
    close(spin(t),new Quaternion().setFromAxisAngle(new Vector3(0,0,1),a));
  const s={mode:'tumble',inertiaKgM2:[1,1,1],rateDegS:[0,0,0],torqueNm:[1,0,0]};
  assert.throws(()=>validateMotion(s),/positive duration/);
  assert.throws(()=>validateMotion({...s,durationSec:1e5}),/steps/);
  assert.throws(()=>validateMotion({...s,inertiaKgM2:[1,1,3]}),/moment/);
  assert.throws(()=>validateMotion({...s,rateDegS:[1,2,NaN]}),/components/);
  assert.throws(()=>validateMotion({...s,quaternion:[0,0,0,0]}),/unit/);
});

test('auto respects commands, SATCAT status and catalog class, with stable individual seeds',()=>{
  assert.equal(motionClass(fragment,'-'),'fragment');
  assert.equal(motionClass(stage,'-'),'stage');
  assert.equal(motionClass(vehicle('12','CZ-2D R/B')),'stage');
  assert.equal(motionClass(inactive),'defunct');
  assert.equal(motionClass(inactive,'+'),'controlled');
  for(const s of ['+','P','S','B','X','?',undefined])assert.equal(motionClass(active,s),'controlled');
  assert.equal(motionClass(active,'-'),'defunct');
  for(const [record,status] of [[fragment],[stage],[inactive],[active,'-']]){
    const m=createRideMotion(record,status,size),t=epoch+32e10;
    const pose=m.sample(t);
    assert.equal(m.source,'estimated');
    assert.notDeepEqual(m.sample(t+1000),pose);
    assert.deepEqual(createRideMotion(record,status,size).sample(t),pose);
    assert.equal(m.sample(t,true),null);
    assert.equal(createRideMotion(record,status,size,{mode:'mission'}).sample(t),null);
    assert.deepEqual(m.sample(t),pose);
    assert.ok(Math.abs(Math.hypot(...pose)-1)<1e-10);
    validateMotion(m.defaults);
  }
  assert.equal(createRideMotion(active,'+',size).sample(epoch),null);
  const override={mode:'tumble',quaternion:identity,rateDegS:[0,0,0]};
  assert.deepEqual(createRideMotion(active,'+',size,override).sample(epoch,true),identity);
  const track=withRideMotion({scale:3},active,override);
  assert.equal(withRideMotion(track,active,{mode:'auto'}).motion,undefined);
  assert.equal(track.scale,3);
});

test('measured quaternions interpolate only within their arc, including both endpoints',()=>{
  const csv='elapsed_s,qx,qy,qz,qw\n0,0,0,0,1\n20,1,0,0,0';
  const m=createRideMotion(fragment,'-',size,{mode:'measured',epoch,csv});
  assert.equal(m.sample(epoch-1),null);
  assert.deepEqual(m.sample(epoch),identity);
  close(m.sample(epoch+10000,true),quaternion([Math.SQRT1_2,0,0,Math.SQRT1_2]));
  assert.equal(m.source,'measured');
  assert.deepEqual(m.sample(epoch+20000),[1,0,0,0]);
  assert.equal(m.sample(epoch+20001),null);
  assert.equal(m.source,'outside arc');
  assert.throws(()=>validateMotion({mode:'measured',csv:'invalid'}));
  assert.throws(()=>validateMotion({mode:'auto',csv}));
});

test('workspace changes preserve track style and round-trip in a portable project',async()=>{
  const records=[['12','VANGUARD R/B',epoch,14,.001,65,45,0,25,0,0,0,'rocket-body','US','LEO',[]]];
  const project=createScenario({name:'Test',start:epoch,records,workspace:{views:[
    {id:'earth',name:'Earth',camera:{view:'globe'},tracks:{'sat:12':{interval:'',color:'#bb0011',scale:.7,roll:1,pitch:0,yaw:0}}},
    {id:'map',name:'Map',camera:{view:'map'}}],activeView:'earth'}});
  function edit(p,motion){
    return configureWorkspace(p,buildGraph(p),{views:[{id:'earth',tracks:{'sat:12':{motion}}}]});
  }
  const m={mode:'tumble',epoch,rateDegS:[1,0,2],inertiaKgM2:[15,12,18]};
  const p=edit(project,m);
  const {blob}=await packProject(p,{includePrivate:true});
  const {project:restored}=await unpackProject(blob);
  const [view,map]=restored.workspace.views;
  assert.deepEqual(view.tracks['sat:12'].motion,m);
  assert.equal(view.tracks['sat:12'].scale,.7);
  assert.equal(map.tracks?.['sat:12'],undefined);
  const reset=edit(restored,{mode:'auto'}).workspace.views[0].tracks['sat:12'];
  assert.equal(reset.motion,undefined);
  assert.equal(reset.color,'#bb0011');
  assert.deepEqual(restored.records,records);
});
