import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {tradeChoices,tradeDraw} from '../public/engineering-trades.mjs';

function fixture(){
  const uncertainty=[
    ['vehicle.battery.initialPct','uniform',65,90,'bus',0],
    ['signals.clock.offsetPpb','normal',.015,.01,'bus',.35],
    ['operations.network.weatherLossPct','uniform',0,35,'ground',.5],
    ['operations.network.groundProcessingS','uniform',15,900,'ground',.3]
  ];
  return {
    vehicle:{battery:{initialPct:85}},
    signals:{clock:{seed:171,offsetPpb:.015}},
    operations:{network:{weatherLossPct:5,groundProcessingS:45,downlinkMbps:9}},
    study:{draws:32,seed:51,uncertainties:uncertainty.map(([path,distribution,low,high,group,rho])=>
      ({path,distribution,low,high,group,rho,enabled:true}))}
  };
}
const near=(a,b,tol=1e-12)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);
function independentUniform(keys,j){
  const encoded=JSON.stringify(['Meridian/trades/v1',...keys,Math.floor(j/4)]);
  const hex=createHash('sha256').update(encoded).digest('hex');
  const offset=(j%4)*13;
  return (Number.parseInt(hex.slice(offset,offset+13),16)+.5)/2**52;
}

test('Legacy remains the implicit sampler and reproduces the original Meridian failed trial 2',()=>{
  const c=fixture();
  assert.deepEqual(tradeChoices.sampler,['Legacy','SHA-256']);
  for(const marker of [undefined,'Legacy']){
    if(marker)c.study.sampler=marker;
    const {vars,config}=tradeDraw(c,1);
    [74.55043818108669,.027338631725904793,33.007212687763705,880.176685249798]
      .forEach((x,i)=>near(Object.values(vars)[i],x));
    assert.equal(config.signals.clock.seed,203);
    assert.equal(config.study.sampler,marker);
  }
});

test('SHA-256 keyed uniforms reproduce external SHA-256 across blocks and clock namespaces',()=>{
  const c=fixture();
  c.study.sampler='SHA-256';
  const original=structuredClone(c);
  for(const i of [31,0,3,19,0]){
    const u=j=>independentUniform(['inputs',51,i],j);
    const z=j=>Math.sqrt(-2*Math.log(u(j)))*Math.cos(2*Math.PI*u(j+1));
    const {vars,config}=tradeDraw(c,i);
    near(vars['signals.clock.offsetPpb'],.015+.01*(.35*z(0)+Math.sqrt(1-.35**2)*z(4)));
    const clock=independentUniform(['clock',51,i,171],0);
    assert.equal(config.signals.clock.seed,1+Math.floor(clock*2147483646));
  }
  assert.deepEqual(c,original);
});

test('paired designs and resumed indices preserve perturbations while a new seed refreshes the clock and inputs',()=>{
  const c=fixture();c.study.sampler='SHA-256';
  const a=tradeDraw(c,3);
  c.study.draws=1024;c.study.parallelism=7;c.operations.network.downlinkMbps=27;
  const b=tradeDraw(c,3);
  assert.deepEqual(a.vars,b.vars);
  assert.equal(a.config.signals.clock.seed,b.config.signals.clock.seed);
  c.study.seed++;
  const d=tradeDraw(c,3);
  assert.notDeepEqual(b.vars,d.vars);
  assert.notEqual(b.config.signals.clock.seed,d.config.signals.clock.seed);
  c.signals.clock.seed++;
  const e=tradeDraw(c,3);
  assert.deepEqual(d.vars,e.vars);
  assert.notEqual(d.config.signals.clock.seed,e.config.signals.clock.seed);
  c.study.sampler='SHA';
  assert.throws(()=>tradeDraw(c,0),/sampler/);
  c.study.sampler='SHA-256';c.study.seed=.5;
  assert.throws(()=>tradeDraw(c,0),/seed/);
});

test('common component failure draws stay paired if other parts are inserted',()=>{
  const c=fixture();
  Object.assign(c.study,{sampler:'SHA-256',commonFailures:true});
  c.operations.faults=[];c.operations.timing={durationS:14400};
  c.vehicle.components=[{id:'a',mtbfHours:.1},{id:'b',mtbfHours:.2}];
  const a=tradeDraw(c,2);
  c.vehicle.components.unshift({id:'extra',mtbfHours:.1});
  const b=tradeDraw(c,2);
  assert.equal(a.config.operations.faults.length,2);
  assert.deepEqual(a.config.operations.faults,b.config.operations.faults.slice(1));
  near(a.config.operations.faults[1].startS,-Math.log(independentUniform(['lifetime',51,2,'b'],0))*720);
});

test('2048 fixed SHA-256 draws preserve Meridian uncertainty scales and the shared ground factor without legacy serial dependence',()=>{
  const c=fixture();Object.assign(c.study,{sampler:'SHA-256',draws:2048});
  const rows=Array.from({length:c.study.draws},(_,i)=>tradeDraw(c,i));
  const columns=c.study.uncertainties.map(v=>rows.map(row=>row.vars[v.path]));
  const mean=a=>a.reduce((sum,x)=>sum+x,0)/a.length;
  const corr=(a,b)=>{
    const x=mean(a),y=mean(b);
    return mean(a.map((n,j)=>(n-x)*(b[j]-y)))/
      Math.sqrt(mean(a.map(n=>(n-x)**2))*mean(b.map(n=>(n-y)**2)));
  };
  assert.equal(new Set(rows.map(row=>row.config.signals.clock.seed)).size,rows.length);
  const means=[77.5,.015,17.5,457.5],tol=[1,.001,1.2,25];
  columns.forEach((col,i)=>{
    near(mean(col),means[i],tol[i]);
    for(const lag of [1,256])near(corr(col.slice(lag),col.slice(0,-lag)),0,.09);
  });
  near(corr(columns[2],columns[3]),6/Math.PI*Math.asin(.5*.3/2),.07);
});
