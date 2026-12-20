import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {rfLab} from '../examples/rf-lab.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {normalizeRFStudy,runRFStudy,rfStudyCost} from '../public/rf-study.mjs';
import {downlinkReader} from '../public/studio-link-pass.mjs';
import {newEngine,buildGraph} from '../public/lab-engine.mjs';
import {aggregate} from '../public/studio-spatial.mjs';
import {solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';

const saved=()=>importScenario(readFileSync(new URL('../output/Aster-RF.json',import.meta.url),'utf8'));
const replay=p=>importScenario(exportScenario(p,{includePrivate:true}));
const reader=path=>downlinkReader(path.profile,{...path,lib});
const sinr='uplink-path1-hop1-sinrDb',at=(e,p,id)=>e.run(p,{id,time:p.time,mode:'at'}).value;
const close=(a,b,tol=1e-8)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<tol,a+' vs '+b);

test('the portable RF lab reproduces the scripted GUI objects, shared apertures and receiver interval',()=>{
  const p=saved(),built=rfLab(),paths=rfPaths(p),e=newEngine(lib);
  assert.deepEqual(p.workspace.rfStudy,built.workspace.rfStudy);
  assert.deepEqual(paths.map(r=>r.profile),rfPaths(built).map(r=>r.profile));
  assert.deepEqual(paths.map(r=>r.uplink),[true,true,false]);
  assert.deepEqual(paths[0].profile.rxAntenna,paths[2].profile.txAntenna);
  assert.deepEqual(e.run(p,{id:paths[0].route}).series[0].intervals,[{start:1774008569453,end:1774008630548}]);
  close(at(e,p,sinr),12.800406338615261);
  assert.ok(at(e,p,paths[2].id)>0);
  assert.equal(at(e,p,paths[0].id),0);
  // A profile authored before frequency and tuning were exposed as trade axes.
  const old=p.lab.nodes.find(n=>n.id===paths[0].id);
  delete old.params.frequencyMHz;delete old.params.rxMHz;
  close(at(e,replay(p),sinr),12.800406338615261);
});

test('paired Monte Carlo replays across sessions, preserves passive semantics and handles zero variance',()=>{
  const p=saved(),[path]=rfPaths(p),base=p.workspace.rfStudy,read=reader(path);
  const result=runRFStudy(path,base,read);
  assert.deepEqual(runRFStudy(path,base,reader(path)),result);
  assert.equal(result.seconds,1200);
  const [nom,low]=result.rows;
  assert.equal(nom.value,.5);assert.equal(low.value,.1);
  assert.equal(nom.nominal.seconds,62);assert.equal(low.nominal.seconds,0);
  assert.equal(nom.p05,50);assert.equal(nom.p50,62);close(nom.p95,71.7);
  assert.ok(result.rows.every(r=>r.nominal.mb===0&&r.medianMB===0));
  const certain=runRFStudy(path,{...base,signalSigma:0,noiseSigma:0,draws:3},read);
  for(const r of certain.rows)assert.deepEqual([r.p05,r.p50,r.p95],Array(3).fill(r.nominal.seconds));
  const data=rfPaths(p)[2];
  const ret=runRFStudy(data,{...base,id:data.id,levels:[],draws:2,signalSigma:0,noiseSigma:0},reader(data));
  assert.equal(ret.passive,false);
  assert.ok(ret.rows[0].nominal.mb>0);
  assert.equal(ret.rows[0].nominal.mb,ret.rows[0].medianMB);
});

test('a symmetric signal error at the exact threshold gives half the draws service within sampling error',()=>{
  const p=rfLab(),[path]=rfPaths(p),read=reader(path);
  path.profile.minSnrDb=read(p.time).sinrDb;
  const result=runRFStudy(path,{...p.workspace.rfStudy,start:p.time-50,end:p.time+50,
    levels:[],draws:512,signalSigma:1,noiseSigma:0},read);
  close(result.rows[0].successPct,50,7);
  assert.equal(result.rows[0].p05,0);assert.equal(result.rows[0].p95,.1);
});

test('a short timed outage splits study samples even when shorter than the step',()=>{
  const p=rfLab(),[path]=rfPaths(p);
  path.profile.signals.push({name:'Brief noise',powerDbw:-80,frequencyMHz:2200,widthMHz:.01,start:p.time,end:p.time+120});
  const settings={...p.workspace.rfStudy,start:p.time-1000,end:p.time+1000,levels:[],draws:2,step:2,signalSigma:0,noiseSigma:0};
  const result=runRFStudy(path,settings,reader(path));
  close(result.rows[0].nominal.seconds,1.88);
  assert.throws(()=>runRFStudy(path,settings,()=>null),/trajectory/);
  assert.throws(()=>runRFStudy(path,{...settings,axis:'rxGainDbi'},reader(path)),/active/);
  for(const change of [{levels:[1,1]},{draws:0},{levels:[NaN]},{step:0},{seed:-1},{signalSigma:-1},{end:settings.start}])
    assert.throws(()=>normalizeRFStudy({...settings,...change}));
});

test('RF study runs beyond old draw, level, timing and evaluation caps with bounded batches',()=>{
  const p=rfLab(),[path]=rfPaths(p),start=p.start;
  const raw={...p.workspace.rfStudy,start,end:start+8100000,step:.1,axis:'txPowerW',levels:Array.from({length:35},(_,i)=>i+1),draws:513};
  const cost=rfStudyCost(path,raw);
  assert.equal(cost.samples,81000);
  assert.ok(cost.large&&cost.evaluations>2000000&&cost.cases>=35);
  const hidden=runRFStudy(path,raw,()=>({visible:false}));
  assert.equal(hidden.runs.length,cost.cases*513);
  close(hidden.available,8100,1e-6);
  assert.equal(hidden.visible,0);
  const read=reader(path),q={...raw,start:p.time-103000,end:p.time+103000,levels:[],draws:2,signalSigma:0,noiseSigma:0};
  const result=runRFStudy(path,q,read);
  close(result.available,206);
  assert.equal(result.rows[0].p50,result.rows[0].nominal.seconds);
});

test('RF map and pass respond to shared hardware and signal edits without stale cached samples',()=>{
  const p=saved(),e=newEngine(lib),id='rf-swath';
  const center=()=>e.run(p,{id,time:p.time}).sites.find(s=>s.latitude===0&&s.longitude===0).value;
  const grid=p.lab.grids.find(g=>g.id===id);
  grid.spacing=.5;
  const initial=center();
  close(initial,at(e,p,sinr));
  assert.ok(e.run(p,{id,time:p.time}).sites[0].value<initial-20);
  const before=buildGraph(p).signature(id,p.time);
  p.lab.nodes.find(n=>n.id==='survey-array').params.columns=2;
  assert.notEqual(buildGraph(p).signature(id,p.time),before);
  close(center(),initial-10*Math.log10(2),.0001);
  close(center(),reader(rfPaths(p)[0])(p.time).sinrDb);
  const edited=buildGraph(p).signature(id,p.time);
  p.lab.nodes.find(n=>n.id===p.workspace.rfStudy.id).downlink.signals[0].powerDbw=-100;
  assert.notEqual(buildGraph(p).signature(id,p.time),edited);
  assert.ok(center()<initial-20);
  assert.deepEqual(e.run(p,{id:'uplink-path1'}).series[0].intervals,[]);
  grid.colorRange=[10,2];
  assert.throws(()=>buildGraph(p),/color limits/);
});

test('a spatial duration measurement and a remapped antenna group use the same path geometry as the report',()=>{
  const p=saved(),e=newEngine(lib),[path]=rfPaths(p);
  p.lab.grids.push({id:'dwell',name:'Dwell',south:0,north:0,west:0,east:0,spacing:1,heights:[0],
    pointId:path.from,component:path.route,stat:'duration',stepSeconds:2});
  close(e.run(p,{id:'dwell'}).sites[0].value,61.095);
  p.targets.push({...p.targets[0],id:'second',label:'Second',longitude:.25});
  const group=aggregate(buildGraph(p),sinr,path.from,[path.from,'point:second'],'max','synthetic',{save:true});
  p.lab.nodes.push(...group.nodes);
  const q=replay(p);
  assert.equal(rfPaths(q).length,3);
  const second=reader({...path,station:p.targets[1]})(p.time).sinrDb;
  close(at(e,q,group.memberIds[1]),second);
  close(at(e,q,group.id),Math.max(second,at(e,q,sinr)));
});

test('the general trade study promotes aperture size and frequency changes back to every dependent RF path',()=>{
  const p=rfLab(),[path]=rfPaths(p);
  const recipe={minValid:5,stepSeconds:1,dimensions:[{node:'survey-array',key:'columns',values:[2,4]},
    {node:path.id,key:'frequencyMHz',values:[2200,2200.01]}],
    metrics:[{node:sinr,stat:'max',direction:'max'},{node:path.route,stat:'duration'}]};
  const trade=solveLabTrade(p,recipe,lib);
  assert.equal(trade.rows.length,4);
  for(const row of trade.rows){
    assert.equal(row.partial,false);
    assert.ok(row.m1>0);
    const trial=replay(labTradeProject(p,recipe,row.index,lib)),paths=rfPaths(trial);
    assert.equal(paths[0].profile.rxAntenna.columns,row.parameters.p0);
    assert.equal(paths[2].profile.txAntenna.columns,row.parameters.p0);
    assert.equal(paths[0].profile.frequencyMHz,row.parameters.p1);
    assert.equal(trial.lab.nodes.find(n=>n.id==='survey-array').antenna.columns,row.parameters.p0);
    assert.equal(trial.lab.nodes.find(n=>n.id===path.owner).chain.paths[0].legs[0].profile.frequencyMHz,row.parameters.p1);
    close(at(newEngine(lib),trial,sinr),row.m0);
  }
  assert.equal(rfPaths(p)[0].profile.rxAntenna.columns,4);
});
