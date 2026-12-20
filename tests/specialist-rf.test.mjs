import test from 'node:test';
import assert from 'node:assert/strict';
import {createScenario,applyActions} from '../analysis.mjs';
import {scenario,setup,settings,epoch} from './rf-automation-case.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {specialistPlan} from '../public/specialist-state.mjs';
import {specialistSources} from '../public/specialist-dispatch.mjs';
import {rfAdapters,bookingHistory} from '../public/specialist-rf.mjs';
import {studyFields,studySamples} from '../public/study-outputs.mjs';
import {measurementAt,parseMeasurements} from '../public/measurement-data.mjs';

const spectrum={id:'rf-spectrum',source:'@spectrum'},ops={id:'rf-operations',source:'@rfOperations'};
const campaign={id:'rf-campaign',source:'@rfOperations'},sweep={id:'rf-study',source:'@rfStudy'};
const plan=(p,r)=>specialistPlan(p,buildGraph(p),r);
const revision=(p,r)=>plan(p,r).run.revision;
function project(){
  const p=applyActions(createScenario(scenario),{version:1,commands:setup}).project;
  const c=settings(rfPaths(p)),times={start:p.start+1000,end:p.end};
  p.workspace={spectrum:c.spectrum,rfOperations:{...c.operations,...times},rfStudy:{...c.study,...times}};
  return p;
}
test('RF plans track their own paths, effective settings, receiver gates and immutable center epoch',()=>{
  const p=project(),base=revision(p,spectrum);
  assert.equal(specialistSources(p).filter(row=>row.id.startsWith('rf-')).length,4);
  assert.equal(base,revision(p,{...spectrum,at:epoch+30000}));
  assert.notEqual(base,revision(p,{...spectrum,at:epoch+5000}));
  p.time=epoch+15000;p.workspace.spectrum.range=17;
  assert.equal(base,revision(p,spectrum));
  const nominal=revision(p,ops),mc=revision(p,campaign),design=revision(p,sweep);
  p.workspace.rfOperations.draws=31;
  assert.equal(nominal,revision(p,ops));
  assert.notEqual(mc,revision(p,campaign));
  p.workspace.rfOperations.draws=8;
  p.workspace.rfOperations.missingPct=50;
  assert.equal(mc,revision(p,campaign));
  assert.notEqual(nominal,revision(p,ops));
  p.workspace.rfOperations.missingPct=0;
  const deps=plan(p,ops).run.dependencies.map(d=>d.id);
  assert.ok(deps.includes(p.workspace.rfOperations.gate));
  assert.ok(deps.some(k=>k.endsWith('hop1-geometry')));
  assert.ok(!deps.includes('sat:3000000702'));
  p.targets.find(t=>t.id==='field').latitude+=.25;
  assert.notEqual(nominal,revision(p,ops));
  assert.equal(base,revision(p,spectrum));
  assert.equal(design,revision(p,sweep));
  p.targets.find(t=>t.id==='gs').longitude+=.25;
  assert.notEqual(base,revision(p,spectrum));
  assert.notEqual(design,revision(p,sweep));
  assert.throws(()=>plan(p,{...ops,at:epoch}),/saved study/);
  assert.throws(()=>plan(p,{...spectrum,at:epoch-1}),/spectrum center/);
  assert.throws(()=>plan(p,{...spectrum,source:'@rfOperations'}),/Apply/);
  p.workspace.rfOperations.gate='not-found';
  assert.throws(()=>plan(p,ops),/constraint/);
});
test('Receiver lock states switch at exact UTC cuts, preserve the final valid millisecond and do not fill an ephemeris gap',()=>{
  const rows=bookingHistory([
    {code:'setup',start:2,end:4,channel:1},{code:'locked',start:4,end:10,channel:1},
    {code:'missing',start:10,end:14},{code:'rejected',start:14,end:17},{code:'locked',start:17,end:18,channel:2}
  ]);
  const run=plan(project(),ops).run;
  const fields=studyFields(run,[{id:'locks',title:'Test receiver',rows,columns:{locked:['Locked','1','hold'],known:['Known','1','hold']}}]);
  const at=field=>{
    const {params}=field.study.resolve(),data=parseMeasurements(params.csv);
    return t=>measurementAt(data,t,params);
  };
  assert.deepEqual(Array.from({length:19},(_,i)=>at(fields[0])(i)),
    [null,null,0,0,1,1,1,1,1,1,null,null,null,null,0,0,0,1,null]);
  assert.equal(at(fields[1])(11),0);
});
test('Retuned bins cannot silently rebind. Empty RF samples stay null, never zero or extrapolated',()=>{
  const p=project(),times=[epoch,epoch+2000,epoch+4000];
  function result(){
    const spec=plan(p,spectrum),{bins}=spec.run.settings.axis;
    const data=new Float32Array(bins*times.length).fill(NaN);
    data[0]=-95;data[2*bins]=-92;
    const frames=times.map((time,i)=>i===1?{time,missing:true}:{time,peak:-92,peakBin:0});
    return studyFields(spec.run,rfAdapters[spectrum.id].batches({grid:{times,data},frames},spec));
  }
  const [first,absent]=result().filter(field=>field.study.metadata.quantity.startsWith('bin/'));
  assert.equal(studySamples(first).at(1).value,null);
  assert.throws(()=>absent.study.resolve(),/no numeric samples/);
  const {params}=first.study.resolve(),data=parseMeasurements(params.csv);
  assert.equal(measurementAt(data,epoch+1000,params),null);
  assert.equal(measurementAt(data,epoch+4001,params),null);
  p.workspace.spectrum.centerMHz+=100;
  assert.ok(!result().some(f=>f.study.metadata.quantity===first.study.metadata.quantity));
});
test('Applied level identifiers survive reordering without replacing the baseline. Summary spans come from the study',()=>{
  const p=project(),spec=plan(p,sweep),c=spec.input.settings;
  const result={settings:c,seconds:59,rows:[5,10,1].map(value=>({value,nominal:{seconds:value*2}}))};
  const fields=studyFields(spec.run,rfAdapters[sweep.id].batches(result,spec));
  const row=name=>fields.find(f=>f.study.metadata.quantity===name);
  const ten=row('level/txPowerW/10/nominalS');
  assert.equal(ten.study.metadata.start,c.start);
  assert.equal(studySamples(ten).at(0).value,20);
  assert.equal(studySamples(row('baseline/txPowerW/nominalS')).at(0).value,10);
});
