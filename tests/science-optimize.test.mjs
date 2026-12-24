import test from 'node:test';
import assert from 'node:assert/strict';
import {solverSchema,validateSolver,optimize} from '../public/science-optimize.mjs';
import {solverSchema as discovery} from '../public/science-solver-schema.mjs';

const modes=['gradient','pattern','differentialEvolution'];
const initial={mode:'gradient',count:3500,seed:7,objective:{direction:'min'},
  variables:[{id:'x',min:0,max:1},{id:'y',min:0,max:1}],parameters:{x:0,y:0,other:'fixed'}};
function solve(overrides,metric){
  const spec={...initial,...overrides},iterator=optimize(spec),trace=[];
  let step=iterator.next();
  while(!step.done){
    assert.ok(trace.length<spec.count);
    const point=step.value;
    assert.deepEqual(Object.keys(point),spec.variables.map(p=>p.id));
    for(const {id,min,max} of spec.variables)
      assert.ok(Number.isFinite(point[id])&&point[id]>=min&&point[id]<=max,id+' is outside bounds');
    const [value,violation=0]=metric(point);
    const feasible=violation===0&&value!==null;
    trace.push({point,value,violation,feasible});
    step=iterator.next({value,violation,feasible});
  }
  const report=step.value;
  assert.deepEqual(JSON.parse(JSON.stringify(report)),report);
  assert.equal(report.evaluations,trace.length);
  assert.equal(report.feasible,trace.filter(r=>r.feasible).length);
  assert.deepEqual(report.best.parameters,trace[report.best.index].point);
  return {report,trace};
}
function close(a,b,tolerance){assert.ok(Math.abs(a-b)<=tolerance,a+' differs from '+b)}

test('solver controls are discoverable, validated by algorithm and round-trip their defaults',()=>{
  assert.equal(discovery,solverSchema);
  assert.deepEqual(JSON.parse(JSON.stringify(discovery)),solverSchema);
  for(const mode of modes){
    const resolved=validateSolver({...initial,mode});
    assert.deepEqual(validateSolver({...initial,mode,solver:resolved}),resolved);
    for(const [key,val] of Object.entries(resolved)){
      assert.ok(Object.hasOwn(discovery.properties,key));
      assert.ok(Number.isFinite(val));
    }
  }
  const invalid=[{mode:'grid'},{count:0},{seed:2**32},{solver:null},{variables:[]},
    {variables:[initial.variables[0],initial.variables[0]]},{parameters:{x:false}},
    {variables:[{id:'x',min:3,max:3}]},{variables:[{...initial.variables[0],steps:3}]},
    ...[{xtol:0},{xtol:2},{ftol:-1},{stallGenerations:0},{stallGenerations:1.1},{initialStep:0},
      {difference:.6},{reduction:1},{reduction:0},{mutation:1},{unknown:0}].map(solver=>({solver})),
    {mode:'pattern',solver:{difference:.3}},
    ...[{population:3},{crossover:1.1},{mutation:0},{mutation:2.1},{reduction:.5}].map(solver=>({mode:'differentialEvolution',solver}))];
  for(const bad of invalid)assert.throws(()=>validateSolver({...initial,...bad}),{code:'INVALID_STUDY'});
});

test('box-constrained quadratic optimum is invariant to different physical units and parameter spans',()=>{
  // The Hessian is positive definite and the global minimum is exactly zero.
  const variables=[{id:'x',min:1000000,max:2000000},{id:'y',min:0,max:1e-6}];
  for(const mode of modes){
    const {report}=solve({mode,variables,parameters:{x:1500000,y:5e-7},solver:{ftol:0,stallGenerations:80}},
      ({x,y})=>[((x-1386000)/1e6)**2+.2*((y-7.43e-7)/1e-6)**2]);
    assert.equal(report.reason,'positionTolerance');
    assert.equal(report.converged,true);
    assert.ok(report.evaluations<initial.count);
    close(report.best.parameters.x,1386000,2);
    close(report.best.parameters.y,7.43e-7,2e-12);
    close(report.best.value,0,4e-12);
  }
});

test('central and one-sided probes respect a bound and do not lose a weak coordinate',()=>{
  const {report,trace}=solve({count:650},({x,y})=>[(x-.3)**2+800*(y-.75)**2]);
  assert.deepEqual(trace[0].point,{x:0,y:0});
  assert.deepEqual(trace[1].point,{x:1e-5,y:0});
  assert.deepEqual(trace[2].point,{x:0,y:1e-5});
  assert.equal(report.converged,true);
  close(report.best.parameters.x,.3,3e-6);
  close(report.best.parameters.y,.75,3e-6);
  const bound=solve({count:350,parameters:{x:5,y:-3},objective:{direction:'max'}},({x,y})=>[3*y-2*x]);
  assert.deepEqual(bound.trace[0].point,{x:1,y:0});
  assert.deepEqual(bound.report.best.parameters,{x:0,y:1});
});

test('coupled constraint moves from infeasibility or a binding edge towards an analytical optimum',()=>{
  // For x+y >= 1 the identity 2(x²+y²) = (x+y)²+(x-y)²
  // yields a unique optimum at (.5,.5), objective .5.
  const metric=({x,y})=>[x*x+y*y,Math.max(0,1-x-y)];
  for(const mode of modes)for(const parameters of [{x:0,y:0},{x:.8,y:.2}]){
    const {report}=solve({mode,parameters},metric);
    assert.equal(report.best.feasible,true);
    assert.equal(report.best.violation,0);
    assert.ok(report.feasible>0&&report.feasible<report.evaluations);
    close(report.best.value,.5,3e-6);
    close(report.best.parameters.x,.5,5e-6);
    close(report.best.parameters.y,.5,5e-6);
  }
});

test('bounded pattern search handles a nonsmooth objective and maximization without derivatives',()=>{
  const {report}=solve({mode:'pattern',count:500,objective:{direction:'max'},
    solver:{initialStep:.35,reduction:.4}},({x,y})=>[7-Math.abs(x-.73)-2*Math.abs(y-.12)]);
  assert.equal(report.converged,true);
  close(report.best.value,7,6e-6);
});

test('seeded DE repeats the complete multimodal trajectory and varies with the seed',()=>{
  // Every term is nonnegative. Only the two displaced quadratic terms
  // vanish together at (.765,.23), where the oscillatory term is also zero.
  const f=({x,y})=>[.5*(x-.765)**2+(y-.23)**2+.1*(Math.sin((x-.765)*14)**2+Math.sin((y-.23)*18)**2)];
  const options={mode:'differentialEvolution',parameters:{x:.1,y:.85},solver:{population:16,mutation:.8,crossover:.9}};
  const first=solve(options,f);
  assert.deepEqual(solve(options,f),first);
  assert.notDeepEqual(solve({...options,count:4,seed:8},f).trace,first.trace.slice(0,4));
  close(first.report.best.value,0,1e-10);
  close(first.report.best.parameters.x,.765,3e-6);
  close(first.report.best.parameters.y,.23,3e-6);
});

test('partial populations, unfinished stencils, plateaus and wholly invalid studies are not convergence',()=>{
  for(const mode of modes){
    const partial=solve({mode,count:2,solver:mode==='differentialEvolution'?{population:1000}:{}},({x})=>[x]);
    assert.equal(partial.report.reason,'evaluationLimit');
    assert.equal(partial.report.converged,false);
    assert.equal(partial.report.evaluations,2);
    assert.equal(partial.report.iterations,0);
    const flat=solve({mode,solver:{stallGenerations:2}},()=>[42]);
    assert.equal(flat.report.reason,'stalled');
    assert.equal(flat.report.converged,false);
    assert.equal(flat.report.best.index,0);
    assert.equal(flat.report.iterations,2);
    const missing=solve({mode,solver:{stallGenerations:2}},()=>[null,Infinity]);
    assert.equal(missing.report.converged,false);
    assert.equal(missing.report.feasible,0);
    assert.equal(missing.report.best.violation,null);
    assert.equal(missing.report.best.value,null);
    const infeasible=solve({mode,count:200},({x})=>[-x,1+x]);
    assert.equal(infeasible.report.best.parameters.x,0);
    assert.equal(infeasible.report.best.violation,1);
    assert.equal(infeasible.report.converged,false);
  }
});

test('invalid feedback fails closed and extreme finite bounds keep coordinates finite',()=>{
  for(const bad of [undefined,null,{}, {value:1,feasible:true,violation:1},{value:NaN,feasible:false,violation:0},
    {value:null,feasible:true,violation:0},{value:1,feasible:false,violation:-1}]){
    const it=optimize(initial);
    it.next();
    assert.throws(()=>it.next(bad),{code:'INVALID_STUDY'});
  }
  const {trace}=solve({count:30,variables:[{id:'x',min:-Number.MAX_VALUE,max:Number.MAX_VALUE}],
    parameters:{x:1}},({x})=>[Math.abs(x)]);
  assert.equal(trace[0].point.x,1);
});
