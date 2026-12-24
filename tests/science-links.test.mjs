import assert from 'node:assert/strict';
import test from 'node:test';
import * as library from 'satellite.js';
import {newEngine,buildGraph} from '../public/lab-engine.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createScenario,validateScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {analyzeTables,sampleBlock,tableLayout,chunkFor} from '../public/automation-reports.mjs';
import {computeAnalysis,freshness} from '../public/science-execution.mjs';
import {withDefinition,freshScience,withRun,outputFile} from '../public/science-model.mjs';
import {linkOutput,detached} from '../public/science-publish.mjs';
import {linkReviewSignature,workbenchRequestKey,rawWorkbenchRequestKey} from '../public/science-links.mjs';

const start=Date.UTC(2026,0,1),signal=new AbortController().signal,maxBytes=1024*1024;
const node=(p,id)=>p.lab.nodes.find(n=>n.id===id);
const source=()=>createScenario({start,end:start+60000,lab:{nodes:[
  makeNode('power','constant',{params:{value:10,unit:'W'}}),
  makeNode('unrelated','constant',{params:{value:0,unit:'W'}})
]}});
const request=id=>({id,stepSeconds:10});
const keysFor=p=>{
  const graph=buildGraph(p);
  return freshness(req=>workbenchRequestKey(p,graph,req));
};

// Run the real native solver and typed transform in process. No Python,
// user workspace, origin permissions, timers or live catalog required.
async function publish(project,id='readout',from='power',constant=false){
  const analysis='copy-'+id;
  const definition={id:analysis,name:analysis,version:1,engine:'transform',
    inputs:[{id:'workbench',request:request(from)}],spec:{version:1},outputs:[{id:'values'}]};
  const model=withDefinition(project.science??freshScience(),definition);
  const d=model.definitions.find(n=>n.id===analysis),keys=keysFor(project);
  const stage=await computeAnalysis(model,d,{keys,signal,limits:{bufferBytes:maxBytes,outputBytes:maxBytes},
    guard(){},progress(){},revision:'synthetic',
    request(req){
      const result=newEngine(library).run(project,req);
      const table=tableLayout(result,result.run??{revision:'test',start,epoch:start});
      const {rows,quality}=sampleBlock(result,table);
      return {table,total:rows.length,chunks:[chunkFor(rows,0,quality)]};
    },
    async transform(sources,spec){
      const chunks=[];
      const {table,total}=await analyzeTables({type:'transform',sources,spec},m=>{if(m.chunk)chunks.push(m.chunk)});
      return {table,total,chunks};
    }});
  project=validateScenario({...project,science:withRun(model,stage)});
  const file=outputFile(project.science,stage.run,'values');
  const column=file.table.columns.find(c=>c.unit==='W').id;
  const options={id,name:id,output:'values',column,...(constant?{row:1}:{interpolation:'linear',gapSeconds:15})};
  return (await linkOutput(project,stage.run,options,{keys:keysFor(project),signal,maxBytes})).project;
}
function state(project,id='readout'){return buildGraph(project).items.get(id).scienceState}
async function refreshReview(project,id){
  const {scienceLink,name}=node(project,id);
  const run=project.science.runs.find(r=>r.id===scienceLink.runId);
  return (await linkOutput(project,run,{id,name,...scienceLink},{keys:keysFor(project),maxBytes,signal,replace:true})).project;
}

test('live series and constant retain their source and reject stale values before report cache reuse',async()=>{
  let p=await publish(source());
  p=await publish(p,'sample','power',true);
  p.lab.nodes.push(makeNode('twice','expression',{params:{formula:'a+b'},refs:{a:'readout',b:'readout'}}));
  p=importScenario(exportScenario(p,{includePrivate:true}));
  const g=buildGraph(p),r=request('twice'),engine=newEngine(library);
  assert.equal(state(p),'current');
  assert.equal(state(p,'sample'),'current');
  assert.deepEqual(g.items.get('readout').scienceDependencies,['power']);
  assert.equal(engine.run(p,{id:'sample',mode:'at'}).value,10);
  assert.equal(engine.run(p,r).series[0].values[0],20);
  assert.ok(engine.run(p,r).stats.reused>0);
  const before=workbenchRequestKey(p,g,r);
  assert.ok(before);
  node(p,'unrelated').params.value=40;
  assert.equal(state(p),'current');
  assert.equal(engine.run(p,r).series[0].values[0],20);
  node(p,'power').params.value=11;
  const changed=buildGraph(p);
  assert.equal(changed.items.get('readout').scienceState,'stale');
  assert.equal(workbenchRequestKey(p,changed,r),null);
  assert.equal(rawWorkbenchRequestKey(p,changed,r),before);
  assert.throws(()=>engine.run(p,r),{code:'STALE'});
  assert.throws(()=>engine.run(p,{id:'sample',mode:'at'}),{code:'STALE'});
  assert.equal(engine.run(p,{id:'unrelated',mode:'at'}).value,40);
  assert.equal(state({...p,science:undefined}),'unavailable');
  assert.throws(()=>engine.run({...p,science:undefined},r),{code:'STALE'});
  const frozen=detached(detached(p,'readout'),'sample');
  delete frozen.science;
  assert.equal(engine.run(validateScenario(frozen),r).series[0].values[0],20);
  assert.equal(engine.run(frozen,{id:'sample',mode:'at'}).value,10);
});

test('link review changes cross native requests without invalidating numerical keys',async()=>{
  let p=await publish(await publish(source()),'sink','readout');
  const {analysis,column}=node(p,'readout').scienceLink;
  const upstream=p.science.definitions.find(d=>d.id===analysis);
  const original=workbenchRequestKey(p,buildGraph(p),request('sink'));
  const reviewed=node(p,'sink').scienceLink.review;
  assert.equal(state(p,'sink'),'current');
  assert.deepEqual(new Set(buildGraph(p).items.get('sink').scienceDependencies),new Set(['readout','power']));
  upstream.checks=[{output:'values',column,expected:20}];
  assert.equal(state(p),'stale');
  assert.equal(state(p,'sink'),'stale');
  p=await refreshReview(p,'readout');
  assert.equal(state(p),'current');
  assert.equal(state(p,'sink'),'stale');
  assert.deepEqual(node(p,'readout').scienceLink.failedDependencies,[analysis]);
  assert.notEqual(linkReviewSignature(p,node(p,'sink').scienceLink.analysis,buildGraph(p)),reviewed);
  p=await refreshReview(p,'sink');
  assert.equal(state(p,'sink'),'current');
  assert.equal(workbenchRequestKey(p,buildGraph(p),request('sink')),original);
  assert.equal(p.science.runs.length,2);
});

test('materialization tampering and missing producer data fail closed without disabling frozen evidence',async()=>{
  const p=await publish(source(),'sample','power',true);
  const engine=newEngine(library),read=project=>engine.run(project,{id:'sample',mode:'at'});
  for(const edit of [
    q=>{node(q,'sample').params.value=900},
    q=>{node(q,'sample').scienceLink.fileDigest='a'.repeat(64)},
    q=>{node(q,'sample').scienceLink.column='changed'},
    q=>{node(q,'sample').scienceLink.row=0},
    q=>{q.science.definitions[0].spec={version:1,select:['power']}},
    q=>{q.science.definitions=[]},
    q=>{q.science.runs=[]}
  ]){
    const changed=structuredClone(p);
    edit(changed);
    assert.throws(()=>read(changed),{code:'STALE'});
  }
  assert.equal(read(p).value,10);
  const malformed=structuredClone(p);
  node(malformed,'sample').scienceLink.unknown='input';
  assert.throws(()=>validateScenario(malformed),/Invalid live scientific binding/);
});

test('a sweep cannot silently reuse a solved value when its native input varies',async()=>{
  const p=await publish(source());
  const sweep=node=>solveLabTrade(p,{stepSeconds:10,dimensions:[{node,key:'value',values:[9,11]}],
    metrics:[{node:'readout',stat:'mean',direction:'max'}],continueOnError:true},library);
  const rows=sweep('power').rows;
  assert.equal(rows.length,2);
  for(const row of rows){
    assert.ok(row.partial);
    assert.match(row.error,/input power varied/);
    assert.equal(row.m0??null,null);
  }
  for(const row of sweep('unrelated').rows)assert.equal(row.m0,10);
});
