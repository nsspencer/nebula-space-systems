import assert from 'node:assert/strict';
import test from 'node:test';
import {doseAt,prepareDose} from '../public/radiation-transport.mjs';
import {comparisons,fixture} from '../validation/radiation-transport.mjs';

const parts=['electron','brems','proton','solar'];
const spectra=fixture.cases.at(-1).spectra;
const {electron:e,proton:p,solar:s}=spectra;

test('SHIELDOSE-2 full native spectral calculations, seven spectra and three geometries',()=>{
  assert.equal(fixture.integrationPoints,1001);
  const rows=comparisons();
  assert.equal(rows.length,336);
  for(const row of rows){
    const where=[row.name,row.geometry,row.mm].join(' · ');
    assert.ok(row.reference_radSi>0&&row.studio_radSi>0,where);
    assert.ok(Math.abs(row.error_percent)<1.25,where);
    let total=0;
    for(const key of parts){
      const value=row[key+'_studio'];
      assert.ok(value>=0,where+' '+key);
      // Compare component discrepancies to the whole dose. Relative errors
      // on numerical underflow tails do not characterize design impact.
      assert.ok(Math.abs(value-row[key+'_reference'])<.0125*row.reference_radSi,where+' '+key);
      total+=value;
    }
    assert.equal(row.studio_radSi,total);
  }
});

test('depth sweep does not ring near the proton range for broad falling spectra',()=>{
  for(const {name,spectra} of fixture.cases){
    if(name.startsWith('King'))continue; // truncated below 30 MeV, see below
    let previous=Infinity;
    for(let i=0;i<=1400;i++){
      const mm=.05*1000**(i/1400),d=doseAt(spectra,mm);
      assert.ok(d.total>0&&d.total<=previous,name+' · '+mm);
      previous=d.total;
    }
  }
});

test('a truncated 30–200 MeV solar source preserves the native subsurface dose buildup',()=>{
  const event=fixture.cases.find(row=>row.name.startsWith('King'));
  const expected=event.reference.sphere;
  const actual=fixture.depths.map(mm=>doseAt(event.spectra,mm));
  for(const curve of [expected,actual]){
    const at=mm=>curve[fixture.depths.indexOf(mm)].total;
    assert.ok(at(5)>1.4*at(.05));
    assert.ok(at(10)<.55*at(5));
  }
});

test('prepared rate agrees with single query and respects geometry and source separation',()=>{
  const grid={electron:e.energy,proton:p.energy,solar:s.energy};
  const zero={electron:0,brems:0,proton:0,solar:0,total:0};
  for(const geometry of ['sphere','slab','semi']){
    const evalDose=prepareDose(grid,2.54,geometry);
    const out=evalDose(e.fluence,p.fluence,s.fluence);
    const expected=doseAt(spectra,2.54,geometry);
    assert.deepEqual(out,expected);
    const rate=evalDose(Float64Array.from(e.fluence),Float64Array.from(p.fluence));
    const multiplier=365.25*86400;
    const mission=evalDose(e.fluence.map(x=>x*multiplier),p.fluence.map(x=>x*multiplier));
    assert.ok(Math.abs(mission.total/rate.total/multiplier-1)<1e-12);
    assert.equal(rate.solar,0);
    assert.equal(rate.electron+rate.brems+rate.proton,rate.total);
    assert.deepEqual(evalDose(new Float64Array(e.energy.length)),zero);
    assert.deepEqual(evalDose(),zero);
    assert.deepEqual(out,expected,'subsequent evaluations must leave previous output intact');
  }
  assert.equal(doseAt({proton:s},3).proton,doseAt({solar:s},3).solar);
  assert.notEqual(doseAt({electron:e},1,'semi').total,doseAt({electron:e},1,'slab').total);
});

test('unresolved features between table midpoints retain their area and zeros do not leak',()=>{
  const narrow=w=>doseAt({proton:{energy:[1,100-w,100,100+w,101],fluence:[0,0,1/w,0,0]}},2.54).total;
  assert.ok(narrow(.001)>0);
  assert.ok(Math.abs(narrow(.001)/narrow(.0001)-1)<1e-5);
  const gap={energy:[.1,1,3,10,60,80],fluence:[0,0,0,0,0,0]};
  assert.equal(doseAt({solar:gap},1).total,0);
  assert.equal(doseAt({proton:p,solar:gap},1).total,doseAt({proton:p},1).total);
});

test('transport rejects out-of-band energies, invalid shielding and mismatched data',()=>{
  for(const mm of [NaN,Infinity,.049,50.01])assert.throws(()=>doseAt(spectra,mm),/aluminum/);
  assert.throws(()=>doseAt(spectra,1,'unknown'),/geometry/);
  for(const energy of [[.005,1],[.1,10.01],[1,1],[1,NaN],[2,1],[1]])
    assert.throws(()=>prepareDose({electron:energy},1),/energies/);
  assert.throws(()=>prepareDose({solar:[.1,1001]},1),/energies/);
  const f=prepareDose({proton:[.1,300]},1);
  assert.throws(()=>f(null,[1]),/lengths/);
  assert.throws(()=>f([1,2]),/grid/);
  for(const x of [-1,NaN,Infinity])assert.throws(()=>f(null,[1,x]),/nonnegative/);
});
