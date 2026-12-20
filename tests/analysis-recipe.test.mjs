import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as library from 'satellite.js';
import {analysisRecipe,applyActions,createScenario,newEngine,compileExtension,commandFor} from '../analysis.mjs';
import {validateScenario} from '../public/scenarios.mjs';
import {registry} from '../public/studio-registry.mjs';
import {analysisDraft,publishAnalysis} from '../public/studio-fields.mjs';
import {transferFixture} from './published-fixture.mjs';

const {p,delay,sigma}=transferFixture(),r=registry(p);
const fresh=()=>createScenario({name:'Destination',start:1000,end:121000,workspace:{},lab:{}});
const replay=(source,id,target=fresh(),opts)=>applyActions(target,
  JSON.parse(JSON.stringify(analysisRecipe(source,id,opts).document))).project;

test('a single command replays mixed RF, frozen clock and gated calculations without unrelated site data',()=>{
  const draft=analysisDraft(p,r.graph);
  const view=draft.view({kind:'line',name:'Conservative latency',interval:'view',step:10},
    {node:r.items.get(delay)},{node:r.items.get(sigma)});
  const {project,id}=publishAnalysis(draft,view,'formula',{formula:'a + 3*b',outputUnit:'ms',policy:'checked'});
  project.targets.push({...p.targets[0],id:'hidden',label:'Private pad'});
  const target=fresh();
  const result=applyActions(project,{version:1,commands:[{action:'recipe',id}]});
  assert.equal(result.changed,false);
  const {document,summary}=result.responses[0];
  assert.equal(summary.publications,1);
  assert.equal(summary.locations,1);
  assert.ok(!JSON.stringify(document).includes('Private pad'));
  const q=applyActions(target,document).project;
  assert.equal(q.id,target.id);assert.equal(q.name,'Destination');
  assert.equal(q.start,p.start);assert.equal(q.epoch,p.epoch??p.start);
  assert.deepEqual(q.workspace.views,target.workspace.views);
  const intervals=src=>newEngine(library).run(src,{id:'view',mode:'intervals',stepSeconds:10}).yes;
  const yes=intervals(project);
  assert.ok(yes.length);assert.deepEqual(intervals(q),yes);
  const value=(src,time)=>newEngine(library).run(src,{id,mode:'at',time}).value;
  for(const {start,end} of yes){
    const t=Math.floor((start+end)/2);
    assert.ok(Number.isFinite(value(q,t)));
    assert.equal(value(q,t),value(project,t));
  }
  assert.deepEqual(applyActions(q,document).project,q);
});

test('replay includes PNT clocks and receiver, retaining settings and excluding irrelevant studies',()=>{
  const q=replay(p,'@pnt:space');
  const study=p.workspace.pnt.studies.find(s=>s.id==='space');
  assert.deepEqual(q.workspace.pnt.studies,[study]);
  assert.deepEqual(q.workspace.pnt.clocks.map(c=>c.id).sort(),[study.local,study.reference].sort());
  assert.equal(q.records.length,1);
  assert.equal(q.lab.nodes.length,0);
  assert.equal(q.workspace.pnt.active,study.id);
});

test('replay preserves authored limits, refuses conflicting identities, and supports explicit destination timing',()=>{
  const settings={'point:station':{mask:13,maxRangeKm:7500}};
  const src=validateScenario({...p,workspace:{...p.workspace,constraints:settings}});
  const q=replay(src,'view');
  assert.deepEqual(q.workspace.constraints,settings);
  const alt=structuredClone(q);
  alt.targets[0].label='Other site';
  assert.throws(()=>replay(src,'view',alt),/Conflicting input/);
  assert.equal(alt.targets[0].label,'Other site');
  assert.throws(()=>replay(p,'view',q),/Conflicting constraints/);
  q.mask+=.1;
  assert.throws(()=>replay(src,'view',q),/destination clock/);
  assert.equal(replay(src,'view',q,{clock:'destination'}).mask,q.mask);
  const doc=analysisRecipe(src,'view').document;
  doc.commands[0].spec.inputs.targets=[];
  assert.throws(()=>applyActions(fresh(),doc),/missing|reference|uses|target|input/i);
  assert.throws(()=>analysisRecipe(src,'@scenario'),/Choose a scenario object/);
});

test('implicit membership is protected in both directions, and more than 64 independent definitions round-trip',()=>{
  const src=validateScenario({...p,coverageDefinitions:Array.from({length:80},(_,i)=>({id:'c'+i,name:'Group '+i}))});
  assert.equal(src.coverageDefinitions.length,80);
  const installed=replay(src,'coverage:c79');
  assert.deepEqual(installed.coverageDefinitions,[src.coverageDefinitions[79]]);
  const other=validateScenario({...p,lab:{},workspace:{},records:[],selectedId:null,
    targets:[{...p.targets[0],id:'extra'}],targetIndex:0});
  assert.throws(()=>replay(src,'coverage:c79',other),/membership/);
  assert.throws(()=>replay(other,'point:extra',installed),/membership/);
});

test('measurement nulls and nested provider validity agree between preview, registry, replay and calculation',()=>{
  const raw=JSON.parse(readFileSync(new URL('../examples/cryocooler.extension.json',import.meta.url),'utf8'));
  const series=raw.providers.find(v=>v.kind==='series');
  series.from=raw.from+1000;series.until=raw.until-1000;
  series.samples[1][1]=null;
  const preview=compileExtension(raw,{previewTime:raw.from+600000});
  const src=applyActions(createScenario({start:raw.from,end:raw.until}),preview.document).project;
  const q=replay(src,'cold-demand'),index=registry(q);
  const heat=index.items.get('cold-heat');
  assert.deepEqual(commandFor(heat).commands[0].spec.samples,series.samples);
  const event=index.provider('cold-demand');
  assert.deepEqual([event.start,event.end],[series.from,series.until]);
  const engine=newEngine(library);
  for(const item of preview.preview){
    assert.equal(item.value,null);
    assert.equal(engine.run(q,{id:item.id,time:raw.from+600000,mode:'at'}).value,null);
  }
});

test('a report carries interval policy and a map carries all height layers across replay',()=>{
  const report={id:'history',name:'Delay in view',stepSeconds:45,channels:[delay,sigma],
    selection:{eventStep:12,intervalId:'view'}};
  const grid={id:'field',component:delay,pointId:'point:station',name:'Vertical profile',
    heights:Array.from({length:100},(_,i)=>i/10),stat:'instant',stepSeconds:20,
    south:12,north:12,west:4,east:4,spacing:.1};
  const src=validateScenario({...p,lab:{...p.lab,reports:[report],grids:[grid]}});
  const reportProject=replay(src,'history'),gridProject=replay(src,'field');
  assert.deepEqual(reportProject.lab.reports[0],report);
  assert.equal(reportProject.lab.grids.length,0);
  assert.equal(gridProject.lab.reports.length,0);
  assert.deepEqual(gridProject.lab.grids[0],grid);
  const data=q=>newEngine(library).run(q,{id:'history'});
  const rows=data(src);
  assert.ok(rows.times.length>0);assert.deepEqual(data(reportProject),rows);
});
