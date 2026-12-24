import test from 'node:test';
import assert from 'node:assert/strict';
import {planStudy,summarizeStudy} from '../public/science-study.mjs';
import {freezeDataset} from '../public/science-data.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';

const def={id:'fit',version:1,name:'Calibration',engine:'transform',inputs:[{id:'calibration',dataset:'raw'}],
  parameters:[{id:'slope',value:1,unit:'1'},{id:'bias',value:1,unit:'m'}],
  spec:{version:1},outputs:[{id:'position',columns:[{id:'east',unit:'m'}]}]};
const metric={output:'position',column:'east'};
const objective={...metric,direction:'min'};
const bounds=[{id:'slope',min:-3,max:4},{id:'bias',min:-4,max:2}];
async function solve(spec,fn){
  const plan=planStudy(def,spec);
  async function* values(){
    for(const {id,parameters:p} of plan.cases)yield {id,outputs:{position:await fn(p)}};
  }
  return summarizeStudy(plan,values());
}

test('adaptive optimizers recover an independently known weighted slope and intercept',async()=>{
  const reference=[-1,1,3,5,7];
  for(const mode of ['gradient','pattern','differentialEvolution']){
    const result=await solve({mode,variables:bounds,count:1800,seed:10,
      objective:{...objective,statistic:'rmse',reference,weights:[3,2,0,2,3]}},
      p=>({rows:reference.map((_,i)=>[p.slope*i+p.bias])}));
    assert.ok(result.best.value<.003,mode+' '+JSON.stringify(result.best));
    assert.ok(Math.abs(result.best.parameters.slope-2)<.003);
    assert.ok(Math.abs(result.best.parameters.bias+1)<.003);
    assert.equal(result.table.rows.length,result.statistics.termination.evaluations);
    assert.ok(result.table.rows.length<=1800);
    assert.equal(result.statistics.objective[0].unit,'m');
  }
});
test('expressions and named functions can combine case inputs, series, scalar conditions and masks',async()=>{
  const spec={mode:'grid',variables:[{id:'slope',values:[1,2,3,4]}],diagnostics:true,
    functions:{square:{params:['x'],formula:'x*x'}},
    objective:{unit:'m2',expression:{$call:'square',args:[{$op:'sub',args:[{$op:'mean',args:[{$ref:'series.position.east'}]},5]}]},direction:'min'},
    constraints:[{unit:'1',expression:{$ref:'parameters.slope'},max:2}]};
  const {best,feasible,statistics}=await solve(spec,p=>({rows:[[p.slope],[p.slope+2]]}));
  assert.equal(best.parameters.slope,2);assert.equal(best.value,4);
  assert.equal(feasible,2);assert.equal(statistics.objective[0].mean,3.5);
  assert.throws(()=>planStudy(def,{...spec,objective:{...spec.objective,expression:{$ref:'session.secrets'}}}));
  const file=await freezeDataset({columns:[{id:'east',unit:'m'}],rows:[[2],[300],[4]],quality:[{},{east:'excluded'},{}]});
  const masked={...spec,objective:{...objective,statistic:'mean'}};
  assert.equal((await solve(masked,()=>file)).feasible,0);
  const skipped=await solve({...masked,objective:{...masked.objective,missing:'skip'}},()=>file);
  assert.equal(skipped.best.value,3);
  await assert.rejects(solve({...spec,objective:{...objective,statistic:'mae',reference:[0]}},()=>file),/match the reference/);
});
test('Pareto flags retain feasible ties and exclude dominated designs',async()=>{
  const spec={mode:'grid',variables:[{id:'slope',values:[0,1,2,3,4]}],objective,
    additionalObjectives:[{unit:'1',expression:{$ref:'parameters.slope'},direction:'max'}],
    constraints:[{unit:'1',expression:{$ref:'parameters.slope'},max:3}]};
  const result=await solve(spec,p=>[1,2,2,3,0][p.slope]);
  assert.equal(result.statistics.paretoCount,3);
  assert.deepEqual(result.table.rows.map(r=>r.at(-1)),[true,false,true,true,false]);
  const tied=await solve({...spec,additionalObjectives:[{...objective,direction:'max'}]},()=>1);
  assert.equal(tied.statistics.paretoCount,4);
});
test('experiment methods estimate ensemble statistics and recover variance attribution of independent uniform variables',async()=>{
  for(const mode of ['latin','sobol','centralComposite','sensitivity']){
    const design={mode,variables:bounds.map(v=>({...v,min:0,max:1})),count:mode==='centralComposite'?1:256,objective};
    const {statistics:s}=await solve(design,p=>p.slope+2*p.bias);
    assert.ok(Math.abs(s.objective[0].mean-1.5)<.015);
    assert.equal(s.evaluations,mode==='centralComposite'?9:mode==='sensitivity'?1024:256);
    if(mode==='sensitivity')assert.ok(s.sensitivity.indices.every((v,i)=>Math.abs(v.total-[.2,.8][i])<.02));
  }
});

test('adaptive native scoring resumes the same deterministic search after interruption',async t=>{
  let launched=0,interrupt=true;
  const session=createAutomationSession({grants:['read','run','write'],worker:async(data,signal,emit)=>{
    if(++launched===6&&interrupt)throw Object.assign(Error('test interruption'),{code:'INTERRUPTED'});
    return analyzeTables(data,emit);
  }});
  t.after(()=>session.close());
  const call=async(args,name='of_custom')=>{
    const r=await session.call(name,args);assert.ok(r.ok,JSON.stringify(r.error));return r.data;
  };
  const edit=args=>call({...args,commit:true,revision:session.inspectLocal(false).revision});
  await edit({mode:'capture',id:'raw',dataset:{version:1,columns:[{id:'east',unit:'m'}],rows:[[3]]}});
  await edit({mode:'define',definition:def});
  const expr={$op:'sub',args:[{$ref:'outputs.position.east'},{$ref:'parameters.slope'}]};
  const run={mode:'run',id:def.id,study:{mode:'pattern',count:30,solver:{xtol:.01},variables:[{id:'slope',min:0,max:4}],
    objective:{expression:{$op:'mul',args:[expr,expr]},unit:'m2',direction:'min'}}};
  const {id:job}=await call({...run,checkpointEvery:2});
  assert.equal((await call({job},'of_wait')).error.code,'INTERRUPTED');
  const {checkpoints:[cp]}=await call({mode:'storage'});
  assert.equal(cp.completed,4);
  interrupt=false;
  async function execute(args){
    const {id:job}=await call(args);
    const status=await call({job},'of_wait');
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    await edit({mode:'retain',job});
    return (await call({job},'of_results')).rows;
  }
  const resumed=await execute({mode:'resume',id:cp.id});
  assert.equal(launched,6+resumed.length-4);
  assert.deepEqual(resumed,await execute(run));
  assert.ok(resumed.length<30);
  assert.ok((await call({mode:'list'})).runs.every(r=>r.statistics.termination.converged));
});
