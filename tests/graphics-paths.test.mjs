import test from 'node:test';
import assert from 'node:assert/strict';
import * as sat from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {pathStroke,pathSettings,displaySettings,editVertices,geometrySettings} from '../public/workspace-view.mjs';
import {pathTargets,pathWindow,samplePathPage,rideProjector,paintGeometry,createPathRenderer,vertexSurface,tickText} from '../public/orbit-objects.mjs';
import * as THREE from 'three';
import {EARTH_RADIUS_KM as R} from '../public/orbit-camera.mjs';
import {measureSurface,surfaceVertex,surfaceCoordinates,surfacePath,surveyCSV,surveyText,surfaceMidpoint} from '../public/surface-geodesy.mjs';

// Independent arc-length integration in Cartesian coordinates. A geodesic's
// acceleration is parallel to the ellipsoid normal. Differentiating the
// quadric twice fixes its magnitude without using an inverse solver.
function integrateLeg([latitude,longitude],azimuth,km){
  const d=Math.PI/180,lat=latitude*d,lon=longitude*d,az=azimuth*d;
  // Full WGS84 axes. The truncated polar radius in the catalog converter
  // leaves the start slightly off the constraint, accumulating drift.
  const a=6378.137,b=6356.752314245179;
  const normal=a/Math.sqrt(1-(1-b**2/a**2)*Math.sin(lat)**2);
  let y=[normal*Math.cos(lat)*Math.cos(lon),normal*Math.cos(lat)*Math.sin(lon),normal*b**2/a**2*Math.sin(lat),
    -Math.sin(lon)*Math.sin(az)-Math.sin(lat)*Math.cos(lon)*Math.cos(az),
    Math.cos(lon)*Math.sin(az)-Math.sin(lat)*Math.sin(lon)*Math.cos(az),
    Math.cos(lat)*Math.cos(az)];
  const polar=(a/b)**2;
  function derivative([x,y,z,u,v,w]){
    const f=-(u*u+v*v+polar*w*w)/(x*x+y*y+(polar*z)**2);
    return [u,v,w,x*f,y*f,z*polar*f];
  }
  const n=Math.max(1,Math.ceil(km/8)),h=km/n;
  const step=(v,s)=>y.map((a,i)=>a+s*v[i]);
  for(let j=0;j<n;j++){
    const k=derivative(y),l=derivative(step(k,h/2)),m=derivative(step(l,h/2)),r=derivative(step(m,h));
    y=y.map((a,i)=>a+h*(k[i]+2*l[i]+2*m[i]+r[i])/6);
  }
  return y.slice(0,3);
}
test('WGS84 inverse distances and bearings reach both endpoints and the rendered midpoint under Cartesian integration',()=>{
  const routes=[
    [[-41.32,174.81],[40.96,-5.5]],[[80,-10],[80,170]],[[1,179.9],[2,-179.9]],[[0,0],[0,179.99999]],
    [[37.5,-122],[39.7,-77]],[[0,0],[0,90]],[[0,0],[0,.000001]],[[89.9,135],[-88.9,-90]]
  ];
  let worst=0;
  for(const pts of routes){
    const vertices=pts.map(p=>surfaceVertex(...p)),r=measureSurface({vertices}),leg=r.legs[0];
    const mid=surfaceMidpoint(...vertices);
    for(const [start,az,km,expected] of [[0,leg.initialBearingDeg,r.lengthKm,vertices[1]],
      [1,leg.finalBearingDeg+180,r.lengthKm,vertices[0]],[0,leg.initialBearingDeg,r.lengthKm/2,mid]]){
      const v=integrateLeg(pts[start],az,km);
      const error=Math.hypot(...v.map((x,i)=>x-expected[i]))*1e6;
      worst=Math.max(worst,error);
    }
    const path=surfacePath(vertices,false);
    if(path.points.length>2)assert.ok(path.points.some(p=>Math.hypot(...p.map((x,i)=>x-mid[i]))<1e-6));
  }
  console.log('Independent RK4 endpoint and midpoint checks',3*routes.length,'worst mm',worst);
  assert.ok(worst<.1);
});

test('WGS84 area uses signed winding and short date-line legs. Cached points invalidate on in-place edits',()=>{
  const vertices=[[0,0],[0,90],[90,90]].map(p=>surfaceVertex(...p));
  const e=Math.sqrt(1-(1-1/298.257223563)**2);
  const octant=2*Math.PI*R**2*(1+(1-e*e)*Math.atanh(e)/e)/8;
  const f=measureSurface({vertices,closed:true}),r=measureSurface({vertices:vertices.slice().reverse(),closed:true});
  assert.ok(Math.abs(f.signedAreaKm2-octant)<1e-6);
  assert.ok(Math.abs(r.signedAreaKm2+octant)<1e-6);
  assert.ok(Math.abs(f.legs[0].distanceKm-Math.PI*R/2)<1e-8);
  assert.equal(surveyText(f,{measure:'area',measureDigits:2}),'63758202.72 km²');
  assert.equal(surveyCSV(f).trim().split('\r\n').length,4);
  const v=[surfaceVertex(0,179),surfaceVertex(0,-179)],first=surfacePath(v,false);
  assert.equal(first,surfacePath(v,false));
  assert.ok(Math.abs(first.report.lengthKm-R*Math.PI/90)<1e-8);
  assert.ok(first.points.every(p=>Math.abs(surfaceCoordinates(p)[1])>=179));
  v[1].splice(0,3,...v[0]);
  const next=surfacePath(v,false);
  assert.equal(next.report.lengthKm,0);assert.equal(next.report.legs[0].initialBearingDeg,null);
  assert.notEqual(first,next);
  assert.throws(()=>surfaceVertex(91,0));assert.throws(()=>surfaceVertex(0,-181));
  assert.throws(()=>measureSurface({vertices:[[0,0,0],vertices[0]]}));
});
test('A polar geodesic stops at the map pole and resumes on the opposite meridian',()=>{
  const {points,breaks}=surfacePath([surfaceVertex(70,45),surfaceVertex(75,-135)],false);
  assert.equal(breaks.size,1);
  const w=1200,h=700,steps=[];
  const noop=()=>{};let x;
  const c={canvas:{width:w,height:h},save:noop,restore:noop,beginPath:noop,stroke:noop,
    moveTo:a=>x=a,lineTo:a=>steps.push(Math.abs(a-x))};
  paintGeometry(c,[{points,breaks,surface:true,geodesic:true,width:1,opacity:100}],{w,h,width:w,top:50,left:0},null,1,0,sat,[]);
  assert.ok(steps.length>30);
  assert.ok(Math.max(...steps)<.01,'Unexpected horizontal line through polar seam '+Math.max(...steps));
});
test('A single sampled survey is reused across camera and style changes',()=>{
  const vertices=Array.from({length:256},(_,i)=>surfaceVertex(65+6*Math.sin(2*Math.PI*i/256),145+25*Math.cos(2*Math.PI*i/256)));
  const time=()=>performance.now();
  const sample=fn=>{
    const times=[];
    for(let i=0;i<30;i++){const start=time();fn();if(i>=5)times.push(time()-start);}
    times.sort((a,b)=>a-b);return [times[12],times[23]].map(t=>Number(t.toFixed(4)));
  };
  const cold=sample(()=>surfacePath(vertices.slice(),true));
  const first=surfacePath(vertices,true);
  const cached=sample(()=>assert.equal(surfacePath(vertices,true),first));
  console.log('Surface path CPU',process.version,process.platform,process.arch,'256 vertices / 25 samples, p50,p95 ms fresh',cold,'cached',cached);
  assert.equal(first.report.legs.length,256);
});
import {graphicGeometry} from '../public/studio-settings.mjs';
test('Rotation handles invert constrained and free motion on the globe, map, sky and ride',()=>{
  const axes=[[1,0,0],[0,1,0],[0,0,1]];
  const cam=new THREE.PerspectiveCamera(45,1.5,1e-7,360);
  cam.position.set(0,0,8100/R);cam.updateMatrixWorld();
  const w=1200,h=800,center={x:0,y:-7000,z:0};
  const map={w,h,width:4000,left:-400,top:-600};
  const sky=skyProjection({longitude:-90,latitude:0,heightKm:0},0,{x:600,y:400,r:370},0);
  const e={at:()=>[0,-7000,0],axes:()=>axes};
  const geometry=list=>list.flatMap(spec=>graphicGeometry(spec,e,0).map(s=>({...s,spanKm:spec.ride?.spanKm})));
  let worst=0;
  for(const mode of ['map','globe','sky','diagram']){
    const scene={w,h,cam,sat,geometry,center,...(mode==='sky'?{sky}:mode==='map'?{map}:{})};
    const base=geometrySettings({origin:'sat:1',frame:'ECEF',source:'@y',kind:'vector',km:230,
      ...(mode==='diagram'&&{ride:{mode:'diagram',spanKm:1200}})});
    const editor=vertexSurface(scene,base);
    const handles=editor.guides(base).handles;
    for(const lock of [false,true]){
      const next=editor.move(base,handles,0,613,393,lock);
      assert.equal(next.source,'@y');assert.ok(next.rotation);
      if(lock)assert.equal(next.km,230);
      const p=editor.pixel(editor.guides(next).handles[0].vertex);
      worst=Math.max(worst,Math.hypot(p.x-613,p.y-393));
    }
    for(const kind of ['plane','cone']){
      const s={...base,kind},field=kind==='plane'?'km':'degrees';
      const want={...s,[field]:kind==='plane'?260:32};
      const before=editor.guides(s).handles,handles=editor.guides(want).handles;
      for(let i=1;i<5;i++){
        const p=editor.pixel(handles[i].vertex);
        const next=editor.move(s,before,i,p.x,p.y,false);
        assert.ok(next&&Math.abs(next[field]-want[field])<1e-5,JSON.stringify({mode,i,kind,next}));
        const rendered=editor.pixel(editor.guides(next).handles[i].vertex);
        worst=Math.max(worst,Math.hypot(p.x-rendered.x,p.y-rendered.y));
      }
    }
  }
  assert.ok(worst<1e-5,'Drag residual '+worst);
  console.log({worstGuideHandlePx:worst});
});
test('Scripted outline edits apply in order and preserve the source on success and failure',()=>{
  const v={kind:'polyline',vertices:[[0,1,2],[4,5,6],[7,8,9]],closed:true,caption:'keep'};
  const copy=structuredClone(v);
  const out=editVertices(v,[{op:'remove',index:0},{op:'insert',index:2,point:[5,6,7]},
    {op:'set',index:1,point:[10,11,12]}]);
  assert.deepEqual(out,{...v,vertices:[[4,5,6],[10,11,12],[5,6,7]]});
  for(const e of [{op:'remove',index:2},{op:'set',index:3,point:[1,2,3]},
    {op:'insert',index:0,point:[0,1,NaN]},{op:'remove',index:-1},{op:'drop',index:0}]){
    assert.throws(()=>editVertices(v,[e]));
  }
  assert.deepEqual(v,copy);
});
test('Local vertex drag preserves camera depth through rotations, perspective, diagram scaling and occultation',()=>{
  const w=929,h=604,center={x:0,y:-7000,z:0};
  const cam=new THREE.PerspectiveCamera(45,w/h,2.8e-7,360);
  let worst=0;
  for(const spanKm of [undefined,1200])for(const range of [.037,1800,15000]){
    cam.position.set(0,0,(7000+range)/R);
    cam.rotation.set(.08,-.05,.45);cam.updateMatrixWorld();
    // Local XYZ is ECEF YZX.
    const geometry=([spec])=>[{spanKm,points:spec.vertices.map(([x,y,z])=>[z,x-7000,y])}];
    const p=vertexSurface({w,h,cam,center,geometry,sat},{});
    const v=[0,0,0],a=p.pixel(v),next=p.drag(v,a.x+21,a.y-13),b=p.pixel(next);
    const err=Math.hypot(b.x-a.x-21,b.y-a.y+13);worst=Math.max(worst,err);
    assert.ok(err<1e-5);
    const dot=new THREE.Vector3(next[2],next[1],-next[0]).dot(cam.getWorldDirection(new THREE.Vector3()));
    assert.ok(Math.abs(dot)<1e-8);
    if(!spanKm)assert.equal(p.pixel([14000,0,0]),undefined);
  }
  console.log({worstDragPx:worst});
});
test('Earth surface editor intersects WGS84, rejects ambiguous arcs and handles nearly opposite endpoints',()=>{
  const shape={kind:'polyline',origin:'earth',frame:'ECEF',surface:true,vertices:[[1,0,0],[-1,.000001,0]]};
  assert.throws(()=>geometrySettings({...shape,origin:'station'}));
  assert.throws(()=>geometrySettings({...shape,frame:'GCRF'}));
  assert.throws(()=>geometrySettings({...shape,vertices:[[1,0,0],[-1,0,0]]}),/antipodal/);
  assert.throws(()=>geometrySettings({...shape,vertices:[[1,0,0],[0,0,0]]}),/direction/);
  const outline=geometrySettings(shape);
  assert.deepEqual(outline,geometrySettings(outline));
  const w=1200,h=700,cam=new THREE.PerspectiveCamera(48,w/h,1e-6,100);
  cam.position.set(1.2,-1.1,2.8);cam.lookAt(0,0,0);cam.updateMatrixWorld();
  const editor=vertexSurface({w,h,cam,sat,geometry:([s])=>[{points:s.vertices}]},outline);
  let worst=0;
  for(const [x,y] of [[620,420],[774,365],[453,220],[600,350]]){
    const p=editor.drag(outline.vertices[0],x,y);
    const g=sat.eciToGeodetic({x:p[0],y:p[1],z:p[2]},0);
    assert.ok(Math.abs(g.height)<1e-7);
    const pixel=editor.pixel(p);
    worst=Math.max(worst,Math.hypot(pixel.x-x,pixel.y-y));
  }
  assert.ok(worst<1e-7);
  assert.equal(editor.drag(outline.vertices[0],0,0),undefined);
  const noop=()=>{},steps=[];
  let left;
  const c={canvas:{width:w,height:h},save:noop,restore:noop,beginPath:noop,stroke:noop,
    moveTo:x=>left=x,lineTo:x=>steps.push(Math.abs(x-left))};
  paintGeometry(c,[{...outline,points:outline.vertices}],{w,h,width:w,top:50,left:0},null,1,0,sat,[]);
  const longest=Math.max(...steps);
  assert.ok(longest<4);
  assert.ok(Math.abs(steps.reduce((a,b)=>a+b,0)-600)<.001);
  console.log({surfaceDragPx:worst,longestArcStepPx:longest});
});
test('Map drags wrap the date line at fixed ellipsoid height. Sky drags preserve slant range and respect the mask',()=>{
  const w=1000,h=600,geometry=([s])=>[{points:s.vertices}];
  const map={w,h,left:-498,top:50,width:1000};
  const toArray=p=>[p.x,p.y,p.z];
  const m=vertexSurface({w,h,map,geometry,sat},{});
  const v=toArray(sat.geodeticToEcf({longitude:179*Math.PI/180,latitude:1.2,height:580}));
  const next=m.drag(v,508,300),g=sat.eciToGeodetic({x:next[0],y:next[1],z:next[2]},0);
  assert.ok(Math.abs(g.height-580)<1e-5);
  assert.ok(Math.abs(g.longitude*180/Math.PI+177.84)<1e-7);
  assert.equal(m.drag(v,500,10),undefined);
  assert.ok(Math.abs(m.pixel(next).x-508)<1e-7);
  const site={latitude:72,longitude:172,heightKm:.032};
  const sky=skyProjection(site,0,{x:500,y:300,r:275},25);
  const s=vertexSurface({w,h,sky,geometry,sat},{});
  const top=sky.atRange(500,300,724),drag=s.drag(top,542,398);
  const l=sat.ecfToLookAngles({latitude:72*Math.PI/180,longitude:172*Math.PI/180,height:.032},
    {x:drag[0],y:drag[1],z:drag[2]});
  assert.ok(Math.abs(l.rangeSat-724)<1e-6);
  assert.ok(Math.abs(l.elevation*180/Math.PI-90+90*Math.hypot(42,98)/275)<1e-7);
  assert.ok(Math.hypot(s.pixel(drag).x-542,s.pixel(drag).y-398)<1e-7);
  assert.equal(s.drag(top,500,50),undefined);
});
test('Ride diagrams rotate in the camera basis, with constant scale under zoom and center at the vehicle',()=>{
  const position={x:0,y:-7000,z:0};
  for(const [width,height] of [[800,500],[400,1000]]){
    const camera=new THREE.PerspectiveCamera(48,width/height,2.8e-7,360);
    for(let i=0;i<48;i++){
      camera.rotation.set(i*.37,i*.25,i*.12);
      camera.position.set(0,0,7000/R).addScaledVector(new THREE.Vector3(0,0,1).applyQuaternion(camera.quaternion),(20+i)/1000/R);
      camera.updateMatrixWorld();
      const segment=rideProjector(camera,width,height,position);
      const {from,to}=segment([0,-7000,0],[310,-6940,420],1400);
      assert.deepEqual(from,{x:width/2,y:height/2});
      const vector=new THREE.Vector3(310,420,-60);
      const right=new THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion);
      const up=new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion);
      const k=Math.min(width,height)/1400;
      assert.ok(Math.abs(to.x-width/2-k*vector.dot(right))<1e-9);
      assert.ok(Math.abs(to.y-height/2+k*vector.dot(up))<1e-9);
    }
  }
});
test('Perspective ride segments agree with the globe camera and stop at the viewport, near plane and WGS84',()=>{
  const camera=new THREE.PerspectiveCamera(48,1.5,2.8e-7,360);
  camera.position.set(0,0,7000.04/R);camera.updateMatrixWorld();
  const segment=rideProjector(camera,900,600,{x:0,y:-7000,z:0}),origin=[0,-7000,0];
  const fixed=[70,-6500,120];
  const point=new THREE.Vector3(fixed[0],fixed[2],-fixed[1]).divideScalar(R).project(camera);
  const {from,to}=segment(origin,fixed);
  assert.ok(Math.abs(from.metres-40)<1e-5&&Math.abs(to.metres-500040)<1e-5);
  assert.ok(Math.hypot(from.x-450,from.y-300)<1e-7);
  assert.ok(Math.abs(to.x-450*(1+point.x))<1e-8&&Math.abs(to.y-300*(1-point.y))<1e-8);
  const ray=segment(origin,[850,-7600,0]);
  assert.ok(ray.clipped&&Math.abs(ray.to.x-900)<1e-6);
  assert.equal(segment([0,-7001,0],[1,-7500,1]),null);
  assert.equal(segment([0,7000,0],[30,7000,1]),null);
  const far=segment(origin,[500,7000,0]);
  assert.ok(far.blocked&&far.to.x<500);
  const surface=segment(origin,[0,-R,0]);
  assert.ok(surface&&!surface.blocked);
});
test('Perspective guides split on both sides of an oblate Earth, including near-tangent off-center chords',()=>{
  const r=R-.00005,polar=1-1/298.257223563;
  const w=1400,h=1000;
  let worst=0;
  for(const [distance,fov] of [[7000,144],[21000,60],[45000,36]]){
    const camera=new THREE.PerspectiveCamera(fov,w/h,2.8e-7,360);
    camera.position.set(0,0,distance/R);camera.updateMatrixWorld();
    const visible=rideProjector(camera,w,h,null);
    const focal=h/2/Math.tan(fov*Math.PI/360);
    const tangent=r*distance/Math.sqrt(distance*distance-r*r);
    const check=(x,y)=>{worst=Math.max(worst,Math.abs(x-y));assert.ok(Math.abs(x-y)<1e-4,x+' vs '+y);};
    for(const s of [0,.55,.999999,.999999999]){
      const left=[-tangent*1.12,0,tangent*s*polar],right=[tangent*1.33,0,tangent*s*polar];
      const radius=tangent*Math.sqrt(1-s*s)*focal/distance;
      for(const sign of [1,-1]){
        const line=sign===1?visible(left,right):visible(right,left);
        assert.ok(line.before);
        check(line.before.to.x,w/2-sign*radius);
        check(line.from.x,w/2+sign*radius);
        assert.equal(line.blocked,false);
        // Require the two disjoint strokes to survive the actual painter,
        // including the packed contour and ride depth paths.
        for(const view of ['globe','ride','depth']){
          const ends=[],noop=()=>{};
          const ctx={canvas:{width:w,height:h},save:noop,restore:noop,beginPath:noop,stroke:noop,
            moveTo:x=>ends.push(['start',x]),lineTo:x=>ends.push(['end',x])};
          const batch={line:(a,b)=>ends.push(['start',a.x],['end',b.x])};
          const points=sign===1?[left,right]:[right,left];
          const guide={opacity:100,width:1,color:'#ffffff',occlude:view==='depth',
            ...(view==='ride'?{segments:new Float64Array(points.flat())}:{points})};
          paintGeometry(ctx,[guide],null,camera,1,0,sat,[],1,
            view==='globe'?null:{x:0,y:-distance,z:0},null,batch);
          assert.deepEqual(ends.map(e=>e[0]),['start','end','start','end']);
          check(ends[1][1],w/2-sign*radius);
          check(ends[2][1],w/2+sign*radius);
        }
      }
    }
    const miss=visible([-tangent*1.12,0,polar*tangent*1.000001],[tangent*1.33,0,polar*tangent*1.000001]);
    assert.ok(miss&&!miss.before&&!miss.blocked);
    const near=R-20,x=Math.sqrt(r*r-near*near),edge=visible([-2*x,-near,0],[2*x,-near,0]);
    check(edge.before.to.x,w/2-focal*x/(distance-near));check(edge.from.x,w/2+focal*x/(distance-near));
    // Pair of ground points on the near side. The contact contour follows
    // Earth, unlike a straight line between the same two ground points.
    const a=[-40,-Math.sqrt(R*R-1600),0],b=[40,a[1],0];
    assert.ok(visible(a,b).before);
    assert.equal(visible(a,b,null,true).before,undefined);
  }
  console.log({worstLimbEdgePx:worst});
});
const epoch=Date.UTC(2026,0,1);
test('Time grids validate precision, UTC origin and label cadence',()=>{
  for(const option of [{tickSeconds:0},{tickSeconds:.0005},{tickEvery:2.3},{tickEvery:0},{tickEpoch:'2026-01-01T00:00'},
    {tickEpoch:'2026-02-29T00:00Z'},{tickColor:'blue'},{tickLabels:'elapsed'},{tickRadius:0}])
    assert.throws(()=>pathSettings({ticks:true,...option}));
  const spec=pathSettings({ticks:true,tickSeconds:1.001,tickEpoch:'2026-01-01T00:00Z',tickEvery:2});
  assert.equal(spec.tickEpoch,new Date(epoch).toISOString());
  assert.equal(tickText(spec,epoch-2002,epoch,-2),'2025-12-31 23:59:57.998Z');
  assert.equal(tickText(spec,epoch+1001,epoch,1),'');
  assert.equal(tickText({...spec,tickLabels:'elapsed'},epoch-2002,epoch+9000,-2),'T−2.002 s');
  assert.equal(tickText({...spec,tickLabels:'relative'},epoch+2002,epoch+900,2),'+1.102 s');
  assert.equal(tickText({...spec,tickLabels:'clock'},epoch-90062001,epoch,-2),'T−25:01:02.001');
  assert.equal(tickText({...spec,tickLabels:'clock'},epoch,epoch,0),'T+0:00:00');
  assert.equal(tickText({...spec,tickPrecision:'1'},epoch-35,epoch,0),'00:00:00.0Z');
  assert.equal(tickText({...spec,tickPrecision:'2',tickLabels:'clock'},epoch+59999,epoch,0),'T+0:01:00.00');
  assert.equal(tickText({...spec,tickPrecision:'3',tickLabels:'relative'},epoch+1260,epoch,0),'+1.260 s');
  assert.equal(tickText({...spec,tickLabels:'off'},epoch,epoch,0),'');
});
test('Time marks sample propagated states at their own instants across interval boundaries and arbitrary step sizes',()=>{
  const orbit=satelliteRecord(['123','Test',epoch,2.01,.72,63.4,45,270,1,0,0,0],sat);
  const spec=pathSettings({ticks:true,tickEpoch:new Date(epoch+125).toISOString(),tickSeconds:30.125});
  const expected=Array.from({length:11},(_,i)=>epoch+125+(i-5)*30125);
  for(const step of [10000,30125,120000]){
    const highlight={spans:[{start:expected[1],end:expected[3]+250}]};
    const {points,events}=samplePathPage(orbit,sat,epoch-160000,epoch+160000,step,'eci',.01,spec,highlight);
    assert.deepEqual(events.map(e=>e.point.t),expected);
    for(const {point:p,index} of events){
      assert.equal(points.filter(x=>x.t===p.t).length,1);
      assert.equal(expected[index+5],p.t);
      const v=stateAt(orbit,p.t,sat).position;
      assert.ok(Math.hypot(v.x-R*p.eci.x,v.y+R*p.eci.z,v.z-R*p.eci.y)<1e-8);
    }
  }
  assert.equal(pathWindow(orbit,epoch,{...spec,tickSeconds:.001}).page,16);
});
test('Page boundaries, path gates, cache changes and reversed seeks preserve exact time marks',()=>{
  const row=['81001','Kestrel',epoch,14.7,.001,50,40,0,20,0,0,0];
  const renderer=createPathRenderer(sat),records=[row],noop=()=>{};
  const c={canvas:{width:1600,height:800},save:noop,restore:noop,setLineDash:noop,
    moveTo:noop,lineTo:noop,stroke:noop,beginPath:noop,fill:noop,arc:noop};
  const map={w:6400,h:3200,width:6400,left:0,top:0};
  for(const shift of [0,173,0]){
    const spec=pathSettings({target:'norad:81001',units:'minutes',past:8,future:8,stepSeconds:90,
      ticks:true,tickSeconds:30,tickEvery:4,tickEpoch:new Date(epoch+shift).toISOString()});
    renderer.prepare({records},null,null,{paths:[spec]});
    for(const offset of [0,480000,-480000,0]){
      const time=epoch+offset,include=t=>Math.abs(t-time)>=60000;
      const stats=renderer.render(c,{time,map,track:()=>({include}),budget:1000});
      assert.equal(stats.done,stats.total);assert.equal(stats.errors,0);
      const dots=[...renderer.events.values()].sort((a,b)=>a.closest.time-b.closest.time);
      const expected=Array.from({length:33},(_,i)=>time+(i-16)*30000+shift).filter(t=>include(t)&&t<=time+480000);
      assert.deepEqual(dots.map(e=>e.closest.time),expected);
      assert.ok(dots.every(e=>e.count===1&&e.closest.label==='Time mark'&&!!e.text===e.closest.major));
      const small={w:320,h:160,width:320,left:0,top:0};
      renderer.render(c,{time,map:small,track:()=>({include}),budget:1000});
      const dense=[...renderer.events.values()];
      assert.ok(dense.some(e=>e.count>1));
      assert.equal(dense.reduce((sum,e)=>sum+e.count,0),expected.length);
    }
  }
  const missing=pathSettings({target:'norad:81001',units:'minutes',past:4,future:4,stepSeconds:90,
    quantity:'myValue',missing:'hide',ticks:true,tickSeconds:30});
  renderer.prepare({records},null,null,{paths:[missing]});
  renderer.render(c,{time:epoch,map,field:(_key,_mode,t)=>t>epoch ? 0.5 : NaN,budget:1000});
  assert.equal(renderer.events.size,8);
  assert.ok([...renderer.events.values()].every(e=>e.closest.time>epoch));
});
const vehicle=(extra={})=>createVehicle({id:'3000000021',epoch,name:'Path test',kind:'ideal',perigeeKm:550,inclination:62,...extra},sat);
test('Concurrent path markers follow exact time on wrapped maps and never become orbital events',t=>{
  const row=['81001','Kestrel',epoch,14.7,.001,50,40,0,20,0,0,0];
  const renderer=createPathRenderer(sat),track=satelliteRecord(row,sat);
  const noop=()=>{},arcs=[];
  const c={canvas:{width:1600,height:800},save:noop,restore:noop,setLineDash:noop,
    moveTo:noop,lineTo:noop,stroke:noop,beginPath:noop,fill:noop,arc:(...args)=>arcs.push(args)};
  const settings={target:'norad:81001',past:.01,future:.04,head:'name',headRadius:4,stepSeconds:240};
  const display={paths:[pathSettings(settings),pathSettings({...settings,frame:'ground',head:'id'})]};
  renderer.prepare({records:[row]},null,null,display);
  let worst=0;
  for(const seconds of [0,31.4,244,5512.8,-120,0]){
    const time=epoch+1000*seconds,captions=[];
    arcs.length=0;
    const map={w:1600,h:800,width:1600,left:1600,top:0};
    const progress=renderer.render(c,{map,time,captions,eventScale:2,budget:100});
    assert.equal(progress.errors,0);assert.equal(renderer.events.size,0);
    assert.equal(arcs.length,1);assert.equal(captions.length,1);
    const p=stateAt(track,time,sat).position,g=sat.eciToGeodetic(p,sat.gstime(time/86400000+2440587.5));
    const [x,y,r]=arcs[0];
    worst=Math.max(worst,Math.hypot(x-800*(1+g.longitude/Math.PI),y-400+800*g.latitude/Math.PI));
    assert.equal(r,8);assert.equal(captions[0].text,row[0]);assert.equal(captions[0].x,x);
  }
  assert.ok(worst<.001);t.diagnostic('Maximum position difference '+worst+' px');
  for(const spec of [{head:'unknown'},{headRadius:0},{headColor:'???'}])assert.throws(()=>pathSettings(spec));
  renderer.clear();
});
test('Path duration and cadence are independent of frame and limited by finite ephemeris bounds',()=>{
  const orbit=satelliteRecord(vehicle(),sat),now=epoch+86400000;
  const w=pathWindow(orbit,now,pathSettings({past:3.5,future:4}));
  assert.ok(Math.abs(w.end-now-4*w.period)<.001);
  assert.ok(Math.abs(now-w.start-3.5*w.period)<.001);
  orbit.bounds={start:epoch-6000,end:epoch+18000};
  const limited=pathWindow(orbit,epoch,pathSettings({past:1,future:1,units:'minutes'}));
  assert.equal(limited.start,epoch-6000);
  assert.equal(limited.end,epoch+18000);
  assert.throws(()=>displaySettings({paths:[{stepSeconds:0}]}));
  assert.throws(()=>displaySettings({paths:[{tolerance:-4}]}));
  assert.throws(()=>displaySettings({paths:[{units:'hourss'}]}));
});
test('Independent path boundaries inherit the old unit, clip to finite data and share one work estimate',async()=>{
  const {estimatePathWork}=await import('../analysis.mjs');
  const orbit=satelliteRecord(vehicle({epoch:epoch-2*86400000}),sat),rows=[['1','One',epoch,15],['2','Two',epoch,1]];
  const fixed=t=>new Date(epoch+t).toISOString();
  const scenario={start:epoch-120000,end:epoch+780000};
  const window=(s,t=epoch)=>pathWindow(orbit,t,pathSettings(s),scenario);
  const mixed=window({units:'hours',past:.25,futureUnits:'orbits',future:1.5});
  assert.equal(mixed.start,epoch-900000);assert.ok(Math.abs(mixed.end-epoch-1.5*mixed.period)<.001);
  assert.equal(window({units:'days',past:1}).start,epoch-86400000);
  const fixedBoth={units:'utc',startUTC:fixed(123),endUTC:fixed(10123),stepSeconds:2};
  for(const now of [epoch-2000,epoch+2300,epoch+60000]){
    const w=window(fixedBoth,now);assert.equal(w.start,epoch+123);assert.equal(w.end,epoch+10123);
  }
  assert.equal(estimatePathWork(fixedBoth,rows).intervals,10);
  const advance={units:'utc',startUTC:fixed(123),futureUnits:'seconds',future:9,stepSeconds:2};
  assert.equal(estimatePathWork(advance,rows,{time:epoch+1123}).intervals,10);
  assert.equal(estimatePathWork(advance,rows,{time:epoch-9000}).intervals,0);
  assert.throws(()=>estimatePathWork(advance,rows),/viewer time/);
  assert.equal(estimatePathWork({units:'scenario',stepSeconds:90},rows,{scenario}).intervals,20);
  assert.equal(window({units:'seconds',futureUnits:'scenario'}).end,scenario.end);
  assert.equal(window({units:'scenario',futureUnits:'utc',endUTC:fixed(0)}).start,scenario.start);
  assert.throws(()=>estimatePathWork({units:'scenario'},rows),/Studio/);
  for(const bad of [{units:'utc'},{...fixedBoth,endUTC:fixed(1)},{...fixedBoth,startUTC:'2026-02-30T00:00Z'},
    {startUTC:fixed(123)},{futureUnits:'secs'},{futureUnits:'utc',endUTC:'2026-12-15T12:00'},{endpoints:1}])
    assert.throws(()=>pathSettings(bad));
  assert.throws(()=>displaySettings({paths:[{futureUnits:'scenario'}]},true),/Studio/);
  orbit.bounds={start:epoch+222,end:epoch+5678};
  const bounded=window(fixedBoth);assert.equal(bounded.start,epoch+222);assert.equal(bounded.end,epoch+5678);
});
test('Path endpoints are independent of cached pages, clock, off-grid boundary and scenario edits',()=>{
  const row=['81001','Kestrel',epoch,14.7,.001,50,40,0,20,0,0,0],orbit=satelliteRecord(row,sat);
  const renderer=createPathRenderer(sat),noop=()=>{};
  const c={canvas:{width:1600,height:800},save:noop,restore:noop,setLineDash:noop,moveTo:noop,lineTo:noop,stroke:noop,beginPath:noop,fill:noop,arc:noop};
  const display={paths:[pathSettings({target:'norad:81001',units:'scenario',endpoints:true,stepSeconds:10,eventLabels:'utc'})]};
  const project={records:[row],start:epoch+123,end:epoch+320000};
  function verify(time,spec=display){
    renderer.prepare(project,null,null,spec);
    const map={w:1600,h:800,width:1600,left:0,top:0};
    const progress=renderer.render(c,{map,time,budget:1000});
    assert.equal(progress.errors,0);assert.equal(progress.done,progress.total);
    const points=[...renderer.events.values()].sort((a,b)=>a.closest.time-b.closest.time);
    assert.deepEqual(points.map(a=>[a.closest.label,a.closest.time,a.count]),[['Start',project.start,1],['End',project.end,1]]);
    for(const {closest:p} of points){
      const pos=stateAt(orbit,p.time,sat).position;
      const g=sat.eciToGeodetic(pos,sat.gstime(p.time/86400000+2440587.5));
      assert.ok(Math.hypot(p.x-800*(1+g.longitude/Math.PI),p.y-400+800*g.latitude/Math.PI)<.001);
    }
  }
  verify(epoch);verify(epoch+550000);project.start=epoch+200000;project.end=epoch+200001;
  verify(epoch+120000);project.end=epoch+550000;
  verify(epoch+500000,{paths:[pathSettings({...display.paths[0],futureUnits:'seconds',future:50})]});
  renderer.clear();
});
test('Adaptive high eccentricity path matches direct SGP4 samples, including nodes and apsides',()=>{
  const orbit=satelliteRecord(['123','Test',epoch,2.01,.72,63.4,45,270,1,0,0,0],sat);
  const spec=pathSettings({nodes:true,apsides:true,stepSeconds:600});
  const w=pathWindow(orbit,epoch,spec);
  const {points,events}=samplePathPage(orbit,sat,epoch,epoch+w.period,w.step,'ecef',.5/1600,spec);
  const kinds=events.map(e=>e.text).sort();
  assert.deepEqual(kinds,['AN','Ap','DN','Pe']);
  for(const e of events)assert.ok(Math.abs(e.text.endsWith('N')?e.point.latitude:e.point.radial)<.00002);
  let worst=0;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    for(const f of [.25,.5,.75]){
      const t=a.t+f*(b.t-a.t),p=stateAt(orbit,t,sat).position;
      const v=sat.eciToEcf(p,sat.gstime(t/86400000+2440587.5));
      const xyz=a.ecef.clone().lerp(b.ecef,f).multiplyScalar(6378.137);
      worst=Math.max(worst,1600*Math.hypot(xyz.x-v.x,xyz.y-v.z,xyz.z+v.y)/6378.137);
    }
  }
  console.log({samples:points.length,worstPixelError:worst});
  assert.ok(worst<.51);
});
test('A finite burn owns both trajectory knots, including ignition at the visible end of a page',t=>{
  const track=satelliteRecord(vehicle({sequence:{massKg:120,propellantKg:20,ispSeconds:300,segments:[
    {type:'coast',seconds:113},{type:'finite',seconds:47.25,direction:[0,1,0],thrustN:14},
    {type:'coast',seconds:180}]}}),sat);
  const ignition=epoch+113000,cutoff=ignition+47250,end=epoch+233000;
  const page=(a,b,on=true)=>samplePathPage(track,sat,a,b,90000,'eci',.0001,
    pathSettings({maneuvers:on,apsides:false,nodes:false}));
  const left=page(epoch,ignition),right=page(ignition,end);
  const combined=page(epoch,end);
  for(const instant of [ignition,cutoff]){
    assert.equal(combined.points.filter(p=>p?.t===instant).length,1);
    assert.ok(right.points.some(p=>p?.t===instant));
  }
  assert.equal(right.events.length,1);
  assert.equal(right.events[0].point.t,ignition);
  assert.equal(page(epoch,end,false).events.length,0);
  let worst=0;
  for(const p of combined.points){
    const v=stateAt(track,p.t,sat).position;
    worst=Math.max(worst,Math.hypot(p.eci.x*R-v.x,p.eci.y*R-v.z,p.eci.z*R+v.y));
  }
  t.diagnostic('Finite burn projection residual '+worst+' km');
  assert.ok(worst<1e-8);
  assert.equal(left.events.length,1);
  assert.equal(left.events[0].right,true);
  assert.equal(left.events[0].point.t,ignition);
  assert.equal([...left.events,...right.events].filter(e=>!e.right||e.point.t===end).length,1);
});
test('Impulsive burn occurs at a vertex and is not rounded to the next sample',()=>{
  const orbit=satelliteRecord(vehicle({sequence:{massKg:100,propellantKg:20,ispSeconds:310,segments:[
    {type:'coast',seconds:113},{type:'transfer',altitudeKm:850}]}}),sat);
  const page=samplePathPage(orbit,sat,epoch,epoch+400000,90000,'eci',.0005,pathSettings({}));
  assert.equal(page.events.length,1);
  assert.equal(page.events[0].point.t,epoch+113000);
  assert.ok(page.points.some(p=>p.t===epoch+113000));
  const marked=samplePathPage(orbit,sat,epoch,epoch+400000,90000,'eci',.0005,
    pathSettings({ticks:true,tickEpoch:new Date(epoch).toISOString(),tickSeconds:113}));
  const atBurn=marked.events.filter(e=>e.point.t===epoch+113000);
  assert.deepEqual(atBurn.map(e=>e.text),['Time mark',page.events[0].text]);
  assert.equal(atBurn[0].point,atBurn[1].point);
});
test('Multiple paths can share one source and a group follows its membership',()=>{
  const row=vehicle(),id='sat:'+row[0];
  const project={records:[row],lab:{groups:[{id:'fleet',members:[id]}]}};
  const paths=[{target:'fleet'},{target:id,frame:'ground'},{visible:false}].map(pathSettings);
  assert.equal(pathTargets(paths,project,null).get(id).specs.length,2);
  project.lab.groups[0].members=[];
  assert.equal(pathTargets(paths,project,null).get(id).specs.length,1);
});

import {readFileSync} from 'node:fs';
import {importScenario} from '../public/scenarios.mjs';

test('The actual trace vertices and interpolants follow recorded Orekit TEME states',t=>{
  const read=file=>readFileSync(new URL('../validation/'+file+'.json',import.meta.url),'utf8');
  const ref=JSON.parse(read('orekit-reference'));
  let n=0,peakM=0,pixel=0;
  for(const [name,file] of Object.entries({blue:'Blue-Ridge',coastal:'Coastal-link',atlantic:'Atlantic-imaging',coast:'Coast-watch'})){
    const p=importScenario(read('inputs/'+file));
    const orbit=satelliteRecord(p.records[0],sat);
    const rows=ref[name].pv,spec=pathSettings({stepSeconds:137});
    const page=samplePathPage(orbit,sat,rows[0][0],rows.at(-1)[0],137000,'eci',.5/1600,spec);
    let i=1;
    for(const [time,x,y,z] of rows){
      const exact=samplePathPage(orbit,sat,time,time,1,'eci',.5/1600,spec).points[0].eci;
      const error=v=>Math.hypot(v.x*6378.137-x,-v.z*6378.137-y,v.y*6378.137-z);
      peakM=Math.max(peakM,1000*error(exact));
      while(page.points[i].t<time)i++;
      const a=page.points[i-1],b=page.points[i];
      pixel=Math.max(pixel,1600*error(a.eci.clone().lerp(b.eci,(time-a.t)/(b.t-a.t)))/6378.137);
      n++;
    }
  }
  t.diagnostic(JSON.stringify({orekit:ref.metadata.orekit,n,peakM,pixel}));
  assert.equal(n,388);
  assert.ok(peakM<.001&&pixel<.51);
});

test('A short highlight and a separate access gate split coarsely sampled pages at exact times',()=>{
  const orbit=satelliteRecord(vehicle(),sat),a=epoch+37433,b=epoch+39002;
  const band={spans:[{start:a,end:b}],includes:t=>t>=a&&t<=b};
  const gate={spans:[{start:a-2400,end:b+60}]};
  const page=samplePathPage(orbit,sat,epoch,epoch+90000,90000,'eci',1,pathSettings({highlight:'access'}),band,gate);
  assert.deepEqual(page.points.map(p=>p.t),[epoch,a-2400,a,b,b+60,epoch+90000]);
  assert.equal(page.highlight.includes((a+b)/2),true);
  assert.throws(()=>displaySettings({paths:[{highlight:'access'}]},true));
});

import {skyProjection,skyGuide} from '../public/orbit-objects.mjs';
import {locationAt} from '../public/geography.mjs';
import {epoch as shipEpoch,ship,referencePass,referenceLook,raan} from './sky-pass-fixture.mjs';
test('Moving-site time marks follow the visible sky arc and exclude gaps in the observer ephemeris',()=>{
  const row=vehicle({epoch:shipEpoch,sourceType:'circular',inclination:30,raan,anomaly:350,propagator:'two-body'});
  const path=pathSettings({target:'sat:'+row[0],units:'minutes',past:4,future:4,ticks:true,tickSeconds:10,
    tickLabels:'relative',tickEvery:3,tickEpoch:new Date(shipEpoch).toISOString()});
  const renderer=createPathRenderer(sat),noop=()=>{},time=shipEpoch+240000;
  const ctx={canvas:{width:3000,height:3000},save:noop,restore:noop,setLineDash:noop,
    moveTo:noop,lineTo:noop,stroke:noop,beginPath:noop,fill:noop,arc:noop};
  renderer.prepare({records:[row]},null,null,{paths:[path]});
  let worst=0;
  for(const mask of [20,45,60,20]){
    const sky=skyProjection(ship,time,{x:1500,y:1500,r:1400},mask);
    renderer.render(ctx,{sky,time,budget:1000});
    const rows=[...renderer.events.values()].sort((a,b)=>a.closest.time-b.closest.time);
    const ref=Array.from({length:49},(_,i)=>i*10).filter(s=>referenceLook(s).elevation>=mask&&(s<166||s>182));
    assert.deepEqual(rows.map(e=>(e.closest.time-shipEpoch)/1000),ref);
    for(const {closest:m} of rows)worst=Math.max(worst,Math.abs(m.rangeKm-referenceLook((m.time-shipEpoch)/1000).range));
  }
  console.log('Time mark observer worst range difference (m)',worst*1000);
  assert.ok(worst<.001);
});
test('A moving observer crosses the date line. Only genuine elevation crossings receive pass labels',t=>{
  const row=vehicle({epoch:shipEpoch,sourceType:'circular',inclination:30,raan,anomaly:350,propagator:'two-body'});
  const orbit=satelliteRecord(row,sat);
  const spec=pathSettings({maskCrossings:true,eventLabels:'utc'});
  for(const mask of [20,30,45,60]){
    const sky=skyProjection(ship,shipEpoch+130000,chart,mask);
    const path=samplePathPage(orbit,sat,shipEpoch,shipEpoch+480000,90000,'sky',.002,spec,null,null,null,sky);
    const ref=referencePass(mask);
    assert.deepEqual(ref.map(e=>e.name),mask===20?['Set']:['Rise','Set']);
    assert.equal(path.events.length,ref.length);
    const errors=path.events.map(({point,text},i)=>{
      assert.equal(text,ref[i].name);
      assert.ok(point.sky.visible);
      const dt=point.t-shipEpoch-ref[i].time*1000;
      return dt;
    });
    t.diagnostic(JSON.stringify({mask,ref,errorsMs:errors}));
    assert.ok(errors.every(d=>Math.abs(d)<2));
    if(mask===20)continue;
    // An outage containing a real crossing hides it, without inventing
    // a replacement as the route becomes available again.
    const hidden=structuredClone(ship);
    hidden.geometry.gaps=[[shipEpoch,shipEpoch+Math.ceil(ref[0].time+2)*1000]];
    const blocked=skyProjection(hidden,shipEpoch+220000,chart,mask);
    const later=samplePathPage(orbit,sat,shipEpoch,shipEpoch+480000,90000,'sky',.002,spec,null,null,null,blocked);
    assert.deepEqual(later.events.map(e=>e.text),['Set']);
  }
  assert.ok(referenceLook(170).elevation>60);
});
const chart={x:120,y:130,r:100};
test('Sky guides clip to the elevation cone even when both endpoints are outside, and singular directions do not jump',()=>{
  const point={latitude:0,longitude:0,heightKm:0},sky=skyProjection(point,epoch,chart,30);
  const p=[6378.137,0,0],east=[p[0]+100,500,0],west=[p[0]+100,-500,0];
  const above=[p[0]+600,0,0];
  const curve=skyGuide(sky,east,west);
  assert.ok(curve.clipped&&curve.path.length>4);
  assert.ok(Math.abs(curve.path[0].x-chart.x-chart.r*2/3)<1e-8);
  assert.ok(Math.abs(curve.path.at(-1).x-chart.x+chart.r*2/3)<1e-8);
  assert.ok(curve.path.every(q=>Math.abs(q.y-chart.y)<1e-8));
  const {marker}=skyGuide(sky,p,above);
  assert.ok(Math.hypot(marker.x-chart.x,marker.y-chart.y)<1e-9);
  assert.deepEqual(skyGuide(sky,p,above),skyGuide(sky,above,p));
  assert.equal(skyGuide(sky,p,west),undefined);
  assert.equal(skyGuide(sky,[p[0]-100,0,0],above).path,undefined);
  assert.equal(skyGuide(sky,p,p),undefined);
  const moving={...point,geometry:{kind:'route',vertices:[[0,0,0,epoch],[1,1,0,epoch+2000]]}};
  assert.equal(skyGuide(skyProjection(moving,epoch-1,chart),east,west),undefined);
});
test('Topocentric segment paths agree with sampled look angles from satellite.js at moving sites',t=>{
  let worst=0,total=0;
  const route={latitude:0,longitude:0,heightKm:0,geometry:{kind:'route',vertices:[[179,25,1,epoch],[-179,29,2,epoch+15000]]}};
  for(let i=0;i<=15;i++){
    const now=epoch+1000*i,site=locationAt(route,now);
    const geo={latitude:site.latitude*Math.PI/180,longitude:site.longitude*Math.PI/180,height:site.heightKm};
    const fixed=sat.geodeticToEcf(geo);
    const sky=skyProjection(route,now,chart,10);
    const a=[fixed.x-600,fixed.y+570,fixed.z+700],b=[fixed.x-200,fixed.y-1000,fixed.z-200];
    const {path}=skyGuide(sky,a,b);
    for(let j=0;j<=50;j++){
      const [x,y,z]=a.map((v,k)=>v+(b[k]-v)*j/50);
      const look=sat.ecfToLookAngles(geo,{x,y,z});
      if(look.elevation<Math.PI/18)continue;
      const r=chart.r*(1-2*look.elevation/Math.PI);
      const px=chart.x+r*Math.sin(look.azimuth),py=chart.y-r*Math.cos(look.azimuth);
      let best=Infinity;
      for(let n=1;n<path.length;n++){
        const u=path[n-1],dx=path[n].x-u.x,dy=path[n].y-u.y;
        const k=Math.min(1,Math.max(0,((px-u.x)*dx+(py-u.y)*dy)/(dx*dx+dy*dy)));
        best=Math.min(best,Math.hypot(px-u.x-k*dx,py-u.y-k*dy));
      }
      total++;worst=Math.max(worst,best);
    }
  }
  t.diagnostic(JSON.stringify({total,worst}));assert.ok(total>400&&worst<.2);
});
test('Grazing windows shorter than a path step survive zoom, page alignment and observer gaps',t=>{
  const point=structuredClone(ship);
  point.geometry.gaps=[];
  const spec=pathSettings({maskCrossings:true,eventLabels:'utc'});
  let worst=0,n=0;
  for(const [delta,inclination,center] of [[0,30,169],[10,90,170],[23,90,185]]){
    const orbit=satelliteRecord(vehicle({epoch:shipEpoch,sourceType:'circular',inclination,
      raan:raan+delta,anomaly:350,propagator:'two-body'}),sat);
    // Scan every millisecond through the apex independently of the page sampler.
    const start=(center-2)*1000;
    const elevations=Array.from({length:4001},(_,i)=>referenceLook((start+i)/1000,raan+delta,inclination).elevation);
    const peak=Math.max(...elevations),drop=(peak-elevations[0])*.016,limit=peak-drop;
    const rise=start+elevations.findIndex(el=>el>=limit);
    const set=start+elevations.findLastIndex(el=>el>=limit);
    assert.ok(set>rise+100&&set<rise+1000);
    const sky=skyProjection(point,shipEpoch,chart,limit);
    t.diagnostic(JSON.stringify({limit,rise,set}));
    for(const [shift,step,tolerance] of [[0,90000,.01],[7123,117000,.004],[1027,12000,.002],[0,30000,.00025]]){
      const page=samplePathPage(orbit,sat,shipEpoch+shift,shipEpoch+480000,step,'sky',tolerance,spec,null,null,null,sky);
      assert.deepEqual(page.events.map(e=>e.text),['Rise','Set'],JSON.stringify({limit,shift,step,tolerance}));
      for(const [i,e] of page.events.entries()){
        assert.ok(e.point.sky.visible);
        worst=Math.max(worst,Math.abs(e.point.t-shipEpoch-(i?set:rise)));n++;
      }
    }
    for(const hidden of [skyProjection(point,shipEpoch,chart,peak+drop),skyProjection(ship,shipEpoch,chart,limit)]){
      if(hidden.point===ship&&center>182)continue;
      const page=samplePathPage(orbit,sat,shipEpoch,shipEpoch+480000,90000,'sky',.01,spec,null,null,null,hidden);
      assert.equal(page.events.length,0);
    }
  }
  t.diagnostic(JSON.stringify({n,worstMs:worst}));assert.ok(worst<2);
});
test('Sky angles are north up, east right, geometric and range rates use observer motion',()=>{
  const point={heightKm:0,latitude:0,longitude:0};
  const sky=skyProjection(point,epoch,chart);
  for(const [y,z,xp,yp] of [[0,700,120,30],[700,0,220,130],[0,-700,120,230],[-700,0,20,130]]){
    const look=sky.look({x:6378.137,y,z}),p=sky.pixel(look);
    assert.ok(Math.hypot(p.x-xp,p.y-yp)<1e-10);
  }
  const moving={...point,geometry:{kind:'route',vertices:[[-2,2,0,epoch-50000],[2,2,0,epoch+50000]]}};
  const ground=skyProjection(moving,epoch,chart,30);
  const fixed={x:6850,y:350,z:710},vel={x:1,y:6,z:3},a=ground.look(fixed,vel);
  const sample=d=>{
    const s=locationAt(moving,epoch+d*1000);
    return sat.ecfToLookAngles({latitude:s.latitude*Math.PI/180,longitude:s.longitude*Math.PI/180,height:s.heightKm},
      {x:fixed.x+d,y:fixed.y+6*d,z:fixed.z+3*d});
  };
  const ref=sample(0);
  assert.ok(Math.abs(ref.azimuth*180/Math.PI-a.azimuth)<1e-6);
  assert.ok(Math.abs(ref.elevation*180/Math.PI-a.elevation)<1e-6);
  assert.ok(Math.abs((sample(.01).rangeSat-sample(-.01).rangeSat)/.02-a.rangeRate)<1e-6);
  assert.equal(a.visible,a.elevation>=30);
  assert.equal(ground.look(fixed,null,epoch-60000),undefined);
  assert.equal(sky.look({x:0,y:0,z:0}).visible,false);
});

test('An exact polar ground track reaches both poles without painting the undefined meridian across the map',t=>{
  const row=vehicle({inclination:90,raan:33,anomaly:0,propagator:'two-body'});
  const renderer=createPathRenderer(sat);
  const spec=pathSettings({stepSeconds:110,past:0,future:1,frame:'ground',fade:0,dash:'solid'});
  renderer.prepare(null,null,row,{paths:[spec]});
  const width=8192,map={w:width,h:width/2,left:0,top:0,width};
  const c=strokeRecorder(width,width/2);
  const stats=renderer.render(c,{map,time:epoch,budget:1000});
  assert.equal(stats.done,stats.total);assert.equal(stats.errors,0);
  assert.ok(c.lines.length>25);
  const all=c.lines.flatMap(line=>[line.from,line.to]);
  const north=Math.min(...all.map(p=>p.y)),south=width/2-Math.max(...all.map(p=>p.y));
  const maxX=Math.max(...c.lines.map(line=>Math.abs(line.from.x-line.to.x)));
  t.diagnostic(JSON.stringify({north,south,maxX}));
  assert.ok(north<.02&&south<.02);
  assert.ok(maxX<20,'Ground track jumped '+maxX+' px across a pole');
  renderer.clear();
});

function strokeRecorder(width=1600,height=1100){
  let from,pattern;
  const lines=[],noop=()=>{};
  return {canvas:{width,height},save:noop,restore:noop,stroke:noop,beginPath:noop,fill:noop,arc:noop,
    setLineDash(p){pattern=p.length;},lines,
    moveTo(x,y){from={x,y};},
    lineTo(x,y){const to={x,y};lines.push({from,to,color:this.strokeStyle,pattern});from=to;}};
}
function chordDistance(p,a,b){
  const dx=b.x-a.x,dy=b.y-a.y;
  const u=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(p.x-a.x-dx*u,p.y-a.y-dy*u);
}

test('Propagated globe strokes meet the WGS84 limb, preserve the clock seam and follow screen curvature',t=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const orbit=satelliteRecord(row,sat),time=epoch+37123;
  const gmst=t=>sat.gstime(t/86400000+2440587.5);
  const w=1600,h=1100;
  const camera=new THREE.PerspectiveCamera(48,w/h,2.8e-7,360);
  const scaleY=1/(1-1/298.257223563);
  function world(t,frame){
    const state=stateAt(orbit,t,sat),p=state.position;
    let f=sat.eciToEcf(p,gmst(frame==='ECI'?time:t));
    if(frame==='ground')f=sat.geodeticToEcf({...sat.eciToGeodetic(p,gmst(t)),height:0});
    return new THREE.Vector3(f.x,f.z,-f.y).divideScalar(R);
  }
  const center=world(time,'ECEF').normalize();
  camera.position.copy(center).multiplyScalar(3.75);
  camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const eye=camera.position.clone();eye.y*=scaleY;
  const screen=(t,frame)=>{
    const v=world(t,frame),q=v.clone();q.y*=scaleY;
    // Independent closest approach of the eye-to-point segment in
    // ellipsoid-scaled coordinates, including the surface tangent.
    const d=q.clone().sub(eye),s=-eye.dot(d)/d.lengthSq();
    const hidden=s>0&&s<1&&(frame==='ground'||d.multiplyScalar(s).add(eye).lengthSq()<1);
    v.project(camera);
    return {x:(1+v.x)*w/2,y:(1-v.y)*h/2,hidden};
  };
  for(const frame of ['ECI','ECEF','ground']){
    const renderer=createPathRenderer(sat),c=strokeRecorder(w,h);
    const spec=pathSettings({frame,past:40,future:40,units:'minutes',stepSeconds:115,fade:0});
    renderer.prepare(null,null,row,{paths:[spec]});
    const stats=renderer.render(c,{time,cam:camera,budget:1000});
    assert.equal(stats.done,stats.total);assert.equal(stats.errors,0);
    const seam=screen(time,frame);
    const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
    assert.ok(c.lines.some(s=>s.color===spec.pastColor&&!s.pattern&&distance(seam,s.to)<1e-5));
    assert.ok(c.lines.some(s=>s.color===spec.futureColor&&s.pattern&&distance(seam,s.from)<1e-5));
    let limb=0,curve=0,visible=0;
    for(const sign of [-1,1]){
      let a=0,b=2400000;
      assert.ok(screen(time+sign*b,frame).hidden);
      for(let i=0;i<30;i++){
        const m=(a+b)/2;
        if(screen(time+sign*m,frame).hidden)b=m;else a=m;
      }
      const hit=screen(time+sign*a,frame);
      limb=Math.max(limb,Math.min(...c.lines.map(s=>distance(hit,sign>0?s.to:s.from))));
      for(let u=0;u<a;u+=5000){
        const p=screen(time+sign*u,frame);
        curve=Math.max(curve,Math.min(...c.lines.map(s=>chordDistance(p,s.from,s.to))));
        visible++;
      }
    }
    t.diagnostic(JSON.stringify({frame,visible,limb,curve}));
    assert.ok(limb<.02&&curve<spec.tolerance);
    const start=time-107123,end=time+277345;
    const arc=pathSettings({...spec,units:'utc',startUTC:new Date(start).toISOString(),
      endUTC:new Date(end).toISOString(),endpoints:true});
    renderer.prepare(null,null,row,{paths:[arc]});
    renderer.render(c,{time,cam:camera,budget:1000});
    const edges=[...renderer.events.values()].map(v=>v.closest).sort((a,b)=>a.time-b.time);
    assert.deepEqual(edges.map(p=>p.time),[start,end]);
    for(const edge of edges)assert.ok(distance(edge,screen(edge.time,frame))<.001);
    const hidden=time+2900000;
    assert.ok(screen(hidden,frame).hidden);
    renderer.prepare(null,null,row,{paths:[pathSettings({...arc,endUTC:new Date(hidden).toISOString()})]});
    renderer.render(c,{time,cam:camera,budget:1000});
    assert.deepEqual([...renderer.events.values()].map(e=>e.closest.label),['Start']);
    renderer.clear();
  }
});

test('Map lead and trail styles change at the displayed millisecond across reversed seeks and page reuse',()=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const orbit=satelliteRecord(row,sat),renderer=createPathRenderer(sat);
  const spec=pathSettings({stepSeconds:90,units:'minutes',past:3,future:3,fade:0});
  renderer.prepare(null,null,row,{paths:[spec]});
  const map={left:0,top:0,w:4096,h:2048,width:4096};
  for(const shift of [123,45001,87500,-24000,45001,123]){
    const c=strokeRecorder(4096,2048),time=epoch+shift;
    const g=sat.eciToGeodetic(stateAt(orbit,time,sat).position,sat.gstime(time/86400000+2440587.5));
    const x=2048*(1+g.longitude/Math.PI),y=1024-2048*g.latitude/Math.PI;
    const stats=renderer.render(c,{map,time,budget:1000});
    assert.equal(stats.errors,0);
    const matches=p=>Math.hypot(p.x-x,p.y-y)<1e-6;
    assert.equal(c.lines.filter(s=>s.color===spec.pastColor&&matches(s.to)).length,1);
    assert.equal(c.lines.filter(s=>s.color===spec.futureColor&&matches(s.from)).length,1);
  }
  renderer.clear();
});

test('ECI and ECEF projection lines reach the limb behind a visible satellite, with the ground endpoint hidden',t=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const orbit=satelliteRecord(row,sat),w=1600,h=1100,time=epoch+40037;
  const gmst=sat.gstime(time/86400000+2440587.5);
  const p=stateAt(orbit,time,sat).position,geo=sat.eciToGeodetic(p,gmst);
  const world=v=>new THREE.Vector3(v.x,v.z,-v.y).divideScalar(R);
  const head=world(sat.eciToEcf(p,gmst)),ground=world(sat.geodeticToEcf({...geo,height:0}));
  const camera=new THREE.PerspectiveCamera(48,w/h,2.8e-7,360);
  const lateral=new THREE.Vector3().crossVectors(head,new THREE.Vector3(0,1,0)).normalize();
  camera.position.copy(head).normalize().multiplyScalar(.1).addScaledVector(lateral,Math.sqrt(.99)).multiplyScalar(3.75);
  camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const project=v=>{
    const q=v.clone().project(camera);
    return {x:(1+q.x)*w/2,y:(1-q.y)*h/2};
  };
  const eye=camera.position.clone(),b=1-1/298.257223563;
  eye.y/=b;
  const hit=u=>{
    const d=head.clone().lerp(ground,u);d.y/=b;d.sub(eye);
    return d.dot(eye)**2-d.lengthSq()*(eye.lengthSq()-1);
  };
  assert.ok(hit(0)<0&&hit(1)>0);
  let a=0,z=1;
  for(let i=0;i<48;i++){
    const mid=(a+z)/2;
    if(hit(mid)>0)z=mid;else a=mid;
  }
  const start=project(head),end=project(head.clone().lerp(ground,a));
  const distance=(v,q)=>Math.hypot(v.x-q.x,v.y-q.y);
  assert.ok(distance(start,end)>5);
  for(const frame of ['ECEF','ECI']){
    const c=strokeRecorder(),renderer=createPathRenderer(sat);
    const spec=pathSettings({past:0,future:.5,units:'minutes',projections:true,ticks:true,
      tickSeconds:60,tickEpoch:new Date(time).toISOString(),frame});
    renderer.prepare(null,null,row,{paths:[spec]});
    const stats=renderer.render(c,{time,cam:camera,budget:1000});
    assert.equal(stats.errors,0);
    const drop=c.lines.find(line=>distance(line.from,start)<1e-5&&distance(line.to,end)<.001);
    assert.ok(drop,frame+' truncated projection was not drawn');
    t.diagnostic(JSON.stringify({frame,dropLengthPx:distance(start,end),endpointErrorPx:distance(drop.to,end)}));
    renderer.clear();
  }
});

test('Rebuild only changed group members and dynamics, remap visibility, retain recolored pages and account for streaming',()=>{
  const row=['81001','First',epoch,14.7,.001,67,40,0,20,0,0,0];
  const other=['81002','Second',epoch,14.7,.001,67,40,0,40,0,0,0];
  const first='sat:81001',second='sat:81002',records=[row,other];
  const p={records,lab:{groups:[]},workspace:{graphics:{}}};
  const group=members=>p.lab.groups=[{id:'formation',members}];
  const display={paths:[pathSettings({target:'formation',past:5,future:5,units:'minutes',fade:0,dash:'solid'})]};
  const renderer=createPathRenderer(sat),map={w:1600,h:800,width:1600,left:0,top:0};
  let view={camera:{view:'map'}};
  function paint(){
    const c=strokeRecorder(1600,800);
    renderer.prepare(p,view,null,display);
    const progress=renderer.render(c,{time:epoch+23123,map,budget:1000});
    if(progress){assert.equal(progress.done,progress.total);assert.equal(progress.errors,0);}
    return {...renderer.status(),colors:new Set(c.lines.map(s=>s.color))};
  }
  group([first]);
  const cold=paint(),n=cold.pagesSampled;
  assert.ok(n>0);assert.equal(cold.pagesReused,0);
  group([first,second]);
  const added=paint();
  assert.equal(added.targets,2);assert.equal(added.pagesSampled,n);assert.equal(added.pagesReused,n);
  view={...view,name:'Print'};
  display.paths=[{...display.paths[0],pastColor:'#123456',futureColor:'#123456'}];
  const recolor=paint();
  assert.deepEqual([...recolor.colors],['#123456']);
  assert.equal(recolor.pagesSampled,0);assert.equal(recolor.pagesReused,2*n);
  const changed=other.slice();changed[8]+=30;
  p.records=[row,changed];
  const update=paint();
  assert.equal(update.pagesSampled,n);assert.equal(update.pagesReused,n);
  p.workspace={graphics:{[first]:{visible:false}}};
  const hidden=paint();
  assert.equal(hidden.targets,1);assert.equal(hidden.pagesReused,n);assert.equal(hidden.pagesSampled,0);
  group([first]);
  const empty=paint();assert.equal(empty.targets,0);assert.equal(empty.retainedBytes,0);
  assert.equal(empty.pagesReused,0);assert.equal(empty.pagesSampled,0);
  renderer.clear();
});

test('Path estimates account for mixed orbital periods, TLE records, extra ticks and the viewer cache',async()=>{
  const {estimatePathWork}=await import('../analysis.mjs');
  const one=['1','Polar',epoch,15],two=['2','GEO',epoch,1];
  const tle=['3','Catalog',epoch,'1 test',' '.repeat(52)+'15.00000000'];
  const spec={past:0,future:1,units:'orbits',stepSeconds:600};
  const q=estimatePathWork(spec,[one,two,tle,null]);
  assert.equal(q.members,4);assert.equal(q.unknown,1);
  assert.equal(q.intervals,48*2+144);assert.equal(q.pages,3*2+9);assert.equal(q.ticks,0);
  assert.equal(q.cacheBytes,24*1048576);assert.equal(q.exceedsCache,false);
  const dense=estimatePathWork({...spec,ticks:true,tickSeconds:1},[one],{sky:true,comparison:true});
  assert.equal(dense.ticks,5760);assert.equal(dense.pages,360);
  assert.equal(dense.cacheBytes,4*1048576);assert.ok(dense.exceedsCache);
  assert.equal(estimatePathWork({...spec,units:'minutes',future:10},[two]).intervals,1);
  assert.equal(estimatePathWork({...spec,visible:false},[two]).nominalBytes,0);
  assert.throws(()=>estimatePathWork({...spec,stepSeconds:0},[two]));
});

test('Custom stroke settings survive presets, arrays and invalid inputs',async()=>{
  const {pathStroke}=await import('../public/workspace-view.mjs');
  const input={dash:'custom',dashPattern:[13,4,2.5,4],dashOffset:-6.5,dashCap:'butt'};
  const spec=pathSettings(input);
  assert.equal(spec.dashPattern,'13 4 2.5 4');
  assert.deepEqual(pathSettings({...input,dashPattern:' 13, 4,  2.5  4 '}),spec);
  assert.deepEqual(displaySettings(JSON.parse(JSON.stringify({paths:[spec]}))).paths[0],spec);
  assert.deepEqual(pathStroke(spec,2),{array:[26,8,5,8],cycle:47,offset:-13,cap:'butt',coverage:1});
  for(const dashPattern of [[],[2],['3',5],null,3,'1,','2,,6','4 -1','0 3','4 4 4','1 Infinity','2 1e-55'])
    assert.throws(()=>pathSettings({...input,dashPattern}),/dash and gap/);
  assert.throws(()=>pathSettings({dashOffset:NaN}));
  assert.throws(()=>pathSettings({dashCap:'bevel'}));
  const subpixel=pathStroke(pathSettings({...input,dashPattern:'.1 .3'}));
  assert.equal(subpixel.cycle,0);
  assert.ok(Math.abs(subpixel.coverage-.25)<1e-9);
});

// Capture the distance that a real Canvas will use at the beginning of
// each segment. A moveTo resets the dash, while adjacent lineTos continue.
function phaseRecorder(width,height,still=false){
  const ctx=strokeRecorder(width,height);
  let last,distance,pattern;
  ctx.setLineDash=p=>{pattern=p.slice();};
  ctx.moveTo=(x,y)=>{last={x,y};distance=0;};
  ctx.lineTo=(x,y)=>{
    const to={x,y};
    ctx.lines.push({from:last,to,pattern,cap:ctx.lineCap,offset:ctx.lineDashOffset+distance,ink:ctx.strokeStyle});
    distance+=Math.hypot(x-last.x,y-last.y);last=to;
  };
  ctx.createLinearGradient=(x,y,u,v)=>({x,y,u,v,stops:[],addColorStop(at,ink){this.stops.push([at,ink]);}});
  if(still){
    ctx.drawImage=ctx.setTransform=ctx.clearRect=()=>{};
    ctx.canvas.ownerDocument={createElement:()=>({getContext:()=>ctx})};
  }
  return ctx;
}
test('Gradients and custom dashes match on both sides of the date line and across streamed pages',t=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const time=epoch+30571,period=23.5;
  const spec=pathSettings({stepSeconds:75,past:.63,future:.65,fade:70,dash:'custom',
    dashCap:'butt',dashPattern:'13 4 2.5 4',dashOffset:-6.5,gradient:true});
  for(const scale of [1,2]){
    const w=2048*scale,h=w/2,map={left:0,top:0,w,h,width:w};
    let reference;
    for(const still of [false,true]){
      const renderer=createPathRenderer(sat,{cacheBytes:still?1:1048576});
      const c=phaseRecorder(w,h,still);
      renderer.prepare(null,null,row,{paths:[spec]});
      let stats,n=0;
      do{
        stats=renderer.render(c,{map,time,eventScale:scale,budget:still?0:1000,still});
        assert.ok(++n<30);
      }while(stats.done!==stats.total);
      assert.ok(stats.done>4&&c.lines.length>65);
      if(still)assert.equal(renderer.status().pagesStreamed,stats.done);
      let length=0,copies=0,gradients=0,error=0,last;
      for(const s of c.lines){
        const {from:a,to:b,offset,pattern,cap,ink}=s;
        assert.deepEqual(pattern,[13,4,2.5,4].map(x=>x*scale));
        assert.equal(cap,'butt');
        if(typeof ink==='object'){
          assert.deepEqual([ink.x,ink.y,ink.u,ink.v],[a.x,a.y,b.x,b.y]);
          gradients++;
        }
        if(last&&Math.abs(a.x-last.from.x-w)<1e-5&&Math.abs(a.y-last.from.y)<1e-5){
          copies++;
          assert.deepEqual(ink.stops,last.ink.stops);assert.equal(offset,last.offset);continue;
        }
        const diff=(offset+6.5*scale-length)/(period*scale);
        error=Math.max(error,Math.abs(diff-Math.round(diff))*period*scale);
        length+=Math.hypot(b.x-a.x,b.y-a.y);
        last=s;
      }
      t.diagnostic(JSON.stringify({scale,still,copies,gradients,lines:c.lines.length,error}));
      assert.ok(copies>=1&&gradients>50&&error<1e-7);
      const summary=c.lines.map(s=>[s.from.x,s.to.y,s.ink.stops??s.ink,s.offset]);
      if(reference)assert.deepEqual(summary,reference);
      reference=summary;
      renderer.clear();
    }
  }
});
test('Default future dashes start at the clock and carry across batches, seeks and independent globe cameras',()=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const renderer=createPathRenderer(sat),comparison=createPathRenderer(sat);
  const spec=pathSettings({stepSeconds:6,past:2,future:9,units:'minutes',dash:'future',dashOffset:3,fade:50});
  const orbit=satelliteRecord(row,sat);
  const views=[renderer,comparison].map((engine,i)=>{
    const camera=new THREE.PerspectiveCamera(48,1,.0001,100);
    const p=sat.eciToEcf(stateAt(orbit,epoch,sat).position,sat.gstime(epoch/86400000+2440587.5));
    camera.position.set(p.x,p.z,-p.y).normalize().multiplyScalar(3+i);
    camera.lookAt(0,0,0);camera.updateMatrixWorld();
    engine.prepare(null,null,row,{paths:[spec]});
    return shift=>{
      const c=phaseRecorder(800,800);
      const stats=engine.render(c,{time:epoch+shift,cam:camera,budget:1000});
      assert.equal(stats.done,stats.total);assert.ok(stats.done>=6);
      let length=0,solid=0;
      for(const line of c.lines){
        if(!line.pattern.length){solid++;continue;}
        const diff=(line.offset-3-length)/11;
        assert.ok(Math.abs(diff-Math.round(diff))<1e-8);
        length+=Math.hypot(line.from.x-line.to.x,line.from.y-line.to.y);
      }
      assert.ok(length>60&&solid>10);
      return length;
    };
  });
  const first=views[0](123),second=views[1](55000);
  views[0](100000);views[0](-107000);
  assert.equal(views[1](55000),second);assert.equal(views[0](123),first);
  renderer.clear();comparison.clear();
});

test('An ascent handoff does not draw or classify events across an insertion position jump',t=>{
  const insertion=epoch+61000;
  const ascent=JSON.stringify([[epoch,6580,0,-220,1,6,1],[insertion,6640,360,-160,1,6,1]]);
  const record=vehicle({epoch:insertion,insertion,ascent,anomaly:33});
  const orbit=satelliteRecord(record,sat);
  const spec=pathSettings({nodes:true,apsides:true,ticks:true,tickSeconds:61,tickEpoch:new Date(epoch).toISOString()});
  const page=samplePathPage(orbit,sat,epoch,insertion+68000,90000,'eci',.0001,spec);
  const points=page.points;
  let maxKm=0;
  for(let j=1;j<points.length;j++)if(points[j-1]&&points[j])maxKm=Math.max(maxKm,points[j-1].eci.distanceTo(points[j].eci)*R);
  t.diagnostic(JSON.stringify({gapKm:record[16].joinOffsetKm,longestDrawnKm:maxKm,events:page.events.map(e=>e.text)}));
  assert.ok(maxKm<600);
  const cut=points.indexOf(null);
  assert.ok(cut>0&&points[cut-1].t===insertion&&points[cut+1].t===insertion);
  assert.ok(Math.abs(points[cut-1].eci.y*R+160)<1e-10);
  assert.equal(page.events.find(e=>e.index===1).point,points[cut+1]);
  assert.ok(page.events.every(e=>e.text==='Time mark'));
});
test('An off-grid ephemeris knot and a cubic inflection survive a coarse step',()=>{
  const rows=[[0,0,0],[10,9,0],[20,0,0],[40,0,1],[80,0,1]]
    .map(([sec,z,v])=>[epoch+sec*1000,7000,sec*7,z,0,7,v]);
  const row=createVehicle({id:'3000000022',kind:'ephemeris',name:'Offset knots',source:JSON.stringify(rows)},sat);
  const track=satelliteRecord(row,sat);
  const page=samplePathPage(track,sat,epoch,epoch+80000,80000,'eci',.1/R,pathSettings({}));
  const {points}=page;
  assert.ok(points.some(p=>p.t===epoch+10000&&Math.abs(p.eci.y*R-9)<1e-8));
  assert.ok(points.some(p=>p.t>epoch+40000&&p.eci.y*R>3));
  assert.ok(points.some(p=>p.t>epoch+60000&&p.eci.y*R< -3));
  let worst=0;
  for(let j=1;j<points.length;j++){
    const a=points[j-1],b=points[j];
    for(let k=1;k<20;k++){
      const p=stateAt(track,a.t+(b.t-a.t)*k/20,sat).position;
      worst=Math.max(worst,Math.abs(p.z-(a.eci.y+(b.eci.y-a.eci.y)*k/20)*R));
    }
  }
  assert.ok(worst<.105,'Maximum error '+worst+' km');
});
test('Globe resolves a brief near-tangent pass or occultation between two coarse samples',t=>{
  const row=vehicle({inclination:0,raan:0,argument:0,anomaly:0,perigeeKm:550,apogeeKm:550});
  const orbit=satelliteRecord(row,sat),w=1300,h=1000;
  const camera=new THREE.PerspectiveCamera(44,w/h,.00001,100);
  const gmst=sat.gstime(epoch/86400000+2440587.5);
  for(const frame of ['ground','ECI']){
    const angular=orbit.no/60-(frame==='ground'?7.292115e-5:0);
    const r=frame==='ground'?1:(6378.137+550)/R;
    const sign=frame==='ground'?1:-1;
    const D=3.75,center=14,half=1.25;
    const world=sec=>{
      const p=sat.eciToEcf(stateAt(orbit,epoch+sec*1000,sat).position,frame==='ground'?sat.gstime((epoch+sec*1000)/86400000+2440587.5):gmst);
      return new THREE.Vector3(p.x,p.z,-p.y).normalize().multiplyScalar(r);
    };
    // Eye coordinates in the scaled ellipsoid space, solved analytically.
    const projection=(1-Math.sqrt((D*D-1)*(r*r-1)))/(r*Math.cos(angular*half));
    camera.position.copy(world(center)).normalize().multiplyScalar(projection);
    camera.position.y=Math.sqrt(D*D-projection*projection)*(1-1/298.257223563);
    camera.lookAt(0,0,0);camera.updateMatrixWorld();
    const screen=sec=>{
      const p=world(sec).project(camera);
      return {x:(1+p.x)*w/2,y:(1-p.y)*h/2};
    };
    const spec=pathSettings({units:'minutes',past:0,future:1,stepSeconds:60,frame,tolerance:10,dash:'solid'});
    const renderer=createPathRenderer(sat),c=strokeRecorder(w,h);
    renderer.prepare(null,null,row,{paths:[spec]});
    const stats=renderer.render(c,{time:epoch,cam:camera,budget:1000});
    assert.equal(stats.errors,0);assert.ok(c.lines.length>0);
    const distance=p=>Math.min(...c.lines.map(s=>chordDistance(p,s.from,s.to)));
    const errors=[-half,half].map(offset=>distance(screen(center+offset)));
    t.diagnostic(JSON.stringify({frame,errors,center:distance(screen(center)),chords:c.lines.length}));
    assert.ok(Math.max(...errors)<.01);
    assert.ok(sign>0?distance(screen(center))<.01:distance(screen(center))>.2);
    assert.ok(sign>0?distance(screen(30))>1:distance(screen(30))<.1);
    renderer.clear();
  }
});

test('Measure repeated projection work for resident globe paths while the clock advances',t=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const time=epoch+37123;
  const camera=new THREE.PerspectiveCamera(48,1600/1100,2.8e-7,360);
  const p=sat.eciToEcf(stateAt(satelliteRecord(row,sat),time,sat).position,sat.gstime(time/86400000+2440587.5));
  camera.position.set(p.x,p.z,-p.y).normalize().multiplyScalar(3.75);
  camera.lookAt(0,0,0);camera.updateMatrixWorld();
  let calls=0;
  const library={...sat,sgp4(...args){calls++;return sat.sgp4(...args);}};
  const paths=['ECI','ECEF','ground'].map(frame=>pathSettings({frame,past:40,future:40,units:'minutes',stepSeconds:115}));
  const renderer=createPathRenderer(library);
  renderer.prepare(null,null,row,{paths});
  const render=clock=>{
    const c=strokeRecorder();
    const result=renderer.render(c,{time:clock,cam:camera,budget:1000});
    assert.equal(result.errors,0);assert.equal(result.done,result.total);
    return c.lines;
  };
  render(time);
  const coldCalls=calls;
  const times=[],iterations=60;
  calls=0;
  let last;
  for(let i=1;i<=iterations;i++){
    const a=performance.now();
    last=render(time+i*16);times.push(performance.now()-a);
  }
  times.sort((a,b)=>a-b);
  const status=renderer.status();
  t.diagnostic(JSON.stringify({coldCalls,iterations,callsPerFrame:calls/iterations,medianMs:times[30],p95Ms:times[56],bytes:status.retainedBytes,pages:status.pagesReused,
    hit:status.refinementHits,miss:status.refinementMisses,refinementBytes:status.refinementBytes}));
  assert.ok(status.pagesSampled===0&&status.pagesReused>=9);
  assert.ok(calls/iterations<30&&status.refinementHits>100);
  const capacity=status.retainedBytes-status.refinementBytes;
  renderer.clear();
  assert.equal(renderer.retainedBytes,0);
  renderer.prepare(null,null,row,{paths});
  assert.deepEqual(render(time+iterations*16),last);
  renderer.clear();
  // Exactly enough capacity for the original trajectory pages. Inserting
  // a refinement earlier must never force the final regular page to stream.
  const tight=createPathRenderer(library,{cacheBytes:capacity}),c=strokeRecorder();
  tight.prepare(null,null,row,{paths});
  tight.render(c,{time:time+iterations*16,cam:camera,budget:1000});
  assert.deepEqual(c.lines,last);assert.equal(tight.status().partial,false);
  assert.equal(tight.status().refinementBytes,0);assert.equal(tight.retainedBytes,capacity);
  tight.clear();
});

test('Orbit fit accounts for docks, floating corners, portrait dimensions and hidden panels',async()=>{
  const {orbitFitFraction}=await import('../public/orbit-camera.mjs');
  const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
  const canvas=rect(15,90,1060,610);
  assert.equal(orbitFitFraction(canvas,[]),.78);
  assert.equal(orbitFitFraction(canvas,[rect(0,0,0,0),rect(0,602,1060,90)]),193/305);
  assert.equal(orbitFitFraction(canvas,[rect(665,555,300,200)]),186/305);
  assert.equal(orbitFitFraction(rect(10,50,500,960),[rect(420,0,100,1000)]),146/250);
  assert.equal(orbitFitFraction(canvas,[rect(400,330,440,160)]),.78);
});

test('A dense finite ephemeris yields inside one page, cancels and resumes without omitting states',async t=>{
  const {estimatePathWork}=await import('../public/workspace-view.mjs');
  const source=Array.from({length:4001},(_,i)=>[epoch+10*i,7000,.07*i,50,0,7,0]);
  const row=createVehicle({id:'3000000024',kind:'ephemeris',name:'High rate',source:JSON.stringify(source)},sat);
  const renderer=createPathRenderer(sat,{cacheBytes:32768});
  const spec=pathSettings({past:0,future:1,units:'minutes',dash:'custom',fade:0,stepSeconds:60});
  const work=estimatePathWork(spec,[row]);
  assert.equal(work.recorded,4000);assert.equal(work.pages,1);
  const map={left:0,top:0,w:2048,h:1024,width:2048};
  const options={map,time:epoch,budget:0,still:true};
  renderer.prepare(null,null,row,{paths:[spec]});
  const before=phaseRecorder(map.w,map.h,true);
  const pending=renderer.render(before,options);
  assert.equal(pending.total,1);assert.equal(pending.done,0);
  assert.equal(before.lines.length,0);
  renderer.cancel();assert.equal(renderer.retainedBytes,0);
  assert.equal(renderer.render(before,options),null);renderer.resume();
  const c=phaseRecorder(map.w,map.h,true);
  let stats,frames=0;
  do{
    stats=renderer.render(c,options);
    assert.ok(++frames<100);assert.ok(renderer.retainedBytes<=32768);
  }while(stats.done!==stats.total);
  assert.equal(stats.errors,0);assert.equal(stats.total,1);assert.ok(frames>=60);
  assert.equal(renderer.status().pagesStreamed,1);
  assert.equal(c.lines.length,4000);
  let length=0;
  for(const s of c.lines){
    const diff=(s.offset-length)/24;
    assert.ok(Math.abs(diff-Math.round(diff))<1e-8);
    length+=Math.hypot(s.from.x-s.to.x,s.from.y-s.to.y);
  }
  t.diagnostic(JSON.stringify({recorded:work.recorded,frames,drawn:c.lines.length,streamed:renderer.status().pagesStreamed}));
  renderer.clear();
});

test('At a 3 km flyby the renderer submits only the viewport crossing and preserves its gradient',t=>{
  const row=vehicle({perigeeKm:550,apogeeKm:550,anomaly:20,raan:30,inclination:62});
  const orbit=satelliteRecord(row,sat),time=epoch+30123;
  const w=1440,h=960,cam=new THREE.PerspectiveCamera(10,w/h,2.8e-7,100);
  const gmst=sat.gstime(time/86400000+2440587.5);
  const world=dt=>{
    const p=sat.eciToEcf(stateAt(orbit,time+dt,sat).position,gmst);
    return new THREE.Vector3(p.x,p.z,-p.y).divideScalar(R);
  };
  const center=world(0),radius=center.length();
  cam.position.copy(center).normalize().multiplyScalar(radius+3/R);
  cam.lookAt(0,0,0);cam.updateMatrixWorld();
  const spec=pathSettings({frame:'ECI',units:'minutes',past:.5,future:.5,dash:'custom',dashOffset:2,gradient:true,fade:0});
  const renderer=createPathRenderer(sat),c=phaseRecorder(w,h);
  renderer.prepare(null,null,row,{paths:[spec]});
  const stats=renderer.render(c,{time,cam,budget:1000});
  assert.equal(stats.errors,0);assert.equal(stats.done,stats.total);
  const overhang=Math.max(...c.lines.flatMap(s=>[s.from,s.to].map(p=>Math.max(-p.x,p.x-w,-p.y,p.y-h))));
  let peak=0,samples=0;
  for(let dt=-200;dt<=200;dt+=.25){
    const point=world(dt).project(cam);
    if(Math.max(Math.abs(point.x),Math.abs(point.y))>1)continue;
    const screen={x:w*(point.x+1)/2,y:h*(1-point.y)/2};
    peak=Math.max(peak,Math.min(...c.lines.map(s=>chordDistance(screen,s.from,s.to))));
    samples++;
  }
  t.diagnostic(JSON.stringify({distanceKm:3,chords:c.lines.length,overhang,peak,samples}));
  assert.ok(samples>200&&peak<spec.tolerance&&overhang<6);
  assert.ok(c.lines.some(s=>s.ink.stops));
  renderer.clear();
});

test('Along-track stacks preserve units, constrain event roles and reject unsupported Live inputs',()=>{
  const valid={id:'@altitude',effect:'width',min:8,max:1,unit:'m'};
  assert.equal(pathSettings({effects:[valid]}).effects[0].high,1e6);
  assert.equal(displaySettings({paths:[{effects:[valid]}]},true,'globe').paths[0].effects[0].min,8);
  const sky={id:'@lightTime',effect:'opacity',unit:'s'};
  assert.throws(()=>displaySettings({paths:[{effects:[sky]}]},true,'map'),/sky/);
  assert.equal(displaySettings({paths:[{effects:[sky]}]},true,'sky').paths[0].effects[0].high,.01);
  assert.throws(()=>displaySettings({paths:[{effects:[{id:'delay',effect:'opacity'}]}]},true,'sky'),/Studio/);
  for(const s of [{unit:'s'},{effect:'angle'},{min:0},{effect:'opacity',max:101},{whenMap:{}},{invert:true},{id:'@no'},
    {inputMap:{}},{effect:'visible'},{effect:'color',min:1},{ramp:'steps',bands:1},{id:'delay',inputMap:{'point:a':'sat:200'}}])
    assert.throws(()=>pathSettings({effects:[{...valid,...s}]}));
});
function measuredStroke(width=2048,height=1024){
  const c=phaseRecorder(width,height);
  const draw=c.lineTo.bind(c);
  c.lineTo=(x,y)=>{
    draw(x,y);Object.assign(c.lines.at(-1),{width:c.lineWidth,alpha:c.globalAlpha});
  };
  return c;
}
test('Multiple effects share each scalar read and react to changed values, units and missing inputs',t=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const map={left:0,top:0,w:2048,h:1024,width:2048};
  const path={units:'minutes',past:0,future:1,stepSeconds:5,quantity:'range',memberInput:'sat:1',
    low:0,high:1,unit:'km',pastColor:'#000000',futureColor:'#ffffff',opacity:80,fade:0,dash:'custom'};
  const range={id:'range',unit:'m',low:0,high:1000,inputMap:{'sat:1':'@member'}};
  const effects=[{...range,effect:'width',min:2,max:10},{...range,effect:'opacity',min:100,max:0}];
  const renderer=createPathRenderer(sat);
  const paint=(field,settings=effects)=>{
    renderer.prepare(null,null,row,{paths:[pathSettings({...path,effects:settings})]});
    const c=measuredStroke();
    const stats=renderer.render(c,{time:epoch,map,field,budget:1000});
    assert.equal(stats.errors,0);return c.lines;
  };
  let calls=0;
  const read=(id,key,t,role,member)=>{
    if(key==='unit')return 'km';
    assert.equal(member,'sat:81001');calls++;
    return (t-epoch)/60000;
  };
  const segments=paint(read);
  assert.equal(segments.length,12);
  assert.equal(calls,13);
  for(let i=0;i<segments.length;i++){
    const f=(i+.5)/12;
    assert.ok(Math.abs(segments[i].width-(2+8*f))<1e-8);
    assert.ok(Math.abs(segments[i].alpha-.8*(1-f))<1e-8);
  }
  t.diagnostic(JSON.stringify({segments:segments.length,channels:3,scalarCalls:calls}));
  const result=paint((id,key)=>key==='unit'?'km':.75);
  assert.equal(renderer.status().pagesSampled,0);
  assert.ok(result.every(s=>s.width===8&&Math.abs(s.alpha-.2)<1e-9));
  for(const missing of ['hide','base','muted']){
    const special={...range,id:'other',effect:'width',min:10,max:12,missing};
    const lines=paint((id,key,t)=>key==='unit'?'km':id==='other'&&t===epoch+30000?null:.5,[...effects,special]);
    assert.equal(lines.length,missing==='hide'?10:12);
    assert.equal(lines.filter(s=>s.width===11).length,10);
    assert.equal(lines.filter(s=>s.ink==='#6f7e95').length,missing==='muted'?2:0);
  }
  renderer.clear();
});
test('Short event effects split at solved edges and suppress unknown time in both directions',()=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const renderer=createPathRenderer(sat),orbit=satelliteRecord(row,sat);
  const map={left:0,top:0,w:8192,h:4096,width:8192};
  const screen=t=>{
    const g=sat.eciToGeodetic(stateAt(orbit,t,sat).position,sat.gstime(t/86400000+2440587.5));
    return {x:4096*(1+g.longitude/Math.PI),y:2048-4096*g.latitude/Math.PI};
  };
  const at=(a,b)=>({split:(start,end,mark)=>{mark(epoch+a);mark(epoch+b);},
    includes:t=>t>=epoch+a&&t<epoch+b,outside:t=>t>=epoch&&t<epoch+48000&&(t<epoch+a||t>=epoch+b)});
  const pulse=at(15321,16174),valid=at(30000,48000),accent=at(15500,15700);
  const band=id=>({pulse,valid,accent})[id];
  const color={id:'@latitude',effect:'color',from:'#112233',to:'#112233',when:'pulse'};
  const width={id:'@latitude',effect:'width',min:12,max:12,when:'pulse'};
  const spec={units:'minutes',past:0,future:1,stepSeconds:60,fade:0,highlight:'accent',highlightColor:'#ffff00'};
  const paint=effects=>{
    renderer.prepare(null,null,row,{paths:[pathSettings({...spec,effects})]});
    const c=measuredStroke(map.w,map.h);
    const stats=renderer.render(c,{time:epoch,map,band,budget:1000});assert.equal(stats.errors,0);
    return c.lines;
  };
  const reach=(p,t)=>{const q=screen(epoch+t);assert.ok(Math.hypot(p.x-q.x,p.y-q.y)<1e-6);};
  const inside=paint([width,color,{effect:'visible',id:'pulse'}]);
  reach(inside[0].from,15321);reach(inside.at(-1).to,16174);
  assert.ok(inside.every(s=>s.width===12));assert.deepEqual(inside.map(s=>s.ink),['#112233','#ffff00','#112233']);
  const outside=paint([width,color,{effect:'visible',id:'valid',invert:true}]);
  reach(outside[0].from,0);reach(outside.at(-1).to,30000);
  assert.equal(outside.filter(s=>s.width===12).length,3);
  const both=paint([{effect:'visible',id:'pulse'},{effect:'visible',id:'valid'}]);assert.deepEqual(both,[]);
  renderer.clear();
});

test('Varying solid strokes cap only true endpoints while preserving individual dash ends',()=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const renderer=createPathRenderer(sat),map={left:0,top:0,w:2048,h:1024,width:2048};
  const effects=[{id:'@latitude',effect:'opacity',min:95,max:25}];
  for(const dash of ['solid','dashed']){
    const spec=pathSettings({effects,dash,units:'minutes',past:0,future:1,stepSeconds:5,fade:0});
    renderer.prepare(null,null,row,{paths:[spec]});
    const c=measuredStroke(),caps=[];
    c.arc=(...args)=>caps.push(args);
    renderer.render(c,{time:epoch,map,budget:1000});
    assert.equal(c.lines.length,12);
    assert.ok(c.lines.every(s=>s.cap===(dash==='solid'?'butt':'round')));
    assert.equal(caps.length,dash==='solid'?2:0);
    for(const [i,[x,y,r,a,b]] of caps.entries()){
      assert.deepEqual({x,y},i?c.lines.at(-1).to:c.lines[0].from);
      assert.ok(Math.abs(b-a-Math.PI)<1e-10&&r===spec.width/2);
    }
  }
  renderer.clear();
});

test('Survey paths scale by West light time and recolor at independent East elevation crossings',async t=>{
  const {readFileSync}=await import('node:fs');
  const {importScenario}=await import('../public/scenarios.mjs');
  const {pathEventSession,buildGraph}=await import('../public/lab-engine.mjs');
  const {createEvaluator}=await import('../public/components.mjs');
  const {memberSampler}=await import('../public/studio-spatial.mjs');
  const p=importScenario(readFileSync(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url),'utf8'));
  const g=buildGraph(p),sample=memberSampler(g,createEvaluator({project:p,objects:g.objects,library:sat}));
  const members=p.lab.groups[0].members,view=p.workspace.views[1];
  const inputMap={'sat:3000000403':'@member'},whenMap={...inputMap,'point:west':'point:east'};
  const driver={id:'survey-light-time',inputMap,unit:'ms',low:1,high:6,ramp:'smooth'};
  const spec=pathSettings({target:'survey',units:'minutes',past:0,future:3,stepSeconds:10,dash:'solid',
    futureColor:'#ffffff',opacity:94,fade:0,effects:[
      {...driver,effect:'opacity',min:100,max:35},{...driver,effect:'width',min:12,max:1.5},
      {id:'@latitude',effect:'color',from:'#ff32cc',to:'#ff32cc',when:'high-pass',whenMap}]});
  const solve=pathEventSession(p,sat);
  const solutions=solve({stepSeconds:10,queries:members.map(member=>({id:'high-pass',member,role:whenMap}))});
  const bands=new Map(members.map((member,i)=>{
    const [start,end]=solutions[i].bounds;
    return [member,{spans:[{start,end}],includes:t=>t>=start&&t<end}];
  }));
  const band=(id,role,member)=>{
    assert.equal(id,'high-pass');assert.deepEqual(role,whenMap);
    return bands.get(member);
  };
  const stations=['west','east'].map(id=>{
    const s=p.targets.find(x=>x.id===id);
    return {latitude:s.latitude*Math.PI/180,longitude:s.longitude*Math.PI/180,height:s.heightKm};
  });
  const orbits=new Map(p.records.map(r=>['sat:'+r[0],satelliteRecord(r,sat)]));
  const map={left:0,top:0,w:12288,h:6144,width:12288};
  const vertices=new Map(),key=(x,y)=>x.toFixed(6)+','+y.toFixed(6);
  const field=(id,k,time,role,member)=>{
    if(k==='unit')return g.unit(id);
    const orbit=orbits.get(member),pos=stateAt(orbit,time,sat).position,gmst=sat.gstime(time/864e5+2440587.5);
    const geo=sat.eciToGeodetic(pos,gmst);
    const ms=sat.ecfToLookAngles(stations[0],sat.eciToEcf(pos,gmst)).rangeSat/299.792458;
    vertices.set(key(6144*(1+geo.longitude/Math.PI),3072-6144*geo.latitude/Math.PI),{time,member,ms});
    return sample(id,time,role,member);
  };
  const renderer=createPathRenderer(sat);
  renderer.prepare(p,view,null,{paths:[spec]});
  let count=0,maxWidth=0,maxAlpha=0;
  for(const dt of [0,61250,0]){
    const c=measuredStroke(map.w,map.h);
    const stats=renderer.render(c,{time:p.start+dt,map,field,band,budget:5000});
    assert.equal(stats.errors,0);assert.equal(renderer.status().targets,3);
    const seen=new Set();
    for(const s of c.lines){
      const a=vertices.get(key(s.from.x,s.from.y)),b=vertices.get(key(s.to.x,s.to.y));
      assert.ok(a&&b);assert.equal(a.member,b.member);
      const mid=(a.time+b.time)/2;
      const pos=stateAt(orbits.get(a.member),mid,sat).position;
      const high=sat.ecfToLookAngles(stations[1],sat.eciToEcf(pos,sat.gstime(mid/864e5+2440587.5))).elevation>=Math.PI/4;
      assert.equal(s.ink,high&&mid<p.end?'#ff32cc':'#ffffff',a.member+' at '+(mid-p.start));
      if(b.time>p.end){
        assert.equal(s.width,spec.width);assert.equal(s.alpha,.94);
        continue;
      }
      const f=Math.min(1,Math.max(0,((a.ms+b.ms)/2-1)/5)),u=f*f*(3-2*f);
      maxWidth=Math.max(maxWidth,Math.abs(s.width-(12-10.5*u)));
      maxAlpha=Math.max(maxAlpha,Math.abs(s.alpha-.94*(1-.65*u)));
      seen.add(a.member);count++;
    }
    assert.equal(seen.size,3);
  }
  t.diagnostic(JSON.stringify({count,maxWidth,maxAlpha}));
  assert.ok(count>=140&&maxWidth<1e-5&&maxAlpha<1e-6);
  renderer.clear();
});

test('Map fit uses the visible arc of the selected vehicle, independent of offscreen clipping and other pending vehicles',()=>{
  const row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0],other=['81002','Heron',epoch,14.9,.01,30,120,45,10,0,0,0];
  const orbit=satelliteRecord(row,sat),renderer=createPathRenderer(sat);
  const map={left:-25000,top:-18000,w:800,h:450,width:50000};
  const spec=pathSettings({target:'@selected',units:'minutes',past:0,future:2,stepSeconds:60,width:7,
    effects:[{effect:'visible',id:'pass'}]});
  const pending=pathSettings({target:'sat:81002',highlight:'later'});
  const start=epoch+15231,end=epoch+16333;
  const band=id=>id==='later'?{pending:true}:{spans:[{start,end}],includes:t=>t>=start&&t<end};
  const point=t=>sat.eciToGeodetic(stateAt(orbit,t,sat).position,sat.gstime(t/864e5+2440587.5));
  const a=point(start),b=point(end);
  for(const paths of [[pending,spec],[spec,pending]]){
    renderer.prepare({records:[row,other]},null,row,{paths});
    assert.equal(renderer.mapBounds(row[0]),null);
    renderer.render(measuredStroke(),{time:epoch,band,map,budget:2000});
    assert.equal(renderer.status().partial,true);
    const extent=renderer.mapBounds(row[0]);
    assert.equal(extent.radius,3.5);
    assert.ok(Math.abs(extent.width-Math.abs(b.longitude-a.longitude)/(2*Math.PI))<1e-12);
    assert.ok(Math.abs(extent.height-Math.abs(b.latitude-a.latitude)/Math.PI)<1e-12);
    assert.equal(renderer.mapBounds(other[0]),null);
    renderer.invalidate();
    assert.equal(renderer.mapBounds(row[0]),null);
  }
  renderer.clear();
});

test('Moving dash phase uses the rendered simulation time, including negative rates and fractional seeks',()=>{
  const origin=epoch+456;
  const opts={dash:'custom',dashPattern:'13 8 4 7',dashCap:'butt',dashOffset:7.5,dashRate:8.125,
    dashEpoch:new Date(origin).toISOString()};
  for(const extra of [{dashRate:NaN},{dashRate:Infinity},{dashEpoch:'2024-02-30T14:00Z'},{dashEpoch:'2026-11-05T04:02'}])
    assert.throws(()=>pathSettings({...opts,...extra}));
  const modulo=(n,m)=>(n%m+m)%m;
  for(const sign of [1,-1])for(const scale of [1,1.5,2]){
    const spec=pathSettings({...opts,dashRate:sign*opts.dashRate});
    for(const dt of [0,125,2047,-9219,86400001,-86400001,0]){
      const brush=pathStroke(spec,scale,origin+dt);
      const expected=scale*(7.5-sign*8.125*dt/1000);
      assert.ok(Math.abs(modulo(brush.offset-expected+brush.cycle/2,brush.cycle)-brush.cycle/2)<1e-8);
    }
  }
  const renderer=createPathRenderer(sat),row=['81001','Pelican',epoch,14.7,.001,67,40,0,20,0,0,0];
  const path=pathSettings({...opts,past:0,future:1,units:'minutes',stepSeconds:5,fade:0});
  renderer.prepare(null,null,row,{paths:[path]});
  for(const dt of [0,250,900,250,0]){
    const c=phaseRecorder(2048,1024);
    renderer.render(c,{time:origin+dt,map:{left:0,top:0,w:2048,h:1024,width:2048},budget:5000});
    assert.ok(c.lines.length>=12);
    assert.ok(Math.abs(c.lines[0].offset-(7.5-8.125*dt/1000))<1e-10);
    if(dt)assert.equal(renderer.status().pagesSampled,0);
  }
  renderer.clear();
});

import {sunVector,sunlightFraction} from '../public/forces.mjs';

test('lighting-aware paths resolve both solar limbs across a day of Orekit events and in reverse page order',t=>{
  const read=file=>readFileSync(new URL('../validation/'+file+'.json',import.meta.url),'utf8');
  const ref=JSON.parse(read('orekit-reference')),run=ref.blue;
  const orbit=satelliteRecord(importScenario(read('inputs/Blue-Ridge')).records[0],sat);
  const from=run.pv[0][0],to=run.pv.at(-1)[0];
  const expected=[...run.lighting.sunlit.flatMap(([a,b])=>[[a,'Shadow out'],[b,'Shadow in']]),
    ...run.lighting.eclipse.flatMap(([a,b])=>[[a,'Umbra in'],[b,'Umbra out']])]
    .filter(([ms])=>from<ms&&ms<to).sort((a,b)=>a[0]-b[0]);
  assert.equal(expected.length,60);
  const spec=pathSettings({umbra:true,penumbra:true,stepSeconds:300,quantity:'@sunlight',unit:'%',high:100});
  let worst=0,worstFraction=0,partial=0;
  for(const frame of ['eci','map']){
    const times=[];
    for(let ms=from;ms<to;ms+=1800000)times.push(ms);
    if(frame==='map')times.reverse();
    const contacts=[];
    for(const ms of times){
      const page=samplePathPage(orbit,sat,ms,ms+1800000,300000,frame,2,spec);
      contacts.push(...page.events);
      for(const p of page.points){
        if(!p||p.solar?.sunlight===0||p.solar?.sunlight===100)continue;
        const {x,y,z}=stateAt(orbit,p.t,sat).position,s=sunVector(p.t);
        const pct=100*sunlightFraction(x,y,z,s.x-x,s.y-y,s.z-z);
        worstFraction=Math.max(worstFraction,Math.abs(pct-p.solar.sunlight));partial++;
      }
    }
    assert.equal(contacts.length,expected.length);
    contacts.sort((a,b)=>a.point.t-b.point.t);
    for(const [i,{point,text}] of contacts.entries()){
      assert.equal(text,expected[i][1]);
      worst=Math.max(worst,Math.abs(point.t-expected[i][0]));
    }
  }
  t.diagnostic(JSON.stringify({orekit:ref.metadata.orekit,transitions:expected.length,worstContactMs:worst,partial,worstPercentPoints:worstFraction}));
  assert.ok(worst<10);
  assert.ok(partial>100&&worstFraction<.001);
  const plain=samplePathPage(orbit,sat,from,from+1800000,90000,'eci',1,pathSettings({}));
  assert.equal(plain.points.some(p=>p?.solar),false);
  assert.equal(plain.events.length,0);
  assert.throws(()=>pathSettings({lightFilter:'darkness'}),/lighting/);
  assert.throws(()=>pathSettings({quantity:'@sunlight',unit:'km'}));
  assert.equal(pathSettings({quantity:'@sunlight'}).high,100);
  assert.equal(pathSettings({quantity:'@sunlight',unit:'fraction'}).high,1);
  assert.equal(pathSettings({quantity:'@solarClearance',low:-45}).low,-45);
  assert.equal(pathSettings({quantity:'@solarClearance',unit:'rad'}).unit,'rad');
});

test('solar grazing pass resolves a short penumbra inside a single coarse step with sunlit ends and midpoint',t=>{
  // Find the transverse track offset that just clears the solar limb, then
  // lower it by 100 m. The closest approach is a quarter-step after start.
  const mid=epoch+30000,s=sunVector(mid),sun=new THREE.Vector3(s.x,s.y,s.z).normalize();
  const across=new THREE.Vector3(0,0,1).cross(sun).normalize();
  const axis=sun.clone().cross(across);
  const position=(km,sec)=>sun.clone().multiplyScalar(-3000).addScaledVector(across,km).addScaledVector(axis,sec*7);
  const exposed=(km,sec)=>{
    const p=position(km,sec),s=sunVector(mid+sec*1000);
    return sunlightFraction(p.x,p.y,p.z,s.x-p.x,s.y-p.y,s.z-p.z);
  };
  let lo=6360,hi=6430;
  for(let n=0;n<32;n++){
    const km=(lo+hi)/2;
    if(exposed(km,0)<.999999999)lo=km;else hi=km;
  }
  const km=lo-.1;
  for(const sec of [-30,30,90])assert.equal(exposed(km,sec),1);
  assert.ok(exposed(km,0)<1&&exposed(km,0)>0);
  const samples=[-30,90].map(sec=>[mid+sec*1000,...position(km,sec).toArray(),...axis.clone().multiplyScalar(7).toArray()]);
  const row=createVehicle({id:'3000000023',kind:'ephemeris',name:'Limb graze',source:JSON.stringify(samples)},sat);
  const track=satelliteRecord(row,sat);
  const page=samplePathPage(track,sat,epoch,epoch+120000,120000,'eci',1,pathSettings({penumbra:true,umbra:true}));
  assert.deepEqual(page.events.map(e=>e.text),['Shadow in','Shadow out']);
  const [a,b]=page.events.map(e=>e.point.t);
  assert.ok(a<mid&&mid<b&&b-a<15000);
  const full=sec=>exposed(km,sec)===1;
  for(const ms of [a,b]){
    const sec=(ms-mid)/1000;
    assert.notEqual(full(sec-.01),full(sec+.01));
  }
  const effects=pathSettings({effects:[{id:'@sunlight',effect:'width',min:.5,max:5,unit:'fraction',low:0,high:1}]});
  const curve=samplePathPage(track,sat,epoch,epoch+120000,120000,'eci',1,effects);
  assert.equal(curve.events.length,0);
  assert.ok(curve.points.some(p=>p.solar.sunlight<100));
  t.diagnostic(JSON.stringify({penumbraMs:b-a,coarseStepMs:120000,vertices:curve.points.length}));
});

test('Ground range arcs follow a geodetic center from LEO to GEO, including the poles and signed sweeps',()=>{
  const axes=[[1,0,0],[0,1,0],[0,0,1]];
  let origin,worst=0,n=0;
  const e={at:()=>origin,axes:()=>axes};
  for(const [lat,lon,height,km,startDeg,sweepDeg] of [
    [44.5,179.2,35786,1500,315,90],[-82,-160,540,2400,20,-200],
    [90,0,0,200,-80,360],[0,120,500,19600,-180,-360],[32,55,1,.002,13,.5]
  ]){
    const spec=geometrySettings({kind:'range',origin:'sat:1',km,range:{startDeg,sweepDeg,levels:[25,75],unit:'nmi',digits:3},caption:'Outer'});
    const d=Math.PI/180;
    const normal=[Math.cos(lon*d)*Math.cos(lat*d),Math.sin(lon*d)*Math.cos(lat*d),Math.sin(lat*d)];
    origin=surfaceVertex(lat,lon).map((v,i)=>v+height*normal[i]);
    const lines=graphicGeometry(spec,e,0);
    assert.equal(lines.length,Math.abs(sweepDeg)===360?3:5);
    for(const [i,p] of lines.slice(0,3).entries()){
      assert.ok(Math.abs(p.center[0]-lat)<1e-10&&Math.abs(p.center[1]-lon)<1e-10);
      const r=km*[.25,.75,1][i];
      assert.equal(p.text,(i===2?'Outer · ':'')+(r/1.852).toFixed(3)+' nmi');
      for(const [bearing,xyz] of [[startDeg,p.points[0]],[startDeg+sweepDeg,p.points.at(-1)]]){
        const independent=integrateLeg([lat,lon],bearing,r);
        worst=Math.max(worst,Math.hypot(...xyz.map((x,j)=>x-independent[j]))*1e6);
        n++;
      }
      for(const pt of p.points){
        const inv=measureSurface({vertices:[surfaceVertex(lat,lon),pt]}).lengthKm;
        assert.ok(Math.abs(inv-r)<1e-7);
      }
    }
    assert.equal(graphicGeometry({...spec,color:'#aabbcc'},e,100)[0].points,lines[0].points);
    spec.range.levels[0]=20;
    assert.notEqual(graphicGeometry(spec,e,100)[0].points,lines[0].points);
  }
  console.log('Independent RK4 ring checks',n,'worst mm',worst);
  assert.ok(worst<.1);
});
test('A ground range tangent to a pole restarts the stroke. Arcs crossing the date line never span the whole map',()=>{
  const e={at:()=>surfaceVertex(72,179),axes:()=>[[1,0,0],[0,1,0],[0,0,1]]};
  const polar=measureSurface({vertices:[e.at(),surfaceVertex(90,179)]}).lengthKm;
  for(const km of [polar,polar-.001,polar+.001,600]){
    const spec=geometrySettings({kind:'range',origin:'point:site',km,range:{startDeg:-70},label:false});
    const [arc]=graphicGeometry(spec,e,0);
    assert.equal(arc.breaks.size,km===polar?1:0);
    const w=1200,h=700,steps=[],noop=()=>{};let x;
    const c={canvas:{width:w,height:h},save:noop,restore:noop,beginPath:noop,stroke:noop,
      moveTo:a=>x=a,lineTo:a=>steps.push(Math.abs(a-x))};
    paintGeometry(c,[arc],{w,h,width:w,top:50,left:0},null,1,0,sat,[]);
    assert.ok(steps.length>=180);
    assert.ok(Math.max(...steps)<3.34,'Unexpected map seam '+Math.max(...steps));
  }
});

test('Date-line label collision uses another visible arc sample instead of dropping the caption or drawing through the center',async t=>{
  const {registerHooks}=await import('node:module');
  if(!registerHooks)return t.skip('Node 22.15+ required for browser module resolution');
  const hooks=registerHooks({resolve(id,ctx,next){
    return next(({'/assets/satellite.mjs':'satellite.js','/assets/astronomy.mjs':'astronomy-engine'})[id]??id,ctx);
  }});
  t.after(()=>hooks.deregister());
  const {paintCaptions}=await import('../public/workspace-markers.mjs');
  const e={at:()=>surfaceVertex(60,178),axes:()=>[[1,0,0],[0,1,0],[0,0,1]]};
  const ring=geometrySettings({kind:'range',origin:'point:site',km:1900,range:{startDeg:50,sweepDeg:260,edges:false}});
  const w=1000,h=500,labels=[],noop=()=>{},drawn=[];
  const c={canvas:{width:w,height:h},save:noop,restore:noop,beginPath:noop,stroke:noop,moveTo:noop,lineTo:noop,
    rect:noop,clip:noop,measureText:()=>({width:50}),strokeText:noop,fillText:(...args)=>drawn.push(args)};
  const map={w,h,width:w,top:0,left:0};
  paintGeometry(c,graphicGeometry(ring,e,0),map,null,1,0,sat,labels);
  assert.equal(labels.length,1);
  assert.ok(labels[0].x>800);
  const layout={place:(x,y)=>x>800?null:{left:x,top:y}};
  paintCaptions(c,labels,layout,1,map);
  assert.equal(drawn.length,1);
  assert.equal(drawn[0][0],'1900.0 km');assert.ok(drawn[0][1]<200);
});
test('Moving and cached WGS84 range generation cost',()=>{
  let angle=60;
  const e={at:()=>surfaceVertex(angle,178),axes:()=>[[1,0,0],[0,1,0],[0,0,1]]};
  const spec=geometrySettings({kind:'range',origin:'point:site',km:1900,range:{levels:[25,50,75],startDeg:50,sweepDeg:260}});
  const moved=[],cached=[];
  for(let i=0;i<40;i++){
    angle+=.01;
    const t=performance.now(),lines=graphicGeometry(spec,e,0),mid=performance.now(),again=graphicGeometry(spec,e,0),end=performance.now();
    assert.equal(lines[0].points,again[0].points);
    if(i>=10){moved.push(mid-t);cached.push(end-mid);}
  }
  const percentiles=a=>{a.sort((x,y)=>x-y);return [a[14],a[28]].map(n=>n.toFixed(4));};
  console.log('4 ground arcs and 2 sides, 30 samples p50/p95 ms',process.version,'moving',percentiles(moved),'cached',percentiles(cached));
});
