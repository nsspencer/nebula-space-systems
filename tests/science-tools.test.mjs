import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutomationSession} from '../public/automation-session.mjs';
import {calculationKey,definitionOf} from '../public/science-model.mjs';
import {unpackProject,packProject} from '../public/portable-project.mjs';
const id='signal';
const source='# %% Calibration\nx = 34\n# %% Result\ndef analyze(inputs, parameters):\n    return {"estimate": x + 8}';
const definition={id,name:'Signals',version:1,engine:'python',source,
  parameters:[{id:'period',value:2}],outputs:[{id:'estimate',columns:[{id:'value',unit:'1'}]}]};
function setup(t){
  const s=createAutomationSession({grants:['read','run','write']});
  t.after(()=>s.close());
  const call=async a=>{
    const r=await s.call('of_custom',a);
    assert.ok(r.ok,JSON.stringify(r.error));return r.data;
  };
  const commit=a=>call({...a,revision:s.inspectLocal(false).revision,commit:true});
  return {s,call,commit};
}
test('MCP code review uses declared controls, never grants execution or view permission',async t=>{
  const {s,call,commit}=setup(t);
  await commit({mode:'define',definition});
  const {code}=await call({mode:'code',id,against:'x = 1',highlight:true});
  assert.equal(code.cells.length,2);
  assert.ok(code.diff.length>0);assert.ok(code.tokens.length>0);
  assert.ok((await call({mode:'code',id,source:'parameters["pe'})).code.completions.includes('period'));
  assert.ok((await call({mode:'code',source:'if (['})).code.diagnostics.length);
  assert.equal((await s.call('of_custom',{mode:'show',id})).error.code,'VIEW_CONTROL');
  for(const debug of [{through:80},{watches:['arbitrary()']},{approve:true},{maxEvents:0}]){
    assert.equal((await s.call('of_custom',{mode:'debug',id,debug})).ok,false);
  }
  assert.equal(s.inspectLocal(false).jobs.length,0);
});
test('layout, breakpoints and slice preferences survive a portable project without invalidating numerical outputs',async t=>{
  const {s,commit}=setup(t);
  const editor={layout:'beside',lineNumbers:false,fontSize:16,watches:['x','π'],breakpoints:[2],offset:2,count:3,maxEvents:80};
  await commit({mode:'define',definition});
  await commit({mode:'patch',id,changes:[{op:'set',path:'editor',value:editor}]});
  const {project}=await unpackProject((await packProject(s.snapshot(),{includePrivate:true})).blob);
  const changed=project.science.definitions[0];
  assert.deepEqual(changed.editor,editor);
  assert.equal(calculationKey(changed),calculationKey(definitionOf(definition)));
  for(const settings of [{layout:'hidden'},{fontSize:1},{breakpoints:[-1]},{watches:['window.x']},{approve:true}]){
    assert.throws(()=>definitionOf({...definition,editor:settings}));
  }
});
