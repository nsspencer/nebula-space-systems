import assert from 'node:assert/strict';
import test from 'node:test';
import {antennaPlacement,makeHardware,normalizeHardware} from '../public/pnt-hardware.mjs';
import {solveGnssEpoch} from '../public/pnt-gnss.mjs';
import {presetLayout} from '../public/pnt-mount-ui.mjs';

const rad=Math.PI/180,C=299792458,MHz=1575.42,zero=[0,0,0];
const pose={axes:[[1,0,0],[0,1,0],[0,0,1]],rates:[zero,zero,zero]};
const iso={model:'isotropic'},flat={txPattern:[[0,0],[180,0]],txLimitDeg:180,antennas:[{pattern:iso}]};
const close=(actual,expected,tol=1e-10)=>assert.ok(Math.abs(actual-expected)<=tol,actual+' vs '+expected+' ± '+tol);
const vectorClose=(a,b,tol)=>a.forEach((x,i)=>close(x,b[i],tol));
function link(t=0,off=0,az=0,rangeM=2e7,id='A'){
  const los=[Math.sin(off*rad)*Math.cos(az*rad),Math.sin(off*rad)*Math.sin(az*rad),Math.cos(off*rad)];
  const position=[0,0,26559800];
  return {t,id,pose,los,rangeM,rangeRateMps:0,carrierMHz:MHz,signal:{position,velocity:zero},
    receiver:{position:position.map((x,i)=>x-rangeM*los[i]),velocity:zero}};
}
function step(hw,input){
  const out=hw.evaluate(input);hw.finish(input.t);return out;
}

test('more than sixteen fixed antenna installations retain unique labels and offsets',()=>{
  const antennas=Array.from({length:25},(_,i)=>({name:'Port '+i,mountM:[0,i/10,0]}));
  const h=normalizeHardware({antennas});
  assert.deepEqual(h.antennas.map(a=>a.mountM),antennas.map(a=>a.mountM));
  assert.throws(()=>normalizeHardware({antennas:[...antennas,...antennas]}),/unique/);
});
test('the budget agrees with a linear power calculation and scales both noise and reference',()=>{
  const h=makeHardware({...flat,antennas:[{pattern:iso,lossDb:1.5}]});
  const x=step(h,link());
  const lambda=C/(MHz*1e6),watts=10**(27/10)*(lambda/(4*Math.PI*2e7))**2*10**(-3.5/10);
  const ratio=watts/(1.380649e-23*290);
  assert.equal(x.status,'acquired');
  close(x.freeSpaceDb,182.4163102261,1e-9);
  close(x.receivedDbw,10*Math.log10(watts));
  close(x.cn0DbHz,10*Math.log10(ratio));
  close(x.noiseScale,Math.sqrt(10**4.5/ratio));
  close(x.marginDb,x.cn0DbHz-32);
  const y=step(h,link(1,0,0,4e7));
  close(y.cn0DbHz,x.cn0DbHz-20*Math.log10(2));
  close(y.noiseScale,2*x.noiseScale);
  const warm=step(makeHardware({...h.config,noiseTempK:580,referenceDbHz:48}),link());
  close(warm.noiseScale,x.noiseScale*Math.sqrt(2)*10**.15);
});

test('a high-orbit ray sees the transmitter off-nadir pattern and its exact edge',()=>{
  const h=makeHardware({...flat,txPattern:[[0,0],[20,-10],[40,-20],[180,-50]],txLimitDeg:30});
  const x=step(h,link(0,30,0,64e6));
  close(x.txOffDeg,30);close(x.txEirpDbw,12);
  assert.equal(x.reason,'weak');
  const y=step(h,link(1,30.01,0,64e6));
  assert.equal(y.reason,'tx-limit');assert.equal(y.cn0DbHz,null);
  assert.equal(step(h,link(2,180)).reason,'tx-limit');
  assert.equal(step(makeHardware({txLimitDeg:0}),link()).accepted,true);
});

test('measured patterns use the local roll, frequency including Doppler and RF shadows',()=>{
  const samples=[];
  for(const f of [MHz-.1,MHz+.1])for(const az of [0,180])for(const off of [0,180])
    samples.push([f,az,off,(f-MHz)*20+az/30-off/30]);
  const pattern={model:'measured',samples,rollDeg:90,shadows:[[350,10,45,100,3]]};
  const h=makeHardware({...flat,antennas:[{pattern}]});
  const x=step(h,{...link(0,90,90),rangeRateMps:-C*.05/MHz});
  close(x.offDeg,90);close(x.azDeg,0);close(x.gainDbi,1-3-3);
  const y=step(h,link(1,90,0));
  close(y.azDeg,270);close(y.gainDbi,0);
});

test('RHCP, linear, cross-polar and measured Jones fields use the same leakage floor',()=>{
  const field=sign=>({model:'measured',samples:[0,180].map(off=>[MHz,0,off,1,0,0,sign])});
  const antennas=[iso,{...iso,polarization:'linear'},{...iso,polarization:'lhcp'},field(-1),field(1)].map(pattern=>({pattern}));
  const x=step(makeHardware({...flat,antennas,xpdDb:30}),link());
  const [right,linear,left,r,l]=x.channels;
  close(right.polarizationDb,0);close(left.polarizationDb,30);
  close(linear.polarizationDb,-10*Math.log10(.5005));
  close(r.polarizationDb,0);close(l.polarizationDb,30);
  close(r.gainDbi,10*Math.log10(2));close(r.cn0DbHz-l.cn0DbHz,30);
  assert.equal(x.antennaIndex,3);
});

test('a periodic azimuth horizon and uniform elevation floor both act in antenna axes',()=>{
  const h=makeHardware({...flat,antennas:[{pattern:{...iso,rollDeg:90},maskDeg:15,mask:[[10,10],[350,30]]}]});
  const x=step(h,link(0,71,90));
  close(x.maskDeg,20);assert.equal(x.reason,'mask');
  assert.equal(step(h,link(1,70,90)).accepted,true);
  const y=step(h,link(2,76,100));
  close(y.maskDeg,15);assert.equal(y.reason,'mask');
  assert.equal(step(h,link(3,75,100)).accepted,true);
  const fixed=makeHardware({...flat,antennas:[{pattern:iso,mask:[[17,7]]}]});
  close(step(fixed,link(0,10,17)).maskDeg,7);
});

test('body boxes block interior segments, with clear tangent and outward surface rays',()=>{
  const h=makeHardware({...flat,boxes:[[-1,-1,-1,1,1,1]],antennas:[
    {name:'Top',pattern:iso,mountM:[0,0,1]},
    {name:'Bottom',pattern:iso,mountM:[0,0,-1]},
    {name:'Off',enabled:false}
  ]});
  const x=step(h,link());
  assert.deepEqual(x.channels.map(c=>c.reason),[null,'blocked','disabled']);
  assert.equal(x.antenna,'Top');
  const y=step(h,link(1,180));
  assert.equal(y.antenna,'Bottom');assert.equal(y.switched,true);
  const tangent=link(2,90);
  tangent.los=[Math.sqrt(1-1/tangent.rangeM**2),0,1/tangent.rangeM];
  assert.equal(step(h,tangent).channels[0].accepted,true);
  const panel=makeHardware({...flat,boxes:[[-.5,-.5,1,.5,.5,2]]});
  assert.equal(step(panel,link()).reason,'blocked');
  assert.equal(step(panel,link(1,60)).accepted,true);
  assert.equal(step(panel,link(2,0,0,.9)).accepted,true);
});

test('mount/PCO transformation and PCV rate agree with independent position differences',()=>{
  const antenna={mountM:[.3,-.4,.5],pcoM:[.02,.04,.06],pattern:{...iso,mountOffDeg:90,rollDeg:90},
    pcvMm:[[0,-2],[180,16]],codeBiasMm:[[0,10],[180,100]]};
  const placement=antennaPlacement(antenna);
  vectorClose(placement.axes[2],[1,0,0]);
  vectorClose(placement.offsetM,[.36,-.38,.54]);
  const h=makeHardware({...flat,antennas:[antenna]});
  // Rotate about Y and move the receiver. The emitter stays on Earth's
  // spin axis so ECEF rotation makes no change to its coordinates.
  function at(t){
    const w=.12,c=Math.cos(w*t),s=Math.sin(w*t);
    const q=link(t),p=[-3e6+6300*t,0,6.7e6+100*t],v=[6300,0,100];
    const d=q.signal.position.map((x,i)=>x-p[i]),rangeM=Math.hypot(...d),los=d.map(x=>x/rangeM);
    return step(h,{...q,receiver:{position:p,velocity:v},rangeM,los,rangeRateMps:-los[0]*v[0]-los[2]*v[2],
      pose:{axes:[[c,0,-s],[0,1,0],[s,0,c]],rates:[[-s*w,0,-c*w],zero,[c*w,0,-s*w]]}});
  }
  const dt=.0001,before=at(-dt),now=at(0),after=at(dt);
  close(now.codeBiasM,.001*(10+.5*now.offDeg));
  close(now.pcvM,.001*(-2+.1*now.offDeg));
  close(now.pcvRateMps,(after.pcvM-before.pcvM)/(2*dt),1e-11);
  vectorClose(now.offsetM,placement.offsetM);vectorClose(now.mountM,antenna.mountM);
  for(const [position,velocity] of [['mountM','mountRateMps'],['offsetM','offsetRateMps']])
    vectorClose(now[velocity],after[position].map((u,i)=>(u-before[position][i])/(2*dt)));
});

test('carrier variation rate follows an independently retarded and Earth-rotated moving ray',()=>{
  const h=makeHardware({...flat,antennas:[{pattern:iso,pcvMm:[[0,0],[180,180]]}]});
  const v=[400,3000,350],u=[-1000,-1200,6000];
  function ray(t){
    const position=[2.5e6,1e6,6e6].map((x,i)=>x+t*u[i]);
    let tau=0,q;
    for(let j=0;j<8;j++){
      const theta=-7.2921151467e-5*tau,c=Math.cos(theta),s=Math.sin(theta);
      const rotate=([x,y,z])=>[c*x-s*y,s*x+c*y,z];
      const tx=rotate([26e6,0,4e6].map((x,i)=>x+v[i]*(t-tau)));
      const delta=tx.map((x,i)=>x-position[i]),rangeM=Math.hypot(...delta);
      q={t,id:'B',pose,receiver:{position,velocity:u},signal:{position:tx,velocity:rotate(v)},
        carrierMHz:MHz,los:delta.map(x=>x/rangeM),rangeM};
      tau=rangeM/C;
    }
    return q;
  }
  const dt=.02,a=ray(-dt),b=ray(dt);
  const x=step(h,{...ray(0),rangeRateMps:(b.rangeM-a.rangeM)/(2*dt)});
  const change=Math.acos(b.los[2])-Math.acos(a.los[2]);
  close(x.pcvRateMps,.001*change/(2*dt*rad),1e-13);
});

test('each signal must acquire above its own threshold before weaker tracking can continue',()=>{
  const h=makeHardware({...flat,acquireDbHz:44,trackDbHz:38,acquireS:5});
  const weak=(t,id='A')=>link(t,0,0,4e7,id);
  const first=step(h,link());
  assert.equal(first.status,'acquiring');assert.equal(first.accepted,false);
  assert.equal(step(h,link(4)).reason,'acquiring');
  assert.equal(step(h,link(5)).status,'acquired');
  assert.equal(h.evaluate(weak(6,'B')).reason,'weak');
  const lock=step(h,weak(6));
  assert.equal(lock.status,'tracking');assert.equal(lock.thresholdDbHz,38);
  assert.equal(step(h,link(7,0,0,8e7)).reason,'weak');
  assert.equal(step(h,weak(8)).reason,'weak');
  assert.equal(step(h,link(9)).status,'acquiring');
  h.finish(10); // No visible transmitter at this epoch.
  assert.equal(step(h,link(15)).status,'acquiring');
  assert.equal(step(h,link(20)).status,'acquired');
  // Seeing B alone drops A's lock while B starts its own dwell.
  step(h,link(21,0,0,2e7,'B'));
  assert.equal(step(h,weak(22)).reason,'weak');
});

test('receiver outages clear lock even when the full interruption lies between samples',()=>{
  const h=makeHardware({...flat,acquireS:1,outages:[[5,6],[1.5,1.6]]});
  step(h,link(0));assert.equal(step(h,link(1)).accepted,true);
  assert.equal(step(h,link(2)).reason,'acquiring');
  assert.equal(step(h,link(3)).accepted,true);
  assert.equal(step(h,link(5)).reason,'outage');
  assert.equal(step(h,link(5.99)).reason,'outage');
  assert.equal(step(h,link(6)).reason,'acquiring');
  assert.equal(step(h,link(7)).status,'acquired');
});

test('switch margin holds a weaker antenna, with repeatable checkpoints and cold starts',()=>{
  const pattern={model:'measured',samples:[[MHz,0,0,0],[MHz,0,180,-10]]};
  const h=makeHardware({...flat,switchDb:2,antennas:[{name:'A',pattern},{name:'B',pattern:iso,lossDb:3}]});
  assert.equal(step(h,link()).antenna,'A');
  const before=h.snapshot(),copy=JSON.parse(JSON.stringify(before));
  const replay=()=>[step(h,link(1,72)),step(h,link(2,120)),step(h,link(3,72)),step(h,link(4,0))];
  const pass=replay();
  assert.deepEqual(pass.map(c=>[c.antenna,c.switched]),[['A',false],['B',true],['B',false],['A',true]]);
  assert.equal(pass[0].channels.filter(c=>c.accepted).length,2);
  assert.ok(pass[0].cn0DbHz<pass[0].channels[1].cn0DbHz);
  for(let i=0;i<2;i++){
    h.restore(before);assert.deepEqual(replay(),pass);
    assert.deepEqual(before,copy);
  }
  h.restore(copy);copy.tracks[0][2][0]=5000;
  assert.deepEqual(replay(),pass);
  h.reset();
  assert.equal(step(h,link(1,72)).antenna,'B');
  assert.equal(step(h,link(0,72)).status,'acquired');
});

test('six rotating faces keep one fix per sample and show the error of partial or absent calibration',()=>{
  const layout=presetLayout('diversity');
  layout.boxes=[[-.15,-.15,-.15,.15,.15,.15]];
  for(const a of layout.antennas){
    a.pcoM=[.001,.002,.01];
    a.pcvMm=[[0,-1],[90,3],[180,5]];
    a.codeBiasMm=[[0,0],[90,20],[180,30]];
  }
  // Circular equatorial orbit in ECEF, plus a spin about the radial axis.
  // Use analytic basis derivatives independent of the attitude code.
  const R=6800000,r=Math.sqrt(3.986004418e14/R**3)-7.2921151467e-5,w=.5,count=480;
  const runs=['full','mount','none'].map(calibration=>({calibration,hardware:makeHardware(layout),p2:0,v2:0}));
  let switches=0;
  const used=new Set();
  for(let i=0;i<count;i++){
    const t=i*.5,c=Math.cos(t*w),s=Math.sin(t*w),a=Math.cos(t*r),b=Math.sin(t*r);
    const x=[-b*c,a*c,s],y=[b*s,-a*s,c],z=[a,b,0],dz=[-r*b,r*a,0];
    const pose={axes:[x,y,z],rates:[y.map((u,j)=>w*u-r*c*z[j]),x.map((u,j)=>-w*u+r*s*z[j]),dz]};
    const receiver={position:z.map(v=>R*v),velocity:dz.map(v=>R*v)};
    let reference;
    for(const run of runs){
      const e=solveGnssEpoch({receiver,pose,hardware:run.hardware,calibration:run.calibration,
        elapsedSeconds:t,options:{noise:false,maskDeg:-10}});
      assert.ok(e.available);
      if(run.calibration==='full'){
        reference=e.reception.selected;
        for(const index of reference)used.add(index);
        switches+=e.reception.switches;
        assert.ok(e.positionErrorM<1e-6&&e.velocityErrorMps<1e-8);
      }else assert.deepEqual(e.reception.selected,reference);
      run.p2+=e.positionErrorM**2;run.v2+=e.velocityErrorMps**2;
    }
  }
  assert.ok(switches>500&&used.size>=5);
  const [,mount,none]=runs;
  close(Math.sqrt(mount.p2/count),.008104,5e-6);
  close(Math.sqrt(mount.v2/count),.002048,5e-6);
  close(Math.sqrt(none.p2/count),.040749,5e-6);
  close(Math.sqrt(none.v2/count),.021962,5e-6);
});

test('settings round-trip with isolated samples, useful defaults and explicit disabled behavior',()=>{
  const settings=normalizeHardware();
  assert.deepEqual(normalizeHardware(JSON.parse(JSON.stringify(settings))),settings);
  assert.equal(settings.antennas[0].pattern.polarization,'rhcp');
  settings.antennas[0].pattern.samples[0][3]=17;
  close(step(makeHardware(),link()).gainDbi,4);
  const h=makeHardware(settings);
  settings.antennas[0].pattern.samples[0][3]=42;
  close(step(h,link()).gainDbi,17);
  assert.equal(step(makeHardware({antennas:[{enabled:false}]}),link()).reason,'disabled');
  const bypass=step(makeHardware({enabled:false}),{t:0,id:'A'});
  assert.equal(bypass.accepted,true);assert.equal(bypass.noiseScale,1);
  assert.deepEqual(bypass.channels,[]);
});

test('reject invalid mounts, patterns, schedules, thresholds and calibration tables',()=>{
  for(const input of [{enabled:1},{antennas:[]},{antennas:[{name:'A'},{name:' A'}]},
    {trackDbHz:34,acquireDbHz:31},{acquireS:-1},{txLimitDeg:181},{noiseTempK:0},{lossDb:Infinity},{switchDb:null},
    {boxes:[[1,2,3,1,2,3]]},{outages:[[5,4]]},{txPattern:[]},{txPattern:[[0,1],[10,2]]}]){
    assert.throws(()=>normalizeHardware(input));
  }
  for(const ant of [{mountM:[0,0,NaN]},{pcoM:[0,0]},{maskDeg:91},{lossDb:-1},{mask:[[360,10]]},
    {mask:[[10,5],[10,6]]},{codeBiasMm:[[10,10],[180,20]]},{pcvMm:[[0,1],[180,1],[180,2]]},
    {pattern:{law:'track'}},{pattern:{mountHistory:[[0,0,0,0]]}},{pattern:{model:'measured',samples:[]}}]){
    assert.throws(()=>makeHardware({antennas:[ant]}));
  }
  assert.throws(()=>makeHardware().evaluate({...link(),pose:null}),/geometry/);
  assert.throws(()=>makeHardware().evaluate({...link(),los:[0,0,0]}),/geometry/);
});
