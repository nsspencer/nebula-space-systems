import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {transferFixture} from './published-fixture.mjs';
import {applyActions} from '../public/analysis-api.mjs';
import {registry} from '../public/studio-registry.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {captureRun} from '../public/run-manifest.mjs';
import {publishResultColumn} from '../public/result-channel.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';

const {p,delay,sigma}=transferFixture(),r=registry(p);
const owner='sat:'+p.selectedId,partner='point:station',api=commands=>applyActions(p,{version:1,commands},library);
test('one catalog lists new fields and prior studies, scripts bind the exact field chosen by the GUI',()=>{
  const entries=api([{action:'providers',owner,partner}]).responses[0];
  for(const id of [delay,sigma])assert.ok(entries.some(d=>d.id===id));
  assert.equal(new Set(entries.map(d=>d.key)).size,entries.length);
  assert.ok(entries.every(d=>d.type&&d.behavior&&d.revision&&d.interpolation&&Number.isFinite(d.start+d.end)));
  const choice=entries.find(f=>f.operation==='range'&&f.key.startsWith('field:'));
  assert.ok(choice);
  const {project}=api([{action:'bindQuantity',owner,partner,id:'measuredRange',key:choice.key}]);
  const obj=project.lab.nodes.find(n=>n.id==='measuredRange');
  assert.deepEqual(obj.refs,{from:owner,to:partner});
  assert.equal(obj.op,'range');
});
const data=[['Offset','Time delay'],[1,3],[0,0],[2,null],[4,5],[4,5],[5,7]];
const source={title:'Link history',metadata:{run:captureRun(p,r.graph,delay,{})},units:['s','ms'],data};
const options={scale:'seconds',column:1,id:'sampled',interpolation:'linear'};
test('freeze raw values with nested provenance, preserve holes, exact zero and interpolation across save and reopen',async()=>{
  const result=publishResultColumn(p,source,options);
  const {project}=await unpackProject((await packProject(result.project,{includePrivate:true})).blob);
  const frozen=registry(project).provider('sampled');
  assert.equal(frozen.behavior,'frozen samples');
  assert.equal(frozen.unit,'ms');
  assert.equal(JSON.parse(project.lab.publications[frozen.revision].inputs).run.revision,source.metadata.run.revision);
  const engine=newEngine(library),at=s=>engine.run(project,{mode:'at',id:'sampled',time:p.start+s*1000}).value;
  assert.deepEqual([0,.5,1,1.5,2,3,4,4.5,6].map(at),[0,1.5,3,null,null,null,5,6,null]);
  assert.equal(p.lab.nodes.find(n=>n.id==='sampled'),undefined);
});
test('no silent coercion, unit substitution, duplicate-time averaging or zero filling',()=>{
  const publish=(opts={},rows=data)=>publishResultColumn(p,{...source,data:rows},{...options,...opts});
  assert.throws(()=>publish({unit:'s'}),/original unit/);
  assert.throws(()=>publish({},[...data,[1,11]]),/Conflicting/);
  assert.throws(()=>publish({},[...data,[12,'nominal']]),/Non-numeric/);
  assert.throws(()=>publish({scale:'utc'}),/Invalid time/);
  const {project}=publish({scale:'constant',row:1});
  assert.equal(registry(project).provider('sampled').behavior,'frozen value');
  assert.equal(newEngine(library).run(project,{id:'sampled',mode:'at',time:p.end}).value,0);
});
