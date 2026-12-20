import test from 'node:test';
import assert from 'node:assert/strict';
import {jointKinematics,jointAxes,gimbalPath,gimbalOptions,rayMargin,obstructions} from '../public/gimbal.mjs';
import {angle,norm,cross,scale,add,sub,RAD,rotate,compose} from '../public/component-math.mjs';
const near=(x,y,e=1e-7)=>assert.ok(Math.abs(x-y)<e,x+' vs '+y);
const settings={mountModel:'joints',stepSeconds:.2,rateDegS:18,acceleration:9,jerk:12,azRate:13,tiltAccel:3,rollJerk:5};
test('kinematic derivatives agree with an independent rotating-triad finite difference',()=>{
  const q=[30,40,-80],v=[37,-11,22],a=[2,4,-3],j=[-4,3,6];
  const xyz=[[1,0,0],[0,1,0],[0,0,1]];
  const triad=t=>{
    const [az,b,c]=q.map((x,i)=>x+v[i]*t+a[i]*t*t/2+j[i]*t**3/6);
    return xyz.map(e=>rotate(rotate(rotate(e,xyz[2],c),xyz[1],b),xyz[2],az));
  };
  const h=.0005,frame=t=>triad(t),w=t=>{
    const prev=frame(t-h),next=frame(t+h);
    return scale(frame(t).map((x,i)=>cross(x,sub(next[i],prev[i]))).reduce(add),1/(4*h*RAD));
  };
  const s=jointKinematics(q,v,a,j);
  near(s.rate,norm(w(0)),3e-6);
  near(s.acceleration,norm(sub(w(h),w(-h)))/(2*h),5e-6);
  near(s.jerk,norm(add(sub(w(h),scale(w(0),2)),w(-h)))/(h*h),.0002);
});
test('branch and cable wrap selection, clipped travel, polar roll and physical obstruction',()=>{
  const path=gimbalPath(0,4000,{...settings,azMinDeg:-20,azMaxDeg:210,tiltMaxDeg:65},
    t=>jointAxes(t<500?[170,45,0]:t<2000?[-170,45,0]:[-170,82,0]));
  near(path.at(900).target[0],190);
  assert.equal(path.at(3000).unreachable,true);near(path.at(3000).stopError,17);
  const polar=gimbalPath(0,1000,{...settings,rollMaxDeg:0,rollMinDeg:0},()=>jointAxes([110,0,0]));
  near(polar.at(0).error,0);
  const neg=gimbalPath(0,1000,{...settings,azMinDeg:-10,azMaxDeg:10,tiltMinDeg:-80},()=>jointAxes([180,45,0]));
  near(neg.at(0).error,0);near(neg.at(0).joints.q[1],-45);
  const b=obstructions('1,0,0,.5; 0,0,-5,1');
  near(rayMargin(b,[1,0,0]),-30);near(rayMargin(b,[0,1,0]),60);
  assert.throws(()=>gimbalOptions({...settings,obstructions:'0,0,0,1'}),/Obstruction/);
  assert.throws(()=>gimbalOptions({...settings,rollMinDeg:45,rollMaxDeg:20}),/minimum/);
});
test('braking on a rapid reversal respects all joint and total limits at 10 ms, then locks and replays',t=>{
  const targets=[[0,20,0],[50,55,-20],[-12,15,60],[80,40,-32],[-10,5,10]];
  const command=t=>jointAxes(targets[t<1000?0:t<4300?1:t<7300?2:t<8500?3:4]);
  const path=gimbalPath(0,600000,{...settings,azMinDeg:-12,azMaxDeg:80,tiltMinDeg:5,tiltMaxDeg:55},command);
  let v=0,a=0,j=0,last;
  for(let i=0;i<=40000;i+=10){
    const x=path.at(i),s=x.joints;
    v=Math.max(v,x.rate);a=Math.max(a,x.acceleration);j=Math.max(j,x.jerk);
    assert.ok(Math.abs(s.v[0])<=13.000001&&Math.abs(s.a[1])<=3.000001&&Math.abs(s.j[2])<=5.000001);
    assert.ok(s.q[0]>=-12.000001&&s.q[0]<=80.000001&&s.q[1]>=4.999999&&s.q[1]<=55.000001);
    if(last){
      assert.ok(norm(sub(last.omega,x.omega))<=.090001);
      assert.ok(norm(sub(last.angularAcceleration,x.angularAcceleration))<=.120001);
    }
    last=x;
  }
  t.diagnostic(JSON.stringify({v,a,j,error:last.error}));
  assert.ok(v>1&&v<=18&&a<=9&&j<=12);near(last.error,0);
  const mid=path.at(5234);
  near(path.at(590000).error,0);
  assert.deepEqual(path.at(5234),mid);
});
test('slow linear tracking converges and the servo never sees a future command',t=>{
  const command=t=>jointAxes([t<1000?0:(t-1000)/1000,35,-22]);
  const path=gimbalPath(0,90000,settings,command);
  near(path.at(999).error,0);
  const at=path.at(40000);
  t.diagnostic(JSON.stringify({error:at.error,rate:at.rate}));
  assert.ok(at.error<.03);near(at.rate,1,.025);
});

test('two hours of continuous three-axis motion respect reaches, gimbal speed and recovery',t=>{
  const desired=t=>jointAxes([60*Math.sin(.000003*t),40+30*Math.sin(.000007*t),30*Math.cos(.000004*t)]);
  const p=gimbalPath(0,7200000,{mountModel:'joints',stepSeconds:1,rateDegS:5,acceleration:2,jerk:1},desired);
  const start=performance.now();
  let worst=0;
  const saved=[];
  for(let i=0;i<=7200;i++){
    const s=p.at(i*1000);
    if(i>10)worst=Math.max(worst,s.error);
    if(i%131===0)saved.push([i*1000,s]);
    assert.ok(s.rate<5.000001&&s.acceleration<2.000001&&s.jerk<1.000001);
  }
  const compute=performance.now()-start,from=performance.now();
  for(const [time,pose] of saved.reverse())assert.deepEqual(p.at(time),pose);
  t.diagnostic(JSON.stringify({samples:7201,computeMs:compute,replayMs:performance.now()-from,worst}));
  assert.ok(worst<.01);
});
test('no discontinuity when tracking changes rapidly, crosses a cable wrap or moves outside travel',()=>{
  const desired=t=>jointAxes([195*Math.sin(t*.00041),40+38*Math.cos(.00037*t),80*Math.cos(.00062*t)]);
  const p=gimbalPath(0,70000,{...settings,azMinDeg:-150,azMaxDeg:160,rollMaxDeg:50,tiltMaxDeg:45},desired);
  let stopped=0;
  for(let t=200;t<=70000;t+=200){
    const prev=p.at(t-.001),s=p.at(t);
    if(s.unreachable)stopped++;
    assert.ok(norm(sub(prev.joints.v,s.joints.v))<.00001);
    assert.ok(norm(sub(prev.joints.a,s.joints.a))<.000013);
    assert.ok(s.rate<=18.000001&&s.acceleration<=9.000001&&s.jerk<=12.000001);
  }
  assert.ok(stopped>10);
});

import {driveRequests,driveQueue} from '../public/gimbal.mjs';
test('task arbitration with UTC, relative requests, ties and reacquisition',()=>{
  const epoch=Date.UTC(2026,2,20);
  const tasks=driveRequests('start,end,priority,command\n0,100,0,track\n10,30,1,fixed,0,30,0,Science\n20,50,1,track\n2026-03-20T00:00:25Z,2026-03-20T00:00:25.125Z,2,park',epoch);
  const actual=driveQueue(tasks,epoch+5,epoch+70000);
  assert.deepEqual(actual.map(w=>[w.start-epoch,w.end-epoch,w.id]),
    [[5,10000,1],[10000,25000,2],[25000,25125,4],[25125,30000,2],[30000,50000,3],[50000,70000,1]]);
  for(const bad of ['4,3,0,park','1,2,,fixed,2,3','0,4,1,sideways','0,3,1,track,0','000,2026-03-20T00:00:00Z,3,park'])
    assert.throws(()=>driveRequests(bad),/row/);
  for(const bad of [{driveSettle:-1},{driveTolerance:181},{driveLead:-.5}])
    assert.throws(()=>gimbalOptions({...settings,...bad}));
});
test('preparation uses legal motion before entry, then grants only settled service and honors sub-step reservations',()=>{
  const p={mountModel:'joints',tiltRate:15,driveSettle:1.213,stepSeconds:.5,driveTolerance:.01,
    driveWindows:'20,50,1,track\n25,25.125,3,park'};
  const track=()=>jointAxes([0,60,0]);
  const path=gimbalPath(0,55000,p,track),late=gimbalPath(0,55000,{...p,driveLead:0},track);
  const prep=path.windows[0].prepare;
  assert.ok(prep>11000&&prep<11500);
  near(path.at(prep).joints.q[1],0);
  near(path.at(18787).joints.q[1],60);
  assert.equal(path.at(19000).phase,1);
  assert.equal(path.at(20000).phase,3);
  assert.equal(path.at(25000).phase,5);
  assert.equal(path.at(25125).ready,false);
  assert.equal(late.at(20000).ready,false);
  assert.ok(late.windows[0].shortfall>8500);
  const spans=path.service();
  assert.deepEqual(spans[0],{start:20000,end:25000});
  assert.ok(spans[1].start>=26338&&spans[1].end===50000);
  for(const w of spans){
    for(const t of [w.start-1,w.start,w.end-1,w.end])assert.equal(path.at(t).ready,t>=w.start&&t<w.end);
  }
  for(let i=0;i<55000;i+=13)assert.ok(path.at(i).rate<=15.0000001);
});
test('fixed joint commands respect wraps, stops and absent references. Long idle gaps avoid history growth',()=>{
  const shift=86400000*30,when=shift/1000;
  let calls=0;
  const path=gimbalPath(0,Infinity,{...settings,azMaxDeg:400,driveWindows:
    (when+120)+','+(when+130)+',1,fixed,370,30,10\n'+(when+135)+','+(when+145)+',1,fixed,420,10,0\n'+(when+155)+','+(when+165)+',1,track'},()=>{calls++;return null;});
  assert.equal(path.at(shift+120000).ready,true);
  near(path.at(shift+120000).joints.q[0],370);
  assert.equal(path.at(shift+141000).phase,7);
  assert.equal(path.at(shift+156000).phase,6);
  assert.deepEqual(path.service(),[{start:shift+120000,end:shift+130000}]);
  assert.ok(calls<100);
});

test('a fixed command on a different wrap must actually traverse the requested cable branch',()=>{
  const path=gimbalPath(0,60000,{mountModel:'joints',driveWindows:'0,55,1,fixed,360,0,0',azMaxDeg:380,
    rateDegS:20,stepSeconds:.25},()=>null);
  assert.ok(path.at(0).error<1e-8);
  assert.equal(path.at(0).ready,false);
  assert.equal(path.at(42000).ready,true);
  near(path.at(42000).joints.q[0],360);
});

test('cached time spans and instantaneous state agree at every edge after intermittent seeks',()=>{
  const p={...settings,driveWindows:'0,25,1,track\n10,12.125,2,park\n28,31,2,fixed,0,55,0',driveTolerance:.01,driveSettle:.347};
  const path=gimbalPath(0,33000,p,()=>jointAxes([0,0,0]));
  const prefix=path.service(5643);
  assert.deepEqual(prefix,[{start:347,end:5643}]);
  const all=path.service();
  assert.deepEqual(path.service(5643),prefix);
  assert.deepEqual(path.service(33000,'ready',1),all);
  assert.deepEqual(path.service(33000,'park',2),[{start:10000,end:12125}]);
  for(const r of all)for(const t of [r.start-1,r.start,r.end-1,r.end])
    assert.equal(path.at(t).ready,t>=r.start&&t<r.end);
});

test('sparse month with 720 acquisitions skips idle time and supports deterministic reverse seeks',t=>{
  const requests=Array.from({length:720},(_,i)=>(i*3600+60)+','+(i*3600+90)+',1,track');
  const base=Date.UTC(2026,0,1),stop=base+30*86400000;
  const settings={mountModel:'joints',rateDegS:6,stepSeconds:.5,driveSettle:2,driveWindows:requests.join('\n')};
  let calls=0;
  const start=performance.now();
  const path=gimbalPath(base,stop,settings,time=>{
    calls++;return jointAxes([0,10+5*(Math.floor((time-base)/3600000)%2),0]);
  });
  const active=path.service(),before=calls,elapsed=performance.now()-start;
  assert.equal(active.length,720);
  for(const [i,w] of active.entries()){
    const expected=base+(i*3600+60)*1000;
    assert.deepEqual(w,{start:expected,end:expected+30000});
  }
  assert.ok(calls<100000,'Too many reference evaluations in idle time');
  const then=performance.now();
  for(let i=719;i>=0;i-=13){
    const sample=path.at(active[i].start+1134);
    assert.equal(sample.ready,true);
    near(sample.joints.q[1],10+5*(i%2));
  }
  assert.deepEqual(path.service(),active);
  t.diagnostic(JSON.stringify({active:active.length,elapsed,calls:before,reverseMs:performance.now()-then}));
});
