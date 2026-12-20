import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {transferFixture} from './published-fixture.mjs';
import {applyActions} from '../public/analysis-api.mjs';
import {registry} from '../public/studio-registry.mjs';
import {analysisDraft,publishAnalysis} from '../public/studio-fields.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {captureRun} from '../public/run-manifest.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';
import {providerChannel} from '../public/analysis-providers.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';
const {p,delay,sigma}=transferFixture(),r=registry(p);
test('searchable PNT publication survives file round trip and upstream edits, identifies a changed copy',async()=>{
  const {responses:[list]}=applyActions(p,{version:1,commands:[{action:'providers',query:'pnt ns frozen'}]},library);
  const primary=list.find(v=>v.id===sigma);
  assert.equal(primary.interpolation,'linear');
  assert.ok(primary.end>primary.start);
  const {project}=await unpackProject((await packProject(p,{includePrivate:true})).blob);
  project.targets[0].latitude+=1;
  const current=registry(project);
  assert.deepEqual(current.provider(sigma),primary);
  const impact=current.impact('point:station');
  assert.ok(impact.preserved.some(x=>x.id===sigma&&!x.modified));
  assert.ok(impact.affected.some(x=>x.id==='relay'));
  assert.ok(!impact.affected.some(x=>x.id===sigma));
  assert.equal(Object.keys(project.lab.publications).length,1);
  project.lab.nodes.find(n=>n.id===sigma).params.gapSeconds=5;
  assert.equal(registry(project).provider(sigma).behavior,'edited copy');
});
test('RF delay plus three clock sigmas is in ms only within access, and rejects a length unit',()=>{
  function formula(outputUnit){
    const draft=analysisDraft(p,r.graph);
    const prepared=draft.view({kind:'line',name:'Conservative latency',interval:'view',step:10},
      {node:r.items.get(delay)},{node:r.items.get(sigma)});
    return publishAnalysis(draft,prepared,'formula',{formula:'a + 3*b',outputUnit,policy:'checked'});
  }
  assert.throws(()=>formula('km'),/unit|dimension|convert|incompatible/i);
  const {project,id}=formula('ms');
  const graph=buildGraph(project),run=captureRun(project,graph,id,{});
  assert.ok(run.publications[r.provider(sigma).revision].inputs.includes('station'));
  const engine=newEngine(library);
  const times=engine.run(project,{id:'view',mode:'intervals',stepSeconds:5}).yes;
  assert.ok(times.length);
  const at=(id,time)=>engine.run(project,{mode:'at',time,id}).value;
  const t=Math.round((times[0].start+times[0].end)/2);
  assert.ok(at(delay,t)>0&&at(sigma,t)>0);
  assert.ok(Math.abs(at(id,t)-(at(delay,t)+3*at(sigma,t)/1e6))<1e-12);
  assert.equal(at(id,times[0].end+500),null);
  const series=engine.run(project,{id,stepSeconds:30}).series[0],q=series.provenance;
  assert.ok(q.excluded>0&&q.valid>0);
  assert.equal(q.parents[0],r.provider(sigma).revision);
  assert.ok(series.excluded.every(([a,b])=>series.values.slice(a,b).every(v=>v==null)));
  assert.equal(q.valid+q.excluded+q.missing,series.values.length);
  const recipe={method:'grid',dimensions:[{node:'view-limit',key:'value',values:[3,5,10]}],
    metrics:[{node:id,stat:'mean',direction:'min'}],stepSeconds:30,minValid:100};
  const study=solveLabTrade(project,recipe,library);
  assert.ok(study.rows.every(r=>!r.partial&&r.feasible&&Number.isFinite(r.m0)));
  const byLevel=study.rows.toSorted((a,b)=>a.parameters.p0-b.parameters.p0);
  assert.ok(byLevel[0].m0>byLevel[1].m0&&byLevel[1].m0>byLevel[2].m0);
  let area=0,duration=0;
  for(const {start,end} of times){
    for(let t=start;t<end;t+=30000){
      const stop=Math.min(t+30000,end);
      area+=(stop-t)*(at(id,t)+at(id,Math.min(stop,end-1)))/2;
      duration+=stop-t;
    }
  }
  assert.ok(Math.abs(byLevel[1].m0-area/duration)<1e-9);
  const broken=structuredClone(project);
  broken.lab.nodes.find(n=>n.id===sigma).params.gapSeconds=1;
  assert.ok(solveLabTrade(broken,recipe,library).rows.every(r=>r.partial));
});
test('measurement provider can pass the old 150,000-value cutoff',()=>{
  const samples=Array.from({length:150001},(_,i)=>[p.start+i,i]);
  const n=providerChannel({id:'bench',kind:'series',source:'Test clock',revision:'1',unit:'ns',from:p.start,until:p.end,samples});
  assert.ok(n.params.csv.endsWith(',150000'));
});
