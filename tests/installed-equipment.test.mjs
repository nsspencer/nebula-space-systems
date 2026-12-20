import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {registry} from '../public/studio-registry.mjs';
import {deckAntenna,phaseCenterM,mountBasis} from '../public/rf-antenna.mjs';
import {makeAntenna} from '../public/rf-equipment.mjs';
import {normalizeInstallation,installedTiming} from '../public/rf-installation.mjs';
import {defineChain} from '../public/studio-chains.mjs';
import {downlinkReader} from '../public/studio-link-pass.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {clockLibrary,newStudy} from '../public/pnt-settings.mjs';
import {antennaPlacement} from '../public/pnt-hardware.mjs';
import {runPnt} from '../public/pnt-model.mjs';
import {publishPnt} from '../public/pnt-results.mjs';
import {newEngineering,runMission} from '../public/engineering-mission.mjs';
const epoch=Date.UTC(2026,11,15);
const oscillator={biasNs:8,offsetPpb:.25,agingPpbDay:0,phaseSigmaNs:0,frequencySigmaPpb:0,whitePpb:0,walkPpb:0};
const installation={epochMs:epoch,referenceMHz:10,mountM:[0,0,2],pcoM:[0,0,.5],oscillator,
  startMs:epoch,endMs:epoch+60000,source:'Synthetic characterization',delay:[[0,10,9],[60,16,11]]};
const near=(a,b,tol=1e-8)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<tol,a+' vs '+b);
const make=extra=>makeAntenna('panel',{name:'Reference patch',parent:'sat:3000000891',
  antenna:{model:'isotropic',frequencyMHz:1575.42,polarization:'rhcp',installation,...extra}});
function fixture(){
  const record=createVehicle({kind:'ideal',epoch,id:'3000000891',name:'Calibration vehicle',perigeeKm:550,inclination:52,raan:0,anomaly:0},lib);
  const longitude=-lib.gstime(new Date(epoch))*180/Math.PI;
  const station={id:'test',label:'Calibration site',latitude:0,longitude:longitude< -180?longitude+360:longitude,heightKm:0};
  const p=createScenario({name:'Shared hardware',start:epoch,end:epoch+90000,records:[record],selectedId:record[0],targets:[station]});
  const receiver='sat:'+record[0];
  p.lab=buildGraph(p).lab;
  p.lab.nodes.push(make());
  const profile={clock:'simultaneous',frequencyMHz:1575.42,rxMHz:1575.42,rxAntennaId:'panel'};
  p.lab=defineChain(p,{name:'Calibration link',mode:'adaptive',paths:[{nodes:['point:test',receiver],legs:[{profile}]}]}).lab;
  const active=newStudy(p,receiver,'installed');
  active.installationId='panel';active.stepS=30;
  const unaffected=newStudy(p,receiver,'local');
  p.workspace={pnt:{version:1,clocks:clockLibrary(),studies:[active,unaffected],active:active.id}};
  const c=p.workspace.engineering=newEngineering(p,record[0]);
  c.setup.hardware='reference';c.installationId='panel';
  return importScenario(exportScenario(p,{includePrivate:true}));
}
test('published receiver revision follows the installed panel and excludes the dormant oscillator',()=>{
  const p=fixture();
  function revision(p){
    const project=structuredClone(p);
    publishPnt(buildGraph(p),project,runPnt(p,p.workspace.pnt,lib).result,['phaseNs']);
    const [run]=Object.values(project.lab.publications);
    assert.ok(run.dependencies.some(x=>x.id==='panel'));
    return run.revision;
  }
  const original=revision(p),bank=p.workspace.pnt;
  const s=bank.studies.find(t=>t.id==='installed');
  const old=bank.clocks.find(v=>v.id===s.local);
  assert.notEqual(s.reference,s.local);
  old.biasNs+=3;
  assert.equal(revision(p),original);
  p.lab.nodes.find(n=>n.id==='panel').antenna.installation.mountM[2]+=1;
  assert.notEqual(revision(p),original);
});
test('LVLH mount and phase center transform into PNT deck axes with roll intact',()=>{
  for(const [mountAzDeg,mountOffDeg,rollDeg] of [[0,0,0],[0,180,90],[47,33,-20],[-52,125,14]]){
    const node=make({mountAzDeg,mountOffDeg,rollDeg,installation:{...installation,pcoM:[.02,.1,.03]}});
    const axes=mountBasis(mountAzDeg,mountOffDeg,rollDeg),offset=phaseCenterM(node.antenna);
    const deck=antennaPlacement(deckAntenna(node));
    for(let i=0;i<3;i++){
      near(deck.offsetM[i],offset[i]*(i?-1:1));
      for(let j=0;j<3;j++)near(deck.axes[j][i],axes[j][i]*(i?-1:1));
    }
  }
});
test('one stable installation drives RF, timing, PNT and engineering with selective invalidation',()=>{
  const p=fixture(),a=registry(p),path=rfPaths(p)[0];
  assert.ok(path.profile.rxAntenna.installation);
  const read=downlinkReader(path.profile,{...path,lib});
  const overhead=read(epoch);
  near(overhead.rangeKm,550-2.5/1000,1e-6);
  near(overhead.freeSpaceDb,20*Math.log10(4*Math.PI*overhead.rangeKm*1575.42e6/299792.458),1e-6);
  near(overhead.receiverClockHz,.25*1575.42*.001);
  const {result}=runPnt(p,p.workspace.pnt,lib);
  assert.equal(result.c.installed.id,'panel');
  assert.equal(result.local.id,'panel');
  assert.equal(result.c.hardware.antennas[0].mountM[2],-2);
  const labels=['valid','valid','valid','expired'];
  for(const [i,t] of [0,30,60,90].entries()){
    const time=epoch+t*1000,link=read(time),row=result.rows[i];
    const bias=8+.25*t,delay=[10,13,16,16][i],error=[1,3,5,16][i];
    near(row.phaseNs,bias);near(row.installedDelayNs,delay);near(row.delayResidualNs,error);
    assert.equal(row.calibrationStatus,labels[i]);
    near(link.installedDelayNs,delay);near(link.timeTagBiasNs,bias+error);near(link.delayResidualNs,error);
    assert.equal(link.timingCalibrated,i===3?0:1);
  }
  const mission=runMission(p,p.workspace.engineering,lib);
  assert.equal(mission.inputs.signals.installed.id,'panel');
  assert.equal(mission.inputs.signals.clock.offsetPpb,.25);
  const q=structuredClone(p),node=q.lab.nodes.find(n=>n.id==='panel');
  node.params.mountOffDeg=180;
  node.antenna.installation.mountM=[0,0,-1];
  const b=registry(q);
  for(const id of [path.id,'@engineering','@pnt:installed'])assert.notEqual(a.revision(id),b.revision(id),id);
  for(const id of ['@clock:oven','@pnt:local','point:test','sat:3000000891'])assert.equal(a.revision(id),b.revision(id),id);
  const next=rfPaths(q)[0];
  near(downlinkReader(next.profile,{...next,lib})(epoch).rangeKm,550+1.5/1000,1e-6);
  const nav=runPnt(q,q.workspace.pnt,lib).result;
  assert.equal(nav.c.hardware.antennas[0].mountM[2],1);
  assert.equal(nav.c.hardware.antennas[0].pattern.mountOffDeg,0);
  q.lab.nodes=q.lab.nodes.filter(n=>n.id!=='panel');
  assert.throws(()=>runPnt(q,q.workspace.pnt,lib),/unavailable/);
  assert.throws(()=>runMission(q,q.workspace.engineering,lib),/unavailable/);
});
test('calibration data reject duplicate epochs, ambiguous installation and unqualified claims',()=>{
  assert.throws(()=>normalizeInstallation({...installation,source:''}),/validity/);
  assert.throws(()=>normalizeInstallation({...installation,delay:[[0,1,0],[0,1,0]]}),/Delay/);
  assert.throws(()=>make({law:'track'}),/rigid/);
  const d=normalizeInstallation({...installation,delay:[[1,8,7],[2,9,7]]});
  near(installedTiming(d,epoch).correctionNs,0);
  near(installedTiming(d,epoch+1500).residualNs,1.5);
  near(installedTiming(d,epoch+3000).residualNs,9);
  assert.equal(installedTiming(normalizeInstallation({epochMs:epoch}),epoch).status,'uncharacterized');
});
