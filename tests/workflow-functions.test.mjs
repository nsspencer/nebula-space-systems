import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {validateWorkflow,workflowRunner} from '../public/automation-workflow.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {inputTable} from '../public/report-input.mjs';
import {automationTools} from '../public/automation-tools.mjs';
import {chartSpec} from '../public/agent-camera.mjs';

const ref=$ref=>({$ref}),op=($op,...args)=>({$op,args}),call=($call,...args)=>({$call,args});
const plan=(value,functions={})=>({version:2,functions,steps:[{id:'result',value}]});
const jsonCopy=value=>JSON.parse(JSON.stringify(value));

test('the published recipe sends a calibrated typed series through the live workflow API and respects Follow agent',async t=>{
  const docs=await readFile(new URL('../docs/agent-platform/FORMULAS.md',import.meta.url),'utf8');
  const document=JSON.parse(docs.split('```json')[1].split('```')[0]);
  const show=JSON.parse(docs.split('```json')[2].split('```')[0]);
  const schema=automationTools().find(tool=>tool.name==='of_workflow').inputSchema.properties.document;
  assert.ok(schema.properties.functions.additionalProperties.properties.formula);
  let follow=false,shown;
  const session=createAutomationSession({grants:['read','run','write'],
    live:{mode:'live',read:()=>({}),follow:()=>follow,subscribe:()=>()=>{},
      async view(args,{job,guard,page}){
        guard();
        shown={window:args.window,view:job.input.view,chart:chartSpec(job.output.table,args),...await page({})};
      }},
    // Run the same typed table engine used by the browser's design worker.
    worker:async({type,definition,attachments},signal,publish)=>{
      signal.throwIfAborted();
      assert.equal(type,'design');
      const sources=definition.sources.map(({id},i)=>inputTable(attachments[i].dataset,id));
      return analyzeTables({sources,spec:definition.spec},publish);
    }
  });
  t.after(()=>session.close());
  const invoke=async args=>{
    const reply=await session.call('of_workflow',args);
    assert.ok(reply.ok,JSON.stringify(reply.error));
    return reply.data;
  };
  async function run(document){
    const {id}=await invoke({mode:'start',document:jsonCopy(document)});
    const deadline=Date.now()+3000;
    let status;
    do{
      await sleep(10);
      status=await invoke({mode:'status',id});
    }while(status.state==='running'&&Date.now()<deadline);
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    return id;
  }
  assert.deepEqual((await invoke({mode:'validate',document})).tools,['of_design','of_results']);
  const id=await run(document);
  const result=async step=>(await invoke({mode:'result',step,id})).data;
  const series=await result('series');
  assert.deepEqual(series,[{seconds:0,watts:4},{seconds:2,watts:6},{seconds:3,watts:7}]);
  assert.equal(await result('check'),17);
  const args={jobId:(await result('plot')).id,window:'plot'};
  assert.equal((await session.call('of_view',args)).error.code,'VIEW_CONTROL');
  assert.equal(shown,undefined);
  follow=true;
  await run({...document,steps:[...document.steps,show]});
  assert.equal(shown.window,'plot');
  assert.equal(shown.chart.x.id,'seconds');
  assert.equal(shown.chart.series[0].field.id,'watts');
  assert.equal(shown.chart.series[0].stroke,'points');
  assert.equal(shown.view.x,'seconds');
  assert.deepEqual(shown.view.series,['watts']);
  assert.deepEqual(shown.rows,series);
  assert.deepEqual(shown.summary.table.columns.map(c=>c.unit),['s','W']);
  const saved=jsonCopy(session.inspectLocal().workflows.runs.find(r=>r.id===id));
  assert.deepEqual(saved.document,document);
});

test('nested functions keep explicit inputs, loop scope and forward dependencies across checkpoint JSON',async()=>{
  const doc=plan(op('map',ref('source.data'),call('score',ref('item'),ref('index'),ref('offset.data'))),{
    score:{params:['row','i','bias'],value:op('add',ref('bias'),op('reduce',ref('row'),ref('i'),
      op('add',ref('acc'),call('squared',ref('item')))))},
    squared:{params:['x'],formula:'x^2'}
  });
  doc.steps.push({id:'source',value:[[2,3],[],[5]]},{id:'offset',value:1});
  assert.deepEqual(validateWorkflow(doc).plan.at(-1).after,['source','offset']);
  const runner=workflowRunner(doc,{});
  await runner.step();
  const restored=workflowRunner(jsonCopy(doc),{},()=>{},{checkpoint:jsonCopy(runner.snapshot())});
  await restored.run();
  assert.deepEqual(restored.result('result').data,[14,2,28]);
});

test('numeric functions match Workbench degrees, explicit time and missing samples',async()=>{
  const functions={sample:{params:['t','angle'],formula:'t + sin(angle)'},
    inverse:{params:['x'],formula:'1/x'}};
  const runner=workflowRunner(plan({
    wave:op('map',op('range',0,360,90),call('sample',ref('index'),ref('item'))),
    inverse:op('map',[2,0,null],call('inverse',ref('item'))),
    magnitude:op('hypot',3,4),angle:op('atan2',1,0),limit:op('clamp',8,1,4),
    project:op('map',[{'sat.x':1},{}],op('coalesce',op('get',ref('item'),'sat.x'),0)),
    combined:op('concat',op('slice',[0,1,2],1,3),op('range',4,0,-2)),
    count:op('length',op('range',0.1,0.4,0.1)),
    fallback:op('coalesce',0,op('div',1,0)),
    first:op('reduce',[],false,ref('item'))
  },functions),{});
  await runner.run();
  assert.deepEqual(runner.result('result').data,{wave:[0,2,2,2],inverse:[0.5,null,null],magnitude:5,angle:90,
    limit:4,project:[1,0],combined:[1,2,4,2],count:3,fallback:0,first:false});
});

test('functions fail validation for invalid names, unsafe paths, cycles, hidden dependencies and wrong arity',()=>{
  const fn={params:['x'],value:ref('x')};
  for(const functions of [
    {foo:{params:[],formula:'t+2'}},{foo:{params:[],formula:'globalThis.alert()'}},
    {foo:{params:[],value:ref('parameters.secret')}},{foo:{params:['x','x'],value:0}},
    {foo:{params:['constructor'],value:0}},{constructor:fn},{foo:{...fn,formula:'x'}},
    {foo:{...fn,value:call('bar')},bar:{params:[],value:op('if',false,call('foo',1),0)}},
    {foo:{...fn,value:op('map',[],ref('item.prototype'))}},
    {foo:{...fn,value:call('missing')}},{foo:{params:[]}}
  ])assert.throws(()=>validateWorkflow(plan(0,functions)));
  for(const value of [call('foo'),call('unknown'),op('map',[],ref('acc')),op('filter',[],ref('unknown')),
    op('reduce',ref('item'),0,ref('acc')),op('if',true,0,call('foo',1,2)),{...call('foo',0),tool:'of_new'}])
    assert.throws(()=>validateWorkflow(plan(value,{foo:fn})),/Step 1/);
  assert.throws(()=>validateWorkflow({...plan(0,{foo:fn}),version:1}),/unknown field/);
});

test('fetched data stays inert and runtime guards reject invalid types, expansion and unsafe access',async()=>{
  const doc=plan(op('map',ref('parameters.rows'),ref('item')));
  doc.parameters={rows:[call('missing'),op('eval','x'),ref('secret')]};
  const runner=workflowRunner(doc,{});
  await runner.run();
  assert.deepEqual(runner.result('result').data,doc.parameters.rows);
  for(const [value,why] of [
    [op('filter',[1],ref('item')),/boolean/],[op('get',{},'constructor'),/field name/],
    [op('range',0,5,0),/nonzero/],[op('range',0,1e12,1),/budget/],
    [op('reduce',op('range',0,98,1),0,[ref('acc')]),/deeply nested/]
  ])await assert.rejects(workflowRunner(plan(value),{}).run(),why);
});
