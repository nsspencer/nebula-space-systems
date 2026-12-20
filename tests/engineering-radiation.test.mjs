import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {runCases} from '../public/radiation-model.mjs';
import {radiationDefaults,runEngineeringRadiation,radiationMatches} from '../public/engineering-radiation.mjs';
import {qualificationDose,qualificationDefaults} from '../public/engineering-qualification.mjs';
import {engineeringFixture,runMission,checkEngineering} from '../public/engineering-mission.mjs';

function prepare(t){
  const old=globalThis.Worker;
  const workers=[];
  // Only the browser postMessage boundary is replaced. The exact same
  // solver, response data, flight code and radiation maps are exercised.
  globalThis.Worker=class{
    constructor(path,opts){
      assert.equal(path,'/radiation-worker.mjs');assert.equal(opts.type,'module');workers.push(this);
    }
    postMessage(input){
      const {id,project,records,settings,refine}=structuredClone(input);
      assert.deepEqual(Object.keys(project),['start','end']);
      assert.equal(records.length,1);
      const send=data=>!this.stopped&&this.onmessage({data:{id,...data}});
      runCases(project,records,settings,lib,(progress,label)=>send({progress,label}),refine)
        .then(result=>send({result})).catch(e=>send({error:e.message}));
    }
    terminate(){this.stopped=true;}
  };
  t.after(()=>{if(old==null)delete globalThis.Worker;else globalThis.Worker=old;});
  const p=pntExample();
  return {p,id:p.records[0][0],s:radiationDefaults(),workers};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,'Expected '+a+' near '+b);
test('Meridian orbit doses stay local to the sampled interval until annualization is requested',async t=>{
  const {p,id,s,workers}=prepare(t),progress=[];
  const a=await runEngineeringRadiation(p,id,s,{progress:x=>progress.push(x)});
  assert.equal(a.samples,240);assert.equal(a.durationS,14400);assert.equal(a.halfStepS,30);
  assert.equal(a.doseKradPerYear,null);assert.ok(a.validated&&a.arcKrad>0);
  near(a.arcKrad,.0836214965721895/1000);
  near(a.arcKrad,a.electronKrad+a.bremsKrad+a.protonKrad);
  near(a.stepDifferencePct,-.7420499254250308);
  assert.match(a.warnings,/Less than a day/);assert.match(a.scope,/AE8/);
  assert.equal(progress.at(-1),1);
  s.annualize=true;
  const b=await runEngineeringRadiation(p,id,s);
  near(b.doseKradPerYear,a.arcKrad*365.25*6);
  const life=qualificationDose(qualificationDefaults(),{environment:{designYears:3,doseKradPerYear:b.doseKradPerYear,shieldFactor:1}});
  near(life.integratedKrad,3*b.doseKradPerYear);
  assert.ok(workers.every(w=>w.stopped));
});
test('Dose evidence follows the selected trajectory, settings and actual returned values',async t=>{
  const {p,id,s}=prepare(t);
  const a=await runEngineeringRadiation(p,id,s);
  const worker={start:p.start,end:p.end,records:p.records,targets:[],workspace:{radiation:{}}};
  assert.ok(radiationMatches(worker,id,s,JSON.parse(JSON.stringify(a))));
  assert.ok(!radiationMatches(worker,id,{...s,aluminumMm:5},a));
  assert.ok(!radiationMatches(worker,id,s,{...a,doseKradPerYear:1}));
  worker.records[0][2]+=1000;
  assert.ok(!radiationMatches(worker,id,s,a));
});
test('Failed convergence blocks dose transfer, invalid orbit intervals fail and cancellation cleans up',async t=>{
  const {p,id,s,workers}=prepare(t);
  const a=await runEngineeringRadiation(p,id,{...s,annualize:true,maxStepDifferencePct:.01});
  assert.equal(a.doseKradPerYear,null);assert.ok(!a.validated);
  await assert.rejects(runEngineeringRadiation(p,id,{...s,durationS:14401}),/inside the scenario/);
  await assert.rejects(runEngineeringRadiation(p,id,{...s,aluminumMm:0}),/aluminum/);
  const abort=new AbortController(),pending=runEngineeringRadiation(p,id,s,{signal:abort.signal});
  abort.abort();await assert.rejects(pending,{name:'AbortError'});
  assert.ok(workers.every(w=>w.stopped));
});
test('Explicit saved mission spectra use only their declared life and track source edits',async t=>{
  const {p,id,s}=prepare(t);s.beltModel='saved fluence';
  await assert.rejects(runEngineeringRadiation(p,id,s),/Save an external/);
  const saved={model:'import',source:'Test only',life:3,
    electron:'0.05,1e11\n0.4,1e10\n1,2e9\n7,1e8',
    proton:'0.1,1e9\n1,1e9\n10,2e8\n100,1e7\n300,1e6'};
  p.workspace.radiation={[id]:saved};
  const a=await runEngineeringRadiation(p,id,s);
  assert.equal(a.samples,0);assert.equal(a.startUtc,null);
  assert.equal(a.lifeYears,3);assert.equal(a.halfStepS,null);
  assert.ok(a.arcKrad>0);near(a.arcKrad,3*a.doseKradPerYear);
  assert.ok(radiationMatches(p,id,s,a));saved.source='Revision B';
  assert.ok(!radiationMatches(p,id,s,a));
  saved.life=0;await assert.rejects(runEngineeringRadiation(p,id,s),/life/);
  saved.life=3;saved.solar='king';await assert.rejects(runEngineeringRadiation(p,id,s),/solar events off/);
});
test('Meridian applies a transported shielded rate once and rejects stale or doubly shielded evidence',async t=>{
  const {p,id,s}=prepare(t),c=engineeringFixture(p,id);
  c.exposure={...s,annualize:true};
  c.operations.timing.durationS=120;
  const result=await runEngineeringRadiation(p,id,c.exposure);
  c.appliedDose={result};
  c.operations.environment.doseKradPerYear=result.doseKradPerYear;
  const run=runMission(p,c,lib);
  near(run.metrics.doseKrad,result.doseKradPerYear*c.operations.environment.designYears);
  near(run.metrics.projectedMissionDoseKrad,run.metrics.doseKrad);
  c.operations.environment.shieldFactor=.5;
  assert.throws(()=>checkEngineering(p,c),/Exposure inputs changed/);
  c.operations.environment.shieldFactor=1;c.exposure.aluminumMm=3;
  assert.throws(()=>checkEngineering(p,c),/stale/);
});
