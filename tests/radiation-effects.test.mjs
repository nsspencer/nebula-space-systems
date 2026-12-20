import test from 'node:test';
import assert from 'node:assert/strict';
import {protonNiel,radiationEffects} from '../public/radiation-effects.mjs';

function near(a,b,rtol=2e-10){
  assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=rtol*Math.abs(b),a+' versus '+b);
}
const flat={energyMeV:[1,2,4],protonFluence:[100,100,100]};
const css='Energy,cm2/device\n1,0\n2,1e-3\n4,1e-3';

test('Si NIEL anchors and energy dependence agree with published reference values within model differences',()=>{
  // SCREAM v5.16 at 10 MeV from ATR-2016-03268 section 5.
  near(protonNiel(10),.00943,.018);
  // External data from Jun et al., table I, Si column. The SCREAM fit and
  // these tabulated values are distinct physical evaluations.
  const reference=[[.001,4.88],[.01,2.17],[.1,.419],[1,.0593],[10,.00914],
    [100,.00297],[500,.00143],[1000,.00134]];
  for(const [e,n] of reference)near(protonNiel(e),n,e<1?.14:.055);
  assert.throws(()=>protonNiel(.0001),/energy/);
  assert.throws(()=>protonNiel(10,'Glass'),/Si/);
});

test('SciPy residual-range integration using an explicit Jacobian, plus a separate Poisson survival calculation',()=>{
  // Frozen outputs of validation/radiation-effects.py. Numerical curves
  // for integration checks only, not radiation hardness data for real parts.
  for(const [material,ddd,neq] of [['Si',65646.51708877744,32498275.786523484],['GaAs',58393.72962312393,100160771.22319715]]){
    const r=radiationEffects({material,depthMm:2.54,count:7,energyMeV:[.1,400],
      protonFluence:[.1,400].map(e=>1e8*e**-1.8),
      solar:{energy:[10,1000],fluence:[10,1000].map(e=>2e8*e**-2.7)},
      protonCrossSection:'0,0\n5,0\n20,7e-10\n35,1.3e-9\n100,5e-10\n1000,5e-10',
      ionCrossSection:'0 0\n3 0\n8 1e-7\n10 8e-7\n20 1.3e-6\n100 1.5e-6',ionSpectrum:'1,1e5\n100,10'});
    near(r.ddd,ddd);
    near(r.neq,neq);
    near(r.transmittedProtons,10079048.601939151);
    near(r.protonEvents,.04957093874886925);
    near(r.ionEvents,.08497844728050406);
    near(r.events,.13454938602937333);
    near(r.probability,.1258902909971778);
  }
});

test('unshielded fluence, DDD, and solar contribution stay separate without response extrapolation',()=>{
  const r=radiationEffects(flat);
  near(r.transmittedProtons,300);
  near(r.neq,r.ddd/.00202);
  assert.equal(r.events,null);
  assert.equal(r.probability,null);
  const sum=radiationEffects({...flat,solar:{energy:[1,4],fluence:[100,100]}});
  near(sum.ddd,2*r.ddd);
  near(sum.trappedDdd,sum.solarDdd);
  near(sum.transmittedProtons,600);
  const ga=radiationEffects({...flat,material:'GaAs'});
  near(ga.neq,ga.ddd/.000583);
  assert.notEqual(ga.ddd,r.ddd);
});

test('NIST PSTAR 10 MeV protons have 0.1705 g/cm² range in aluminum',()=>{
  // Stop just above an incident energy knot, carrying at least 1 keV
  // residual energy. No straight-ahead protons below the cutoff survive.
  const stop=(.1705-.00001471)/.27;
  const r=radiationEffects({depthMm:stop,energyMeV:[1,20],protonFluence:[10,10],protonCrossSection:'0,1e-3\n30,1e-3'});
  near(r.transmittedProtons,100);
  near(r.protonEvents,.1);
  const blocked=radiationEffects({...flat,depthMm:stop,protonCrossSection:css});
  assert.equal(blocked.ddd,0);
  assert.equal(blocked.events,0);
  assert.match(blocked.warnings[0],/cutoff/);
});

test('SEE folds device curves, energy thresholds and independent count before stable Poisson tails',()=>{
  const r=radiationEffects({...flat,protonCrossSection:css,count:2});
  near(r.events,.5);
  near(r.probability,1-Math.exp(-.5));
  const rare=radiationEffects({...flat,protonCrossSection:'0 1e-25\n4 1e-25'});
  near(rare.probability,3e-23);
  const ions={ionCrossSection:'# cm²/device\n0;0\n10;.001',ionSpectrum:'LET,dF/dLET\n0,0\n10,300'};
  const combo=radiationEffects({...flat,...ions,protonCrossSection:css});
  near(combo.ionEvents,1);
  near(combo.events,1.25);
  near(radiationEffects({...flat,depthMm:5,...ions}).ionEvents,1);
});

test('partial coverage is flagged, and disjoint positive fluence produces unavailable event results',()=>{
  const r=radiationEffects({...flat,protonCrossSection:'2,1\n3,1'});
  near(r.protonCoverage,1/3);
  near(r.events,100);
  assert.match(r.warnings[0],/66.67%/);
  const disjoint=radiationEffects({...flat,protonCrossSection:'10,1\n20,1'});
  assert.equal(disjoint.events,null);
  assert.equal(disjoint.probability,null);
  assert.match(disjoint.warnings[0],/no overlap/);
});

test('a steep positive cutoff integrates the complete incident power law',()=>{
  const r=radiationEffects({energyMeV:[1,1.1],protonFluence:[1,1.1**-1300],protonCrossSection:'0,1\n2,1'});
  near(r.events,(1-1.1**-1299)/1299);
});

test('reject invalid particle data, units, incomplete pairs and malformed tables',()=>{
  for(const args of [{count:0},{depthMm:-1},{energyMeV:[.0001,1,2]},{energyMeV:[1,2,2000]},
    {energyMeV:[1,1,2]},{protonFluence:[0,-1,1]},{ionSpectrum:'1,1\n2,1'},
    {protonCrossSection:'1,1\n2,'},{protonCrossSection:'1,1,1\n2,1,1'},{protonCrossSection:'1,0\n1,0'},
    {protonCrossSection:'1,NaN\n2,1'},{solar:{energy:[.1,400],fluence:[1]}}]){
    assert.throws(()=>radiationEffects({...flat,...args}));
  }
});
