import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {downlinkReader,inspectPass} from '../public/studio-link-pass.mjs';
import {normalizeLink} from '../public/studio-link-budget.mjs';
import {normalizeSpectrum,spectrumAxis,spectrumRow} from '../public/rf-spectrum.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {defineChain} from '../public/studio-chains.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {validateRF} from '../public/rf-validation.mjs';

// Python only reads math constants and the synthetic inputs in its own file.
// This comparator uses the same authored inputs with the JS orbital engine.
const fixture=JSON.parse(readFileSync(new URL('../validation/rf-reference.json',import.meta.url),'utf8'));
test('in-app validation detects perturbed references and checks all bins',()=>{
  const result=validateRF(fixture,lib,20);
  assert.equal(result.failed,0);
  assert.equal(result.rows.find(r=>r.name==='Spectrum bins').count,320);
  const other=structuredClone(fixture);
  other.samples[0].binsDbw[0]+=1;
  other.samples[0].active=!other.samples[0].active;
  other.qualified[0][0]+=15;
  const failed=validateRF(other,lib).rows.filter(r=>r.failed);
  assert.deepEqual(failed.map(r=>r.name).sort(),['Receiver service','Spectrum bins','States and counts','Workbench service']);
});
const {epoch:start,end,station,craft,profile,samples,detuned}=fixture;
const context={record:createVehicle(craft,lib),station,start,end,uplink:true,lib};
const limits={rangeKm:5e-5,radialKmS:1e-6,delayS:1e-9,elevation:1e-5,dopplerHz:.01,noiseK:1e-9,binDbw:.0002};
const errors=new Map();
function close(field,a,b){
  if(b==null||typeof b==='boolean'||field==='qualified')return assert.equal(a,b,field);
  assert.ok(Number.isFinite(a)&&Number.isFinite(b),field+' is missing');
  const delta=Math.abs(a-b);
  errors.set(field,Math.max(errors.get(field)??0,delta));
}
function checkRows(p,reference){
  const read=downlinkReader(p,context);
  const cfg=normalizeSpectrum({id:'bench',centerMHz:p.rxMHz,spanMHz:p.bandwidthMHz,
    rbwKHz:4.25,filter:'band',units:'dBW'});
  const axis=spectrumAxis(cfg);
  for(const {ms,binsDbw,...truth} of reference){
    const t=start+ms,r=read(t);
    assert.ok(r,'Missing orbit at '+ms);
    for(const [key,expected] of Object.entries(truth))close(key,r[key],expected);
    const s=spectrumRow(cfg,axis,[p],[r],t);
    assert.equal(s.values.length,binsDbw.length);
    for(const [i,v] of binsDbw.entries())close('binDbw',s.values[i],v);
    close('integratedDbw',s.integratedDbm-30,truth.totalInputDbw);
  }
}
test('independent inclined RF uplink compares propagation, array phasors, receiver and filter energy',()=>{
  checkRows(normalizeLink(profile),samples);
  checkRows(normalizeLink({...profile,rxMHz:profile.rxMHz+1}),[detuned]);
  console.log('Largest RF differences',Object.fromEntries(errors));
  for(const [field,max] of errors)assert.ok(max<=(limits[field]??.00001),field+' mismatch '+max);
});
test('independent visibility, threshold windows, subsecond interruption and mistuned pass',()=>{
  const pass=inspectPass(profile,context);
  assert.equal(pass.volumeMB,0);
  const accepted=pass.rows.filter(r=>r.qualified);
  function compare(edges,reference){
    assert.equal(edges.length,reference.length);
    let worst=0;
    for(const [i,{start:a,end:b}] of edges.entries()){
      worst=Math.max(worst,Math.abs(a-start-reference[i][0]),Math.abs(b-start-reference[i][1]));
    }
    console.log('Largest difference across '+edges.length+' interval(s)',worst,'ms');
    assert.ok(worst<=1.5);
  }
  compare(pass.access,fixture.lineOfSight);
  compare(accepted,fixture.qualified);
  assert.equal(accepted[1].start-accepted[0].end,120);
  const absent=inspectPass({...profile,rxMHz:profile.rxMHz+1},context);
  assert.deepEqual(absent.access,pass.access);
  assert.equal(absent.usableS,0);
  assert.ok(absent.rows.every(r=>r.passbandDbw==null&&r.mode==null));
});
test('stored Workbench uplink recovers both qualified intervals at a 30-second search step',()=>{
  const project=createScenario({start,end,records:[context.record],targets:[station]});
  const chain=defineChain(project,{name:'Calibration uplink',mode:'adaptive',
    paths:[{nodes:['point:'+station.id,'sat:'+craft.id],legs:[{profile}]}]});
  project.lab=chain.lab;
  const fresh=importScenario(exportScenario(project,{includePrivate:true}));
  const engine=newEngine(lib);
  const qualified=engine.run(fresh,{id:chain.id,mode:'routes',stepSeconds:30}).yes;
  assert.equal(qualified.length,fixture.qualified.length);
  for(const [i,{start:a,end:b}] of qualified.entries()){
    const [t,u]=fixture.qualified[i];
    assert.ok(Math.abs(a-start-t)<=1.5&&Math.abs(b-start-u)<=1.5);
  }
  assert.equal(qualified[1].start-qualified[0].end,120);
});
