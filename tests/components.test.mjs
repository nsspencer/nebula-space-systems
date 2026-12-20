import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import { inertialPV } from '../public/studio-frames.mjs';
import { createVehicle } from '../public/vehicles.mjs';
import { computeOrbitAnalysis } from '../public/orbit-analysis.mjs';
import { cross, dot, norm, unit, discFraction, linkBudget, limbClearance } from '../public/component-math.mjs';
import { operations, componentTemplates, instantiateTemplate, createEvaluator, componentUnit, validateComponent,
  compileScalar, frameAxes } from '../public/components.mjs';

const start=Date.UTC(2026,2,20,12), end=start+86400000;
const a=createVehicle({id:'3000000001',kind:'ideal',name:'One',epoch:start,perigeeKm:420,inclination:51.6,raan:50,anomaly:70},library);
const b=createVehicle({id:'3000000002',kind:'ideal',name:'Two',epoch:start,perigeeKm:420,inclination:51.6,raan:50,anomaly:71},library);
const far=createVehicle({id:'3000000003',kind:'ideal',name:'Far',epoch:start,perigeeKm:420,inclination:51.6,raan:50,anomaly:250},library);
const site={id:'obs',label:'Observer',latitude:38,longitude:-77,heightKm:.2};
const project={start,end,targets:[site],records:[a,b,far]};
const bindings={satellite:'sat:'+a[0],peer:'sat:'+b[0],point:'point:obs'};
const {satellite,peer,point}=bindings;
const pair={from:point,to:satellite};
const make=(id,op,refs={},params={})=>({id,name:id,type:operations[op].type,op,refs,params});
function evaluate(rows,options={}) {
  const objects=new Map(rows.map(row=>[row.id,row]));
  return createEvaluator({library,project,astronomy,objects,...options});
}
const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b);
const sameVector=(a,b,tol)=>a.forEach((x,i)=>near(x,b[i],tol));
const windows=(rows)=>rows.map(({start,end})=>({start,end}));

test('RIC, CCSDS LVLH, VNB and Earth/ground bases preserve handedness and distinguish radial velocity',()=>{
  const state={p:[7000,0,0],v:[1,7,0]};
  const ric=frameAxes('RIC',state),lvlh=frameAxes('LVLH',state),vnb=frameAxes('VNB',state);
  sameVector(ric[0],[1,0,0]);sameVector(ric[1],[0,1,0]);
  sameVector(lvlh[2],[-1,0,0]);sameVector(lvlh[1],[0,0,-1]);
  sameVector(vnb[0],unit(state.v));
  assert.notDeepEqual(vnb[0],lvlh[0]);
  const e=evaluate([]);
  for(const frame of ['TEME','ECEF','ENU','RIC','LVLH','VNB']) {
    const object=frame==='ENU'?point:satellite;
    const [x,y,z]=e.axes(object,frame,start);
    near(norm(x),1);near(norm(y),1);near(norm(z),1);
    near(dot(x,y),0);sameVector(cross(x,y),z);
    const inertial=e.transform([1,2,-3],{object,from:frame,time:start});
    sameVector(e.transform(inertial,{object,to:frame,time:start}),[1,2,-3]);
  }
  near(norm(e.at('earth',start)),0);
  assert.ok(norm(e.at('sun',start))>140000000);
  assert.ok(Math.abs(norm(e.at('moon',start))-385000)<45000);
  const moon=astronomy.GeoMoon(new Date(start));
  const [gcrf]=inertialPV('GCRF',start,e.at('moon',start),null,false);
  sameVector(gcrf,[moon.x,moon.y,moon.z].map(u=>u*astronomy.KM_PER_AU),1e-8);
});

test('ground component events and full/partial solar conditions match the point solver',()=>{
  const e=evaluate([make('contact','access',pair,{mask:10}),make('e','elevation',pair),make('r','range',pair),
    make('sunny','sunlit',{satellite}),make('partial','penumbra',{satellite}),make('shade','eclipse',{satellite}),
    make('lit','illumination',{satellite})]);
  const report=computeOrbitAnalysis(a,site,start,10,library,end);
  assert.deepEqual(e.intervals('contact'),windows(report.access));
  for(const pass of report.access){
    near(e.at('e',pass.peakTime),pass.peakElevation);
    near(e.at('r',pass.peakTime),pass.rangeKm);
  }
  for(const [id,light] of [['sunny','sunlight'],['shade','eclipse'],['partial','penumbra']]) {
    const rows=report.lighting.filter(row=>row.light===light);
    assert.deepEqual(e.intervals(id),windows(rows));
    const fraction=e.at('lit',Math.floor((rows[0].start+rows[0].end)/2));
    if(id==='partial')assert.ok(fraction>0&&fraction<1);
    else near(fraction,id==='sunny'?1:0);
  }
  near(discFraction(1,1,1),1/3+Math.sqrt(3)/(2*Math.PI));
  near(discFraction(2,1,0),.75);
});

test('crosslink visibility uses ellipsoid obstruction and range at the same instant',()=>{
  const close={from:satellite,to:peer},opposite={from:satellite,to:'sat:'+far[0]};
  const e=evaluate([make('los','los',close),make('far','access',opposite),make('short','access',close,{maxRangeKm:100}),
    make('rr','rangeRate',close),make('clear','clearance',close)]);
  assert.equal(e.at('los',start),true);assert.equal(e.at('far',start),false);
  assert.equal(e.at('short',start),false);
  near(e.at('rr',start),0);
  assert.ok(e.at('clear',start)>415);
  assert.ok(limbClearance([7000,0,6360],[-7000,0,6360])>0);
  assert.ok(limbClearance([7000,0,0],[-7000,0,0])<0);
  near(limbClearance([6378.137,0,0],[7000,0,0]),0);
});

test('Earth orientation components preserve nominal results and use the spacecraft UT1 and polar offsets',()=>{
  const ids=['Elevation','Azimuth','Range','RangeRate','Access'];
  const nodes=ids.flatMap(suffix=>{
    const name=suffix[0].toLowerCase()+suffix.slice(1);
    const params=name==='access'?{mask:5,maxRangeKm:1750}:{};
    return [make(name,name,pair,params),make(suffix,'eop'+suffix,pair,params)];
  });
  for (const axis of ['x','y','z']) {
    nodes.push(make('p'+axis,'eopPosition',{satellite},{axis}),make('v'+axis,'eopVelocity',{satellite},{axis}));
  }
  const nominal=evaluate(nodes);
  for(const suffix of ids.slice(0,-1))near(nominal.at(suffix,start),nominal.at(suffix[0].toLowerCase()+suffix.slice(1),start));
  assert.deepEqual(nominal.intervals('Access',start,end,120),nominal.intervals('access',start,end,120));

  const midnight=start-43200000;
  const record=createVehicle({kind:'ideal',id:a[0],name:'EOP',epoch:start,perigeeKm:420,inclination:51.6,
    raan:50,anomaly:70,propagator:'advanced',forces:{gravity:0,sun:false,moon:false,srp:false,
      eop:[[midnight,.6,.2,-.3,'OBS'],[midnight+86400000,.61,.21,-.28,'PRD']]}},library);
  const e=evaluate(nodes,{project:{...project,records:[record]}});
  const t=start+10000;
  const position=axis=>e.at('p'+axis,t);
  const pos={x:position('x'),y:position('y'),z:position('z')};
  const obs={latitude:site.latitude*Math.PI/180,longitude:site.longitude*Math.PI/180,height:site.heightKm};
  const look=library.ecfToLookAngles(obs,pos);
  near(e.at('Elevation',t),look.elevation*180/Math.PI);
  near(e.at('Azimuth',t),look.azimuth*180/Math.PI);
  near(e.at('Range',t),look.rangeSat);
  near(e.at('Range',t),e.at('range',t));
  near(e.at('RangeRate',t),e.at('rangeRate',t));
  near(e.at('Elevation',t),e.at('elevation',t));
  for (const key of ['vx','vy','vz','RangeRate']) {
    const value=key==='RangeRate'?'Range':'p'+key[1];
    near(e.at(key,t),e.at(value,t+500)-e.at(value,t-500),.00001);
  }
  const rows=e.intervals('Access',start,end,120);
  assert.ok(rows.length);
  assert.deepEqual(rows,e.intervals('access',start,end,120));
  near(e.spatial('Access',point,[site],start,end,120,'duration')[0],
    rows.reduce((s,r)=>s+r.end-r.start,0)/1000);
});

test('Advanced orbital axes and velocity pointing use physical velocity while TEME velocity keeps its rate',()=>{
  const record=createVehicle({kind:'ideal',id:a[0],name:'Survey',epoch:start,perigeeKm:475,inclination:97.55,
    raan:285,anomaly:270,propagator:'advanced',forces:{gravity:0,sun:false,moon:false,srp:false,
      iau:true,inertialAxes:true,xpArcsec:.54,ypArcsec:-.47}},library);
  const project={start,end,records:[record],targets:[]};
  const nodes=[make('rate','velocity',{object:satellite}),make('dir','pointing',{satellite,target:'earth'},{law:'velocity'})];
  const e=evaluate(nodes,{project});
  const time=start+500000,p=e.at(satellite,time),v=e.at('rate',time);
  const [position,velocity]=inertialPV('GCRF',time,p,v,false);
  const toTEME=x=>inertialPV('GCRF',time,x,null,true)[0];
  const expected=toTEME(unit(velocity));
  assert.ok(norm(expected.map((x,i)=>x-unit(v)[i]))>1e-9);
  sameVector(e.at('dir',time),expected,1e-10);
  for(const frame of ['LVLH','RIC','VNB']){
    const axes=frameAxes(frame,{p:position,v:velocity});
    e.axes(satellite,frame,time).forEach((axis,i)=>sameVector(axis,toTEME(axes[i]),1e-10));
  }
  const [x,y,z]=e.transform(p,{object:satellite,time,to:'ECEF'});
  const limit=norm(p)*(1-6378.137/Math.hypot(x,y,z/(1-1/298.257223563)));
  for(const offset of [-1e-6,1e-6]){
    const visibility=make('visible','nadirAccess',{satellite},{mask:0,maxRangeKm:limit+offset});
    assert.equal(evaluate([visibility],{project}).at('visible',time),offset>0);
  }
});

test('scalar grammar handles degrees, precedence and undefined math without evaluating source text',()=>{
  near(compileScalar('clamp(2^3^2 + sin(30) * a,0,600)')({a:4}),514);
  near(compileScalar('atan2(b,a) + t')({a:1,b:1,t:4}),49);
  assert.equal(compileScalar('sqrt(-1)')({}),null);
  for(const expression of ['a.constructor','a;alert(1)','Math.sin(a)','constructor(1)','a+b)(','1e999']) {
    assert.throws(()=>compileScalar(expression));
  }
  const e=evaluate([make('time','elapsed'),make('value','formula',{a:'time'},{formula:'a^2'}),
    make('rate','derivative',{value:'value'}),make('total','integral',{value:'time'})]);
  near(e.at('rate',start+25000),50);near(e.at('total',start+100000),5000);
});

test('typed references, malformed frames, cycles and incompatible dimensions are rejected',()=>{
  const objects=new Map([make('one','constant',{}, {value:1,unit:'W'}),make('two','constant',{}, {value:1,unit:'km'}),
    make('x','elapsed')].map(n=>[n.id,n]));
  assert.throws(()=>validateComponent(make('bad','compare',{a:'one',b:'two'}),objects),/units/);
  assert.throws(()=>validateComponent(make('bad','unitVector',{vector:'x'}),objects),/valid/);
  assert.throws(()=>evaluate([make('z','axis',{object:point},{frame:'RIC'})]).at('z',start),/spacecraft/);
  assert.throws(()=>evaluate([make('x','formula',{a:'x'})]).at('x',start),/Circular/);
  assert.equal(componentUnit('one',objects),'W');
});

test('event algebra handles substep crossings, trimming, merging, clipping and missing data',()=>{
  const rows=[make('time','elapsed'),make('sliver','between',{value:'time'},{low:12.345,high:12.355}),
    make('a','window',{}, {startSeconds:10,endSeconds:30}),make('b','window',{}, {startSeconds:20,endSeconds:40}),
    ...['and','or','minus'].map(op=>make(op,op,{a:'a',b:'b'})),
    make('cut','trim',{source:'and'},{startSeconds:1,endSeconds:2}),
    make('short','minDuration',{source:'cut'},{seconds:8}),
    make('joined','bridge',{source:'not'},{seconds:20}),make('not','not',{source:'a'}),
    make('availability','access',pair),make('blocked','not',{source:'availability'})];
  const clipped={...project,end:start+60000,records:[[...a.slice(0,16),{...a[16],start:start+15000}]]};
  const e=evaluate(rows,{project:clipped});
  const expect=(id,lo,hi)=>assert.deepEqual(e.intervals(id),[{start:start+lo,end:start+hi}]);
  expect('sliver',12345,12356);expect('and',20000,30000);expect('or',10000,40000);
  expect('minus',10000,20000);expect('cut',21000,28000);expect('joined',0,60000);
  assert.deepEqual(e.intervals('short'),[]);
  assert.equal(e.at('blocked',start),null);
  assert.ok(e.intervals('blocked').every(row=>row.start>=start+15000));
  for(const metric of ['coverage','duration','count','longestGap']){
    assert.deepEqual(e.spatial('availability',point,[site],start,start+60000,10,metric),[null]);
    assert.deepEqual(e.spatial('blocked',point,[site],start,start+60000,10,metric),[null]);
    assert.ok(Number.isFinite(e.spatial('availability',point,[site],start+15000,start+60000,10,metric)[0]));
  }
  assert.deepEqual(e.intervals('or',start+10000,start+22000),[{start:start+10000,end:start+22000}]);
});

test('attitude triad, full rate, trapezoidal slews and rate-limited pointing are deterministic',()=>{
  const rows=[make('x','axis',{object:satellite}),make('y','axis',{object:satellite},{axis:'y'}),
    make('z','bodyAxis',{primary:'x',reference:'y'},{axis:'z'}),make('rate','slewRate',{vector:'x'}),
    make('full','attitudeRate',{primary:'x',reference:'y'}),
    make('slew','slewTime',{a:'x',b:'y'},{rateDegS:5,acceleration:1}),
    make('limited','rateLimited',{command:'x'},{rateDegS:.01,stepSeconds:1}),
    make('err','angle',{a:'x',b:'limited'})];
  const e=evaluate(rows),t=start+60000;
  sameVector(e.at('x',t),e.at('z',t));
  const rate=a[3]*360/86400;
  near(e.at('rate',t),rate);near(e.at('full',t),rate,.000001);
  near(e.at('slew',t),23);
  near(e.at('err',t),(rate-.01)*60,1e-6);
  near(e.at('err',start+10000),(rate-.01)*10,1e-6);
});

test('long time histories and pinned events keep their cadence after pages are evicted',()=>{
  const stepSeconds=10,steps=252000,end=start+steps*stepSeconds*1000;
  const e=evaluate([make('one','constant',{}, {value:1,unit:'W'}),
    make('energy','integral',{value:'one'},{stepSeconds}),
    make('time','elapsed'),make('window','between',{value:'time'},{low:2499998,high:2500123})],
    {project:{...project,end}});
  for(const offset of [end-start,4,40960*1000,230151235,1000,end-start-15,end-start])
    assert.equal(e.at('energy',start+offset),offset/1000);
  assert.deepEqual(e.intervalSets('window',stepSeconds),{
    known:[{start,end}],yes:[{start:start+2499998000,end:start+2500123001}]});
});

test('battery integrates power in Wh with efficiencies and limits independently of query order',()=>{
  const e=evaluate([make('input','constant',{}, {value:60,unit:'W'}),
    make('charge','battery',{power:'input'},{capacityWh:100,initialPct:10,loadW:10,chargePct:80}),
    make('drain','battery',{power:'input'},{capacityWh:100,initialPct:90,loadW:100,dischargePct:80})]);
  near(e.at('charge',start+4*3600000),100);
  near(e.at('charge',start+3600000),50);
  near(e.at('drain',start+3600000),40);
  near(e.at('drain',end),0);
});

test('RF budget obeys free-space scaling and applies Earth obstruction separately',()=>{
  const p={frequencyMHz:1000,txPowerW:1,txGainDbi:10,rxGainDbi:30,lossDb:0,noiseK:300,bitRateMbps:1,requiredDb:6};
  const x=linkBudget(1000,1,p),y=linkBudget(2000,0,p);
  near(x.freeSpaceLoss,152.44778322,1e-6);
  near(y.freeSpaceLoss-x.freeSpaceLoss,20*Math.log10(2));
  near(x.receivedPower,40-x.freeSpaceLoss);
  near(x.linkMargin,x.cn0-66);
  assert.ok(x.doppler<0);
  const e=evaluate([make('link','link',{from:satellite,to:'sat:'+far[0]},{...p,txGainDbi:200})]);
  assert.equal(e.at('link',start),false);
});

test('spatial replacement honors height and longitude wrap while keeping the original target intact',()=>{
  const e=evaluate([make('r','range',pair),make('a','access',pair)]);
  const points=[{latitude:12,longitude:-180},{latitude:12,longitude:180},{latitude:12,longitude:180,heightKm:100}];
  const first=e.at('r',start),values=e.grid('r',point,points,start);
  near(values[0],values[1]);assert.notEqual(values[1],values[2]);near(e.at('r',start),first);
  const means=e.spatial('r',point,points,start,start+20000,10,'mean');
  near(means[0],means[1]);
  const contact=e.spatial('a',point,[site],start,end,30,'duration')[0];
  near(contact,e.intervals('a',start,end,30).reduce((n,r)=>n+(r.end-r.start)/1000,0));
});

test('spatial access shares propagation while matching individual event timings with range masks',()=>{
  const sites=[site,{latitude:-22,longitude:134,heightKm:10},{latitude:20,longitude:179,heightKm:0}];
  for (const refs of [pair,{from:satellite,to:point}]) {
    const nodes=[make('see','access',refs,{mask:5,maxRangeKm:1750})];
    const e=evaluate(nodes);
    const durations=e.spatial('see',point,sites,start,end,120,'duration');
    for (const [i,s] of sites.entries()) {
      const one=evaluate(nodes,{project:{...project,targets:[{...site,...s}]}});
      const {yes,known}=one.intervalSets('see',120);
      assert.deepEqual(known,[{start,end}]);
      assert.equal(durations[i],yes.reduce((sum,r)=>sum+r.end-r.start,0)/1000);
    }
  }
});

test('templates have stable node IDs, all references resolve and every operation declares its schema',()=>{
  for(const shape of Object.values(operations)){
    assert.ok(shape.label&&shape.group&&shape.type&&Array.isArray(shape.slots)&&Array.isArray(shape.params));
    for(const p of shape.params)assert.notEqual(p.default,undefined);
  }
  for(const key of Object.keys(componentTemplates)){
    const nodes=instantiateTemplate(key,bindings);
    assert.deepEqual(nodes,instantiateTemplate(key,bindings));
    const e=evaluate(nodes);
    for(const node of nodes)assert.notEqual(e.at(node.id,start+60000),null,node.id);
  }
});
