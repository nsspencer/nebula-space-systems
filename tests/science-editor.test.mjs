import assert from 'node:assert/strict';
import test from 'node:test';
import {openScience,resourceDefaults,editorDrafts} from '../public/science-editor.mjs';
import {scienceDependencies,traceDependencies} from '../public/science-dependencies.mjs';
import {scienceResources} from '../public/science-resources.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {freshScience,withDefinition,withDataset} from '../public/science-model.mjs';
import {freezeDataset} from '../public/science-data.mjs';
import {fitData,fitExample} from '../public/science-contract.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {planStudy} from '../public/science-study.mjs';
import {studyModes} from '../public/science-study-schema.mjs';
import {importTemplate,portableTemplate} from '../public/science-package-editor.mjs';
import {editorSettings} from '../public/science-code-editor.mjs';

const study={mode:'grid',variables:[{id:'order',min:1,max:3,steps:3}],
  objective:{output:'rms',column:'value',direction:'min'},constraints:[]};
const transform={version:1,id:'usable',name:'Usable samples',engine:'transform',spec:{version:1},
  inputs:[{id:'primary',dataset:'sample'}],outputs:[{id:'history'}]};
const store=()=>{
  const entries=new Map();
  return {entries,getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,value),removeItem:key=>entries.delete(key)};
};
function replace(t,key,value){
  const prior=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{value,configurable:true});
  t.after(()=>{if(prior)Object.defineProperty(globalThis,key,prior);else delete globalThis[key]});
}
function* walk(node){
  yield node;
  for(const child of node.children??[])yield* walk(child);
}
function el(parent,tag,textContent='',cls=''){
  const node={tag,parentElement:parent,textContent,cls,children:[],classList:{add(){},toggle(){}},
    setAttribute(key,value){this[key]=value},addEventListener(){},focus(){},
    setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},
    querySelector(key){return [...walk(this)].find(child=>'.'+child.cls===key)},
    replaceChildren(...items){this.children=items},add(item){this.children.push(item)},
    get valueAsNumber(){return this.value===''?NaN:Number(this.value)}};
  parent?.children.push(node);
  return node;
}

// Run the real editor, live session and native transform with a tiny DOM.
// The only suspended operation in the concurrency tests is worker delivery.
async function desk(t,definition=fitExample(),dataset=fitData()){
  replace(t,'Option',class {constructor(label,value){this.label=label;this.value=value}});
  replace(t,'confirm',()=>true);
  const storage=store();replace(t,'localStorage',storage);
  const science=withDefinition(withDataset(freshScience(),'sample','Observations',await freezeDataset(dataset)),definition);
  let project=createScenario({science}),w;
  const ctx={
    el,get project(){return project},snapshot:()=>structuredClone(project),openTools:()=>[],
    windowFor(){return w={body:el(null,'body'),notice:el(null,'notice')}},
    graph:{items:new Map()},change(next){project=next;w.projectChanged()},
    input:(host,label,key,value,type)=>Object.assign(el(host,'input'),{label,type,value:String(value)}),
    btn:(host,label,click,cls)=>Object.assign(el(host,'button',label,cls),{click}),
    select:(host,label,key,options,value)=>Object.assign(el(host,'select'),{label,value:value??Object.keys(options)[0]})
  };
  const open=()=>openScience(ctx,definition.id);
  await open();
  t.after(()=>w.dispose());
  const control=label=>{
    const node=[...walk(w.body)].find(n=>n.label===label||n['aria-label']===label);
    assert.ok(node,'Missing editor field '+label);return node;
  };
  return {
    storage,get project(){return project},get notice(){return w.notice.textContent},
    elements:()=>[...walk(w.body)],route:target=>w.showTarget(target),
    async until(predicate){
      for(let i=0;i<100;i++){
        const item=[...walk(w.body)].find(predicate);
        if(item)return item;
        await new Promise(resolve=>setImmediate(resolve));
      }
      assert.fail('Expected editor control. Last notice: '+w.notice.textContent);
    },
    change(next){project=next;w.projectChanged()},
    async reopen(roundTrip=false){
      w.dispose();
      if(roundTrip)project=importScenario(exportScenario(project,{includePrivate:true}));
      await open();
    },
    control,
    fill(label,value){
      const field=control(label);
      field.value=String(value);
      for(let n=field;n;n=n.parentElement)n.oninput?.();
      field.onchange?.();
    },
    async click(label){
      const b=[...walk(w.body)].find(n=>n.tag==='button'&&n.textContent===label);
      assert.ok(b,'Missing editor action '+label);
      await b.click();
    }
  };
}

test('unfinished JSON, parameters and resource controls survive tabs, edits and editor reopening without execution',async t=>{
  const d=await desk(t);
  const pending={'Input bindings':'[{','Parameter definitions':'[?!','Output schema':'[{?','Numerical checks':'[unfinished',
    'Python source':'def analyze(' ,'Study specification':'{"variables": [','Seconds':'oops','Memory (MiB)':'128','Output (MiB)':'0.25'};
  for(const [label,value] of Object.entries(pending))d.fill(label,value);
  const check=()=>{for(const [label,value] of Object.entries(pending))assert.equal(d.control(label).value,value,label)};
  await d.click('Library');
  d.change({...d.project,name:'Independent operator edit'});
  await d.click('Definition');
  check();await d.click('Save');assert.match(d.notice,/parameter controls/i);
  await d.reopen();
  check();assert.match(d.notice,/recovered local draft/i);
  assert.equal(d.project.science.runs.length,0);
  assert.ok(![...d.storage.entries.values()].some(v=>/approval|consent|sessionToken|allowHistorical/.test(v)));
  assert.equal(d.project.science.definitions[0].source,fitExample().source);
  await d.click('Discard draft');
  assert.equal(d.control('Python source').value,fitExample().source);
  assert.equal(d.storage.entries.size,0);
});

test('definition save persists an explicit policy, study and exact execution limits in a portable scenario',async t=>{
  const d=await desk(t);
  await d.click('Save');
  const original=d.project.science.definitions[0];
  assert.equal('defaults' in original,false);assert.equal('failurePolicy' in original,false);
  d.fill('Study specification',JSON.stringify(study));
  d.fill('Seconds','12.125');d.fill('Memory (MiB)','128');d.fill('Output (MiB)','0.25');
  d.fill('Failed input checks','block');
  await d.click('Results');await d.click('Definition');await d.click('Save');
  assert.match(d.notice,/saved in this scenario/);
  assert.equal(d.storage.entries.size,0);
  await d.reopen(true);
  const saved=d.project.science.definitions[0];
  assert.deepEqual(saved.defaults,{study,limits:{timeoutMs:12125,memoryMiB:128,outputBytes:262144}});
  assert.equal(saved.failurePolicy,'block');
  assert.deepEqual(JSON.parse(d.control('Study specification').value),study);
  assert.equal(d.control('Failed input checks').value,'block');
  d.fill('Study specification','{');await d.click('Save');
  assert.match(d.notice,/Study/);
  assert.deepEqual(d.project.science.definitions[0],saved);
  await d.click('Clear study');await d.click('Use automatic limits');await d.click('Save');
  assert.equal('defaults' in d.project.science.definitions[0],false);
  assert.equal(d.project.science.runs.length,0);
});

test('a changed definition cannot be overwritten or removed by an older draft, and reload gets the latest edit',async t=>{
  const d=await desk(t);
  d.fill('Python source','invalid unfinished script');
  for(const name of ['Second','Third']){
    d.change({...d.project,science:withDefinition(d.project.science,{...fitExample(),name})});
  }
  await d.click('Save');assert.match(d.notice,/changed elsewhere/);
  assert.equal(d.project.science.definitions[0].name,'Third');
  await d.reopen();
  assert.match(d.notice,/edited elsewhere/);
  await d.click('Reload latest');
  assert.equal(d.control('Name').value,'Third');
});

test('quota failure preserves forms in page memory only, with project separation and no restored authority',()=>{
  const denied=()=>{throw Error('Storage denied')};
  const local=editorDrafts('private-1',denied);
  const payload={baseline:'old',definition:fitExample(),form:{outputs:'['},approval:true,job:'previous'};
  assert.equal(local.save('trend',payload),false);
  const resumed=editorDrafts('private-1',denied).read('trend');
  assert.equal(resumed.form.outputs,'[');
  assert.equal(resumed.approval,undefined);assert.equal(resumed.job,undefined);
  assert.equal(editorDrafts('private-2',denied).read('trend'),undefined);
  local.clear('trend');assert.equal(local.read('trend'),undefined);
  for(const limits of [{seconds:'bad'},{memory:'0.5'},{seconds:'-1'},{output:'0'}])assert.throws(()=>resourceDefaults(limits),/positive/);
});

for(const stale of [false,true])test(stale?'a changed dataset blocks retention of a running job':'an unrelated edit survives retaining a running job',{timeout:6000},async t=>{
  const d=await desk(t,transform);
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  replace(t,'Worker',class {
    terminate(){this.terminated=true}
    async postMessage(data){
      assert.equal(data.type,'transform');
      entered.resolve();
      await release.promise;
      if(this.terminated)return;
      const result=await analyzeTables(data,msg=>this.onmessage({data:{progress:0.8,...msg}}));
      this.onmessage({data:{result}});
    }
  });
  const click=d.click('Save & run');
  await Promise.race([entered.promise,click.then(()=>{throw Error('Worker never started. '+d.notice)})]);
  assert.throws(()=>d.route({id:'usable',tab:'Results'}),{code:'BUSY'});
  let science=withDefinition(d.project.science,fitExample());
  if(stale)science=withDataset(science,'sample','Replacement',await freezeDataset({...fitData(),rows:[[0,0]]}));
  d.change({...d.project,name:'Operator changed the scenario',science});
  release.resolve();
  await click;
  assert.equal(d.project.name,'Operator changed the scenario');
  assert.equal(d.project.science.definitions.length,2);
  assert.equal(d.project.science.runs.length,stale?0:1,d.notice);
  assert.match(d.notice,stale?/changed|historical/i:/retained/i);
});

function displayGraph(focus){
  const order=['analysis:source','wb:detector','wb:unrelated','wb:gate','analysis:forecast','wb:viewer'];
  const nodes=order.map(id=>({id,name:id.slice(id.indexOf(':')+1),kind:id.startsWith('analysis:')?'analysis':'scalar',
    state:'stale',...(id==='wb:detector'||id==='wb:unrelated'?{link:{analysis:'source',output:'rows',column:'value'}}:{})}));
  const edges=[['analysis:source','wb:detector'],['analysis:source','wb:unrelated'],['wb:detector','wb:gate'],
    ['wb:gate','analysis:forecast'],['analysis:forecast','wb:viewer']].map(([from,to])=>({from,to}));
  return {version:1,nodes,edges,order,cycles:[],refresh:['wb:detector','wb:unrelated'],
    effects:focus==='analysis:forecast'?[{id:'wb:viewer',path:[focus,'wb:viewer']}]:[],
    stale:[{id:'analysis:forecast',reason:'An input changed',path:['wb:detector','wb:gate','analysis:forecast']}]};
}
test('dependency trace limits refresh to upstream links, preserves downstream paths and detects a reachable cycle',()=>{
  const graph=displayGraph('analysis:forecast');
  const scope=traceDependencies(graph,'analysis:forecast');
  assert.deepEqual(scope.pending,['wb:detector']);
  assert.deepEqual(scope.inputs,['wb:gate']);assert.deepEqual(scope.consumers,['wb:viewer']);
  assert.deepEqual(scope.impact[0].path,['analysis:forecast','wb:viewer']);
  assert.equal(scope.stale.reason,'An input changed');
  graph.edges.push({from:'wb:gate',to:'analysis:source'});
  graph.cycles.push(['analysis:source','wb:detector','wb:gate','analysis:source']);
  assert.deepEqual(traceDependencies(graph,'analysis:forecast').cycles,graph.cycles);
});

test('graph navigation is passive, refresh requires confirmation and freezing rejects an obsolete preview',async t=>{
  let revision='first',approved=false,intervene=false;
  const body=el(null,'body'),jobs=[],actions=[],warnings=[];
  replace(t,'confirm',()=>approved);
  const ui={
    body,ctx:{el,project:{science:{definitions:[{id:'forecast',engine:'transform'}]}}},
    graphFocus:'analysis:forecast',row:host=>el(host,'div'),
    field:(host,label,value)=>Object.assign(el(host,'input'),{label,value}),
    select:(host,label,options,value)=>Object.assign(el(host,'select'),{label,options,value}),
    revision:()=>revision,notice:v=>warnings.push(v),
    safe:fn=>async(...args)=>{try{return await fn(...args)}catch(e){warnings.push(e.message)}},
    button:(host,label,fn)=>Object.assign(el(host,'button',label),{click:ui.safe(fn)}),
    async sessionCall(args,name,write){
      if(args.mode==='graph')return {graph:displayGraph(args.focus)};
      actions.push({args,write});
      if(intervene&&!args.commit)revision='second';
      return {preview:{id:args.id}};
    },
    run:args=>jobs.push(args)
  };
  const click=async label=>{
    const b=[...walk(body)].find(n=>n.tag==='button'&&n.textContent===label);
    assert.ok(b,'Missing action '+label);await b.click();
  };
  const close=scienceDependencies(ui);t.after(close);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(jobs,[]);assert.deepEqual(actions,[]);
  await click('Refresh affected links');
  assert.deepEqual(jobs,[]);
  approved=true;
  await click('Refresh affected links');
  assert.deepEqual(jobs,[{id:'forecast',refresh:true,revision:'first'}]);
  await click('detector');
  await click('Refresh link');
  assert.deepEqual(jobs[1],{mode:'refresh',id:'detector',revision:'first'});
  await click('Freeze copy');
  assert.deepEqual(actions.map(v=>v.args),[{mode:'detach',id:'detector',revision:'first'},
    {mode:'detach',id:'detector',revision:'first',commit:true}]);
  assert.equal(actions[1].write,true);
  intervene=true;
  await click('Freeze copy');
  assert.equal(actions.length,3);
  assert.match(warnings.at(-1),/scenario changed/);
});

test('Studio graph navigates live quantities and atomically refreshes their saved run and Workbench values',async t=>{
  const d=await desk(t,{...transform,spec:{version:1,aggregates:[{id:'highest',column:'angle',op:'max'}]},
    outputs:[{id:'peak',kind:'scalar',columns:[{id:'highest',unit:'°'}]}]});
  let calculations=0;
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      assert.equal(data.type,'transform');
      calculations++;
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  const {until}=d;
  await d.click('Save & run');
  await until(node=>node.label==='Binding');
  d.fill('Binding','live');d.fill('Quantity ID','latestPeak');
  await d.click('Publish quantity');
  const linked=()=>d.project.lab?.nodes.find(n=>n.id==='latestPeak');
  const first=linked();
  assert.ok(first?.scienceLink,d.notice);assert.equal(first.params.value,19);
  const science=withDataset(d.project.science,'sample','Observed',await freezeDataset({...fitData(),rows:[[0,37]]}));
  d.change({...d.project,science});
  await d.click('Dependencies');
  const toLink=await until(n=>n['data-dependency']==='wb:latestPeak');
  await toLink.click();
  const refresh=await until(n=>n.textContent==='Refresh link');
  assert.equal(calculations,1);
  await refresh.click();
  assert.equal(linked().params.value,37,d.notice);
  assert.notEqual(linked().scienceLink.runId,first.scienceLink.runId);
  assert.equal(linked().scienceLink.runId,d.project.science.runs.at(-1).id);
  const freeze=await until(n=>n.textContent==='Freeze copy');
  await freeze.click();
  assert.equal(linked().scienceLink,undefined,d.notice);
  assert.equal(linked().params.value,37);assert.equal(calculations,2);
});

test('batch size and local checkpoint defaults survive raw recovery and project export, with passive estimates before saving',async t=>{
  const d=await desk(t,{...fitExample(),checks:[],outputs:[{id:'rms',kind:'scalar',columns:[{id:'value',unit:'1'}]}],
    source:'def analyze(inputs, parameters):\n    return {"rms": parameters["order"]}'});
  d.fill('Cases per vector batch','1');d.fill('Checkpoint every','-3');
  d.fill('Study specification',JSON.stringify(study));
  await d.reopen();
  assert.equal(d.control('Cases per vector batch').value,'1');
  assert.equal(d.control('Checkpoint every').value,'-3');
  await d.click('Save');assert.match(d.notice,/Checkpoint interval/);
  d.fill('Checkpoint every','4');await d.click('Save');assert.match(d.notice,/Vector batch size/);
  d.fill('Cases per vector batch','2');
  await d.click('Estimate study');
  assert.match(d.notice,/estimate ready/i);
  assert.ok(d.elements().some(e=>e.textContent==='Batches'));
  assert.equal(d.project.science.runs.length,0);
  assert.equal(d.project.science.definitions[0].vectorBatch,undefined);
  await d.click('Save');await d.reopen(true);
  const original=d.project.science.definitions[0];
  assert.equal(original.vectorBatch,2);assert.equal(original.defaults.checkpointEvery,4);
  assert.equal(d.control('Checkpoint every').value,'4');
  d.fill('Execution','stream');await d.click('Clear study');await d.click('Save');
  assert.equal(d.project.science.definitions[0].vectorBatch,undefined);
  assert.equal(d.project.science.definitions[0].defaults,undefined);
});

test('Execution inspects only metadata, requires explicit resume and checks purge revision before deleting',async t=>{
  let revision='current',approve=false,intervene=false;
  const body=el(null,'body'),calls=[],jobs=[],warnings=[];
  replace(t,'confirm',()=>approve);
  const checkpoint={id:'resume-1',analysis:'fit',name:'Fit',bytes:92,created:0,updated:100,completed:2,total:4,compatible:true,study};
  const ui={
    body,ctx:{el},row:host=>el(host,'div'),
    select:(host,label,options,value)=>Object.assign(el(host,'select'),{label,options,value}),
    revision:()=>revision,notice:v=>warnings.push(v),
    safe:fn=>async(...args)=>{try{return await fn(...args)}catch(e){warnings.push(e.message)}},
    button:(host,label,fn)=>Object.assign(el(host,'button',label),{click:ui.safe(fn)}),
    async sessionCall(args,name,write){
      calls.push({args,write});
      if(args.mode==='list')return {definitions:[],runs:[]};
      if(args.mode==='storage')return {storage:{bytes:92,entries:2,pages:1,persistent:true},
        checkpoints:[checkpoint,{...checkpoint,id:'stale',compatible:false,reason:'Inputs changed'}]};
      assert.equal(args.mode,'purge');
      if(intervene&&!args.commit)revision='obsolete';
      return {preview:checkpoint};
    },
    run:args=>jobs.push(args)
  };
  const button=label=>[...walk(body)].find(n=>n.tag==='button'&&n.textContent===label);
  const close=scienceResources(ui);t.after(close);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls.map(c=>c.args.mode),['list','storage']);
  await button('Resume study').click();assert.deepEqual(jobs,[]);
  approve=true;
  const choose=[...walk(body)].find(n=>n.label==='Checkpoint');
  choose.value='stale';choose.onchange();
  assert.equal(button('Resume study').disabled,true);
  await button('Resume study').click();assert.deepEqual(jobs,[]);
  choose.value=checkpoint.id;choose.onchange();
  await button('Resume study').click();
  assert.deepEqual(jobs,[{mode:'resume',id:checkpoint.id,revision:'current'}]);
  await button('Delete checkpoint').click();
  const committed=calls.filter(c=>c.write);
  assert.deepEqual(committed,[{args:{mode:'purge',id:checkpoint.id,commit:true,revision:'current'},write:true}]);
  intervene=true;
  await button('Clear local cache').click();
  assert.match(warnings.at(-1),/scenario changed/);
  assert.equal(calls.filter(c=>c.write).length,1);
});

test('viewing and explicitly reusing current results skip recomputation and writes',async t=>{
  const d=await desk(t,transform);
  let calculations=0;
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      calculations++;
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  await d.click('Save & run');
  const original=d.project;
  assert.equal(original.science.runs.length,1,d.notice);
  for(const action of ['View saved result','Run with reuse']){
    await d.click('Execution');
    const button=await d.until(n=>n.textContent===action);
    await button.click();
    await d.until(n=>n.tag==='td');
    assert.equal(calculations,1);assert.equal(d.project,original);
  }
  assert.match(d.notice,/Reused the matching/);
});

test('cancel between chunks, reopen Execution and resume only unfinished cases with the original study rows', {timeout:8000},async t=>{
  const definition={...transform,parameters:[{id:'threshold',value:0,min:0,max:4}],
    spec:{version:1,filters:[{column:'seconds',op:'ge',value:{$parameter:'threshold'}}],aggregates:[{id:'accepted',op:'count'}]},
    outputs:[{id:'counts',kind:'scalar',columns:[{id:'accepted',unit:'1'}]}]};
  const grid={mode:'grid',variables:[{id:'threshold',min:0,max:4,steps:5}],
    objective:{output:'counts',column:'accepted',direction:'max'},constraints:[]};
  const d=await desk(t,definition);
  const paused=Promise.withResolvers(),visited=[];
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      const threshold=data.spec.filters[0].value;
      if(visited.length===2&&!this.secondAttempt){
        this.secondAttempt=true;visited.push('interrupted');paused.resolve();return;
      }
      visited.push(threshold);
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  d.fill('Study specification',JSON.stringify(grid));
  d.fill('Checkpoint every','2');
  const execution=d.click('Save & run study');
  await Promise.race([paused.promise,execution.then(()=>{throw Error('Study did not pause. '+d.notice)})]);
  await d.click('Cancel calculation');await execution;
  assert.equal(d.project.science.runs.length,0);
  assert.equal(d.project.science.definitions[0].defaults.checkpointEvery,2);
  await d.reopen();await d.click('Execution');
  const resume=await d.until(n=>n.textContent==='Resume study');
  assert.equal(resume.disabled,false);
  assert.ok(d.elements().some(n=>String(n.textContent).includes('2 of 5 cases complete')));
  await resume.click();
  assert.equal(d.project.science.runs.length,1,d.notice);
  assert.deepEqual(visited,[0,1,'interrupted',2,3,4]);
  const run=d.project.science.runs[0];
  assert.equal(run.feasible,5);
  assert.equal(d.project.science.files[run.outputs[0].digest].total,5);
  await d.click('Execution');
  await d.until(n=>String(n.textContent).includes('No checkpoints here'));
});

const boundedCount={...transform,parameters:[{id:'threshold',value:0,min:0,max:4}],
  spec:{version:1,filters:[{column:'seconds',op:'ge',value:{$parameter:'threshold'}}],aggregates:[{id:'accepted',op:'count'}]},
  outputs:[{id:'counts',kind:'scalar',columns:[{id:'accepted',unit:'1'}]}]};
const score={$call:'score',args:[{$ref:'parameters.threshold'}]};
const functions={score:{params:['x'],formula:'(x-2)*(x-2)'}};
const specification=d=>JSON.parse(d.control('Study specification').value);

test('guided definition generates compatible study contracts for each supported design',async t=>{
  const d=await desk(t,boundedCount);
  await d.click('Design study');
  for(const mode of studyModes){
    d.fill('Study method',mode);
    d.fill('Study seed',0);
    d.fill('Statistics','yes');
    const spec=specification(d);
    assert.equal(spec.mode,mode);
    assert.equal(spec.diagnostics,true);
    assert.equal(spec.seed,0);
    const plan=planStudy(boundedCount,spec);
    assert.ok(plan.count>=1);
    assert.equal(plan.summary.mode,mode);
    if(mode==='gradient')d.fill('Difference step','1e-4');
    if(mode==='differentialEvolution'){
      d.fill('Population','12');d.fill('Crossover','0');d.fill('Mutation','0.7');
      assert.deepEqual(specification(d).solver,{population:12,crossover:0,mutation:.7});
    }
  }
  d.fill('Study method','grid');
  assert.equal(specification(d).count,undefined);
  assert.equal(specification(d).solver,undefined);
  d.fill('Variable 1 kind','choices');
  d.fill('Variable 1 choices','4, 0, 1');
  const spec=specification(d);
  assert.deepEqual(spec.variables,[{id:'threshold',values:[4,0,1]}]);
  assert.equal(planStudy(boundedCount,spec).count,3);
  await d.click('Edit study JSON');
  assert.deepEqual(specification(d),spec);
});

test('weighted series fit and typed variables round-trip without losing malformed or advanced settings',async t=>{
  const model=fitExample();
  model.parameters.push({id:'flag',type:'boolean',value:false},{id:'label',type:'string',value:'low'});
  const d=await desk(t,model);
  const advanced={...study,seed:5,objective:{output:'history',column:'fit',statistic:'rmse',
    weights:[1,0,1,1,2],reference:[11,11,14,15,19],missing:'skip',direction:'min'},
    additionalObjectives:[{output:'rms',column:'value',direction:'min'}],
    constraints:[{output:'history',column:'residual',statistic:'mean',min:-1,max:1}]};
  d.fill('Study specification',JSON.stringify(advanced));
  await d.click('Design study');
  assert.equal(d.control('Primary weights').value,'1, 0, 1, 1, 2');
  assert.equal(d.control('Primary missing data').value,'skip');
  await d.click('Edit study JSON');
  assert.deepEqual(specification(d),advanced);
  await d.click('Design study');
  d.fill('Primary reference','11, 11, typo');
  d.fill('Constraint 1 upper bound','1e-');
  await d.click('Add variable');
  await d.click('Add variable');
  d.fill('Variable 3 choices','low\nhigh');
  await d.reopen();
  assert.equal(d.control('Primary reference').value,'11, 11, typo');
  assert.equal(d.control('Constraint 1 upper bound').value,'1e-');
  await d.click('Save');assert.match(d.notice,/Primary reference/);
  d.fill('Primary reference','11,11,14,15,19');
  await d.click('Save');assert.match(d.notice,/Constraint 1 upper bound/);
  d.fill('Constraint 1 upper bound','1.0');
  const spec=specification(d);
  assert.deepEqual(spec.objective,advanced.objective);
  assert.deepEqual(spec.variables.slice(1),[{id:'flag',values:[true,false]},{id:'label',values:['low','high']}]);
  assert.equal(planStudy(model,spec).count,12);
  await d.click('Save');await d.reopen(true);
  assert.deepEqual(d.project.science.definitions[0].defaults.study,spec);
  await d.click('Design study');d.fill('Primary statistic','maxError');
  assert.equal(specification(d).objective.weights,undefined);
  assert.equal(planStudy(model,specification(d)).count,12);
});

test('guided optimization runs a native transform with an expression, a Pareto objective and an inclusive constraint',async t=>{
  const d=await desk(t,boundedCount);
  let calls=0;
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      calls++;
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  await d.click('Design study');
  d.fill('Study method','pattern');d.fill('Evaluation budget',8);
  d.fill('Statistics','yes');d.fill('Initial radius','.5');
  d.fill('Primary source','expression');
  d.fill('Primary expression',JSON.stringify(score));
  d.fill('Study functions',JSON.stringify(functions));
  await d.click('Add objective');d.fill('Objective 2 direction','max');
  await d.click('Add constraint');d.fill('Constraint 1 lower bound',2);
  d.fill('Checkpoint every','3');
  const spec=specification(d);
  assert.deepEqual(spec.objective,{expression:score,direction:'min',unit:'1'});
  assert.deepEqual(spec.functions,functions);
  assert.equal(spec.solver.initialStep,.5);
  await d.click('Validate');
  assert.match(d.notice,/8 planned cases/);
  await d.click('Estimate study');
  assert.match(d.notice,/Estimate ready/);
  assert.equal(calls,0);
  await d.click('Save & run study');
  assert.equal(d.project.science.runs.length,1,d.notice);
  const run=d.project.science.runs[0];
  assert.equal(run.best.value,0);
  assert.equal(run.best.parameters.threshold,2);
  assert.equal(run.statistics.evaluations,calls);
  assert.ok(calls>1&&calls<=8);
  assert.ok(run.statistics.paretoCount>=2);
  assert.ok(run.statistics.termination.reason);
  await d.reopen(true);
  assert.deepEqual(d.project.science.definitions[0].defaults,{study:spec,checkpointEvery:3});
  assert.equal(d.project.science.runs[0].best.value,0);
});

test('Plan inspects proposed edits, diagnoses invalid paths, rejects stale preview and preserves operator drafts',async t=>{
  const d=await desk(t,boundedCount);
  const initial=d.project;
  d.fill('Name','Local unsaved draft');
  await d.click('Plan');
  assert.equal(d.control('Property').value,'parameters.threshold.value');
  d.fill('New value','2');
  d.fill('Plan inputs','patch');
  await d.click('Preview plan');
  assert.match(d.notice,/Plan checked/);
  assert.ok(d.elements().some(n=>n.cls==='sci-estimate'));
  assert.equal(d.project,initial);
  d.fill('Property path','parameters.unknown.value');
  await d.click('Preview plan');
  assert.match(d.notice,/Review the issues/);
  assert.ok(d.elements().some(n=>/INVALID_PATH.*edits\[0\].*changes\[0\]/.test(n.textContent)));
  assert.equal(d.project,initial);
  d.fill('Property path','parameters.threshold.value');
  await d.click('Preview edit');
  assert.match(d.notice,/Preview ready/);
  const stale=d.elements().find(n=>n.textContent==='Commit edit');
  d.change({...d.project,name:'Unrelated operator update'});
  assert.equal(d.control('New value').value,'2');
  await stale.click();assert.match(d.notice,/out of date/);
  assert.equal(d.project.science.definitions[0].parameters[0].value,0);
  await d.click('Preview edit');await d.click('Commit edit');
  assert.match(d.notice,/conflicts/);
  assert.equal(d.project.name,'Unrelated operator update');
  assert.equal(d.project.science.definitions[0].parameters[0].value,2);
  assert.equal(d.project.science.runs.length,0);
  await d.click('Definition');
  assert.equal(d.control('Name').value,'Local unsaved draft');
  await d.click('Save');assert.match(d.notice,/changed elsewhere/);
  assert.equal(d.project.science.definitions[0].name,boundedCount.name);
});

test('reviewed batch updates science and Workbench together, failures and declined confirmations apply nothing',async t=>{
  const d=await desk(t,boundedCount);
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  await d.click('Save & run');
  const initial=d.project,id=initial.science.runs[0].id;
  await d.click('Plan');
  d.fill('Property','description');d.fill('New value','Observation count');
  await d.click('Add to batch');
  const list=JSON.parse(d.control('Batch edits').value);
  assert.equal(list[0].changes[0].value,'Observation count');
  d.fill('Batch edits',JSON.stringify([...list,{mode:'run',id:boundedCount.id}]));
  await d.click('Preview batch');
  assert.equal(d.project,initial);
  assert.ok(!d.elements().some(n=>n.textContent==='Commit batch'));
  list.push({mode:'link',runId:id,output:'counts',column:'accepted',id:'mapped',row:0});
  d.fill('Batch edits',JSON.stringify(list));
  await d.click('Preview batch');assert.match(d.notice,/Preview ready/);
  let confirm=false;
  Object.defineProperty(globalThis,'confirm',{configurable:true,value:()=>confirm});
  await d.click('Commit batch');assert.equal(d.project,initial);
  confirm=true;
  await d.click('Commit batch');assert.match(d.notice,/Applied batch/);
  assert.equal(d.project.science.definitions[0].description,'Observation count');
  assert.equal(d.project.lab.nodes.find(n=>n.id==='mapped').scienceLink.runId,id);
  assert.equal(d.project.science.runs.length,1);
});

test('GUI summarizes frozen results, compares earlier minus current, and reports incompatible masks or shapes without reruns',async t=>{
  const d=await desk(t,boundedCount);
  let calls=0;
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      calls++;
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  await d.click('Save & run');await d.click('Definition');
  d.fill('threshold',2);await d.click('Save & run');
  await d.until(n=>n.textContent==='Summary');
  const initial=d.project,table=name=>d.elements().find(n=>n['aria-label']===name).children.at(-1).children.map(x=>x.textContent);
  await d.click('Summary');
  assert.deepEqual(table('Quality and statistics'),['accepted · 1','1','0','0','100%','3','3','3','—','3']);
  await d.click('Compare');
  await d.click('Calculate differences');
  assert.deepEqual(table('Paired differences'),['accepted · 1','1','100%','1','0','2','2','2','2']);
  assert.deepEqual(table('Largest absolute difference by column'),['accepted · 1','0','—','3','5','2']);
  d.fill('Compare to','data:sample');
  await d.click('Calculate differences');
  assert.ok(d.elements().some(n=>/^COMPARE_/.test(n.textContent)),d.notice);
  assert.equal(d.project,initial);assert.equal(calls,2);
});

test('package drafts recover in-progress modules and malformed tests, then lock and import with integrity checks',async t=>{
  const d=await desk(t);
  await d.click('Package example');
  assert.equal(d.control('Module 1 ID').value,'gain');
  d.fill('Package version','2.0.0');
  const checks=d.control('Test 1 checks').value;
  d.fill('Test 1 checks','[{');
  await d.click('Add module');
  d.fill('Module 2 ID','shared');
  d.fill('Module 2 source','def square(x):\n    return x*x');
  await d.click('Move module down');
  await d.click('Lock environment');
  assert.match(d.notice,/Test 1 checks/);
  await d.click('Library');await d.click('Definition');
  assert.equal(d.control('Module 1 ID').value,'shared');
  assert.equal(d.control('Test 1 checks').value,'[{');
  d.fill('Test 1 checks',checks);
  await d.click('Save');assert.match(d.notice,/Lock environment/);
  await d.click('Lock environment');assert.match(d.notice,/Environment locked/);
  await d.click('Review package');assert.match(d.notice,/Compatible package/);
  await d.click('Save');assert.match(d.notice,/saved in this scenario/);
  const base=d.project,saved=base.science.definitions.find(v=>v.id==='calibration');
  assert.equal(saved.library.version,'2.0.0');
  assert.ok(saved.library.lock.packages.numpy);
  assert.equal(base.science.runs.length,0);
  const payload=portableTemplate(saved);
  assert.deepEqual(importTemplate(payload),saved);
  assert.deepEqual(importTemplate(saved),saved);
  assert.throws(()=>importTemplate({...payload,grants:['run']}),/digest or envelope/);
  const modified=structuredClone(payload);
  modified.definition.library.modules[0].source+='\n# modified';
  assert.throws(()=>importTemplate(modified),/digest or envelope/);
  await d.click('Save template');await d.click('Library');
  d.fill('Template JSON',JSON.stringify(payload));
  await d.click('Review definition');
  assert.equal(d.control('Package ID').value,'calibration');
  assert.equal(d.control('Module 1 ID').value,'shared');
  assert.notEqual(d.control('ID').value,saved.id);
  assert.equal(d.project,base);
});

test('native package test and example use distinct parameters, show validation evidence and apply a dashboard without recalculation',async t=>{
  const d=await desk(t,boundedCount);
  const visits=[];
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      visits.push(data.spec.filters[0].value);
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  await d.click('Create package');
  d.fill('Documentation','Count observations on and after a threshold.');
  await d.click('Add reference');
  d.fill('Reference 1 title','Synthetic observations');
  d.fill('Reference 1 citation','Five observations, sampled every second.');
  await d.click('Add example');
  d.fill('Example 1 parameters','{"threshold":2}');
  await d.click('Add test');
  d.fill('Test 1 checks','[{"output":"counts","column":"accepted","expected":5}]');
  await d.click('Add template');
  d.fill('Dashboard 1 settings','{"color":"#a7d4f6","series":["accepted"]}');
  await d.click('Lock environment');assert.match(d.notice,/Environment locked/);
  await d.click('Save');assert.match(d.notice,/saved in this scenario/);
  await d.reopen(true);
  await d.click('Library');
  const action=async name=>(await d.until(n=>n.textContent===name)).click();
  await action('Run test');
  assert.deepEqual(visits,[0],d.notice);
  assert.equal(d.project.science.runs[0].checks[0].testId,'test1');
  assert.equal(d.project.science.runs[0].checks[0].passed,true);
  await d.click('Library');
  await d.until(n=>n.textContent==='Validation history · 1');
  await action('Apply template');
  assert.equal(d.project.science.views[0].id,'output/usable/counts',d.notice);
  assert.equal(d.project.science.views[0].settings.color,'#a7d4f6');
  assert.deepEqual(visits,[0]);
  await action('Run example');
  assert.deepEqual(visits,[0,2],d.notice);
  assert.equal(d.project.science.runs[1].checks.length,0);
  await d.click('Library');await d.until(n=>n.textContent==='Validation history · 2');
  assert.equal(d.project.science.runs.length,2);
});

const observed={...transform,outputs:[{id:'history',kind:'table',columns:fitData().columns}]};
test('raw and guided evidence drafts survive tab switches and support bundled controls without executing code',async t=>{
  const d=await desk(t,observed);
  await d.click('Add rule');
  d.fill('Rule 1 kind','series');
  await d.click('Browse controls');
  assert.match(d.notice,/Independent controls/);
  d.fill('Rule 1 reference','control:orekit-blue');
  d.fill('Rule 1 absolute tolerance','1e-');
  await d.reopen();
  assert.equal(d.control('Rule 1 absolute tolerance').value,'1e-');
  await d.click('Save');assert.match(d.notice,/finite number/);
  d.fill('Rule 1 absolute tolerance','1e-5');
  await d.click('Edit rules JSON');
  const raw=d.control('Evidence rules JSON').value;
  assert.equal(JSON.parse(raw)[0].reference.control,'orekit-blue');
  d.fill('Evidence rules JSON','[');
  await d.click('Plan');await d.click('Definition');
  assert.equal(d.control('Evidence rules JSON').value,'[');
  d.fill('Evidence rules JSON',raw);
  await d.click('Use rule controls');
  assert.equal(d.control('Rule 1 metric').value,'maxAbs');
  assert.equal(d.project.science.runs.length,0);
});

test('a checked user reference stays immutable while a failed check is edited and reverified on retained bytes',async t=>{
  const d=await desk(t,observed);
  const digest=d.project.science.datasets[0].digest;
  let runs=0;
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      runs++;
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  await d.click('Add rule');
  d.fill('Rule 1 kind','series');
  d.fill('Rule 1 reference','file:'+digest);
  d.fill('Rule 1 citation','Synthetic observations');
  d.fill('Rule 1 metric','rmse');
  await d.click('Add rule');
  d.fill('Rule 2 column','angle');
  d.fill('Rule 2 expected',13);
  await d.click('Preview checks');assert.match(d.notice,/Checked 2/);
  await d.click('Save & run');
  assert.equal(d.project.science.runs.length,1,d.notice);
  const run=d.project.science.runs[0];
  assert.equal(run.checks[0].origin,'user-reference');
  assert.equal(run.checks[0].actual,0);
  assert.equal(run.checks[1].actual,14);
  assert.equal(run.checks[1].passed,false);
  const action=async text=>(await d.until(n=>n.textContent===text)).click();
  await action('Verify saved outputs');
  assert.ok(d.elements().some(n=>/Verified 1 of 2/.test(n.textContent)),d.notice);
  await d.click('Edit checks');d.fill('Rule 2 expected',14);
  await d.click('Save');await d.click('Results');
  await action('Verify saved outputs');
  assert.ok(d.elements().some(n=>/Verified 2 of 2/.test(n.textContent)),d.notice);
  assert.equal(runs,1);
  assert.equal(d.project.science.runs.length,1);
  assert.equal(d.project.science.runs[0].checks[1].passed,false);
});

test('invariant, convergence and uncertainty checks use declared units, adjacent refinements and explicit sigma',async t=>{
  const columns=['residual','sigma','estimate'].map(id=>({id,type:'number',unit:'m'}));
  const data={version:1,columns,rows:[[1,1,12],[0,1,8],[1,1,6],[2,1,5]]};
  const d=await desk(t,{...transform,outputs:[{id:'history',kind:'table',columns}]},data);
  replace(t,'Worker',class {
    terminate(){}
    async postMessage(data){
      const result=await analyzeTables(data,msg=>this.onmessage({data:msg}));
      this.onmessage({data:{result}});
    }
  });
  await d.click('Add rule');d.fill('Rule 1 kind','invariant');
  d.fill('Rule 1 column','sigma');d.fill('Rule 1 expected','1');
  await d.click('Add rule');d.fill('Rule 2 kind','convergence');
  d.fill('Rule 2 column','estimate');d.fill('Rule 2 ratio cap','.5');
  d.fill('Rule 2 absolute tolerance','1');
  await d.click('Add rule');d.fill('Rule 3 kind','uncertainty');
  d.fill('Rule 3 sigma','sigma');d.fill('Rule 3 multiplier','1.25');
  d.fill('Rule 3 expected','.75');d.fill('Rule 3 minimum coverage','1');
  await d.click('Save & run');
  assert.equal(d.project.science.runs.length,1,d.notice);
  const {checks}=d.project.science.runs[0];
  assert.deepEqual(checks.map(c=>c.passed),[true,true,true]);
  assert.equal(checks[1].details.ratio,.5);
  assert.equal(checks[2].details.inside,3);
  assert.equal(checks[2].actual,.75);
  await d.reopen(true);
  assert.equal(d.control('Rule 3 expected').value,'0.75');
  assert.equal(d.control('Rule 2 ratio cap').value,'0.5');
});

test('line navigation preserves private drafts and persists only explicitly changed editor controls',async t=>{
  const d=await desk(t);
  await d.click('Save');
  assert.equal(Object.hasOwn(d.project.science.definitions[0],'editor'),false);
  const source='# %% Inputs\nπ = 3\n# %% Result\ndef analyze(inputs, parameters):\n    return {"rms": π}';
  d.fill('Python source',source);
  d.fill('Inspector layout','beside');d.fill('Font size (px)','14.5');
  d.fill('Breakpoint lines','2, 5, 5');d.fill('Watch names','π, _gain, π');
  d.fill('Array offset',0);d.fill('Array count',3);d.fill('Event limit',17);
  d.fill('Line numbers','false');d.fill('Completion','false');
  d.route({id:'trend',tab:'Plan'});
  assert.equal(d.project.science.definitions[0].source,fitExample().source);
  assert.throws(()=>d.route({id:'trend',tab:'Plan',line:2}),/Definition/);
  d.route({id:'trend',tab:'Definition',line:4});
  assert.equal(d.control('Python source').selectionStart,source.indexOf('def'));
  assert.equal(d.control('Watch names').value,'π, _gain, π');
  await d.click('Save');
  assert.match(d.notice,/saved in this scenario/);
  await d.reopen(true);
  assert.deepEqual(d.project.science.definitions[0].editor,{layout:'beside',fontSize:14.5,
    breakpoints:[2,5],watches:['π','_gain'],offset:0,count:3,maxEvents:17,lineNumbers:false,completion:false});
  assert.equal(d.control('Python source').value,source);
  for(const name of ['__class__','prototype','constructor','sum(gain)','model.value'])
    assert.throws(()=>editorSettings({watches:name}),/watch names/);
  for(const bad of [{fontSize:33},{count:0},{maxEvents:0},{breakpoints:'-1'},{offset:-1}])
    assert.throws(()=>editorSettings(bad));
  assert.equal(d.project.science.runs.length,0);
});
