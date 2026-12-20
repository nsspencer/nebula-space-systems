import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {shareEquipment} from '../public/rf-equipment.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {downlinkReader,inspectPass,passSlices} from '../public/studio-link-pass.mjs';
import {newEngine,buildGraph} from '../public/lab-engine.mjs';
import {defineChain} from '../public/studio-chains.mjs';
import {solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';
import {runOperations} from '../public/rf-operations-model.mjs';
const read=name=>importScenario(readFileSync(new URL('../output/'+name+'.json',import.meta.url),'utf8'));
const replay=p=>importScenario(exportScenario(p,{includePrivate:true}));
const base=()=>read('Sable/Sable-study'),demo=()=>read('Sable-system');
const reader=path=>downlinkReader(path.profile,{...path,lib});
const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);
const obj=(p,id)=>p.lab.nodes.find(n=>n.id===id);
const metric=(path,name='sinrDb')=>path.id.replace(/rate$/,name);
const setup=(p,n=3)=>{
  let i=0;
  return {...p,lab:shareEquipment(p,rfPaths(p).slice(0,n),{name:'Test',makeId:()=>'test-'+(++i)}).lab};
};
test('one shared front end updates both links, the original and unassigned link remain independent',()=>{
  const p=base(),a=rfPaths(p),linked=replay(setup(p,2)),b=rfPaths(linked),e=newEngine(lib);
  assert.ok(a.every(path=>!path.receiverId));
  assert.equal(b[0].receiverId,b[1].receiverId);
  assert.ok(!b[2].receiverId);
  const at=q=>b.map(path=>e.run(q,{id:metric(path),mode:'at',time:q.time}).value);
  const before=at(p);
  assert.deepEqual(at(linked),before);
  const front=linked.lab.nodes.find(n=>n.op==='rfFrontEnd');
  front.params.noiseFigureDb+=1;
  const after=at(linked);
  assert.ok(after[0]<before[0]-1&&after[1]<before[1]-1);
  assert.equal(after[2],before[2]);
  assert.deepEqual(at(p),before);
  assert.deepEqual(at(replay(linked)),after);
  const trial=structuredClone(linked);
  obj(trial,b[0].id).refs.rfSignal=b[1].profile.rfSignalId;
  assert.throws(()=>buildGraph(trial),/different endpoint/);
});

test('a shared source uses the tuned receiver, is counted once and survives short UTC windows',()=>{
  const p=setup(base()),[a,b]=rfPaths(p);
  const source=obj(p,b.profile.rfSignalId);
  source.params.frequencyMHz=a.profile.frequencyMHz;
  source.hardware.start=p.time+113;
  source.hardware.end=p.time+204;
  const [path]=rfPaths(p),read=reader(path),quiet=read(p.time),on=read(p.time+150);
  assert.equal(on.carriers.length,2);
  assert.equal(quiet.carriers.length,1);
  assert.ok(on.sinrDb<quiet.sinrDb);
  assert.equal(on.carriers[0].overlap,1);
  const check=clock=>passSlices({...path.profile,stepSeconds:5,clock},
    {...path,lib,start:p.time,end:p.time+2000});
  for(const clock of ['transmit','receive']){
    const found=check(clock).find(r=>r.carriers?.length===2);
    assert.ok(found);
    near(found.end-found.start,91,1.01);
    near(found.start+(clock==='receive'?0:found.delayS*1000),p.time+113,1.01);
  }
  const env=obj(p,a.profile.rfEnvironmentId);
  delete env.refs.source1;
  const original=base();
  near(reader(rfPaths(p)[0])(p.time+150).sinrDb,reader(rfPaths(original)[0])(p.time+150).sinrDb);
});

test('shared hardware is a parameter-study axis and the case retains graph references',()=>{
  const p=setup(base()),[a,b]=rfPaths(p),front=p.lab.nodes.find(n=>n.op==='rfFrontEnd');
  const recipe={minValid:5,stepSeconds:10,dimensions:[{node:front.id,key:'noiseFigureDb',values:[1,4]}],
    metrics:[{node:metric(a),stat:'max',direction:'max'},{node:metric(b),stat:'max'}]};
  const {rows}=solveLabTrade(p,recipe,lib);
  assert.equal(rows.length,2);
  assert.ok(rows[0].m0>rows[1].m0&&rows[0].m1>rows[1].m1);
  for(const row of rows){
    const trial=replay(labTradeProject(p,recipe,row.index,lib));
    for(const path of rfPaths(trial))assert.equal(path.profile.noiseFigureDb,row.parameters.p0);
  }
});

test('an embedded antenna becomes an editable mount and an inline transmitter retains its directional loss on other channels',()=>{
  const p=base(),[a,b]=rfPaths(p);
  const source=obj(p,b.id);
  delete source.refs.txAntenna;
  delete source.downlink.txAntennaId;
  delete source.downlink.txAntenna;
  source.downlink.txPattern=[[0,0,-3],[0,180,-3]];
  const rx=obj(p,a.id);
  delete rx.refs.rxAntenna;
  delete rx.downlink.rxAntennaId;
  rx.downlink.rxAntenna=a.profile.rxAntenna;
  const linked=replay(setup(p)),[path]=rfPaths(linked);
  assert.ok(path.profile.rxAntennaId&&path.profile.rxAntennaId!==a.profile.rxAntennaId);
  assert.deepEqual(path.profile.rxAntenna,a.profile.rxAntenna);
  assert.deepEqual(path.interferers[0].profile.txPattern,source.downlink.txPattern);
  const power=()=>reader(rfPaths(linked)[0])(p.time).carriers[0].inputDbw;
  const before=power();
  const tx=obj(linked,obj(linked,path.interferers[0].signalId).refs.device);
  tx.hardware.txPattern=[];
  near(power()-before,3);
});

test('a second adaptive hop uses the first hop at its own transmission epoch, including packet loss',()=>{
  const p=base(),[a,b]=rfPaths(p);
  const q={minElevation:0,frequencyMHz:2200,rxMHz:2200,txPowerW:100,symbolsMbaud:.1,txGainDbi:24,rxGainDbi:24,clock:'receive'};
  const quality={packetBits:100,ber:[[-100,.001],[100,.001]]};
  const chain=defineChain(p,{name:'Repeater',mode:'adaptive',paths:[{nodes:[a.from,a.to,b.from],
    legs:[{profile:{...q,electronics:{quality}}},{profile:{...q,symbolsMbaud:1,electronics:{relay:{mode:'regenerative'},quality}}}]}]});
  const result=replay({...p,lab:chain.lab}),[first,last]=rfPaths(result).slice(-2);
  const r=reader(last)(p.time),earlier=reader(first)(r.transmitTime);
  assert.equal(r.qualified,1);
  near(r.rateMbps,earlier.rateMbps);
  near(r.upstream.sinrDb,earlier.sinrDb);
  near(r.goodputMbps,r.rateMbps*.999**200);
  const pass=inspectPass(last.profile,{...last,lib,start:p.time-5000,end:p.time+5000});
  near(pass.volumeMB/pass.grossMB,.999**200);
  const e=newEngine(lib);
  near(e.run(result,{id:metric(last,'goodputMbps'),mode:'at',time:p.time}).value,r.goodputMbps);
});

test('portable receiver demo computes all three resource cases with a repeatable shared draw',()=>{
  const p=demo(),paths=rfPaths(p);
  assert.equal(new Set(paths.map(a=>a.receiverId)).size,1);
  assert.ok(paths.every(a=>a.interferers.length===2&&a.profile.electronics.filter.model==='butterworth'));
  const study=()=>runOperations(paths,p.workspace.rfOperations,paths.map(path=>
    downlinkReader(path.profile,{...path,lib,includeReplay:true},'receive')),{trades:true});
  const first=study().trade;
  assert.deepEqual(first.rows.map(row=>row.value),[1,2,3]);
  assert.ok(first.rows[1].probability>first.rows[0].probability);
  assert.deepEqual(study().trade,first);
});
