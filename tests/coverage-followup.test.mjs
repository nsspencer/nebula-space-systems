import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {caseFor} from './coverage-stage-fixture.mjs';
import {computeCoverage,coverageReceiver} from '../public/coverage.mjs';
import {streamCoverage} from '../public/coverage-stream.mjs';
import {cellChain,coverageBasis,basisText} from '../public/coverage-stages.mjs';
import {createReport,exportReport,importReport,checkReproduction} from '../public/reports.mjs';
import {stationKey,pathLimits,inspectPathLimits,coverageAssetLimits} from '../public/station-horizon.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {newEngine,reportRows} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';

test('a preflight shows authored and endpoint overrides, terrain age, exclusions and unsupported mobility',()=>{
  const fixed={id:'base',label:'Home',latitude:12,longitude:134};
  const horizon={site:stationKey(fixed),builtUTC:'2026-04-01T00:00:00Z',liftDeg:.3};
  const path=['sat:1','point:base'];
  const p={targets:[fixed],workspace:{constraints:{'sat:1':{maxRangeKm:2800},'point:base':{mask:18,maxRangeKm:1900,horizon}}}};
  const common=pathLimits(p,path,{mask:10,maxRangeKm:2500});
  assert.equal(common.local.elevation,'overridden');
  assert.equal(common.local.range,'overridden');
  assert.equal(common.endpoints[0].range,'overridden');
  assert.equal(common.endpoints[1].range,'inherited');
  assert.match(common.summary,/ETOPO 2022.*0\.3° fixed lift.*60 arcsec.*2026-04-01/);
  const ignored=pathLimits(p,path,{inherit:false,mask:10,maxRangeKm:2500});
  assert.equal(ignored.mask,10);
  assert.equal(ignored.maxRangeKm,2500);
  assert.equal(ignored.endpoints[1].horizon,'ignored');
  assert.match(ignored.summary,/1900 km ignored/);
  fixed.latitude++;
  assert.match(pathLimits(p,path).summary,/Terrain location changed/);
  fixed.geometry={kind:'route'};
  assert.match(pathLimits(p,path).summary,/Fixed terrain profiles unsupported/);
  assert.equal(pathLimits(p,['sat:1','sat:2'],{mask:45}).local.elevation,'ignored');
});
test('a shared RF environment overrides an embedded adaptive link profile in the path preflight',()=>{
  const id='radio-geometry',items=new Map([
    [id,{op:'access',params:{mask:5},refs:{from:'sat:1',to:'point:base','parameter-mask':'user-mask'}}],
    ['radio-rate',{op:'downlinkRate',params:{minElevation:12},refs:{rfEnvironment:'atmosphere'},downlink:{rfEnvironment:{terrain:false}}}],
    ['atmosphere',{hardware:{rfEnvironment:{terrain:true}}}]
  ]);
  const g={items,lab:{nodes:[]},walk:()=>new Set([id])};
  const inspect=()=>inspectPathLimits({},g,id)[0].summary;
  assert.match(inspect(),/RF profile 12° floor.*RF horizon.*Time-varying mask/);
  delete items.get('atmosphere').hardware.rfEnvironment;
  assert.doesNotMatch(inspect(),/RF horizon/);
});
test('steering target limits stay local to that site while relay endpoints keep their saved range',()=>{
  const nodes=[{id:'mount',name:'Camera',device:{target:'point:base'}},
    {id:'mount-visible',params:{mask:3,maxRangeKm:3180}},
    {id:'mount-horizon',params:{site:''}},
    {id:'relay-hop1-geometry',name:'Relay',op:'access',owner:'relay',
      refs:{from:'sat:1',to:'point:base'},params:{mask:7,maxRangeKm:3000}}];
  const project={targets:[{id:'base',label:'Home'}],lab:{nodes},
    workspace:{constraints:{'point:base':{mask:8,maxRangeKm:2100}}}};
  const [device,hop]=coverageAssetLimits(project,[{sensorId:'mount',chainId:'relay'}],5);
  assert.match(device,/device floor 3° overridden.*3180 km.*Manual profile.*only at Home/);
  assert.doesNotMatch(device,/2100 km/);
  assert.match(hop,/8°.*2100 km.*3000 km overridden/);
});
test('a required group using a single vote is distinguished from individual sensor counts',()=>{
  const result={targets:[{}],cells:[],start:0,end:10000,missingMs:0,
    settings:{assets:[{id:'pod',grouped:true}],countBy:'sensor',requiredCount:2,
      sensor:{groups:[{id:'pod',name:'Pair',members:['a','b']}],requirements:[{name:'Pair',ids:['a','b']}]}}};
  const basis=coverageBasis(result);
  assert.deepEqual(basis.grouped,[{id:'pod',name:'Pair',ids:['a','b']}]);
  assert.match(basisText(basis),/2 simultaneous distinct sensors.*one from each of Pair.*One vote per collapsed group \(Pair\)/);
});
test('an asset filtered out by pointing remains in the cell trace after worker transfer and archived replay',async()=>{
  const {delivery,deliveryTerminals,...settings}=caseFor(false);
  const input={...settings,attitude:'nadir',halfCone:0.1};
  const result=computeCoverage(input,lib);
  const large={...input,grid:{...input.grid,spacing:0.2,mode:'sampled'}};
  const receiver=coverageReceiver(large);
  await streamCoverage(large,lib,{store:null,tileSize:171,onPacket:packet=>receiver.append(structuredClone(packet))});
  assert.equal(receiver.cells.length,12000);
  const filtered=receiver.cells.find(s=>s.stageLosses&&!s.contributors.length);
  assert.ok(cellChain(result,filtered).assets.some(a=>a.durationMs.geometric>0&&!a.durationMs.pointing&&!a.durationMs.eligible));
  const index=result.cells.findIndex(s=>s.stageLosses&&!s.contributors.length);
  assert.ok(index>=0);
  const trace=cellChain(result,result.cells[index]);
  assert.ok(trace.assets.some(a=>a.durationMs.geometric>0&&!a.durationMs.pointing&&!a.durationMs.eligible));
  assert.equal(trace.opportunities.length,0);
  const frozen=exportReport(createReport('Pointing losses',input,result),{includePrivate:true});
  const saved=importReport(frozen).result;
  assert.deepEqual(cellChain(saved,saved.cells[index]),trace);
  const previous=structuredClone(saved.cells[index]);
  delete previous.stageLosses;
  assert.deepEqual(checkReproduction(previous,saved.cells[index]),{matches:true,exact:false,mismatch:''});
  const tampered=JSON.parse(frozen);
  tampered.report.result.cells[index].stageLosses[0][2]=1e9;
  assert.throws(()=>importReport(JSON.stringify(tampered)),/loss durations/);
});
for(const polar of [false,true])test((polar?'polar':'dateline')+' image sources reconcile to each voter and reference points stay outside the area',()=>{
  const result=computeCoverage(caseFor(polar),lib);
  assert.equal(cellChain(result,result.targets[0]).population,'Reference only');
  const frames=result.cells.flatMap(c=>cellChain(result,c).images);
  assert.ok(frames.length);
  for(const image of frames){
    assert.equal(image.source?.id,image.assetId);
    assert.equal(image.source.satId,image.satId);
    if(image.start!=null)assert.ok(image.start>=image.source.start&&image.end<=image.source.end);
  }
  const one={...result,cells:result.cells.slice(0,1),settings:{...result.settings,grid:{mode:'sampled'}}};
  assert.equal(coverageBasis(one).timing,'Refined events');
});
test('Workbench grid export identifies the effective parent voting, analysis population and missing-data policy',()=>{
  const {records,targets,start,end,grid,requiredCount}=caseFor(false);
  const p=createScenario({records,targets,start,end,
    coverageDefinitions:[{id:'base',settings:{grid,requiredCount,mask:15,stepSeconds:5}}]});
  const assetId='sat:'+records[0][0],pointId='point:mark',refs={from:pointId,to:assetId};
  const field={id:'study',name:'Output',coverageId:'base',component:'seen',pointId,assetId,
    constraints:'inherit',assets:'any',space:'mean',stat:'coverage',stepSeconds:5};
  p.lab={nodes:[makeNode('seen','access',{refs,params:{mask:15}})],grids:[field]};
  const engine=newEngine(lib);
  const run=()=>engine.run(p,{id:'study',stepSeconds:5});
  const a=run(),rows=reportRows(a);
  assert.match(a.coverageBasis,/120 cells.*Full cell area weights.*Inherit.*≥2 simultaneous distinct spacecraft.*full window/);
  assert.equal(rows[0].at(-1),'coverage_basis');
  assert.ok(rows.slice(1).every(row=>row.at(-1)===a.coverageBasis));
  field.constraints='replace';
  const b=run();
  assert.match(b.coverageBasis,/Parent vote and access constraints ignored/);
  assert.doesNotMatch(b.coverageBasis,/≥2/);
});
