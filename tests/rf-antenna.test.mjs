import test from 'node:test';
import assert from 'node:assert/strict';
import * as hooks from 'node:module';
import * as lib from 'satellite.js';
import * as THREE from 'three';
import {antennaModels,normalizeAntenna,antennaReader,mountedReader,parseAntennaCsv} from '../public/rf-antenna.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {temeToEarthFixed} from '../public/forces.mjs';
import {EARTH_RADIUS_KM as R} from '../public/orbit-camera.mjs';

const near=(actual,expected,tol=1e-8)=>assert.ok(Math.abs(actual-expected)<tol,actual+' vs '+expected);
const deg=180/Math.PI;
test('equipment inspector samples signed principal cuts at the display frequency without a mesh',{
  skip:!hooks.registerHooks&&'Requires Node 22.15 browser import aliases'
},async()=>{
  const hook=hooks.registerHooks({resolve:(k,ctx,next)=>next(k==='/assets/satellite.mjs'?'satellite.js':k,ctx)});
  const {antennaInspector}=await import('../public/rf-antenna-layer.mjs').finally(()=>hook.deregister());
  const ctx={graph:{items:new Map([['site',{point:{latitude:0,longitude:0,heightKm:0}}]])}};
  const samples=[100,200].flatMap(f=>[0,90,180,270].flatMap((a,i)=>
    [[f,a,0,10],[f,a,90,i+f/100],[f,a,180,-10]]));
  const antenna=normalizeAntenna({model:'measured',samples,frequencyMHz:100});
  const inspect=antennaInspector(ctx,{antenna,refs:{parent:'site'},displayFrequencyMHz:150});
  const a=inspect(1000,90);
  assert.deepEqual(a.cuts.samples[0],[-90,3.5,4.5]);
  assert.deepEqual(a.cuts.samples[180],[0,10,10]);
  assert.deepEqual(a.cuts.samples[360],[90,1.5,2.5]);
  assert.equal(a.cuts,inspect(2000,90).cuts);
  assert.notEqual(a.cuts,inspect(2000,60).cuts);
  for(const invalid of [0,NaN,-1,181,Infinity])assert.throws(()=>inspect(1000,invalid),/extent/);
});
test('model schema round-trip, absolute gain interpolation, table validation and circular azimuth',()=>{
  const samples=parseAntennaCsv('MHz,az,off,dBi\n100,0,0,8\n100,0,90,0\n100,0,180,-3\n100,180,0,8\n100,180,90,4\n100,180,180,-3');
  samples.push(...samples.map(([f,a,t,g])=>[f+100,a,t,g+10]));
  const read=antennaReader({model:'measured',samples});
  near(read(150,270,45),10);near(read(99,90,90),2);near(read(205,-90,90),12);
  near(read(100,360,180),-3);near(read(100,-135,90),3);near(read(190,180,135),9.5);
  for(const model of Object.keys(antennaModels)){
    const p=normalizeAntenna({model,samples});
    assert.deepEqual(normalizeAntenna(JSON.parse(JSON.stringify(p))),p);
    assert.ok(Number.isFinite(antennaReader(p)(p.frequencyMHz,177,14)));
  }
  assert.throws(()=>normalizeAntenna({model:'array',columns:2.01}));
  assert.throws(()=>normalizeAntenna({model:'measured',samples:[...samples,samples[0]]}));
  assert.throws(()=>parseAntennaCsv('100,1,0,10\n100,,180,-2'));
  assert.throws(()=>parseAntennaCsv('100,1,0,10\n100,2,45,3'));
  assert.throws(()=>normalizeAntenna({contoursDb:[3,3]}));
});

test('parabolic field compared to independent scipy.special.j1 samples, spanning both expansion branches',()=>{
  // Generated independently in Python with 20*log10(abs(2*scipy.special.j1(x)/x)).
  const fixture=[[.1,-.010859624940958806],[1,-1.1093480184913342],[3,-12.916320707547285],[4,-29.624020915272524],
    [5,-17.652475469024402],[9,-25.269881967654708],[13.9999,-34.401452197945375],[14,-34.40046207706392],
    [16,-38.93870250508206],[20,-43.50016473813695],[30,-42.029075091138324],[60,-56.17500802114372],
    [100,-56.23320478539463],[300,-73.44943444097476],[1000,-100.48527773830928]];
  for(const [x,loss] of fixture){
    const read=antennaReader({model:'parabolic',diameterM:x/Math.PI,efficiency:.65});
    near(read(299.792458,30,0),10*Math.log10(.65*x*x));
    near(read(299.792458,30,90)-read(299.792458,0,0),loss,1e-7);
  }
});

test('fixed phase array compared to complex element summation off-frequency and away from principal cuts',()=>{
  const p=normalizeAntenna({model:'array',rows:7,columns:11,spacingX:.44,spacingY:.6,steerOffDeg:25,steerAzDeg:35});
  const read=antennaReader(p);
  for(const f of [1750,2200,2500])for(const az of [0,35,-133])for(const off of [1,25,65]){
    let real=0,imag=0;
    for(let j=0;j<p.rows;j++)for(let i=0;i<p.columns;i++){
      const phase=(freq,theta,phi)=>2*Math.PI*freq/2200*Math.sin(theta/deg)*(i*.44*Math.cos(phi/deg)+j*.60*Math.sin(phi/deg));
      const d=phase(f,off,az)-phase(2200,25,35);
      real+=Math.cos(d);imag+=Math.sin(d);
    }
    near(read(f,az,off),5+10*Math.log10((real**2+imag**2)*.65*Math.cos(off/deg)/77));
  }
});

test('dipole axis, helix main beam, horn first null and mounting axes',()=>{
  const dipole=antennaReader({model:'dipole'});
  near(dipole(2000,30,0),2.15);near(dipole(2000,0,90),2.15);assert.ok(dipole(2000,90,90)<-150);
  const helix=antennaReader({model:'helical',turns:10,pitch:.25,circumference:1,efficiency:1});
  near(helix(2200,0,26/Math.sqrt(2.5)),10*Math.log10(37.5/2));
  const h={model:'horn',widthM:2,heightM:1,efficiency:1},horn=antennaReader(h);
  near(horn(299.792458,0,0),10*Math.log10(8*Math.PI));assert.ok(horn(299.792458,0,30)<-150);
  const m=mountedReader({...h,mountAzDeg:37,mountOffDeg:21});
  near(m(299.792458,37,21),horn(299.792458,0,0));
  near(mountedReader({...h,rollDeg:90})(299.792458,90,25),horn(299.792458,0,25));
  near(mountedReader({...h,law:'track'})(299.792458,53,39),horn(299.792458,0,0));
});

test('rotating antenna contour vertices satisfy WGS84 and independent off-axis gain', {
  skip:!hooks.registerHooks&&'Requires Node 22.15 browser import aliases'
},async()=>{
  const hook=hooks.registerHooks({resolve:(k,ctx,next)=>next(k==='/assets/satellite.mjs'?'satellite.js':k,ctx)});
  const {antennaLayer,antennaFootprints}=await import('../public/rf-antenna-layer.mjs').finally(()=>hook.deregister());
  const t=Date.UTC(2026,3,12),record=['12345','TEST',t,15,.001,52,70,100,85,0,0,0];
  const orbit=satelliteRecord(record,lib);
  const ctx={graph:{items:new Map([['test',{record}]])},say:x=>assert.fail(x)};
  const p=normalizeAntenna({model:'parabolic'}),read=antennaReader(p);
  const node={name:'Dish',antenna:p,refs:{parent:'test'}};
  let enabled=true;
  const layer=antennaLayer(ctx,node,()=>enabled);
  const footprints=antennaFootprints(ctx,node);
  const style={width:2,opacity:65,label:true};
  try{
    let prev;
    for(const stamp of [t,t+120000]){
      layer.update(stamp);
      const state=stateAt(orbit,stamp,lib);
      const {x,y,z}=temeToEarthFixed(state,stamp,null,lib).position;
      const origin=new THREE.Vector3(x,y,z);
      const g=layer.group.children[0].geometry;
      assert.ok(g.drawRange.count>=120);
      const contour=footprints(stamp,style)[0];
      assert.equal(contour.segments.length,3*g.drawRange.count);
      assert.equal(contour.opacity,65);
      assert.equal(contour.text,'Dish · −3 dB');
      assert.equal(footprints(stamp,style)[0].segments.buffer,contour.segments.buffer);
      const sample=new THREE.Vector3().fromBufferAttribute(g.attributes.position,0);
      if(prev)assert.ok(prev.distanceTo(sample)>.05);
      prev=sample;
      for(let i=0;i<g.drawRange.count;i+=8){
        const hit=new THREE.Vector3().fromBufferAttribute(g.attributes.position,i);
        const q=new THREE.Vector3(hit.x*R,-hit.z*R,hit.y*R);
        const ground=new THREE.Vector3().fromArray(contour.segments,3*i);
        assert.ok(ground.distanceTo(q)<.0005,'map/globe separation exceeds 50 cm');
        near((ground.x**2+ground.y**2)/6378.137**2+ground.z**2/6356.752314245**2,1,1e-11);
        near((q.x*q.x+q.y*q.y)/6378.137**2+q.z*q.z/6356.752314245**2,1,2e-7);
        const off=q.sub(origin).angleTo(origin.clone().negate())*deg;
        near(read(2200,0,off)-read(2200,0,0),-3,.004);
      }
    }
    enabled=false;layer.update(t+3000);assert.equal(layer.group.visible,false);
    enabled=true;layer.update(t);assert.equal(layer.group.visible,true);
  }finally{layer.dispose();}
  assert.equal(layer.group.children.length,0);
});
