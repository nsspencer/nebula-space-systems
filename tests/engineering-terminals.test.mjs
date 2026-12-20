import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSites} from '../public/engineering-orbit.mjs';
import {groundDefaults,groundService,outagePlan,stationArchive,terrainProfile} from '../public/engineering-ground.mjs';

const epoch=Date.UTC(2026,11,15),rad=Math.PI/180;
const site=id=>({id,latDeg:0,lonDeg:0,heightKm:0,maskDeg:0});
function fixture(options={},terminals=[site('A')],duration=3600){
  const conditions={...groundDefaults(),weather:false,outages:false,...options};
  const c={operations:{conditions,requests:{stopS:0},network:{downlinkMbps:10}}};
  const sites=makeSites(terminals);
  const run=saved=>groundService(c,sites,epoch,duration,saved);
  return {run,sites,c};
}
// At the equator and prime meridian, ECEF axes are up, east and north.
function look(az=0,el=90,rangeKm=1000){
  const horizontal=rangeKm*1000*Math.cos(rad*el);
  return {position:[6378137+rangeKm*1000*Math.sin(rad*el),horizontal*Math.sin(rad*az),horizontal*Math.cos(rad*az)],
    velocity:[0,7600,0],axes:[[1,0,0],[0,1,0],[0,0,1]],sunAngleDeg:0,sunProjection:1,sunCross:0};
}
test('azimuth mask interpolates north across the 0° seam and leaves a blocked east-sector view',()=>{
  const g=fixture({},[{...site('A'),horizon:'315:20,45:40,90:45,270:6'}]).run();
  assert.equal(g.select(look(0,29.99),0),null);g.account(5,0,false);
  assert.equal(g.select(look(0,30.01),5).id,'A');g.account(3,0,false);
  assert.equal(g.select(look(90,40),8),null);g.account(5,0,false);
  assert.equal(g.select(look(270,7),13).id,'A');g.account(2,0,false);
  const {metrics,rows}=g.finish([],[]);
  assert.equal(metrics.availableS,5);assert.equal(metrics.terminalBlockedS,10);assert.equal(rows[0].horizonBlockedS,10);
  assert.throws(()=>fixture({},[{...site('B'),horizon:'360:16'}]).run(),/horizon/);
  assert.throws(()=>fixture({},[{...site('B'),horizon:'45:6,45:12'}]).run(),/Duplicate/);
});
test('a tracking speed bound uses the transverse velocity and actual range, and respects the carrier band',()=>{
  const g=fixture({},[{...site('A'),trackDegPerS:.4},{...site('B'),minGHz:8.201}]).run();
  assert.equal(g.select(look(),0),null);g.account(1,0,false);
  const far=g.select(look(0,90,2000),1);g.account(1,0,false);
  assert.equal(far.id,'A');
  assert.ok(Math.abs(far.trackDegPerS-.0038/rad)<1e-12);
  const {rows}=g.finish([],[]);
  assert.equal(rows[0].trackingBlockedS,1);assert.equal(rows[1].bandBlockedS,2);
  assert.throws(()=>fixture({},[{...site('A'),minGHz:9,maxGHz:8}]).run(),/band/);
});
test('slew acquisition survives checkpoint and fleet arbitration previews do not change committed accounting',()=>{
  const {run}=fixture({},[{...site('A'),slewDegPerS:5,bookings:'22-35'}]);
  const g=run(),target=look(0,30);
  assert.equal(g.select(target,0),null);
  const ready=g.nextReadyS;
  assert.ok(Math.abs(ready-12)<=.00101);
  assert.equal(g.select(target,20,[],false).id,'A');
  assert.equal(g.nextReadyS,ready);
  g.account(12,0,false);
  const clone=run(structuredClone(g.checkpoint()));
  for(const s of [g,clone]){
    assert.equal(s.select(target,12).id,'A');s.account(10,0,false);
    assert.equal(s.select(target,22),null);s.account(13,0,false);
    assert.equal(s.select(target,35),null);s.account(12,0,false);
    assert.equal(s.select(target,47).id,'A');s.account(2,0,false);
  }
  const report=g.finish([],[]);
  assert.deepEqual(report,clone.finish([],[]));
  assert.equal(report.metrics.availableS,12);assert.equal(report.metrics.competitionBlockedS,13);assert.equal(report.rows[0].slewS,24);
  assert.deepEqual(g.events,[22,35]);
  assert.throws(()=>fixture({},[{...site('A'),bookings:'60-55'}]).run(),/booked/);
});
test('adaptive coding levels and antenna limits give the independently calculated clear-sky range transitions',()=>{
  const g=fixture({adaptiveLink:true},[{...site('A'),referenceMarginDb:0,peakMbps:6}]).run();
  for(const [range,rate] of [[990,.6],[1400,.3],[1500,.15],[1999,.15],[2001,0]]){
    const x=g.select(look(0,90,range),range);
    assert.equal(x?.rateFactor??0,rate);
    if(x)assert.ok(Math.abs(x.marginDb+20*Math.log10(range/1000))<1e-10);
    g.account(1,rate,!!x);
  }
  const {rows}=g.finish([],[]);
  assert.equal(rows[0].adaptiveReducedS,3);assert.equal(rows[0].marginBlockedS,1);assert.equal(rows[0].weatherCapacityLossMB,0);
  const both=fixture({adaptiveLink:true},[{...site('A'),peakMbps:1},site('B')]).run();
  assert.equal(both.select(look(),0).id,'B');
});
test('weather cycles only on explicit request, preserves hourly offset and changes the physical rate',()=>{
  const {c,run}=fixture({weather:true,adaptiveLink:true,archiveOffsetS:90},[{...site('A'),referenceMarginDb:.05}],15000);
  c.groundArchive={stepS:3600,count:2,startUtc:new Date(epoch).toISOString(),
    stations:[{...site('A'),rainMm:[10,0],windMps:[0,0],peakMbps:7,horizon:'0:0'}]};
  assert.equal(stationArchive(c.groundArchive)[0].peakMbps,7);
  assert.throws(()=>run(),/cover/);
  c.operations.conditions.repeatHours=3;
  assert.throws(()=>run(),/complete hours/);
  c.operations.conditions.repeatHours=2;
  const g=run();
  assert.deepEqual(g.events,[3510,7110,10710,14310]);
  assert.equal(g.select(look(),0).rateFactor,.5);g.account(2,.5,true);
  assert.equal(g.select(look(),3510).rateFactor,1);
  assert.equal(g.select(look(),7110).rateFactor,.5);
  assert.equal(g.finish([],[]).metrics.weatherCapacityLossMB,1);
});
test('station seed selects the same busy slots across time steps, checkpoints and site subsets',()=>{
  const options={competingPct:40,slotMinutes:1,outageSeed:1234};
  function slots(sites,seed){
    const g=fixture({...options,outageSeed:seed},sites).run(),rows=[];
    for(let t=0;t<3600;t+=60){
      const busy=g.select(look(),t,['A'])===null;
      assert.equal(g.nextReadyS,t+60);
      assert.equal(g.select(look(),t+59.999,['A'])===null,busy);
      rows.push(busy);
    }
    return rows;
  }
  const baseline=slots([site('B')],1234);
  assert.ok(baseline.some(Boolean)&&baseline.some(x=>!x));
  assert.deepEqual(baseline,slots([site('A'),site('B')],1234));
  assert.notDeepEqual(baseline,slots([site('B')],1111));
  assert.throws(()=>fixture({competingPct:1,slotMinutes:0}).run(),/slot length/);
});
test('common-mode repairs affect all stations in the same region, remain stable across alternatives and avoid double counting',()=>{
  const sites=['A','B','C'].map(id=>({...site(id),region:id==='C'?'Other':'Common'}));
  const conditions={...groundDefaults(),weather:false,outages:true,maintenanceHours:0,meanUptimeDays:0,regionalUptimeDays:.01,regionalRepairHours:.05};
  const plan=outagePlan(conditions,sites,86400);
  const intervals=id=>plan.filter(x=>x.station===id).map(x=>[x.startS,x.endS]);
  assert.ok(intervals('A').length>5);
  assert.deepEqual(intervals('A'),intervals('B'));
  assert.notDeepEqual(intervals('B'),intervals('C'));
  assert.deepEqual(plan.filter(x=>x.station==='B'),outagePlan(conditions,[sites[1]],86400));
  const {run}=fixture(conditions,sites.slice(0,2),86400);
  const [t]=intervals('A')[0],g=run();
  assert.equal(g.select(look(),t),null);g.account(1,0,false);
  const {metrics,windows}=g.finish([],[]);
  assert.equal(metrics.regionalOutages,intervals('A').length);
  assert.equal(metrics.outageBlockedS,1);assert.equal(windows.filter(x=>x.visibleS===1).length,2);
});
test('overlapping station outages each accrue exposure and network elapsed time counts once',()=>{
  const {run}=fixture();
  const cp=run().checkpoint();
  cp.windows.push(...[[100,300],[120,160],[125,130]].map(([startS,endS])=>({station:'A',startS,endS,visibleS:0})));
  const g=run(cp);
  for(const t of [125,150,170,300]){g.select(look(),t);g.account(5,0,false);}
  const {windows,metrics}=g.finish([],[]);
  assert.deepEqual(windows.map(w=>w.visibleS),[15,10,5]);assert.equal(metrics.outageBlockedS,15);
  assert.equal(metrics.accessS,metrics.availableS+metrics.outageBlockedS);
});
test('the lease and active-time tariff are additive, prorated and idempotent, including inactive transmitters',()=>{
  const g=fixture({leaseUsdPerDay:10,usageUsdPerMin:1.5},[
    {...site('A'),extraLeaseUsdPerDay:4,extraUsageUsdPerMin:.5},site('B')],43200).run();
  g.select(look(),0);g.account(90,1,true);g.select(look(),90);g.account(5,1,false);
  const transfers=[{station:'A',mb:3}];
  const {metrics,rows}=g.finish([],transfers);
  assert.equal(metrics.leaseCostUsd,12);assert.equal(metrics.usageCostUsd,3);assert.equal(metrics.groundCostUsd,15);
  assert.equal(rows[0].groundCostUsd,10);assert.equal(rows[1].groundCostUsd,5);
  assert.deepEqual(g.finish([],transfers).metrics,metrics);
});
test('the terrain model matches an independent Earth-centered sight vector and handles local refraction',()=>{
  const grid={bearings:4,distancesM:[1000,20000],elevationsM:[100,100,150,310,100,100,300,100,100]};
  for(const k of [1,4/3]){
    const profile=terrainProfile(grid,10,k);
    const r=6371000*k,theta=1000/r;
    const east=Math.atan2((r+310)*Math.cos(theta)-(r+110),(r+310)*Math.sin(theta))/rad;
    assert.ok(Math.abs(profile[1][1]-east)<1e-9);
    assert.equal(profile[3][1],0);
  }
  assert.ok(terrainProfile(grid,10,4/3)[2][1]>terrainProfile(grid,10,1)[2][1]);
  assert.throws(()=>terrainProfile({...grid,elevationsM:[1]},10),/terrain/);
  const {run,c}=fixture({terrainMask:true},[{...site('A'),terrainAntennaM:10}]);
  assert.throws(()=>run(),/terrain samples/);
  c.groundArchive={stations:[{...site('A'),terrain:grid}]};
  const g=run();
  assert.equal(g.select(look(90,10),0),null);g.account(15,0,false);
  assert.equal(g.select(look(270,10),15).id,'A');g.account(8,0,false);
  const {rows}=g.finish([],[]);
  assert.equal(rows[0].terrainBlockedS,15);
  assert.ok(rows[0].maxTerrainDeg>11&&rows[0].maxTerrainDeg<12);
  c.groundArchive.stations[0].lonDeg=1;
  assert.throws(()=>run(),/displaced/);
  c.operations.conditions.terrainMask=false;
  assert.equal(run().select(look(90,10),0).id,'A');
});
test('a protected antenna avoids wind stow without bypassing the rain threshold',()=>{
  const {run,c}=fixture({weather:true},[{...site('A'),windProtected:true}]);
  c.groundArchive={stepS:3600,count:1,startUtc:new Date(epoch).toISOString(),
    stations:[{...site('A'),windMps:[50],rainMm:[0]}]};
  assert.equal(run().select(look(),0).id,'A');
  c.groundArchive.stations[0].rainMm[0]=100;
  c.operations.conditions.fadeLimitDb=.5;
  assert.equal(run().select(look(),0),null);
});
test('legacy conditions preserve the exact original summary and terminal columns',()=>{
  const c={operations:{conditions:{enabled:true,weather:false,outages:false},requests:{stopS:0}}};
  const g=groundService(c,makeSites([site('A')]),epoch,60);
  g.select(look(),0);g.account(60,0,false);
  const {metrics,rows}=g.finish([],[]);
  assert.deepEqual(Object.keys(metrics),['accessS','availableS','outageBlockedS','weatherBlockedS','divertedS','activeStations',
    'weatherCapacityLossMB','wetLinkS','stationOutages','worstDayPct','daysWithRequests','unresolvedProducts']);
  assert.deepEqual(Object.keys(rows[0]),['station','latDeg','lonDeg','visibleS','outageOverlapS','windOverlapS','fadeOverlapS',
    'usedS','wetS','peakFadeDb','weatherCapacityLossMB','sentMB']);
});
