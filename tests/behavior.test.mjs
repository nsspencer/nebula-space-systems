import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {applyActions,createScenario} from '../analysis.mjs';
import {compileBehavior,behaviorHistory} from '../public/behavior.mjs';
import {behaviorLibrary,behaviorGuide,surveyCommands} from '../public/behavior-library.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';

const model=(program,stepSeconds=1,engine='wasm',refs={})=>compileBehavior({program:JSON.stringify(program),engine,stepSeconds},refs);
const run=(program,dt=1,refs={},read,engine='wasm')=>behaviorHistory(model(program,dt,engine,refs),0,read);
const near=(x,y,eps=1e-10)=>assert.ok(Math.abs(x-y)<eps,x+' vs '+y);
const template=id=>behaviorLibrary().find(t=>t.id===id);
const read=name=>readFileSync(new URL('../examples/behavior-survey.'+name+'.json',import.meta.url),'utf8');
const doc=JSON.parse(read('commands'));
const start=doc.commands[0].spec.epoch,end=start+1200000;
const empty=()=>createScenario({start,end,epoch:start});
const evalProject=project=>createEvaluator({project,objects:buildGraph(project).objects,library:lib});

test('JS and WebAssembly agree across all templates, including replay and vector outputs',()=>{
  for(const {ports,program,stepSeconds} of behaviorLibrary()){
    const refs=Object.fromEntries((ports??[]).map(k=>[k,'condition']));
    const make=engine=>run(program,stepSeconds,refs,(key,t)=>key==='lit'?t<25000:t>=15000&&t<65000,engine);
    const js=make('js'),wasm=make('wasm');
    for(const ms of [0,100,5512,15000,18000,30000,80000,16321,0,101000])assert.deepEqual(wasm(ms),js(ms));
  }
});

test('priority, timed edges, ordered events, synchronous memory, unavailable sensors and held directions',()=>{
  const p={version:1,states:['A','B','C'],memory:{n:1,a:2,b:5},
    sense:{up:'max(0,dirZ)'},signals:{published:'if(mode==2,n,0)'},vectors:{sight:['dirX',0,'up']},
    enter:{A:{n:'n+1'},B:{n:'n*10'}},exit:{A:{n:'n+5'}},
    rules:[{from:'A',to:'B',when:'ok',edge:'rising',hold:.5,after:1,set:{n:'n+3'}},
      {from:'A',to:'C',after:1},{from:'B',to:'C',when:'ok',edge:'falling'}],update:{a:'b',b:'a'}};
  const h=run(p,.5,{dir:'vector',ok:'condition'},(name,t)=>name==='dir'?[3,0,4]:t>=500&&t<2000);
  assert.equal(h(999).values.mode,1);
  assert.deepEqual([h(500).values.a,h(500).values.b],[5,2]);
  const {values:v,directions:d}=h(1000);
  assert.deepEqual([v.mode,v.transition,v.published,v.entered,v.elapsed],[2,1,100,1,0]);
  near(d.sight[0],.6);near(d.sight[2],.8);
  assert.equal(h(1999).values.elapsed,.5);
  assert.equal(h(2000).values.mode,3);
  const pause=run({version:1,states:['A','B'],memory:{n:0},update:{n:'n+1'},rules:[{to:'B',when:'ok',hold:2}]},
    1,{ok:'interval'},(_,t)=>t===1000?null:true);
  assert.equal(pause(1000).missing,'ok');
  assert.equal(pause(2000).values.n,1);
  assert.equal(pause(3000).values.mode,1);
  assert.equal(pause(4000).values.mode,2);
});

test('untrusted programs validate before use and both runtimes reject invalid arithmetic',()=>{
  const p={version:1,states:['Idle']};
  for(const patch of [{version:2},{states:['Idle','Idle']},{memory:{t:1}},{unknown:0},{rules:[{to:'Nowhere'}]},
    {signals:{x:'window.open(0)'}},{update:{unknown:'0'}},{signals:{x:'missing'}},{plant:{inertia:[1,0,1],torque:[0,0,0]}}])
    assert.throws(()=>model({...p,...patch}));
  assert.throws(()=>model(p,.00001));
  for(const engine of ['js','wasm']){
    const h=run({...p,signals:{guarded:'if(t==0,cos(60),min(1,1/(t-1)))'}},1,{},null,engine);
    near(h(0).values.guarded,.5);
    assert.throws(()=>h(1000),/signals.guarded/);
  }
});

test('history eviction, duplicate queries and arbitrary scrubbing preserve state',()=>{
  const h=run({version:1,states:['Counting'],memory:{n:0},update:{n:'n+1'}});
  for(const t of [3000,40,40,1500,2,2999,5000,3001])assert.equal(h(t*1000).values.n,t);
});

test('principal-axis torque agrees with the exact angular rate and quaternion',()=>{
  const h=run({version:1,states:['Spin'],plant:{inertia:[1,2,3],torque:[0,0,.3]}},.05);
  const {values:v,directions:d}=h(2000);
  near(v.wz,.2);near(v.qz,Math.sin(.1));near(v.qw,Math.cos(.1));
  near(d.xAxis[0],Math.cos(.2));near(d.xAxis[1],Math.sin(.2));
});

test('quaternion control settles, PID saturates, and sampled LQR converges towards the continuous solution',()=>{
  const sim=(id,step)=>run(template(id).program,step??template(id).stepSeconds);
  const q=sim('quaternion'),pid=sim('pid');
  near(q(0).values.errorDeg,30);
  assert.equal(q(60000).values.mode,2);
  assert.ok(q(60000).values.errorDeg<.001);
  assert.equal(pid(0).values.command,4);
  assert.equal(pid(30000).values.command,-4);
  const exact=Math.exp(-Math.sqrt(3))*(Math.cos(1)+Math.sqrt(3)*Math.sin(1));
  const error=step=>Math.abs(sim('lqr',step)(2000).values.position-exact);
  assert.ok(error(.005)<.12*error(.05));
  assert.ok(Math.abs(sim('lqr')(30000).values.position)<1e-8);
});

test('the discoverable command example works and sub-sample controller events remain exact',()=>{
  const {example}=behaviorGuide();
  const project=applyActions(empty(),example,lib).project;
  const id=example.commands.find(c=>c.spec.op==='behaviorMode').id;
  const e=evalProject(project);
  assert.deepEqual(e.intervals(id,start,start+100000,120),[{start:start+15000,end:start+75000}]);
  assert.equal(e.at(id,start+14999),false);
  assert.equal(e.at(id,start+15000),true);
  assert.equal(e.at(id,start+75000),false);
});

test('survey report from saved project matches command replay at every tick, including real slews and availability',()=>{
  assert.deepEqual(surveyCommands(start),doc.commands);
  const a=applyActions(empty(),doc,lib).project;
  const b=importScenario(exportScenario(importScenario(read('scenario')),{includePrivate:true}));
  const report=p=>newEngine(lib).run(p,{id:'flight-log'});
  const reference=report(a),actual=report(b);
  assert.equal(actual.times.length,1201);
  assert.deepEqual(actual.series.map(c=>c.values),reference.series.map(c=>c.values));
  const e=evalProject(b);
  const intervals=id=>e.intervals(id,start,end,60).map(r=>[r.start-start,r.end-start]);
  assert.deepEqual(intervals('mode3'),[[273000,400000],[464000,889000]]);
  assert.deepEqual(intervals('mode4'),[[400000,460000]]);
  assert.deepEqual(intervals('mode2'),[[889000,1200000]]);
  const service=intervals('camera');
  assert.equal(service.length,2);
  assert.ok(service[0][0]>273000&&service[1][0]>464000);
  assert.equal(service[0][1],400000);
  const values=id=>actual.series.find(c=>c.id===id).values;
  for(let i=0;i<=1200;i++){
    const survey=(i>=273&&i<400)||(i>=464&&i<889),cal=i>=400&&i<460;
    assert.equal(values('supervisor')[i],survey?3:cal?4:i>=889?2:1);
    // The bus schedule is half-open. The terminal report sample is outside it.
    assert.equal(values('bus-mode')[i],i===1200?0:survey?1:cal?2:i>=889?4:3);
    assert.equal(values('camera-rule')[i],survey?2:cal?1:0);
    assert.equal(values('visits')[i],Number(i>=273)+Number(i>=464));
    assert.ok(values('bus-rate')[i]<=2.000001&&values('camera-mount-rate')[i]<=3.000001);
  }
});
