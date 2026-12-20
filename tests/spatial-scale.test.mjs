import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {shellRecords} from '../public/trades.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {linkField} from '../public/studio-links.mjs';
import {computeCoverage,intersect} from '../public/coverage.mjs';
import {coverageCellGrid,coverageInputs} from '../public/definitions.mjs';
import {rideState,satelliteRecord} from '../public/astro.mjs';

const start=Date.UTC(2026,3,1),pointId='point:home';
function scenario(duration=600000,count=2){
  const records=shellRecords({planes:1,perPlane:count,altitudeKm:600,inclination:53,phase:10,
    propagator:'two-body'},start,lib,new Set(),256);
  const p=createScenario({start,end:start+duration,records,targets:[{id:'home',latitude:0,longitude:0,label:'Home'}],
    coverageDefinitions:[{id:'base',settings:{grid:{spacing:10,mode:'sampled'},stepSeconds:60,mask:5,
      assets:records.map(r=>({id:'sat:'+r[0]}))}}]});
  const assetId='sat:'+records[0][0],refs={from:pointId,to:assetId};
  p.lab={nodes:[],grids:[]};
  p.lab.nodes.push(makeNode('seen','access',{refs,params:{mask:5}}),
    makeNode('strict','access',{refs,params:{mask:15}}),makeNode('up','elevation',{refs}));
  p.lab.grids.push({id:'service',name:'Service',coverageId:'base',component:'seen',pointId,assetId,
    constraints:'replace',assets:'any',stat:'duration',space:'mean',stepSeconds:60});
  return p;
}
test('Workbench automatically tiles a five-million-sample map and plans a billion-sample session',()=>{
  const p=scenario(86400000,1),engine=newEngine(lib),grid=p.coverageDefinitions[0].settings.grid;
  const request={id:'service',stepSeconds:10};
  const result=engine.run(p,request);
  assert.equal(result.sites.length,648);
  assert.ok(result.stats.tiles>=3);
  assert.ok(result.reduced.value>0);
  // Compare every cell with an untiled evaluator for each half-globe.
  const {objects}=buildGraph(p),e=createEvaluator({project:p,objects,library:lib});
  const direct=sites=>e.spatial('seen',pointId,sites,start,p.end,10,'duration');
  const sites=result.sites.map(({value,...site})=>site);
  assert.deepEqual(result.sites.map(s=>s.value),[...direct(sites.slice(0,324)),...direct(sites.slice(324))]);
  assert.equal(engine.run(p,request).stats.reused,1);
  grid.spacing=.5;
  Object.assign(p.lab.grids[0],{stat:'instant',constraints:'inherit'});
  // 259,200 centers × 8,640 brackets. A session defers work until its first frame.
  assert.equal(typeof engine.run(p,{...request,mode:'session'}),'function');
});
test('all three constraint policies match with and without a legacy large-grid flag',()=>{
  const p=scenario(),grid=p.coverageDefinitions[0].settings.grid;
  const field=p.lab.grids[0];
  p.lab.nodes.push(linkField('output','Network mean',{source:field.id}));
  const request={id:field.id,time:start+300000};
  for(const policy of ['replace','inherit','extend']){
    field.constraints=policy;
    if(policy==='extend')field.gate='strict';
    for(const event of [true,false]){
      Object.assign(field,{component:event?'seen':'up',assets:event?'any':'mean'});
      for(const stat of ['instant',event?'duration':'mean']){
        field.stat=stat;
        const read=streamed=>{
          grid.streamed=streamed;
          const engine=newEngine(lib);
          const {sites,reduced,stats}=engine.run(p,request);
          if(streamed)assert.ok(stats.tiles>1);
          const index=sites.findIndex(s=>Number.isFinite(s.value)&&s.value!==0);
          assert.ok(index>=0,[policy,field.component,stat].join('/'));
          const history=engine.run(p,{...request,index,mode:'history'}).history;
          const live=engine.run(p,{...request,id:'output',mode:'at'}).value;
          const at=stat==='instant'?engine.run(p,{...request,mode:'session'}):null;
          return {sites,reduced,history,live,frames:at&&[at(start),at(start+300000)]};
        };
        assert.deepEqual(read(true),read(false),[policy,field.component,stat].join('/'));
      }
    }
  }
});

test('point history and links address a single center of a 25,920,000-cell parent by index and coordinates',()=>{
  const p=scenario(),field=p.lab.grids[0],grid=p.coverageDefinitions[0].settings.grid;
  grid.spacing=.05;
  Object.assign(field,{constraints:'inherit',stat:'instant'});
  const view=coverageCellGrid(grid),index=view.length-3,site=view.at(index);
  const engine=newEngine(lib);
  const byIndex=engine.run(p,{id:field.id,mode:'history',index});
  const bySite=engine.run(p,{id:field.id,mode:'history',site});
  assert.deepEqual(byIndex.site,site);
  assert.deepEqual(byIndex.history,bySite.history);
  assert.equal(bySite.history.length,11);
  assert.throws(()=>engine.run(p,{id:field.id,mode:'history',site:{...site,heightKm:1}}),/locations/);
});

test('standalone Workbench event timelines stay continuous through a 250,000-bracket tile boundary',()=>{
  const p=scenario(25100000,1);
  const {objects}=buildGraph(p),e=createEvaluator({project:p,objects,library:lib});
  const seam=start+25000000;
  const {latitude,longitude}=rideState(satelliteRecord(p.records[0],lib),{latitude:0,longitude:0},seam,lib,null,()=>null);
  const point={latitude,longitude,heightKm:0};
  const fine=e.siteSets('seen',pointId,[point],.1)[0];
  assert.deepEqual(fine.known,[{start,end:p.end}]);
  assert.ok(fine.yes.some(r=>r.start<seam&&r.end>seam));
  assert.deepEqual(fine.yes,e.siteSets('seen',pointId,[point],.2)[0].yes);
});
test('16,200-cell inherited map agrees with direct parent/event intersections across different tiles',()=>{
  const p=scenario(1200000,1),engine=newEngine(lib);
  Object.assign(p.coverageDefinitions[0].settings.grid,{spacing:2,streamed:true});
  const field=p.lab.grids[0];
  field.constraints='inherit';
  const result=engine.run(p,{id:field.id,stepSeconds:3});
  assert.equal(result.sites.length,16200);
  assert.ok(result.stats.tiles>=32);
  const {objects}=buildGraph(p),e=createEvaluator({project:p,objects,library:lib});
  const {cells}=computeCoverage(coverageInputs(p),lib);
  const checks=cells.map((c,i)=>i).filter(i=>i%512===0||i%512===511||cells[i].intervals.length);
  const sets=e.siteSets('seen',pointId,checks.map(i=>cells[i]),3);
  let yes=0,no=0;
  checks.forEach((i,j)=>{
    const duration=intersect(cells[i].intervals,sets[j].yes).reduce((d,w)=>d+w.end-w.start,0);
    assert.equal(result.sites[i].value,duration/1000);
    if(duration)yes++;else no++;
  });
  assert.ok(yes>0&&no>0);
});
