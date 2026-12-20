import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import test from 'node:test';
import * as lib from 'satellite.js';
import {readAnnual,crossing,annualReplay,compareControl,perturbControl,sourceChecks} from '../public/annual-checks.mjs';
import {campaignSettings} from '../public/engineering-orbit.mjs';
import {solveTrajectory} from '../public/force-solver.mjs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const file=read('public/annual-reference.json'),bundle=readAnnual(file);
const near=(x,y,t=1e-7)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<t,x+' differs from '+y);
const arc=JSON.parse(read('output/Annual-controls/browser-plan.json'));
const oracle=bundle.controls.find(s=>s.id==='adaptive').reference;
test('independent endpoints agree with their files and all perturbation pairs match',()=>{
  assert.throws(()=>readAnnual(file.replace('550','555')),/checksum/);
  assert.equal(bundle.controls.length,19);
  for(const spec of bundle.controls){
    const path=spec.source;
    assert.ok(path.startsWith('output/Annual-')&&path.endsWith(spec.reference.scenario+'.json'));
    const original=read(path);
    assert.equal(createHash('sha256').update(original).digest('hex'),spec.sha256);
    assert.deepEqual(JSON.parse(original),spec.reference);
    if(spec.alternate)assert.equal(bundle.controls.find(s=>s.id===spec.alternate).mode,spec.mode);
    assert.ok(spec.reference.rows.every(row=>row.p.length===3&&row.p.every(Number.isFinite)));
  }
  assert.equal(oracle.rows.at(-1).day,365);
});
test('crossing is signed, exact for a prescribed cubic, and unbracketed events stay missing',()=>{
  const ref={p:[7e6,0,0],vel:[0,7600,0]};
  for(const shift of [.03,-.02,1.1]){
    const bracket=[-1,-.5,0,.5,1].map(dt=>{
      const s=dt-shift;
      return {dt,p:[7e6-s*s,7600*s+s**3,4*s],v:[-2*s,7600+3*s*s,4]};
    });
    const {crossingMs,interpolationM}=crossing(bracket,ref);
    near(interpolationM,0);
    if(shift>1)assert.equal(crossingMs,null);
    else near(crossingMs,shift*1000);
  }
});
test('control budgets retain RTN signs, separate convergence and distinguish absent evidence',()=>{
  const rows=compareControl(arc,oracle,{alternate:bundle.controls.find(s=>s.id==='adaptive-tight').reference});
  const r=rows[3];
  assert.ok(r.transverseM<0&&r.crossingMs>0);
  near(Math.hypot(r.radialM,r.transverseM,r.normalM),r.positionM);
  assert.equal(rows[0].crossingMs,null);
  assert.ok(rows.at(-1).referenceChangeM>60);
  assert.equal(rows.at(-1).status,'Within · reference sensitive');
  assert.equal(compareControl(arc,oracle).at(-1).status,'Within · no reference check');
  assert.equal(compareControl(arc,oracle,{positionM:.001})[3].status,'Over budget');
  assert.equal(compareControl(arc,oracle,{crossingMs:.0001})[3].status,'Over budget');
  assert.equal(compareControl(arc,{rows:[]})[3].status,'Missing reference');
  assert.equal(compareControl({...arc,rows:[{...arc.rows[1],bracket:null}]},oracle)[0].status,'Timing gap');
  assert.throws(()=>compareControl(arc,oracle,{positionM:0}),/positive/);
});
test('scripted source perturbation leaves the nominal solve untouched and reports actual local timing',()=>{
  const before=JSON.stringify(bundle.design);
  for(const [key,[,delta]] of Object.entries(sourceChecks))perturbControl(bundle.design,'plan',key,delta);
  const progress=[];
  const result=annualReplay(bundle,lib,{day:1,source:{key:'timeMs',delta:1},onProgress:p=>progress.push(p.progress)});
  assert.equal(before,JSON.stringify(bundle.design));
  assert.equal(result.rows.length,2);
  assert.equal(progress.at(-1),1);
  near(result.rows[1].sourceCrossingMs,-1,1e-4);
  assert.ok(result.rows[1].sourceM>7&&result.rows[1].sourceM<8);
  assert.ok(result.rows[1].positionM<.01);
  assert.throws(()=>annualReplay(bundle,lib,{id:'full-5',day:30}),/reference horizon/);
  assert.throws(()=>annualReplay(bundle,lib,{source:{key:'timeMs',delta:.5}}),/whole milliseconds/);
  assert.throws(()=>annualReplay(bundle,lib,{id:'central',source:{key:'densityPct',delta:1}}),/disabled/);
  assert.throws(()=>annualReplay(bundle,lib,{rtol:1e-12,maxStepSeconds:30,refine:true}),/refinement/);
});
test('fractional endpoint branch is reversible in time and leaves the ordinary trajectory unchanged',()=>{
  const epoch=Date.UTC(2026,11,15,6);
  const make=()=>solveTrajectory([7100,0,0,0,7,0],epoch,(_t,y,out)=>{
    for(let i=0;i<3;i++){out[i]=y[i+3];out[i+3]=-1e-6*y[i];}
    return 1;
  },{rtol:1e-10,maxStepSeconds:75});
  const trajectory=make(),control=make();
  for(const s of [25,-25,175,-175]){
    const t=epoch+s*1000;
    const exact=trajectory(t,{endpoint:true});
    near(exact.position.x,7100*Math.cos(s/1000),1e-9);
    near(exact.velocity.x,-7.1*Math.sin(s/1000),1e-11);
    assert.deepEqual(trajectory(t),control(t));
    assert.deepEqual(trajectory(t,{endpoint:true}),exact);
  }
});
test('new campaign ignition uses exact endpoints and archived trajectories keep the historical states',()=>{
  assert.equal(campaignSettings().exactIgnition,true);
  const legacy=annualReplay(bundle,lib,{id:'trim-5',day:3});
  assert.throws(()=>annualReplay(bundle,lib,{id:'daily-trim',day:1,exactIgnition:'false'}),/true or false/);
  const explicit=annualReplay(bundle,lib,{id:'trim-5',day:3,exactIgnition:false});
  assert.deepEqual(explicit.rows,legacy.rows);
  const precise=annualReplay(bundle,lib,{id:'trim-5',day:3,exactIgnition:true});
  assert.ok(precise.rows.at(-1).positionM<.005);
  assert.ok(legacy.rows.at(-1).positionM>.1);
  assert.equal(legacy.rows[2].massErrorKg,precise.rows[2].massErrorKg);
});

test('daily boundaries use one-sided force samples, including retrograde time and leap day',()=>{
  const midnight=Date.UTC(2024,1,29),accel=t=>t<midnight?1e-6:-4e-6;
  for(const sign of [1,-1]){
    const start=midnight-sign*13000;
    const solve=solveTrajectory([7400,0,0,0,0,0],start,(ms,y,out)=>{
      out[0]=y[3];out[3]=accel(ms);return 1;
    },{rtol:1e-10,maxStepSeconds:90});
    const t=midnight+sign*47000;
    const a=accel(start),b=accel(t),expected=7400+.5*a*13**2+a*13*47+.5*b*47**2;
    near(solve(t).velocity.x,sign*(a*13+b*47),1e-13);
    near(solve(t,{endpoint:true}).position.x,expected,1e-10);
    near(solve(midnight).velocity.x,sign*a*13,1e-13);
  }
});
test('a midnight at the overlap of two solver pages survives eviction and backward seeks',()=>{
  const midnight=Date.UTC(2026,0,1);
  // The first 512 one-second steps end at the date change. Sample across
  // the shared anchor, then force eviction from the twelve-page cache.
  for(const sign of [1,-1]){
    const start=midnight-sign*512000;
    const solve=solveTrajectory([7400,0,0,0,0,0],start,(ms,y,out)=>{
      out[1]=y[4];out[4]=ms<midnight?2e-6:5e-6;return 1;
    },{rtol:1e-10,maxStepSeconds:1});
    const left=midnight-sign*375,right=midnight+sign*375;
    const incoming=sign>0?2e-6:5e-6,outgoing=sign>0?5e-6:2e-6;
    const a=solve(left),b=solve(right);
    near(a.velocity.y,sign*incoming*(512-.375),1e-13);
    near(b.velocity.y,sign*(512*incoming+.375*outgoing),1e-13);
    assert.ok(solve(midnight+sign*8000000));
    assert.deepEqual(solve(right),b);
    assert.deepEqual(solve(left),a);
    assert.deepEqual(solve(right),b);
  }
});
test('daily references and original controls expose the change without changing the budget',()=>{
  const load=id=>bundle.controls.find(s=>s.id===id);
  for(const [id,mode] of [['daily','plan'],['daily-trim','trim-exact']]){
    const spec=load(id),original=load(spec.archive),wide=load(spec.alternate);
    assert.ok(spec.reference.dailySplit&&wide.reference.dailySplit);
    assert.equal(spec.reference.penumbraStepS,.45);
    assert.equal(wide.reference.penumbraStepS,.9);
    const coarse=JSON.parse(read('output/Annual-controls/browser-'+mode+'.json'));
    const refined=JSON.parse(read('output/Annual-controls/browser-'+mode+'-tight.json'));
    const row=compareControl(coarse,spec.reference,{alternate:wide.reference,refined}).at(-1);
    assert.equal(row.day,365);
    assert.ok(row.positionM<25&&Math.abs(row.crossingMs)<20);
    assert.ok(row.referenceChangeM<2.5&&row.browserChangeM<2.5);
    assert.equal(compareControl(coarse,original.reference).at(-1).status,'Over budget');
    const one=annualReplay(bundle,lib,{id,day:1});
    assert.equal(one.exactIgnition,id==='daily-trim');
    assert.equal(one.archive,original.sha256);
    assert.equal(one.alternate,wide.sha256);
    assert.ok(Number.isFinite(one.rows.at(-1).archivePositionM));
    assert.equal(JSON.parse(one.run.inputs).archive,one.archive);
  }
});
