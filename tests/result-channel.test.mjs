import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {transferFixture} from './published-fixture.mjs';
import {applyActions} from '../public/analysis-api.mjs';
import {registry} from '../public/studio-registry.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {captureRun} from '../public/run-manifest.mjs';
import {publishResultColumn,publishTypedColumn} from '../public/result-channel.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {providerChannel,describeProvider} from '../public/analysis-providers.mjs';
import {chunkFor,sampleBlock,tableLayout} from '../public/automation-reports.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';

const {p,delay,sigma}=transferFixture(),r=registry(p);
const owner='sat:'+p.selectedId,partner='point:station',api=commands=>applyActions(p,{version:1,commands},library);
test('one catalog lists new fields and prior studies, scripts bind the exact field chosen by the GUI',()=>{
  const entries=api([{action:'providers',owner,partner}]).responses[0];
  for(const id of [delay,sigma])assert.ok(entries.some(d=>d.id===id));
  assert.equal(new Set(entries.map(d=>d.key)).size,entries.length);
  assert.ok(entries.every(d=>d.type&&d.behavior&&d.revision&&d.interpolation&&Number.isFinite(d.start+d.end)));
  const choice=entries.find(f=>f.operation==='range'&&f.key.startsWith('field:'));
  assert.ok(choice);
  const {project}=api([{action:'bindQuantity',owner,partner,id:'measuredRange',key:choice.key}]);
  const obj=project.lab.nodes.find(n=>n.id==='measuredRange');
  assert.deepEqual(obj.refs,{from:owner,to:partner});
  assert.equal(obj.op,'range');
});
const data=[['Offset','Time delay'],[1,3],[0,0],[2,null],[4,5],[4,5],[5,7]];
const source={title:'Link history',metadata:{run:captureRun(p,r.graph,delay,{})},units:['s','ms'],data};
const options={scale:'seconds',column:1,id:'sampled',interpolation:'linear'};
test('freeze raw values with nested provenance, preserve holes, exact zero and interpolation across save and reopen',async()=>{
  const result=publishResultColumn(p,source,options);
  const {project}=await unpackProject((await packProject(result.project,{includePrivate:true})).blob);
  const frozen=registry(project).provider('sampled');
  assert.equal(frozen.behavior,'frozen samples');
  assert.equal(frozen.unit,'ms');
  assert.equal(JSON.parse(project.lab.publications[frozen.revision].inputs).run.revision,source.metadata.run.revision);
  const engine=newEngine(library),at=s=>engine.run(project,{mode:'at',id:'sampled',time:p.start+s*1000}).value;
  assert.deepEqual([0,.5,1,1.5,2,3,4,4.5,6].map(at),[0,1.5,3,null,null,null,5,6,null]);
  assert.equal(p.lab.nodes.find(n=>n.id==='sampled'),undefined);
});
test('no silent coercion, unit substitution, duplicate-time averaging or zero filling',()=>{
  const publish=(opts={},rows=data)=>publishResultColumn(p,{...source,data:rows},{...options,...opts});
  assert.throws(()=>publish({unit:'s'}),/original unit/);
  assert.throws(()=>publish({},[...data,[1,11]]),/Conflicting/);
  assert.throws(()=>publish({},[...data,[12,'nominal']]),/Non-numeric/);
  assert.throws(()=>publish({scale:'utc'}),/Invalid time/);
  const {project}=publish({scale:'constant',row:1});
  assert.equal(registry(project).provider('sampled').behavior,'frozen value');
  assert.equal(newEngine(library).run(project,{id:'sampled',mode:'at',time:p.end}).value,0);
});

const typed={
  table:{time:'utc',revision:'observations-1',columns:[
    {id:'utc',type:'time',unit:'ms',qualityColumn:'clockFlag'},
    {id:'signal',name:'Component',unit:'km',type:'number',frame:'GCRF',qualityColumn:'state'},
    {id:'state',type:'text'},{id:'clockFlag',type:'text'}]},
  chunks:[
    chunkFor([[p.start,0,'valid'],[p.start+1000,90,'excluded']],0),
    chunkFor([{utc:p.start+2000,signal:8},{utc:p.start+3000,signal:9},{utc:p.start+4000,signal:12}],2,
      [{signal:'excluded'},[null,'missing']])
  ]
};
const publish=(args={},source=typed)=>publishTypedColumn(p,{args:{column:'signal',id:'observed',...args},source,
  origin:'mission-1',historical:true});

test('paged publication preserves masked finite cells, true zero, provenance and frames in derived reports and portable projects',async()=>{
  const result=await publish({interpolation:'linear'});
  assert.equal(result.rows,5);
  result.project.lab.nodes.push(makeNode('doubled','formula',{refs:{a:'observed'},params:{formula:'a * 2',unit:'km'}}));
  const {project}=await unpackProject((await packProject(result.project,{includePrivate:true})).blob);
  const source=JSON.parse(project.lab.publications[result.revision].inputs).run;
  assert.equal(source.revision,typed.table.revision);
  assert.equal(source.scenarioRevision,'mission-1');
  assert.equal(source.historical,true);
  const engine=newEngine(library);
  for(const id of ['observed','doubled']){
    const read=s=>engine.run(project,{id,mode:'at',time:p.start+s*1000});
    assert.equal(read(0).value,0);
    assert.equal(read(1.5).quality,'excluded');
    assert.equal(read(2.5).value,null);
    assert.equal(read(2.5).quality,undefined);
    const report=engine.run(project,{id,stepSeconds:1,block:{count:5,offset:0}});
    const [series]=report.series;
    assert.deepEqual(series.values,[0,null,null,null,id==='observed'?12:24]);
    assert.deepEqual(series.excluded,[[1,3]]);
    assert.equal(series.provenance.valid,2);
    assert.equal(series.provenance.missing,1);
    assert.equal(series.provenance.excluded,2);
    const table=tableLayout(report,{revision:'report-1'});
    assert.equal(table.columns[1].unit,'km');
    assert.equal(table.columns[1].frame,'GCRF');
    const {rows,quality}=sampleBlock(report,table);
    assert.equal(rows[0][1],0);
    assert.equal(quality[1][id],'excluded');
    assert.equal(quality[2][id],'excluded');
    assert.equal(quality[3],undefined);
  }
});
test('masked constants, conflicting masks and unavailable clocks cannot silently become valid measurements',async()=>{
  await assert.rejects(publish({row:1}),/no numeric value/);
  await assert.rejects(publish({row:3}),/no numeric value/);
  const {project}=await publish({row:0});
  assert.equal(newEngine(library).run(project,{id:'observed',mode:'at',time:p.start}).value,0);
  assert.equal(registry(project).provider('observed').frame,'GCRF');
  const other=publishResultColumn(project,{...source,units:['s','km'],frames:['','ITRF']},{...options,id:'other'});
  other.project.lab.nodes.push(makeNode('mismatch','expression',{refs:{a:'observed',b:'other'},
    params:{formula:'a + b',unitPolicy:'checked',unit:'km'}}));
  assert.throws(()=>registry(other.project),/Coordinate frames differ/);
  const page=(row,flag)=>publish({},{...typed,chunks:[chunkFor([row],0,[flag])]});
  await assert.rejects(page([p.start,0,'valid'],{signal:'excluded'}),/conflicting quality/);
  await assert.rejects(page([p.start,0,null,'missing']),/Unavailable clock/);
  await assert.rejects(page([p.start,null,'valid']),/Non-numeric/);
  await assert.rejects(publish({},{...typed,chunks:[chunkFor([[p.start,0,'excluded'],[p.start,0,'missing']],0)]}),/Conflicting/);
});
test('external provider editing preserves masked samples without permitting a numeric excluded value',()=>{
  const spec={id:'external',kind:'series',source:'Fixture',revision:'one',unit:'km',from:p.start,until:p.end,
    samples:[[p.start,0],[p.start+1000,null],[p.start+2000,null,'excluded']]};
  assert.deepEqual(describeProvider(providerChannel(spec)).samples,spec.samples);
  assert.throws(()=>providerChannel({...spec,samples:[[p.start,20,'excluded']]}),/UTC ms/);
});
