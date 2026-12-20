import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import {operations} from '../public/component-catalog.mjs';
import {registry} from '../public/studio-registry.mjs';
import {paramUnit} from '../public/studio-data.mjs';
import {propertyRows} from '../public/studio-data-tools.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {conversionFactor} from '../public/studio-units.mjs';

const epoch=Date.UTC(2026,2,20,12);
const project=(nodes=[],records=[])=>createScenario({start:epoch,end:epoch+3600000,records,lab:{nodes}});
const fields=(op,unit='m/s')=>{
  const node={op,params:{unit:'W'},refs:{value:'source'}};
  return Object.fromEntries(operations[op].params.filter(f=>f.type==='number')
    .map(f=>[f.key,paramUnit(node,f.key,k=>k==='source'?unit:null)]));
};
test('every numeric schema field declares a unit, including unitless counts and wavelength-normalized antenna geometry',()=>{
  for(const op of Object.keys(operations))for(const [key,unit] of Object.entries(fields(op)))
    assert.ok(unit,op+'.'+key+' needs a physical unit, 1 or a ratio');
  assert.deepEqual(fields('centralOrbit'),{axisKm:'km',eccentricity:'1',inclinationDeg:'°',nodeDeg:'°',periDeg:'°',meanDeg:'°',epochOffsetS:'s'});
  assert.equal(fields('inRegion').bufferKm,'km');
  assert.equal(fields('measurements').gapSeconds,'s');
  for(const key of ['toleranceDeg','sunKeepoutDeg','earthKeepoutDeg'])assert.equal(fields('attitudePath')[key],'°');
  const antenna=fields('rfAntenna');
  for(const key of ['circumference','pitch','spacingX','spacingY'])assert.equal(antenna[key],'λ');
  assert.equal(antenna.efficiency,'fraction');
  assert.equal(fields('rfSignal').rolloff,'1');
  assert.equal(fields('downlinkRate').rolloff,'1');
  assert.equal(fields('threshold','Wh').threshold,'Wh');
  assert.equal(fields('gate','km').fallback,'km');
});

test('time integral initial values follow their integrands through providers, reports, exports and trades',()=>{
  const p=project([
    makeNode('power','constant',{params:{unit:'W',value:50}}),
    makeNode('energy','integral',{params:{initial:2},refs:{value:'power'}}),
    makeNode('speed','constant',{params:{unit:'km/s',value:3}}),
    makeNode('distance','integral',{params:{initial:6},refs:{value:'speed'}}),
    makeNode('initial-energy','modelInput',{refs:{producer:'energy'},params:{key:'initial'}})
  ]);
  const d=registry(p),g=d.graph;
  assert.equal(g.unit('initial-energy'),'W·s');
  assert.equal(conversionFactor(g.unit('initial-energy'),'J'),1);
  assert.equal(fields('integral','').initial,'1·s');
  for(const [id,unit] of [['energy','W·s'],['distance','km/s·s']]){
    assert.equal(g.unit(id),unit);
    assert.equal(d.quantities(id).find(x=>x.key==='input:initial').unit,unit);
    assert.equal(d.study().inputs.find(x=>x.node===id&&x.key==='initial').unit,unit);
    assert.equal(d.describe(id).properties.find(x=>x.path==='params.initial').unit,unit);
  }
  const report=newEngine(satellite).run(p,{id:'initial-energy'});
  assert.equal(report.series[0].unit,'W·s');assert.equal(report.series[0].values[0],2);
  const rows=propertyRows(g,['energy','distance'].map(id=>g.items.get(id)),{compare:true});
  assert.deepEqual(rows.filter(row=>row[0]==='params.initial').map(row=>row.slice(2)),[['W·s',2,null],['km/s·s',null,6]]);
});

test('design input and propagated output frames survive scenario exchange and Cartesian property export',()=>{
  const frames=['TEME','ECEF','ITRF','GCRF','EME2000'];
  const records=frames.map((frame,i)=>createVehicle({id:String(3000000010+i),name:'State '+frame,kind:'ideal',
    epoch,sourceType:'cartesian',frame,positionKm:[7000,0,0],velocityKmS:[0,7.56,0]},satellite));
  const p=importScenario(exportScenario(project([],records)));
  const d=registry(p);
  for(const [i,frame] of frames.entries()){
    const id='sat:'+records[i][0],s=d.describe(id);
    assert.equal(s.frame,'TEME');assert.equal(s.outputFrame,'TEME');assert.equal(s.inputFrame,frame);
    for(const [key,unit] of [['positionKm','km'],['velocityKmS','km/s']])for(let j=0;j<3;j++){
      const field=s.properties.find(r=>r.path==='model.definition.'+key+'['+j+']');
      assert.equal(field.unit,unit);
      assert.equal(field.frame,frame);
      assert.equal(s.properties.find(r=>r.path===key+j).frame,frame+' at epoch');
    }
  }
});

test('non-Earth element sets and vector basis inputs distinguish their epoch axes from graph outputs',()=>{
  const d=registry(project([makeNode('arc','centralOrbit'),
    makeNode('direction','fixedVector',{refs:{object:'earth'},params:{frame:'GCRF',x:3}})]));
  for(const [id,frame,key] of [['arc','EME2000','axisKm'],['direction','GCRF','x']]){
    const s=d.describe(id);
    assert.equal(s.inputFrame,frame);
    assert.equal(s.outputFrame,'TEME');
    assert.equal(s.properties.find(r=>r.path==='params.'+key).frame,frame);
  }
});

test('raw property rows retain force units and match maneuver properties by stable segment id',()=>{
  const record=['1','Example',epoch];
  record[16]={definition:{frame:'TEME',inclination:52},propagator:'advanced',
    forces:{ecom:[4,2,1,0,0,0,0],xpArcsec:0,dragAreaM2:3},
    sequence:{massKg:85,propellantKg:8,ispSeconds:270,segments:[
      {name:'Wait',type:'coast',uid:102,seconds:90},
      {name:'Trim',type:'impulse',uid:47,ricMps:[1,0,0]}
    ]}};
  const rows=propertyRows({items:new Map()},[{id:'example',record}]);
  const unit=path=>rows.find(row=>row[3]==='model.'+path)?.[6];
  assert.equal(unit('forces.ecom[0]'),'nm/s²');
  assert.equal(unit('forces.xpArcsec'),'arcsec');
  assert.equal(unit('forces.dragAreaM2'),'m²');
  assert.equal(unit('sequence.ispSeconds'),'s');
  assert.equal(unit('sequence.segments[0].seconds'),'s');
  assert.equal(unit('sequence.segments[1].ricMps[2]'),'m/s');
});
