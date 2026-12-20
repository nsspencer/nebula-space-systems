import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {meridianStudy} from '../public/engineering-meridian.mjs';
import {createMission,runMission} from '../public/engineering-mission.mjs';
import {groundDefaults} from '../public/engineering-ground.mjs';
import {defaultOperations} from '../public/engineering-settings.mjs';
import {startLedger,dispatch} from '../public/engineering-rehearsal.mjs';
import {planner,planningDefaults,serviceMonths,verificationStore} from '../public/engineering-service.mjs';

const options={compact:true,skipLab:true};
const dryGround=()=>({...groundDefaults(),weather:false,outages:false});
function conflict(){
  const o=defaultOperations(),q=startLedger();
  const job={priority:4,deadlineS:500,closesS:160,exposedS:0};
  q.products=[{status:'ready',remainingMB:8,deadlineS:200,priority:5}];
  q.pending=[0];q.storage=8;
  return {o,q,job,choose:(policy,settings={})=>planner({policy,...settings})(o,q,100,job,true,60,2)};
}

test('scheduler weighs processing, bus limit and reserved time before choosing a deadline',()=>{
  const {o,q,job,choose}=conflict();
  assert.equal(planner(),null);
  assert.equal(planner(planningDefaults()),null);
  assert.throws(()=>planner({policy:'invented'}),/scheduler/);
  assert.throws(()=>planner({horizonS:0}),/scheduler/);
  assert.throws(()=>planner({recorderHighPct:101}),/scheduler/);
  assert.throws(()=>planner({observationWeight:-1}),/scheduler/);
  const urgent=choose('Earliest deadline');
  // 100 seconds to deadline minus 45 processing, 30 reserve, and 8 MB at 2 MB/s.
  assert.equal(urgent.slackS,21);
  assert.equal(urgent.contact,true);
  assert.equal(urgent.observation,false);
  assert.equal(choose('Observe first').observation,true);
  assert.equal(choose('Priority').contact,true);
  job.priority=5;
  assert.equal(choose('Priority').observation,true);
  q.products[0].deadlineS=221;
  assert.equal(choose('Earliest deadline').observation,true);
  o.processing.busMBps=1;
  assert.equal(choose('Earliest deadline').contact,true);
  q.products.unshift({status:'processing',remainingMB:20,priority:99,deadlineS:110});
  q.pending=[0,1];
  const saved=structuredClone(q);
  const next=choose('Earliest deadline');
  assert.equal(next.slackS,38);
  assert.deepEqual(q,saved,'forecast must not mutate queued jobs or order');
});

test('rolling policy replans around lost contact, buffer pressure and charge while retaining command and fault precedence',()=>{
  const {q,o,job}=conflict();
  const decide=planner({policy:'Look ahead'});
  q.products[0].deadlineS=400;
  const run=(charge=90,contact=true,rate=2)=>decide(o,q,100,job,contact,charge,rate);
  assert.equal(run().observation,true);
  assert.equal(run(30).reason,'Charge reserve');
  q.storage=o.processing.recorderMB-1;
  assert.equal(run().reason,'Recorder reserve');
  assert.equal(run(90,false).contact,false);
  assert.equal(run(90,true,0).contact,false);
  q.storage=8;
  q.products[0].deadlineS=185;
  assert.equal(run().contact,true);
  const command={...o.commands[0],enabled:true,startS:99,durationS:20,action:'coast'};
  o.commands=[command];
  assert.equal(dispatch(o,q,100,run()).action,'coast');
  assert.equal(dispatch(o,q,105,{...run(),safe:true}).action,'safe');
  assert.equal(dispatch(o,q,120,run()).action,'downlink');
  q.products[0].status='in transit';
  for(const policy of ['Observe first','Priority','Earliest deadline','Look ahead']){
    const now=planner({policy})(o,q,121,job,true,90,2);
    assert.equal(now.contact,false);
    assert.equal(now.observation,true);
    assert.equal(now.slackS,null);
  }
});

test('monthly service attributes products to the requested UTC month, including leap days and late completions',()=>{
  const epoch=Date.UTC(2027,11,31,23,59,59);
  const sec=t=>(Date.parse(t+'Z')-epoch)/1000;
  const expected=[
    ['2027-12',1,1,1,0,0,0,0,100],
    ['2028-01',2,1,0,1,0,1,0,0],
    ['2028-02',2,2,1,0,1,0,0,50],
    ['2028-03',1,1,0,0,0,0,1,0]
  ];
  const rows=serviceMonths([
    {requestedS:.999,captureS:1.2,receiptS:20,status:'delivered'},
    {requestedS:1,captureS:null,status:'missed'},
    {requestedS:sec('2028-01-31T23:59:59.999'),captureS:sec('2028-02-01T00:00:05'),status:'expired'},
    {requestedS:sec('2028-02-01T00:00:00'),captureS:sec('2028-02-01T00:00:10'),status:'late'},
    {requestedS:sec('2028-02-29T23:59:59.999'),captureS:sec('2028-03-01T00:00:10'),status:'delivered'},
    {requestedS:sec('2028-03-01T00:00:00'),captureS:sec('2028-03-01T00:00:30'),status:'in transit'}
  ],epoch);
  assert.deepEqual(rows.map(r=>[r.month,r.requested,r.captured,r.delivered,r.expired,r.late,r.missed,r.unfinished,r.onTimePct]),expected);
  assert.deepEqual(serviceMonths([],epoch),[]);
});

test('daily and monthly criteria work with scheduler-only or station-only runs, with empty cohorts unavailable',()=>{
  const p=meridianStudy(),c=p.workspace.engineering,o=c.operations;
  o.timing.durationS=1300;
  o.scheduler={...planningDefaults(),policy:'Observe first'};
  const scheduled=runMission(p,c,lib,options);
  assert.ok(scheduled.metrics.requested>0);
  assert.equal(scheduled.metrics.worstDayPct,scheduled.metrics.onTimePct);
  assert.equal(scheduled.metrics.worstMonthPct,scheduled.metrics.onTimePct);
  assert.equal(scheduled.operationsReport.months.length,1);
  delete o.scheduler;
  o.conditions=dryGround();
  const stations=runMission(p,c,lib,options);
  assert.equal(stations.metrics.worstMonthPct,stations.metrics.onTimePct);
  o.requests.startS=1300;
  const idle=runMission(p,c,lib,options);
  assert.equal(idle.metrics.requested,0);
  assert.equal(idle.metrics.worstDayPct,null);
  assert.equal(idle.metrics.worstMonthPct,null);
  assert.deepEqual(idle.operationsReport.months,[]);
});

test('changing ground leases invalidates earlier funding evidence even for a legacy dependency list',()=>{
  const p=meridianStudy(),c=p.workspace.engineering,o=c.operations;
  o.timing.durationS=300;
  o.conditions={...dryGround(),leaseUsdPerDay:35};
  const rule=c.program.requirements.find(x=>x.metric==='programCostUsd');
  Object.assign(rule,{dependsOn:'vehicle program.cost',method:'test',reviewer:'Team',reference:'Estimate',evidenceValue:2e6});
  const run=()=>runMission(p,c,lib,options).review.requirements.find(x=>x.id===rule.id);
  rule.evidenceRevision=run().revision;
  assert.equal(run().status,'pass');
  o.conditions.leaseUsdPerDay=45;
  const revised=run();
  assert.notEqual(revised.revision,rule.evidenceRevision);
  assert.equal(revised.status,'stale');
});

test('column evidence survives an exhausted block, checkpoint, invalid measurements and shared component channels',()=>{
  const rule=metric=>({metric,statistic:'max'});
  const program={requirements:[rule('a'),rule('available')],budgets:[rule('a')],gates:[rule('other')]};
  const vehicle={components:['bus','payload'].map(id=>({id,node:'base',rail:'primary'}))};
  let s=verificationStore(program,vehicle);
  for(let i=0;i<8195;i++){
    s.push({tS:i*.25,dtS:.25,mode:i%2?'Idle':'Survey',available:i%2===0,
      a:i===8192?null:i/3,other:i===8170?1:0,
      sunlightPct:i===1?0:100,blockedPct:i===1?100:i===8193?39:7,
      nodeK_base:i===567?340:300,deviceW_bus:i===8192?22:1,deviceW_payload:i===678?null:5,
      railMarginW_primary:i===1347?-1:3});
    if(i===8191)s=verificationStore(program,vehicle,structuredClone(s.data));
  }
  assert.equal(s.length,8195);
  assert.equal(s.data.blocks.length,2);
  assert.equal(s.data.blocks[0].values.length,3,'repeated metric is stored once');
  assert.equal(s.data.shade,39);
  assert.equal(s.peak('nodeK_base'),340);
  assert.equal(s.peak('deviceW_bus'),22);
  assert.equal(s.peak('deviceW_payload'),null);
  assert.equal(s.peak('railMarginW_primary'),-1);
  const values=[...s.channel('a')];
  assert.equal(values.length,8195);
  assert.ok(Number.isNaN(values[8192].a));
  assert.deepEqual(values[8193],{tS:2048.25,dtS:.25,mode:'Idle',a:8193/3});
  assert.equal([...s.channel('available')][8192].available,1);
  assert.equal([...s.channel('other')][8170].other,1);
});

test('post-checkpoint sparse run reproduces all scored evidence and costs under contact loss and fractional flight boundaries',()=>{
  const p=meridianStudy(),c=p.workspace.engineering,o=c.operations;
  o.timing.durationS=3700;
  o.scheduler={...planningDefaults(),policy:'Look ahead'};
  o.conditions={...dryGround(),leaseUsdPerDay:23,usageUsdPerMin:1.2,competingPct:5};
  o.faults.push({enabled:true,kind:'contact',target:'*',startS:905.125,durationS:85.125,value:0});
  c.signals.filter.smoothingWindowS=600;
  const req=(id,metric,statistic,units,mode='')=>({...c.program.requirements[0],id,metric,statistic,units,mode,
    startS:125.25,endS:3312.25,minValidPct:10,operator:'atMost',limit:1e6});
  c.program.requirements.push(req('NAV-RMS','smoothErrorM','timeWeightedRms','m'),
    req('ENERGY','powerW','integral','Wh'),req('PWR','powerW','max','W','Survey'),
    req('FIX','fix','timeWeightedTruePct','%'));
  const full=runMission(p,c,lib,options);
  assert.ok(full.events.some(e=>e.event==='Scheduler'));
  assert.ok(full.metrics.steps>360);
  assert.ok(full.review.requirements.slice(-4).every(x=>x.valid>0&&x.status==='pass'));
  assert.ok(Math.abs(full.metrics.leaseCostUsd-o.stations.length*23*3700/86400)<1e-10);
  assert.ok(full.metrics.groundCostUsd>full.metrics.leaseCostUsd);
  assert.ok(Math.abs(full.metrics.networkLifeUsd-full.metrics.groundCostUsd*o.environment.designYears*365.25*86400/3700)<1e-8);
  o.timing.keepEvery=73;
  const original=createMission(p,c,lib);
  original.advance(355);
  const checkpoint=structuredClone(original.checkpoint());
  assert.ok(checkpoint.evidence.length>0);
  assert.equal(checkpoint.evidence.length,checkpoint.scoring.index);
  const replay=createMission(p,c,lib,checkpoint);
  while(replay.advance(15)<1){}
  const sparse=replay.finish(options);
  for(const k of ['events','metrics','products','operationsReport','qualification','transfers'])assert.deepEqual(sparse[k],full[k],k);
  assert.deepEqual(sparse.samples,full.samples.filter((row,i)=>i%73===0||i===full.samples.length-1));
  assert.deepEqual(sparse.review.hardware,full.review.hardware);
  for(const key of ['requirements','budgets','gates']){
    const evidence=r=>r.review[key].map(({metric,value,status,tS,valid,validS,totalS})=>({metric,value,status,tS,valid,validS,totalS}));
    assert.deepEqual(evidence(sparse),evidence(full),key);
  }
  assert.equal(sparse.review.manifest.rows,full.metrics.steps);
  assert.equal(sparse.review.manifest.metricSha256,full.review.manifest.metricSha256);
});

test('shared ground receipts update each member’s daily and monthly scores, including deliveries still queued at cutoff',()=>{
  const p=meridianStudy('meridian-network'),c=p.workspace.engineering,o=c.operations;
  Object.assign(o.timing,{durationS:1800,keepEvery:17});
  o.scheduler={...planningDefaults(),policy:'Observe first'};
  o.conditions=dryGround();
  o.network.groundProcessingS=150;
  for(const metric of ['worstDayPct','worstMonthPct'])c.program.requirements.push({...c.program.requirements[0],id:metric,metric});
  const r=runMission(p,c,lib,options),{members,queue,checks}=r.fleet;
  assert.equal(members.length,2);
  assert.ok(queue.some(x=>x.receiptS>o.timing.durationS));
  assert.ok(queue.some(x=>x.waitS>0));
  for(const member of members){
    const received=queue.filter(q=>q.spacecraft===member.spacecraft&&q.receiptS<=o.timing.durationS&&q.receiptS<=q.deadlineS);
    assert.equal(member.delivered,received.length);
    assert.ok(member.requested>0);
    const expected=100*received.length/member.requested;
    for(const metric of ['worstDayPct','worstMonthPct']){
      const daily=checks.find(x=>x.spacecraft===member.spacecraft&&x.metric===metric);
      assert.equal(daily.value,expected,member.name+' · '+metric);
    }
  }
  const primary=members[0];
  for(const row of [r.operationsReport.daily[0],r.operationsReport.months[0]]){
    assert.equal(row.delivered,primary.delivered);
    assert.equal(row.requested,primary.requested);
    assert.equal(row.onTimePct,primary.onTimePct);
    assert.equal(row.unfinished,r.metrics.unresolvedProducts);
  }
  assert.equal(r.samples.at(-1).deliveredMB,r.metrics.deliveredMB);
});
