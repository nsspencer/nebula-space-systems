import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import {createScenario} from '../public/scenarios.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {clockLibrary,newStudy} from '../public/pnt-settings.mjs';
import {guidance,runPnt} from '../public/pnt-model.mjs';

const start=Date.UTC(2026,11,15),A=6378137;
const near=(x,y,tol=1e-8)=>assert.ok(Math.abs(x-y)<=tol,x+' vs '+y+' ± '+tol);
const vector=(a,b,tolerance)=>b.forEach((x,i)=>near(a[i],x,tolerance));
const station={id:'site',label:'Equator',longitude:-6,latitude:0,heightKm:0};

function studyFor(p,receiver,settings) {
  const study={...newStudy(p,receiver),local:'ideal',...settings};
  study.gnss.noise=false;
  return runPnt(p,{version:1,clocks:clockLibrary(),studies:[study],active:study.id},lib);
}

function fleet(catalog) {
  return Array.from({length:24},(_,i)=>{
    const plane=Math.floor(i/4),raan=plane*60,anomaly=90*(i%4)+15*plane;
    const name='Navigation '+(i+1);
    if(catalog)return [String(10000+i),name,start,2.0056,.0001,55,raan,0,anomaly,0,0,0];
    return createVehicle({id:String(3000000100+i),name,kind:'ideal',epoch:start,
      perigeeKm:20182,inclination:55,raan,anomaly},lib);
  });
}

test('newly inserted scenario transmitters need a full flight time before the first code fix',()=>{
  const records=fleet(false),p=createScenario({start,records,targets:[station]});
  const transmitters=records.map(r=>'sat:'+r[0]);
  const {result,inspect}=studyFor(p,'point:site',{source:'scenario',transmitters,durationS:.2,stepS:.05});
  // Even a zenith path is longer than 20,000 km and every visible path
  // is shorter than 30,000 km. All transmissions begin at insertion.
  assert.deepEqual(result.rows.map(r=>r.fix),[false,false,true,true,true]);
  for(const row of result.rows.slice(0,2)) {
    assert.equal(row.visible,0);
    assert.equal(row.gnssAgeS,null);
    assert.equal(row.timingNs,null);
  }
  assert.equal(result.summary.fixes,3);
  const rx=inspect(2),longitude=-6*Math.PI/180;
  vector(rx.nav.position,[A*Math.cos(longitude),A*Math.sin(longitude),0],1e-5);
  vector(rx.nav.velocity,[0,0,0],1e-8);
  assert.equal(rx.nav.total,24);
  for(const o of rx.nav.observations) {
    assert.ok(transmitters.includes(o.id));
    assert.ok(o.lightTimeS>.05&&o.lightTimeS<.1);
    near(Math.hypot(...o.position),A+20182000,.01);
  }
  assert.equal(inspect(0).nav.observations.length,0);
  const tooFew=studyFor(p,'point:site',{source:'scenario',transmitters:transmitters.slice(0,3),
    offsetS:30,durationS:30,stepS:10});
  assert.ok(tooFew.result.rows.every(r=>!r.fix&&r.visible<=3));
});

test('a catalog constellation serves an equatorial route with known eastward velocity and climb',()=>{
  const records=fleet(true);
  const route={...station,longitude:-.5,heightKm:.01,geometry:{kind:'route',
    vertices:[[-.5,0,.01,start],[.5,0,.11,start+1000000]]}};
  const p=createScenario({start,records,targets:[route]});
  const config={source:'scenario',transmitters:records.map(r=>'sat:'+r[0]),offsetS:250,durationS:500,stepS:125};
  const {result,inspect}=studyFor(p,'point:site',config);
  assert.equal(result.summary.availability,100);
  const omega=Math.PI/180/1000;
  for(const row of result.rows) {
    const t=250+row.t,r=A+10+.1*t,a=(t-500)*omega,c=Math.cos(a),s=Math.sin(a);
    vector([row.x,row.y,row.z],[r*c,r*s,0],1e-5);
    vector([row.vx,row.vy,row.vz],[.1*c-omega*r*s,.1*s+omega*r*c,0],1e-6);
    near(row.trackArcsec,0,1e-6);
  }
  const mid=inspect(2);
  assert.ok(mid.nav.observations.length>=4);
  assert.ok(mid.nav.observations.every(o=>config.transmitters.includes(o.id)));
  assert.deepEqual(inspect(2),mid);
  assert.throws(()=>studyFor(p,'point:site',{...config,durationS:751}),/state|interval|route/i);
});

test('imported TEME ephemeris preserves Hermite interpolation and Earth-fixed velocity in a fix',()=>{
  // Exact two-endpoint polynomial. Earth spin affects horizontal velocity
  // while the z components and cylindrical radius stay frame invariant.
  const source=JSON.stringify({frame:'TEME',timeScale:'UTC',samples:[
    [start,7000,0,0,0,6,1],[start+10000,6999,70,10,-.2,8,1]
  ]});
  const sat=createVehicle({kind:'ephemeris',name:'Sampled arc',id:'3000000201',source},lib);
  const p=createScenario({start,records:[sat]});
  const {result}=studyFor(p,'sat:'+sat[0],{durationS:10,stepS:2.5});
  const spin=7.2921158553e-5;
  for(const row of result.rows) {
    assert.ok(row.fix);
    const t=row.t,x=7000000-10*t*t,y=6000*t+100*t*t;
    const angle=lib.gstime(row.time/86400000+2440587.5);
    const c=Math.cos(angle),s=Math.sin(angle),vx=-20*t+spin*y,vy=6000+200*t-spin*x;
    vector([row.x,row.y,row.z],[c*x+s*y,c*y-s*x,1000*t],.02);
    vector([row.vx,row.vy,row.vz],[c*vx+s*vy,c*vy-s*vx,1000],.0001);
    near(Math.hypot(row.x,row.y),Math.hypot(x,y),1e-5);
  }
  assert.throws(()=>studyFor(p,'sat:'+sat[0],{durationS:11,stepS:1}),/state|interval|trajectory/i);
});

test('pointing, slew, closing speed and track angles match a 3–4–5 triangle in ECEF',()=>{
  const truth={position:[A,0,0],velocity:[0,300,0]};
  const fix={available:true,position:[A,300,0],velocity:[-400,300,0]};
  const peer={position:[A+400,0,0],velocity:[0,300,0]};
  const g=guidance(truth,fix,peer),arcsec=180*3600/Math.PI;
  assert.equal(g.inView,true);
  near(g.eastM,300);
  near(g.northM,0);
  near(g.upM,0);
  near(g.alongM,300);
  near(g.crossM,0);
  near(g.trackArcsec,Math.atan2(4,3)*arcsec);
  near(g.distanceM,400);
  near(g.rangeErrorM,100);
  near(g.closingMps,-320);
  near(g.pointingArcsec,Math.atan2(3,4)*arcsec);
  near(g.slewErrorArcsecS,.48*arcsec);
  near(g.azDeg,270);
  near(g.elDeg,(Math.atan2(4,3)-Math.atan2(300,A))*180/Math.PI);
  vector(g.command,[.8,-.6,0]);
  vector(g.commandRate,[.288,.384,0]);
  const blocked=guidance(truth,fix,{...peer,position:[-A,0,0]});
  assert.equal(blocked.inView,false);
  assert.equal(blocked.command,undefined);
  assert.equal(blocked.trackArcsec,g.trackArcsec);
  const noFix=guidance(truth,{available:false},peer);
  assert.equal(noFix.inView,true);
  assert.equal(noFix.command,undefined);
  assert.equal(noFix.trackArcsec,undefined);
});
