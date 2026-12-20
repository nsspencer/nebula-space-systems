import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import { compileScalar } from '../public/component-math.mjs';
import { checkFormula, compatibleUnits, conversionFactor, scaledFormula, unitInfo } from '../public/studio-units.mjs';
import { createScenario, exportScenario, importScenario } from '../public/scenarios.mjs';
import { makeNode } from '../public/studio-script.mjs';
import { buildGraph, newEngine } from '../public/lab-engine.mjs';

const start=Date.UTC(2026,2,20),end=start+60000;
const calc=(id,refs,formula,unit='',unitPolicy='checked')=>makeNode(id,'calculate',{refs,params:{formula,unit,unitPolicy}});
const scalar=(id,value,unit)=>makeNode(id,'constant',{params:{value,unit}});
const project=(...nodes)=>createScenario({start,end,lab:{nodes}});
const convert=(id,value,unit)=>makeNode(id,'convertUnit',{refs:{value},params:{unit}});
const eq=(a,b)=>assert.ok(Math.abs(a-b)<1e-10, a+' differs from '+b);

test('checked coordinate expressions require matching axes, including through scale conversions',()=>{
  const sample=(id,frame)=>makeNode(id,'measurements',{params:{frame,unit:'m',csv:'2026-03-20T00:00:00Z,2'}});
  const p=project(sample('x','ECEF'),sample('y','ITRF'),convert('distance','y','km'),
    calc('delta',{a:'x',b:'distance'},'a-b','m'));
  p.lab.nodes[0].params.frame='TEME';
  assert.throws(()=>buildGraph(p),/Coordinate frames differ/);
  p.lab.nodes[0].params.frame='ECEF';
  eq(newEngine(satellite).run(p,{mode:'at',id:'delta',time:start}).value,0);
});

test('explicit conversions accept compatible labels, equivalent compound dimensions and finite scales',()=>{
  eq(conversionFactor('kg·m²/s³','W'),1);
  eq(conversionFactor('km/h','m/s'),1/3.6);
  eq(conversionFactor('Wh','J'),3600);
  eq(conversionFactor('kbit/s','B/min'),7500);
  eq(conversionFactor('s^-1','kHz'),.001);
  eq(conversionFactor('1/s²','(MHz)^2'),1e-12);
  eq(conversionFactor('(km/s)²','m²/s²'),1e6);
  eq(conversionFactor('rad','°'),180/Math.PI);
  eq(conversionFactor('%','ppm'),10000);
  assert.ok(compatibleUnits('s').includes('min'));
  assert.ok(!compatibleUnits('s').includes('m'));
  for(const invalid of ['dB','°C','','m//s','(m/s','m^25','m^1.5','kg m','s$'])assert.throws(()=>unitInfo(invalid));
  assert.throws(()=>conversionFactor('s','m'),/dimensions/);
});

test('mixed units use SI only in checked formulas, survive save and feed downstream calculations',()=>{
  const p=project(scalar('far',1,'km'),scalar('near',250,'m'),scalar('vel',7,'km/s'),
    calc('addlen',{a:'far',b:'near'},'a+b','km'),
    calc('raw',{a:'far',b:'near'},'a+b','km','manual'),
    convert('inmetres','addlen','m'),
    calc('extra',{speed:'vel',base:'inmetres'},'speed*t+base'),
    calc('time',{speed:'vel',dist:'extra'},'dist/speed','min'));
  const output=importScenario(exportScenario(p,{includePrivate:true}));
  const graph=buildGraph(output),engine=newEngine(satellite);
  const run=id=>engine.run(output,{id,time:start+20000,mode:'at'}).value;
  eq(run('addlen'),1.25);
  eq(run('raw'),251);
  eq(run('inmetres'),1250);
  eq(run('extra'),141250);
  eq(run('time'),141250/7000/60);
  assert.equal(graph.unit('extra'),'m');
  assert.equal(graph.unit('time'),'min');
  output.lab.nodes.find(n=>n.id==='far').params.unit='m';
  eq(run('inmetres'),251);
});

test('radians on input, trig, inverse trig, arc length, logarithms and branch units agree with evaluation',()=>{
  const solve=(text,units,values,unit='')=>{
    const plan=checkFormula(text,units,unit);
    return scaledFormula(compileScalar(text,Object.keys(units)),plan)(values);
  };
  eq(solve('sin(theta)',{theta:'rad'},{theta:Math.PI/2}),1);
  eq(solve('r*rad(theta)',{r:'km',theta:'rad'},{r:1,theta:1}),1000);
  eq(solve('atan2(a,b)',{a:'km',b:'m'},{a:1,b:1000},'rad'),Math.PI/4);
  eq(solve('if(a > 0,sqrt(a^2 + b^2),0)',{a:'m',b:'km'},{a:3000,b:4},'km'),5);
  eq(solve('log(a/b)',{a:'km',b:'m'},{a:1,b:1000}),0);
  eq(solve('sin(90)*2^3^2',{},{}),512);
  assert.equal(checkFormula('p*t',{p:'kW'}).unit,'J');
});

test('dimensional mistakes are blocked before execution in the graph and in the form',()=>{
  const units={a:'m',b:'s'};
  for(const text of ['a + b','a > 2','sin(b)','log(a)','if(1,a,b)','a^b','sqrt(a)','atan2(a,b)','max(a,b)'])
    assert.throws(()=>checkFormula(text,units),undefined,text);
  assert.throws(()=>checkFormula('a',units,'s'),/incompatible/);
  assert.throws(()=>checkFormula('a',{a:''}),/unitless/);
  assert.throws(()=>buildGraph(project(scalar('x',1,'m'),calc('out',{a:'x'},'a+t'))),/matching dimensions/);
  assert.throws(()=>buildGraph(project(scalar('x',1,'m'),convert('bad','x','s'))),/dimensions/);
});
