import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {angle} from '../public/component-math.mjs';
import {profileAt} from '../public/mission-sequence.mjs';
import {validateProgram} from '../public/attitude-program.mjs';
import {navigationProfiles} from '../public/gnss-yaw.mjs';
import {geometricSun,satelliteRecord,busSolution} from '../public/astro.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {fieldsFor} from '../public/studio-catalog.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {applyActions,commandCatalog,validateCommands} from '../analysis.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {yawTrack} from '../validation/yaw-track.mjs';
import {compare} from '../validation/navigation-yaw.mjs';
const data=file=>JSON.parse(readFileSync(new URL('../validation/inputs/'+file+'.json',import.meta.url)));
const delta=(a,b)=>((a-b+540)%360)-180;
const close=(a,b,tol=1e-7)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<tol,a+' vs '+b);
function geometry(beta,night=true,kind='gpsIIR',opt={}){
  const R=kind.startsWith('galileo')?29600:26560,n=Math.sqrt(398600.4418/R**3);
  const at=t=>{
    const r=n*t/1000,c=Math.cos(r),s=Math.sin(r);
    return {position:{x:R*c,y:R*s,z:0},velocity:{x:-R*n*s,y:R*n*c,z:0}};
  };
  const b=beta*Math.PI/180,sun=()=>({x:(night?-1:1)*1.496e8*Math.cos(b),y:0,z:1.496e8*Math.sin(b)});
  return (ms,history=at)=>profileAt(kind,ms,at(ms),sun,null,history,opt).navigation;
}
test('GPS and Galileo arcs use signed beta and are reproducible under reverse seeks',()=>{
  for(const kind of Object.keys(navigationProfiles))for(const night of [true,false])for(const b of [-1,1]){
    const g=geometry(b,night,kind),mid=g(0);
    close(mid.beta,b);assert.ok(mid.start<0&&mid.end>0,kind);assert.ok(!mid.approximate);
    assert.equal(mid.side,night?'Midnight':'Noon');
    const back=geometry(b,night,kind);
    for(const t of [mid.end+1,mid.end-1,0,mid.start+1,mid.start-1])assert.deepEqual(back(t),g(t));
    assert.equal(g(mid.start-1).mode,0);
    assert.equal(g(mid.end).mode,0);
    assert.ok(Math.abs(delta(g(mid.start).yaw,g(mid.start-1).yaw))<.002);
    if(kind!=='galileoFOC')assert.ok(Math.abs(delta(g(mid.end).yaw,g(mid.end-1).yaw))<.002,kind);
    assert.equal(geometry(40,night,kind)(0).mode,0);
    assert.equal(g(0,()=>null).approximate,true);
  }
});
test('GPS command slopes, acceleration and recovery are resolved from the entry state',()=>{
  const g=geometry(1,true,'gpsIIA'),entry=g(0).start;
  const d=t=>delta(g(t+1000).yaw,g(t).yaw);
  close(d(entry+1000)-d(entry),-.00165);
  close(d(0),-.13);assert.equal(g(0).mode,4);
  assert.equal(g(g(0).end-1).mode,6);
  for(const b of [-1,1]){
    const iir=geometry(b,false,'gpsIIR',{yawRate:.17});
    close(delta(iir(1000).yaw,iir(0).yaw),-.17*b);
    const iif=geometry(b,true,'gpsIIF');
    assert.equal(iif(0).mode,3);
    close(delta(iif(1000).yaw,iif(0).yaw),delta(iif(0).yaw,iif(-1000).yaw));
    for(const k of ['galileoIOV','galileoFOC']){
      const law=geometry(b,true,k);
      close(law(0).yaw,90*b,k==='galileoFOC'?2:.0001);
    }
  }
});
test('Orekit 13.1.9 reference envelopes and midnight intercept regression',()=>{
  const results=compare();
  assert.equal(results.length,48);
  for(const r of results){
    assert.ok(r.samples.every(x=>Number.isFinite(x.diff)&&!x.approximate));
    if(r.kind==='galileoIOV')assert.ok(r.peak<.06);
    if(!r.night&&Math.abs(r.beta)===8&&r.kind!=='gpsIIA')assert.ok(r.peak<1e-6);
    if(r.night&&(r.kind==='gpsIIFLinear'||(r.kind==='gpsIIALinear'&&Math.abs(r.beta)===1)))assert.ok(r.peak<.09);
  }
});
test('CODE nominal body directions in native reference axes',()=>{
  const {selected}=data('code-yaw');
  assert.ok(selected.length>400);
  for(const s of selected){
    const g=profileAt(s.kind,s.t,s.state,geometricSun);
    close(angle(g.primary,s.z),0,1e-6);close(angle(g.reference,s.ref),0,.003);
  }
});
test('program settings, scripts and Workbench use the shared navigation command',()=>{
  for(const rule of [{kind:'gpsIIR',yawRate:-1},{kind:'gpsIIR',yawPeriod:1},{kind:'galileoFOC',yawSpan:90},{kind:'gpsIIA',yawAcceleration:0}])
    assert.throws(()=>validateProgram({version:1,rules:[rule]}),/Check/);
  const doc=data('navigation-yaw.commands');
  assert.deepEqual(validateCommands(doc),[]);
  const {project}=applyActions(createScenario(commandCatalog().exampleScenario),doc,lib);
  const p=importScenario(exportScenario(project,{includePrivate:true}));
  const [record]=p.records,refs={satellite:'sat:'+record[0]};
  const nodes=['yaw','beta','correction'].map(quantity=>makeNode(quantity,'navigationYaw',{refs,params:{quantity}}));
  nodes.push(makeNode('turn','navigationTurn',{refs}),makeNode('edge','navigationApproximate',{refs}));
  const scenario=createScenario({records:[record],start:p.start,end:p.start+7200000,lab:{nodes}});
  const graph=buildGraph(scenario),objects=graph.objects;
  const all=fieldsFor(graph,refs.satellite,null,{components:false});
  for(const [key,field,value] of [['navigationYaw','quantity','yaw'],['navigationYaw:beta','quantity','beta'],
    ['navigationYaw:correction','quantity','correction'],['busAngularVelocity:z','component','z']]){
    const only='field:'+key;
    const choices=fieldsFor(graph,refs.satellite,null,{only,components:false});
    assert.equal(choices.length,1);
    assert.equal(choices[0].node.params[field],value);
    assert.deepEqual(all.find(f=>f.key===only),choices[0]);
  }
  const orbit=satelliteRecord(objects.get(refs.satellite).record,lib);
  const evaluator=createEvaluator({project:scenario,objects,library:lib});
  for(const [i,rule] of doc.commands[0].spec.attitudeProgram.rules.entries()){
    const t=p.start+rule.start*1000+2000,s=busSolution(orbit,t,lib);
    assert.equal(s.segment,i);assert.ok(s.navigation);
    for(const q of ['yaw','beta','correction'])close(evaluator.at(q,t),s.navigation[q]);
    assert.equal(evaluator.at('turn',t),s.navigation.mode);
    assert.equal(evaluator.at('edge',t),s.navigation.approximate);
  }
  assert.equal(evaluator.at('turn',p.start+4800000),null);
});

test('exact Sun alignment never terminates the commanded turn at the singularity',()=>{
  for(const kind of Object.keys(navigationProfiles))for(const night of [true,false]){
    const g=geometry(0,night,kind);
    assert.ok(g(0).mode&&g(0).end>10000,kind);
    for(const t of [-1,0,1])assert.ok(Math.abs(delta(g(t+1).yaw,g(t).yaw))<.002,kind);
  }
});

test('CODE 23 March holdout turns reproduce under forward and reverse playback',()=>{
  const {replay,start}=data('code-turns');
  const budget={G06:2.06,G31:3.76,E11:.002,E36:.265};
  assert.deepEqual(Object.keys(replay).sort(),Object.keys(budget).sort());
  for(const [prn,{kind,p,samples}] of Object.entries(replay)){
    function check(rows){
      const at=yawTrack(p,start,prn);
      let peak=0,turns=0;
      const values=new Map();
      for(const [idx,...reference] of rows){
        const t=start+idx*30000;
        const r=profileAt(kind,t,at(t),geometricSun,null,at);
        const error=angle(reference,r.reference);
        assert.ok(Number.isFinite(error));
        peak=Math.max(error,peak);
        if(r.navigation.mode&&!r.navigation.approximate)turns++;
        values.set(idx,r.navigation);
      }
      assert.ok(turns>50,prn+' '+turns);
      assert.ok(peak<budget[prn],prn+' '+peak);
      return values;
    }
    const forward=check(samples),reverse=check([...samples].reverse());
    for(const [idx,value] of forward)assert.deepEqual(reverse.get(idx),value,prn+' '+idx);
  }
});
