import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as satellite from 'satellite.js';
import {radiationExample} from '../examples/radiation-trades.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {ireneEphemeris} from '../public/radiation-ephemeris.mjs';
import {bindIrenePair} from '../public/radiation-irene.mjs';
import {compareFluence} from '../public/radiation-pedigree.mjs';
import {incidentEnvironment,runRadiation} from '../public/radiation-model.mjs';
import {electronMeV,protonMeV} from '../public/radiation-belts.mjs';

const p=radiationExample(),record=p.records[1];
const native=JSON.parse(await readFile(new URL('../validation/radiation-mission.json',import.meta.url),'utf8'));
const csv=(x,y)=>x.map((v,i)=>v+','+y[i]).join('\n');
const input=ref=>({
  model:ref.model,depths:ref.depths.join(' '),referenceDays:1,
  electronReference:csv(electronMeV,ref.fluence.electron),
  protonReference:csv(protonMeV,ref.fluence.proton),
  spectrumReferenceSource:'Native IRBEM · '+ref.model+' · '+ref.id+' · 2026-12-16 UTC at 60 s',
  reference:csv(ref.depths,ref.dose.map(d=>d.total/1000))
});
test('Compare independent IRBEM mission fluences first, then native SHIELDOSE-2 at five depths',async()=>{
  let maxDose=0,electron=0,proton=0,nodes=0;
  for(const ref of native){
    const vehicle=p.records.find(r=>r[0]===ref.id);
    const raw=input(ref);
    const pre=await incidentEnvironment(p,vehicle,raw,satellite);
    assert.equal(pre.history.length,0);assert.equal(pre.peak,null);
    assert.equal(pre.comparisons.length,128);
    assert.equal(pre.pedigree.environment.startUTC,new Date(p.start).toISOString());
    assert.equal(pre.pedigree.environment.endUTC,new Date(p.end).toISOString());
    for(const species of ['electron','proton']){
      const rows=pre.comparisons.filter(q=>q.species===species);
      let signal=0,difference=0;
      for(const [i,row] of rows.entries()){
        assert.equal(row.method,'Native node');nodes++;
        const weight=(rows[Math.min(i+1,63)].energy-rows[Math.max(i-1,0)].energy)/2;
        signal+=weight*row.expected;difference+=weight*Math.abs(row.residual);
      }
      assert.ok(signal>0&&difference<.005*signal);
      if(species==='electron')electron=Math.max(electron,100*difference/signal);
      else proton=Math.max(proton,100*difference/signal);
    }
    const r=await runRadiation(p,vehicle,raw,satellite);
    assert.deepEqual(r.spectra,pre.spectra);
    assert.equal(r.pedigree.environment.fluenceSha256,pre.pedigree.environment.fluenceSha256);
    assert.equal(r.reference.length,5);
    for(const d of r.reference){
      assert.ok(Number.isFinite(d.percent)&&Math.abs(d.percent)<.3);
      maxDose=Math.max(maxDose,Math.abs(d.percent));
    }
  }
  console.log('Native mission residuals (%)',JSON.stringify({cases:native.length,nodes,electron,proton,maxDose}));
});

// Simulated exchange format only. Use actual native mission fluences from
// the historical AE8/AP8 fixture as a known payload instead of claiming to
// generate AE9/AP9. Exercise both files and all intermediate coordinates.
async function pairFixture(){
  const arc=await ireneEphemeris(p,record,{step:60,duration:600},satellite);
  const points=(await arc.blob.text()).trim().split('\r\n').slice(1);
  const ref=native.find(q=>q.id===record[0]);
  return (dx=0)=>['electron','proton'].map((species,index)=>{
    const levels=index?protonMeV:electronMeV,model=index?'AP9':'AE9';
    const file=arc.filename.replace('.orbit.txt','.'+model+'.output_mc_fluenceFull_agg_pctile_95.txt');
    const rows=['# Irene Model output file: '+file,'# Irene Software Version: 1.58.001',
      '# Model type: '+model,'# Flux type: 1PtDiff','# Flux direction: Omnidirectional',
      '# Energy levels (MeV): '+levels.join(' '),'# Time format: Modified Julian Date',
      '# Coordinate system: GEO Cartesian in km','# Data Delimiter: comma',
      '# datetime(MJD),posx(km),posy(km),posz(km),'+Array(levels.length).fill('fluence').join(',')+'(#/cm^2/MeV)'];
    for(const [i,line] of points.entries()){
      const xyz=line.split(',');
      if(i===4)xyz[1]=String(Number(xyz[1])+dx);
      rows.push([...xyz,...ref.fluence[species].map(v=>v*(i/(points.length-1)))].join(','));
    }
    return new Blob([rows.join('\r\n')]);
  });
}

test('Reject altered paired positions, trajectory, exposure length and spectrum across project restore',async()=>{
  const files=await pairFixture();
  await assert.rejects(bindIrenePair(files(1),record,satellite),/Trajectory mismatch/);
  const copy=structuredClone(record);copy[8]+=.5;
  await assert.rejects(bindIrenePair(files(),copy,satellite),/trajectory fingerprint differs/);
  const pair=await bindIrenePair(files(),record,satellite);
  assert.equal(pair.binding.count,11);assert.ok(pair.binding.maxErrorKm<1e-6);
  assert.ok(pair.binding.matchedName);
  const raw={...pair,model:'import',life:600/31557600};
  const project=structuredClone(p);
  project.workspace.radiation={[record[0]]:raw};
  const restored=importScenario(exportScenario(project,{includePrivate:true}));
  const settings=restored.workspace.radiation[record[0]];
  const r=await runRadiation(restored,restored.records.find(x=>x[0]===record[0]),settings,satellite);
  assert.equal(r.interval.seconds,600);assert.equal(r.pedigree.environment.percentile,95);
  assert.equal(r.pedigree.environment.binding.spectra,pair.binding.spectra);
  assert.ok(r.pedigree.unmet.includes('Solar protons excluded.'));
  assert.match(r.pedigree.shielding.dose,/rad\(Si\)/);
  await assert.rejects(runRadiation(p,copy,raw,satellite),/trajectory changed/);
  await assert.rejects(runRadiation(p,record,{...raw,life:1},satellite),/entered exposure/);
  await assert.rejects(runRadiation(p,record,{...raw,proton:raw.proton+' '},satellite),/spectra or source/);
  const detached=await runRadiation(p,copy,{...raw,binding:null},satellite);
  assert.ok(detached.pedigree.unmet.some(s=>s.includes('No verified trajectory')));
});
test('Independent reference interpolation handles zeros, absent species and unsupported energies without extrapolation',()=>{
  const rows=compareFluence({electron:{energy:[.01,1,100],fluence:[100,1,0]}},
    {electron:{energy:[.001,.1,1,10,100,101],fluence:[1,10,1,.5,0,0]},proton:{energy:[1],fluence:[5]}});
  assert.ok(Math.abs(rows[1].value-10)<1e-12);
  assert.equal(rows[2].value,1);assert.equal(rows[3].value,.5);
  assert.equal(rows[4].value,0);assert.equal(rows[4].percent,null);
  for(const n of [0,5,6])assert.equal(rows[n].residual,null);
});
