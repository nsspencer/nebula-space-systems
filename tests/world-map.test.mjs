import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import * as THREE from 'three';
import { prepareCatalog, rideState } from '../public/astro.mjs';
import { bracketGlobe, orbitalSnapshot } from '../public/orbit-catalog.mjs';
import { createGlobeObjects } from '../public/orbit-objects.mjs';
import { coverageFootprint, coverageRing, mapLocation, mapWindow, moveMap, projectMap } from '../public/world-map.mjs';

test('a spherical horizon cap has the expected area and surface radius and shrinks as the mask rises', () => {
  const altitude = 6371;
  const cap = coverageFootprint(altitude, 0);
  assert.ok(Math.abs(cap.angle - Math.PI / 3) < 1e-12);
  assert.ok(Math.abs(cap.radiusKm - 6371 * Math.PI / 3) < 1e-9);
  assert.ok(Math.abs(cap.areaKm2 - Math.PI * 6371 ** 2) < 1e-6);
  assert.ok(Math.abs(cap.fraction - 0.25) < 1e-12);
  assert.equal(coverageFootprint(altitude, 90).areaKm2, 0);
  assert.equal(coverageFootprint(0, 0).areaKm2, 0);
  for (const altitude of [420, 20200, 35786]) {
    for (const elevation of [0, 5, 20, 45, 80]) {
      const { angle } = coverageFootprint(altitude, elevation);
      const r = altitude + 6371;
      const measured = Math.atan2(r * Math.cos(angle) - 6371, r * Math.sin(angle));
      assert.ok(Math.abs(measured * 180 / Math.PI - elevation) < 1e-9);
      assert.ok(coverageFootprint(altitude, elevation + 1).angle < angle);
    }
  }
});

test('dateline and polar footprint outlines retain a constant central angle without a closing chord', () => {
  const { angle } = coverageFootprint(420, 10);
  for (const latitude of [0, 50, -50, 87, -87, 90, -90]) {
    const lat = latitude * Math.PI / 180;
    const outline = coverageRing({ latitude, longitude: 179.9 }, angle);
    if (!latitude) assert.ok(outline.some(p => p.x > 1) && outline.some(p => p.x < 1));
    const turns = Math.abs(outline.at(-1).x - outline[0].x);
    assert.ok(Math.abs(turns - Number(Math.abs(latitude) >= 87)) < 1e-9);
    for (const [i, { x, y }] of outline.entries()) {
      assert.ok(y >= 0 && y <= 1);
      if (i) assert.ok(Math.abs(x - outline[i - 1].x) < 0.1);
      const dy = (0.5 - y) * Math.PI;
      const dx = ((x - 0.5) * 360 - 179.9) * Math.PI / 180;
      const dot = Math.sin(lat) * Math.sin(dy) + Math.cos(lat) * Math.cos(dy) * Math.cos(dx);
      assert.ok(Math.abs(dot - Math.cos(angle)) < 1e-9);
    }
  }
});

test('screen coordinates wrap at 180° and exclude the margins beyond the poles', () => {
  const full = mapWindow(1200, 800);
  assert.deepEqual(mapLocation(full, 600, 400), { longitude: 0, latitude: 0 });
  assert.equal(mapLocation(full, 60, 99), null);
  assert.equal(mapLocation(full, 60, 701), null);
  assert.deepEqual(mapLocation(full, 1200, 700), { longitude: -180, latitude: -90 });
  const view = mapWindow(800, 600, { x: 0, zoom: 4 });
  const west = projectMap(view, { longitude: 179, latitude: 30 });
  const east = projectMap(view, { longitude: -179, latitude: 30 });
  assert.ok(west.x < 400 && east.x > 400 && east.x - west.x < 18);
  assert.equal(projectMap(view, { longitude: 90, latitude: 0 }), null);
  assert.equal(projectMap(view, { longitude: -179, latitude: 65 }), null);
  const wide = mapWindow(2600, 800);
  assert.equal(mapLocation(wide, 499, 400), null);
  assert.deepEqual(mapLocation(wide, 1300, 0), { longitude: 0, latitude: 90 });
  assert.deepEqual(mapLocation(wide, 1300, 800), { longitude: 0, latitude: -90 });
  for (const p of [west, east]) {
    const q = projectMap(view, mapLocation(view, p.x, p.y));
    assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-8);
  }
});

test('wheel zoom and pinch preserve the geographic point under the moving midpoint', () => {
  const view = mapWindow(900, 600, { x: 0.92, y: 0.5, zoom: 3 });
  const point = mapLocation(view, 700, 300);
  for (const [factor, dx, dy] of [[1, 17, 25], [1.4, 0, 0], [1.1, -260, 8]]) {
    const next = mapWindow(view.w, view.h, moveMap(view, factor, 700, 300, dx, dy));
    const p = projectMap(next, point);
    assert.ok(Math.hypot(p.x - 700 - dx, p.y - 300 - dy) < 1e-8);
  }
  assert.equal(mapWindow(500, 900, { zoom: 0.01 }).width, 500);
});

test('the 2D map picks geodetic subpoints from the same live and interpolated buffers as the globe', () => {
  const epoch = Date.UTC(2026, 11, 13, 12);
  const catalog = prepareCatalog([15.5, 2.01, 1.0027].map((motion, i) =>
    [String(i + 1), 'Object ' + i, epoch, motion, 0.0001, 47, 25, 15, 35, 0, 0, 0]), satellite);
  const sample = time => orbitalSnapshot(catalog, time, null, { globe: true }, false, satellite);
  const objects = createGlobeObjects(new THREE.Scene());
  const view = mapWindow(2000, 1150);
  const layer = objects.mapLayer({ value: new THREE.Vector3() });
  const first = sample(epoch), end = sample(epoch + 240000);
  for (const [data, time] of [[first, epoch], [bracketGlobe(first, end), epoch + 120000]]) {
    objects.set(data);
    assert.equal(layer.geometry.instanceCount, 3);
    for (const [id, { satrec }] of catalog) {
      const state = rideState(satrec, { latitude: 0, longitude: 0 }, time, satellite, null, () => null);
      const p = projectMap(view, state);
      objects.update(time, view.w, view.h, 4, 0, true, false);
      assert.equal(objects.pickMap(view, p.x, p.y, 0.05), id);
      objects.update(time, view.w, view.h, 4, 4, true, false);
      assert.equal(objects.pickMap(view, p.x, p.y, 1), null);
    }
    objects.clear();
    assert.equal(objects.pickMap(view, 0, 0, 5000), null);
  }
});

import {trackExtent,fitTrackPose} from '../public/ground-map.mjs';
import {shotPose} from '../public/workspace-view.mjs';
const viewport={left:40,top:80,width:1200,height:740};
const panel=(x,y,w,h)=>({left:40+x,top:80+y,right:40+x+w,bottom:80+y+h});
const docks=[panel(0,0,1200,70),panel(0,70,227,565),panel(835,70,365,565),panel(0,635,1200,105)];
test('Fit short polar date-line passes in the asymmetric dock gap, with scale and cursor anchor preserved',()=>{
  const scan=trackExtent();
  scan.add(.994,.02,.002,.027,4);scan.add(.002,.027,.01,.05,4);
  const bounds=scan.bounds();
  assert.ok(Math.abs(bounds.width-.016)<1e-12);
  const pose=fitTrackPose(viewport,docks,bounds);
  assert.ok(pose.zoom>20&&pose.framed);
  assert.deepEqual(shotPose({view:'map',map:pose}).map,pose);
  assert.throws(()=>shotPose({view:'map',map:{...pose,framed:'false'}}));
  const v=mapWindow(1200,740,pose);
  for(const [x,y] of [[.994,.02],[.002,.027],[.01,.05]]){
    const p={longitude:360*x-180,latitude:90-180*y};
    const q=projectMap(v,p);
    assert.ok(q.x>=245-1e-6&&q.x<=817+1e-6&&q.y>=88-1e-6&&q.y<=617+1e-6);
    const next=mapWindow(1200,740,moveMap(v,.88,q.x,q.y));
    const clicked=mapLocation(next,q.x,q.y);
    assert.ok(Math.abs(clicked.latitude-p.latitude)<1e-8&&Math.abs(clicked.longitude-p.longitude)<1e-8);
  }
  scan.reset();assert.equal(scan.bounds(),null);
});
test('Swept longitudes fill the world without hiding the ends behind either dock',()=>{
  const scan=trackExtent();
  for(const [x,y,u,v] of [[.86,.1,.18,.5],[.18,.5,.62,.9],[.62,.9,.86,.1]])scan.add(x,y,u,v,3);
  const b=scan.bounds();
  assert.equal(b.width,1);
  const pose=fitTrackPose(viewport,docks,b);
  assert.ok(pose.framed&&pose.zoom<1);
  const view=mapWindow(1200,740,pose);
  assert.ok(Math.abs(view.width-436)<1e-8);
  for(let i=0;i<=360;i++){
    const p=projectMap(view,{latitude:72*Math.cos(i),longitude:i-180});
    assert.ok(p.x>=244&&p.x<=818.00001&&p.y>=87&&p.y<=618);
  }
  assert.equal(mapWindow(1200,740,{...pose,framed:false}).width,1200);
  assert.equal(fitTrackPose(viewport,[panel(0,0,1200,740)],b),null);
});
test('Unordered fragments fit both sides of a gap and survive an out-of-order streamed page',()=>{
  const scan=trackExtent();
  scan.add(.24,.4,.26,.5);scan.add(.9,.53,.98,.56);
  const a=scan.bounds();assert.ok(Math.abs(a.width-.36)<1e-10);
  scan.add(.75,.68,.26,.5);
  assert.ok(Math.abs(scan.bounds().width-.74)<1e-10);
});

test('Grid positions follow geographic coordinates through zoom, date line and polar clipping',async t=>{
  const {coordinateTicks}=await import('../public/world-map.mjs');
  let worst=0,count=0;
  for(const [w,h] of [[480,960],[963,450],[800,400]])for(const x of [.5,.0001,.989])
    for(const y of [0,.5,.96])for(const zoom of [.4,1,4,220])for(const spacing of [0,.25,3,17,30,90,180]){
      const view=mapWindow(w,h,{x,y,zoom,framed:true});
      const {lat,lon,x0,x1,y0,y1}=coordinateTicks(view,spacing);
      const check=(ticks,angle)=>{
        let last;
        for(const {value,pixel} of ticks){
          assert.ok(last===undefined||Math.abs(pixel-last)>1e-5);
          last=pixel;
          const pos=angle==='longitude'?mapLocation(view,pixel,(y0+y1)/2):mapLocation(view,(x0+x1)/2,pixel);
          assert.ok(pos,JSON.stringify({view,angle,value,pixel}));
          const delta=Math.abs(value-pos[angle]);
          worst=Math.max(worst,Math.min(delta,360-delta));count++;
        }
      };
      check(lon,'longitude');check(lat,'latitude');
    }
  assert.ok(count>1000&&worst<1e-8);t.diagnostic(JSON.stringify({ticks:count,maxErrorDegrees:worst}));
  const view=mapWindow(800,400,{x:0,zoom:3});
  const seam=coordinateTicks(view,30).lon.filter(p=>Math.abs(p.value)===180);
  assert.deepEqual(seam,[{value:180,pixel:400}]);
  const normal=coordinateTicks(mapWindow(800,400),30);
  assert.equal(normal.lat.length,5);assert.equal(normal.lon.length,11);
  for(const spacing of [Number.MIN_VALUE,1e-12,.0001]){
    const dense=coordinateTicks(view,spacing);
    assert.ok(dense.lon.length<=401&&dense.lat.length<=201);
  }
});

import {coordinatesEnabled,paintCoordinates} from '../public/world-map.mjs';
import {labelLayout,mapStyleDefaults} from '../public/workspace-view.mjs';

test('coordinate captions keep their meridian or parallel when readouts occupy the preferred edge',()=>{
  const view=mapWindow(800,400),d={...mapStyleDefaults,gridLabels:true,gridLabelSize:10};
  assert.ok(coordinatesEnabled({grid:true},d));
  assert.equal(coordinatesEnabled({grid:false},d),false);
  assert.equal(coordinatesEnabled({grid:true},d,{settings:{annotations:false}}),false);
  const render=(both,avoidLabels=true)=>{
    const hits=[],layout=labelLayout(800,400,{avoidLabels});
    layout.panel(390,0,55,40);layout.panel(0,190,50,20);
    if(both){layout.panel(390,360,55,40);layout.panel(750,190,50,20);}
    const ctx={save(){},restore(){},measureText(t){return {width:t.length*6};},strokeText(){},
      fillText(text,x,y){if(text==='0°')hits.push([x,y]);}};
    paintCoordinates(ctx,view,d,layout);
    return hits;
  };
  assert.deepEqual(render(false),[[403,390],[784,200]]);
  assert.deepEqual(render(true),[]);
  assert.deepEqual(render(true,false),[[403,10],[4,200]]);
});
