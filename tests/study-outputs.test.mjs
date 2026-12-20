import test from 'node:test';
import assert from 'node:assert/strict';
import {applyActions,studyFields} from '../analysis.mjs';
import {packStudyFields} from '../public/study-outputs.mjs';
import {studyRun} from '../public/run-manifest.mjs';
import {pntExample} from '../public/pnt-example.mjs';
import {measurementAt,parseMeasurements} from '../public/measurement-data.mjs';
import {validateScenario} from '../public/scenarios.mjs';
import {registry} from '../public/studio-registry.mjs';
import {materialize} from '../public/studio-catalog.mjs';

function fixture(){
  const p=validateScenario({...pntExample(),lab:{}}),owner='sat:'+p.selectedId;
  const run=studyRun(p,'timing','@experiment',{trial:4},[owner],{referenceOrbit:'Station transfer'});
  const rows=[12,13,null,16,18].map((delay,i)=>({time:p.start+i*1000,delay,locked:delay!=null}));
  const fields=studyFields(run,[{id:'receiver',title:'Clock A',rows,gapSeconds:1,frame:'Receiver',
    columns:{delay:['Delay','ns'],locked:['Tracking','1','hold'],unavailable:['Invalid','1']}},
    {id:'summary',title:'Totals',summary:{lost:1,bad:null},columns:{lost:['Outage','s'],bad:['Missing']}}]);
  return {p,owner,run,rows,fields};
}

test('searching never serializes study samples, and only requested columns cross to the action worker',()=>{
  const {p,owner,run,fields}=fixture();
  const query={version:1,commands:[{action:'providers',query:'timing delay receiver ns'}]};
  const metadata=structuredClone(packStudyFields(fields,query));
  assert.equal(metadata.length,4);
  assert.ok(metadata.every(f=>!f.study.payload));
  const {responses:[[field]]}=applyActions(p,query,metadata);
  assert.equal(field.revision,run.revision);
  assert.equal(field.frame,'Receiver');
  assert.equal(field.key,fields[0].key);
  const document={version:1,commands:[{action:'bindQuantity',key:field.key,owner:field.owner,id:'delay'},
    {action:'bindQuantity',key:fields[3].key,id:'outage'}]};
  assert.equal(applyActions(p,{version:1,commands:[{action:'providers',owner:field.owner}]},metadata).responses[0].length,4);
  assert.throws(()=>applyActions(p,{version:1,commands:[{...document.commands[0],owner}]},fields),/study owner/);
  const payload=structuredClone(packStudyFields(fields,document));
  assert.equal(payload.length,2);
  const {project}=applyActions(p,document,payload);
  assert.equal(p.lab.nodes.length,0);
  assert.equal(project.lab.nodes.length,2);
  const r=registry(validateScenario(JSON.parse(JSON.stringify(project))));
  assert.equal(r.provider('delay').behavior,'frozen samples');
  assert.equal(r.provider('delay').referenceOrbit,'Station transfer');
  assert.equal(r.provider('outage').behavior,'frozen value');
  assert.equal(r.provider('outage').unit,'s');
  assert.equal(r.provider('delay').revision,run.revision);
  assert.deepEqual(Object.keys(project.lab.publications),[run.revision]);
  assert.deepEqual(applyActions(p,document,fields).project.lab,project.lab);
});
test('invalid samples stay missing, booleans remain discrete, reusing a channel keeps edits separate',()=>{
  const {p,fields,rows}=fixture(),lab=p.lab;
  const id=materialize(lab,fields[0]);
  assert.equal(materialize(lab,fields[0]),id);
  const params=lab.nodes[0].params;
  const at=t=>measurementAt(parseMeasurements(params.csv),p.start+t,params);
  assert.equal(at(500),12.5);
  for(const t of [-1,1500,2000,2500,4001])assert.equal(at(t),null);
  materialize(lab,fields[1]);
  const hold=lab.nodes[1].params;
  assert.equal(measurementAt(parseMeasurements(hold.csv),p.start+2500,hold),0);
  params.unit='ms';
  assert.notEqual(materialize(lab,fields[0]),id);
  assert.equal(lab.nodes[0].params.unit,'ms');
  assert.throws(()=>materialize(lab,fields[2]),/no numeric samples/);
  rows[2].time=rows[1].time;
  assert.throws(()=>materialize(lab,fields[0]),/increasing UTC/);
  assert.equal(lab.nodes.length,3);
});

test('exact irregular epochs remain the report clock through conversion, range selection, save and reopen',async()=>{
  const {newEngine,buildGraph}=await import('../public/lab-engine.mjs');
  const {analysisDraft,publishAnalysis}=await import('../public/studio-fields.mjs');
  const engine=newEngine(await import('satellite.js'));
  const {p,run}=fixture();
  const stamps=[0,101,113,6007].map(dt=>p.start+dt);
  const [raw]=studyFields(run,[{id:'fit',title:'Reference',rows:stamps.map((time,i)=>({time,x:i+1})),
    columns:{x:['X','m','exact']}}]);
  const d=analysisDraft(p,buildGraph(p));
  const view=d.view({name:'Irregular samples',kind:'line',step:7,unit:'km',sampling:'y',
    start:p.start+60,end:p.start+30000},raw);
  const expect=v=>{
    assert.notEqual(v.report.selection.timeId,v.definition.y);
    const data=engine.run(v.transient,{id:v.report.id});
    assert.deepEqual(data.times,stamps.slice(1));
    assert.deepEqual(data.series[0].values,[.002,.003,.004]);
  };
  expect(view);
  const frozen=validateScenario(JSON.parse(JSON.stringify(publishAnalysis(d,view,'save').project)));
  const saved=frozen.workspace.explorations[0],graph=buildGraph(frozen);
  assert.equal(saved.sampling,'y');
  expect(analysisDraft(frozen,graph).view(saved,{node:graph.items.get(saved.y)}));
});
