import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {precisionStudy,precisionAssumptions} from '../public/studio-precision.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {evaluateFigures} from '../public/figures.mjs';

const epoch=Date.UTC(2026,6,5),day=86400000;
const vehicle=(id,forces)=>createVehicle({kind:'ideal',perigeeKm:550,inclination:53,name:'Vehicle '+id,id:String(3000000100+id),epoch,
  ...(forces?{propagator:'advanced',forces}:{})},library);

test('sampling refinement respects the report period and distinguishes a missed event from a shifted one',()=>{
  const nodes=[makeNode('clock','elapsed'),
    makeNode('peak','formula',{refs:{a:'clock'},params:{formula:'100-(a-50)*(a-50)'}}),
    makeNode('pulse','formula',{refs:{a:'clock'},params:{formula:'max(0,10-abs(a-50))'}}),
    makeNode('window','between',{refs:{value:'pulse'},params:{low:8,high:11}})];
  const reports=[{id:'summary',name:'Example',stepSeconds:20,channels:['peak','window'],selection:{start:epoch+20000,end:epoch+80000}}];
  const p=createScenario({records:[vehicle(1)],start:epoch,end:epoch+600000,lab:{nodes,reports}});
  const result=precisionStudy(p,{kind:'sampling',id:'summary',stepSeconds:20,eventStep:20},library);
  assert.equal(result.start,epoch+20000);
  assert.equal(result.end,epoch+80000);
  assert.equal(result.refined.stepSeconds,10);
  assert.equal(result.refined.selection.eventStep,10);
  assert.equal(result.rows.find(r=>r.metric==='Maximum').delta,100);
  assert.equal(result.rows.find(r=>r.metric==='Intervals').delta,1);
  assert.match(result.warnings.join(' '),/added, removed or split/);
  assert.ok(result.events[0].changed>=4);
  assert.equal(result.events[0].worst,null);
  assert.equal(result.events[0].withinTolerance,null);
  const finer=precisionStudy(p,{kind:'sampling',id:'window',stepSeconds:10,eventStep:1},library);
  assert.equal(finer.events[0].matches,1);
  assert.ok(finer.events[0].worst<.05);
  const limit=precisionStudy(p,{id:'window',stepSeconds:10,eventStep:1,boundaryTolerance:.05},library);
  assert.equal(limit.events[0].withinTolerance,true);
  assert.throws(()=>precisionStudy(p,{id:'window',boundaryTolerance:-1},library),/event convergence tolerance/);
  assert.ok(Math.abs(finer.rows.find(r=>r.metric==='Duration').fine-4)<.05);
  assert.throws(()=>precisionStudy(p,{id:'summary',stepSeconds:.1,eventStep:1},library),/starting steps/);
  assert.equal(p.lab.reports[0].stepSeconds,20);
  p.workspace={calculation:{stepSeconds:16,eventStep:4}};
  const seeded=precisionStudy(p,{id:'window'},library);
  assert.equal(seeded.refined.stepSeconds,8);
  assert.equal(seeded.refined.selection.eventStep,2);
  const saved=precisionStudy(p,{id:'summary'},library);
  assert.equal(saved.refined.stepSeconds,10);
  assert.equal(saved.refined.selection.eventStep,5);
});

test('conflicting EOP, mixed frames and table gaps are flagged without false positives from source flags',()=>{
  const eop=[[epoch,.18,.01,.02,'OBS'],[epoch+day,.19,.02,.03,'OBS']];
  const a=vehicle(1,{eop}),b=vehicle(2,{eop:eop.map(r=>[...r.slice(0,4),'EST'])});
  const p={records:[a,b],start:epoch,end:epoch+day};
  assert.equal(precisionAssumptions(p).warnings.length,0);
  b[16].forces.eop[1][1]+=.02;
  assert.match(precisionAssumptions(p).warnings[0],/conflicting Earth orientation/);
  const mixed=precisionAssumptions({...p,records:[a,vehicle(3)],end:epoch+3*day});
  assert.match(mixed.warnings.join(' '),/mixes nominal/);
  assert.match(mixed.warnings.join(' '),/only part/);
});

test('integration refinement and initial uncertainty are independent of the saved force configuration',()=>{
  const record=vehicle(1,{gravity:0,sun:false,moon:false,srp:false,rtol:1e-9,maxStepSeconds:120});
  const p=createScenario({start:epoch,end:epoch+day,records:[record]});
  const options={kind:'integration',id:'sat:'+record[0],time:epoch+3600000,uncertainty:true};
  const result=precisionStudy(p,options,library);
  assert.equal(result.rows.length,6);
  assert.ok(result.rows.every(r=>Number.isFinite(r.delta)));
  assert.match(result.notes.join(' '),/RMS/);
  assert.match(result.fine,/1e-10.*60 s/);
  assert.equal(p.records[0][16].forces.maxStepSeconds,120);
  assert.throws(()=>precisionStudy(p,{...options,time:epoch+2*day},library),/Choose a UTC time/);
});

test('grid and time refinement vary one setting, respect the coverage window and preserve figure thresholds',()=>{
  const definition={id:'survey',name:'Survey',window:{start:epoch+60000,end:epoch+1800000},
    settings:{grid:{spacing:30},stepSeconds:120,sensitivity:true},
    figures:[{name:'Longest gap',metric:'longestGapS',statistic:'p95',threshold:1200,relation:'lte'}]};
  const p=createScenario({records:[vehicle(1)],start:epoch,end:epoch+day,coverageDefinitions:[definition]});
  const run=axis=>precisionStudy(p,{kind:'coverage',id:'coverage:survey',axis},library);
  for(const axis of ['time','spacing','refine']){
    const result=run(axis);
    assert.equal(result.start,definition.window.start);
    assert.equal(result.end,definition.window.end);
    assert.equal(result.settings.grid.spacing,axis==='spacing'?15:30);
    assert.equal(result.settings.stepSeconds,axis==='time'?60:120);
    assert.equal(result.settings.grid.mode,axis==='refine'?'refined':'sampled');
    assert.equal(result.settings.sensitivity,false);
    const expected=computeCoverage(coverageInputs(p,{...definition,settings:result.settings}),library);
    const [metric]=evaluateFigures(expected,definition.figures);
    assert.equal(result.rows[1].fine,expected.meanCoveragePct);
    assert.equal(result.rows[2].fine,metric.value);
    assert.equal(result.rows[4].fine,metric.satisfiedPct);
  }
  assert.equal(p.coverageDefinitions[0].settings.grid.spacing,30);
  assert.equal(p.coverageDefinitions[0].settings.sensitivity,true);
  p.coverageDefinitions[0].settings.grid.spacing=4;
  assert.match(run('spacing').fine,/2° · 16200 cells/);
});
