import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import {applyActions} from '../analysis.mjs';
import {studioExample} from '../public/studio-script.mjs';
import {registry,quantityActions,quantityDestinations,inspectorPages,propertyTarget} from '../public/studio-registry.mjs';
import {operations} from '../public/component-catalog.mjs';
import {analysisDraft,publishAnalysis,quantityProgram,resumePublication} from '../public/studio-fields.mjs';
import {activeWindow,displaySettings} from '../public/workspace-view.mjs';
import {scriptExamples,commandCatalog,validateCommands} from '../public/command-catalog.mjs';
import {scriptRecording,propertyProgram,propertyWorkspaceEdit,recordedEdit} from '../public/script-program.mjs';
import {validateScenario,exportScenario,importScenario} from '../public/scenarios.mjs';

const seed=validateScenario({...await studioExample(),workspace:{}});
test('each value-producing operation has common routes and owners require a concrete output',()=>{
  for(const [op,{type}] of Object.entries(operations)){
    const n={op,type};
    const eligible=['scalar','vector','interval','condition'].includes(type);
    assert.deepEqual(quantityActions(n),eligible?['useQuantity','readout']:[],op);
    if(eligible)assert.deepEqual(Object.keys(quantityDestinations(n)),['quantity','report','formula','threshold','map','graphics','annotation','trade'],op);
    else assert.equal(quantityDestinations(n),null);
  }
  for(const type of ['report','grid','point','group','body','scalar'])assert.deepEqual(quantityActions({type}),[]);
});
test('selection routes match the graph and specialized editors take precedence',()=>{
  const {graph}=registry(seed);
  for(const [id,n] of graph.items){
    const target=propertyTarget(n,graph);
    assert.ok(graph.items.has(target.id),id);
    const pages=inspectorPages(n,graph);
    assert.equal(pages.length>0,target.tool==='properties',id);
    if(n.record)for(const page of ['Orbit','Propagator','Attitude','Constraints','2D Graphics','3D Graphics'])assert.ok(pages.includes(page),page);
    if(n.point)assert.ok(pages.includes('Position'));
  }
  const items=new Map([['link',{chain:{mode:'adaptive'}}]]);
  for(const [shape,tool] of [[{relationship:{}},'access'],[{chain:{}},'chain'],[{op:'rfAntenna'},'antenna'],
    [{op:'vehicleBus'},'vehicle-systems'],[{hardware:true},'rf-equipment'],[{device:{}},'device'],[{coverageId:'s',type:'grid'},'spatial']]){
    assert.deepEqual(propertyTarget({id:'a',...shape},{items}),{id:'a',tool});
  }
  assert.deepEqual(propertyTarget({id:'rate',owner:'link'},{items}),{id:'link',tool:'chain'});
});
test('palette offers every catalog command and insertion with an independent valid program',()=>{
  const examples=scriptExamples(),{commands,kinds}=commandCatalog();
  assert.deepEqual(examples.map(e=>e.label),[...commands.map(e=>e.action),...kinds.map(e=>'insert · '+e.kind)]);
  for(const e of examples){
    const doc=e.program();
    assert.deepEqual(validateCommands(doc),[],e.label);
    doc.commands[0].action='changed';
    assert.notEqual(e.program().commands[0].action,'changed');
  }
});
activeWindow(seed).display=displaySettings({textVisible:false,blocks:[{text:'{clock}'}]});
const options={view:seed.workspace.activeView,anchor:'bottom-left',precision:4,ink:'#aaeeff'};
function publish(source,opts={},settings={},key='annotation'){
  const r=registry(seed);
  const draft=analysisDraft(seed,r.graph);
  const field=r.quantities(source).find(f=>f.key==='component:'+source);
  const prepared=draft.view({kind:'line',name:'Signal',step:60,...opts},field);
  return publishAnalysis(draft,prepared,key,{...options,...settings});
}
function replay(program){
  const doc=JSON.parse(JSON.stringify(program));
  assert.deepEqual(validateCommands(doc),[]);
  return applyActions(seed,doc,lib).project;
}
for(const [source,opts] of [['contact',{}],['elevation',{unit:'rad',interval:'contact'}],['direction',{part:'x'}],['panel-watts',{}]]){
  test(source+' readout retains units, interval and IDs on replay, recording, and project reload',()=>{
    const before=structuredClone(seed),rec=scriptRecording();
    rec.start(seed);
    const next=publish(source,opts);
    const program=quantityProgram(seed.lab,next);
    assert.doesNotMatch(JSON.stringify(program),/\{clock\}/);
    assert.deepEqual(seed,before);
    const live=structuredClone(seed);live.time=live.end;
    const result=resumePublication(live,next);
    assert.equal(result.project.time,seed.end);
    rec.observe(result.project);rec.workspace(next.workspaceEdit);
    const expected=validateScenario(result.project);
    const display=activeWindow(expected).display;
    assert.equal(display.blocks.length,2);
    assert.equal(display.textVisible,true);
    const block=display.blocks[1];
    assert.ok(block.text.includes('{value:'+next.id+'}'));
    assert.equal(block.when,opts.interval);
    for(const p of [replay(program),replay(rec.document()),importScenario(exportScenario(expected,{includePrivate:true}))]){
      assert.deepEqual(activeWindow(p).display,display);
      assert.deepEqual(p.lab,expected.lab);
    }
  });
}
test('Invalid edits cannot mutate the original display',()=>{
  for(const spec of [{precision:1.5},{precision:-2},{caption:'{utc}'},{anchor:'missing'},{view:'removed'}]){
    assert.throws(()=>publish('elevation',{},spec));
    assert.equal(activeWindow(seed).display.blocks.length,1);
  }
});
test('Previews skip shared samples and recording detects in-place edits',()=>{
  const samples={id:'unchanged',get values(){throw Error('Unnecessary read');}};
  const before={lab:{nodes:[samples]}},after={lab:{nodes:[samples,{id:'new'}]}};
  assert.equal(recordedEdit(before,after).changes[0].index,1);
  const p=structuredClone(seed),rec=scriptRecording();
  rec.start(p);p.records[0][1]='In place';rec.observe(p);
  assert.equal(rec.document().commands[0].changes[0].after[1],'In place');
});
test('Vector components keep distinct frame dependencies on both axes through replay',()=>{
  const r=registry(seed),field=r.quantities('direction').find(f=>f.node.id==='direction');
  const draft=analysisDraft(seed,r.graph);
  const settings={kind:'scatter',name:'Axis check',step:60,part:'x',frame:'RIC',reference:'sat:3000000010',
    xPart:'z',xFrame:'ENU',xReference:'point:atlantic'};
  const prepared=draft.view(settings,field,field);
  const result=publishAnalysis(draft,prepared,'report',{});
  const checked=replay(quantityProgram(seed.lab,result));
  for(const [id,axis,frame,object] of [[prepared.definition.y,'x','RIC',settings.reference],[prepared.definition.x,'z','ENU',settings.xReference]]){
    const n=checked.lab.nodes.find(n=>n.id===id);
    assert.deepEqual(n.params,{axis,frame});
    assert.equal(n.refs.object,object);
  }
  for(const [frame,reference] of [['ENU',settings.reference],['LVLH',settings.xReference],['FRD',settings.xReference]]){
    assert.throws(()=>analysisDraft(seed,r.graph).view({...settings,frame,reference},field,field),/ground point|spacecraft|moving route/);
  }
});
test('Marker edits omit unrelated window edits and restore inheritance on replay',()=>{
  const id='sat:3000000010',other='point:atlantic';
  const source=structuredClone(seed);
  source.workspace.graphics={[id]:{size:9,globe:{size:12}},[other]:{size:8}};
  activeWindow(source).graphics={[id]:{visible:false},[other]:{size:10}};
  const next=structuredClone(source);
  next.workspace.graphics[id]={size:11};
  activeWindow(next).graphics={[other]:{size:13}};
  activeWindow(next).display.textVisible=true;
  const program=propertyProgram(source,next,id);
  assert.equal(program.commands.length,1);
  const spec=program.commands[0].spec;
  assert.deepEqual(spec.graphics,{[id]:{size:11,globe:null}});
  assert.deepEqual(spec.views,[{id:activeWindow(source).id,graphics:{[id]:null}}]);
  assert.deepEqual(validateCommands(program),[]);
  const result=applyActions(source,program,lib).project;
  assert.deepEqual(result.workspace.graphics,next.workspace.graphics);
  assert.deepEqual(activeWindow(result).graphics,{[other]:{size:10}});
  assert.equal(activeWindow(result).display.textVisible,false);
  assert.equal(propertyWorkspaceEdit({},{appearance:{rules:[],presets:[]}},'@graphics'),null);
});
test('Recording removes a paired model and graphics edit as one step, then restores it',()=>{
  const id='sat:3000000010',rec=scriptRecording(),next=structuredClone(seed);
  next.records[0][1]='New name';
  next.workspace.graphics={[id]:{size:12}};
  const transaction={token:Symbol(),workspace:propertyWorkspaceEdit(seed.workspace,next.workspace,id)};
  rec.start(seed);rec.observe(next,transaction);
  assert.equal(rec.count,2);
  rec.observe(seed,{...transaction,undo:true});
  assert.equal(rec.count,0);
  rec.observe(next,transaction);
  assert.deepEqual(rec.document().commands,propertyProgram(seed,next,id).commands);
  assert.deepEqual(replay(rec.document()).records,validateScenario(next).records);
});
test('Reusable project edits round-trip for derived values, reports, conditions, graphics and maps',()=>{
  for(const [key,spec] of Object.entries({
    formula:{formula:'a',outputUnit:'deg'},threshold:{relation:'gte',limit:8},report:{},
    graphics:{target:'sat:3000000010',effect:'label',low:0,high:1,missing:'base'},
    map:{pointId:'point:atlantic',stat:'mean',south:10,north:20,west:0,east:10,spacing:5,heights:[0]}
  })){
    const next=publish('elevation',{},spec,key);
    const replayed=replay(quantityProgram(seed.lab,next));
    const expected=validateScenario(next.project);
    assert.deepEqual(replayed.lab,expected.lab,key);
    assert.deepEqual(activeWindow(replayed),activeWindow(expected),key);
  }
});
