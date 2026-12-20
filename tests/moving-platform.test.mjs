import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as lib from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {computeOrbitAnalysis} from '../public/orbit-analysis.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';
import {geoAnchor,locationAt,normalizeGeometry,movingStation} from '../public/geography.mjs';
import {downlinkReader,inspectPass} from '../public/studio-link-pass.mjs';
import {bestLink,flight,makeSites} from '../public/engineering-orbit.mjs';
import {newEngineering,runMission} from '../public/engineering-mission.mjs';
import {assignMissionPoint} from '../public/engineering-settings.mjs';
import {readPlatform} from '../public/pnt-model.mjs';
import {makePoseReader} from '../public/pnt-pose.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {coverageInputs} from '../public/definitions.mjs';

const start=Date.UTC(2026,11,15),end=start+1800000,at=t=>start+1000*t;
const gap=[at(611.5),at(613.25)],gaps=[gap];
const geometry=normalizeGeometry({kind:'route',vertices:[[179.94,17.1,.005,start],[-179.95,17.13,.006,end]],
  attitude:[[start,350,3,-5],[end,10,-2,6]],mountM:[4.2,-1.3,12],gaps});
const station={id:'vessel',label:'Research ship',geometry,...geoAnchor(geometry)};
const ra=(lib.gstime(new Date(start))*180/Math.PI+180)%360;
const record=createVehicle({kind:'ideal',epoch:start,id:'3000000123',name:'Civil relay',perigeeKm:35786,
  inclination:0,raan:ra,anomaly:0,propagator:'two-body'},lib);
const source='point:'+station.id,to='sat:'+record[0];
const project=createScenario({start,end,records:[record],targets:[station],selectedId:record[0],lab:{nodes:[
  {id:'contact',name:'Horizon',op:'access',type:'condition',refs:{from:source,to},params:{mask:10}},
  {id:'front',name:'Bow',op:'axis',type:'vector',refs:{object:source},params:{frame:'FRD',axis:'x'}}
]},coverageDefinitions:[{id:'mobile',targetIds:[station.id],settings:{mask:10}}]});
const p=importScenario(exportScenario(project,{includePrivate:true}));
const peak=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
const spans=rows=>rows.map(({start,end})=>[start,end]);

test('Earth-fixed deck axes, slung antenna position and velocity vs Orekit WGS84 and SciPy',async()=>{
  const {rows}=JSON.parse(await readFile(new URL('../validation/mobile-platform-orekit.json',import.meta.url),'utf8'));
  let positionM=0,speedMps=0,axis=0;
  for(const x of rows){
    const q=movingStation(p.targets[0],at(x.t),lib,true);
    axis=Math.max(axis,peak(q.body.flat(),x.axes.flat()));
    positionM=Math.max(positionM,peak(['x','y','z'].map(k=>1000*q.fixed[k]),x.positionM));
    speedMps=Math.max(speedMps,peak(q.rate.map(v=>v*1000),x.velocityMps));
  }
  console.log('Peak absolute component error',JSON.stringify({positionM,speedMps,axis}));
  assert.ok(axis<1e-10&&positionM<1e-5&&speedMps<1e-5);
  const pr=readPlatform({point:station},start,lib);
  const pose=makePoseReader({object:{point:station},read:pr,start,lib,pose:{mode:'studio'}});
  assert.equal(pr(612),null);
  assert.ok(peak(pose(30).axes[1],rows[0].axes[0])<1e-10);
});

test('Sub-step gaps survive project, access, Workbench frames, named coverage and mask trades',()=>{
  const spansExpected=[[start,gap[0]],[gap[1],end]];
  assert.deepEqual(p.targets[0].geometry,geometry);
  assert.equal(locationAt(station,gap[0]),null);assert.ok(locationAt(station,gap[1]));
  assert.equal(movingStation(station,at(612),lib,true),null);
  const graph=buildGraph(p),e=createEvaluator({project:p,objects:graph.objects,library:lib});
  assert.equal(e.at('front',at(612)),null);
  assert.ok(peak(e.at('front',at(490)),e.axes(source,'FRD',at(490))[0])<1e-9);
  assert.deepEqual(spans(e.intervalSets('contact',60).yes),spansExpected);
  assert.deepEqual(spans(e.intervalSets('contact',60).known),spansExpected);
  assert.deepEqual(spans(computeOrbitAnalysis(record,station,start,10,lib,end).access),spansExpected);
  const result=computeCoverage(coverageInputs(p),lib);
  assert.deepEqual(spans(result.targets[0].intervals),spansExpected);
  const study=solveLabTrade(p,{dimensions:[{node:'contact',key:'mask',values:[5,80]}],
    metrics:[{node:'contact',stat:'duration',direction:'max'}],stepSeconds:60,minValid:99.9},lib);
  assert.equal(study.rows[0].m0,1798.25);assert.equal(study.rows[1].m0,0);
});

test('Civil terminal link, motion, antenna orientation, service events and RF gaps stay consistent',()=>{
  const spec={clock:'simultaneous',frequencyMHz:2200,rxMHz:2200,rxAntenna:{model:'horn',law:'local',mountOffDeg:15}};
  const ctx={record,station,lib,start,end};
  const read=downlinkReader(spec,ctx);
  const plain=structuredClone(station);delete plain.geometry.attitude;
  const neutral=downlinkReader(spec,{...ctx,station:plain});
  const config=newEngineering(p,record[0]);
  config.setup.hardware='reference';
  config.operations.timing.keepEvery=1;
  const s=assignMissionPoint(p,config,'stations',station.id);
  const sites=makeSites([s],p.targets);
  const orbit=flight(record,lib);
  const t=at(150),mobile=read(t),level=neutral(t);
  console.log('Mount comparison',JSON.stringify({rxOff:mobile.rxOff,levelOff:level.rxOff,rxGainDbi:mobile.rxGainDbi,levelGainDbi:level.rxGainDbi}));
  assert.ok(Math.abs(mobile.rxOff-level.rxOff)>1);
  assert.ok(Math.abs(mobile.rxGainDbi-level.rxGainDbi)>.01);
  const engineering=bestLink(sites,orbit.at(t));
  assert.ok(Math.abs(engineering.rangeKm-mobile.rangeKm)<1e-7);
  assert.ok(Math.abs(engineering.rateMps-mobile.radialKmS*1000)<1e-5);
  assert.equal(read(at(612)),null);assert.equal(bestLink(sites,orbit.at(at(612))),null);
  assert.deepEqual(spans(inspectPass(spec,ctx).access),[[start,gap[0]],[gap[1],end]]);
  const shifted=inspectPass({...spec,clock:'transmit'},ctx).access;
  assert.ok(gap[0]-shifted[0].end>100&&gap[0]-shifted[0].end<140);
  assert.ok(gap[1]-shifted[1].start>100&&gap[1]-shifted[1].start<140);
  const report=runMission(p,config,lib);
  assert.ok(report.samples.some(x=>x.station==='Research ship'));
  const lost=report.samples.find(x=>x.tS===611.5);
  assert.ok(lost&&!lost.station);
  assert.equal(report.samples.find(x=>x.tS===613.25)?.station,'Research ship');
});
