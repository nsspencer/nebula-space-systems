import test from 'node:test';
import assert from 'node:assert/strict';
import {createScenario,applyActions,buildGraph,exportScenario,importScenario} from '../analysis.mjs';
import {commandCatalog,validateCommands} from '../public/command-catalog.mjs';
import {registry} from '../public/studio-registry.mjs';
import {pntExample} from '../public/pnt-example.mjs';
import {defaults} from '../public/radiation-settings.mjs';
import {newEngineering} from '../public/engineering-mission.mjs';

const {kinds,exampleScenario}=commandCatalog();
const seed=()=>createScenario(exampleScenario);
const apply=(p,...commands)=>applyActions(p,{version:1,commands});
const fixture=kind=>kinds.find(k=>k.kind===kind);
const item=kind=>fixture(kind).example;
const sat=item('vehicle').id,station=item('point').id,sat2='sat:3000000832';
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const rename=(id,name)=>({action:'rename',id,name});
const duplicate=(id,newId,opts)=>({action:'duplicate',id,newId,...opts});
const ids=response=>new Map(response.copies.map(r=>[r.from,r.to]));

test('rename and duplicate every public insert example with stable IDs on preview and commit',()=>{
  for(const {kind,setup,example} of kinds){
    const original=apply(seed(),...setup,example).project,id=example.id;
    const before=structuredClone(original);
    const newId=id.startsWith('sat:')?sat2:id.includes(':')?id.split(':')[0]+':second':'second';
    const commands=[rename(id,'Origin'),duplicate(id,newId,{name:'Repeat'})];
    assert.deepEqual(validateCommands({version:1,commands}),[],kind);
    const first=apply(original,...commands);
    const second=apply(original,...commands);
    assert.deepEqual(original,before,kind);
    assert.deepEqual(first.responses,second.responses,kind);
    assert.equal(first.selected,newId);
    assert.equal(ids(first.responses[1]).get(id),newId);
    const g=buildGraph(importScenario(exportScenario(first.project,{includePrivate:true})));
    assert.equal(g.items.get(id).name,'Origin',kind);
    assert.equal(g.items.get(newId).name,'Repeat',kind);
    for(const [k,v] of ids(first.responses[1])){
      const from=g.items.get(k),to=g.items.get(v);
      if(from.owner===id){
        assert.equal(to.owner,newId,kind);
        assert.ok(to.name.startsWith('Repeat'),to.name);
      }
    }
  }
});

test('duplicating a platform remaps instruments, nested references and limits but leaves consumers alone',()=>{
  const doc=[item('vehicle'),item('point'),item('device'),
    insert('device','thermal',{...item('device').spec,name:'Thermal',availability:'camera'}),
    item('access'),insert('report','timeline',{name:'Original sightings',channels:['thermal','contact'],stepSeconds:60}),
    {action:'constraints',id:sat,values:{maxRangeKm:2100}},
    {action:'configureStudy',domain:'spacecraft-systems',source:'payloadBus',spec:{name:'Onboard power',refs:{satellite:sat},params:{baseW:42}}}];
  const original=apply(seed(),...doc).project;
  const {project,responses}=apply(original,duplicate(sat,sat2,{name:'Two'}));
  const map=ids(responses[0]),g=buildGraph(project);
  for(const key of ['camera','thermal','camera-axis','thermal-axis','payloadBus'])assert.ok(map.has(key),key);
  assert.equal(g.items.get(map.get('camera')).device.parent,sat2);
  assert.equal(g.items.get(map.get('thermal')).device.availability,map.get('camera'));
  assert.equal(g.items.get(map.get('payloadBus')).refs.satellite,sat2);
  assert.deepEqual(project.workspace.constraints[sat2],project.workspace.constraints[sat]);
  assert.notEqual(project.workspace.constraints[sat2],project.workspace.constraints[sat]);
  assert.equal(g.items.get('contact').relationship.to,sat);
  assert.deepEqual(g.items.get('timeline').channels,['thermal','contact']);
  for(const key of g.walk(map.get('thermal')))assert.ok(!map.has(key),'Leaked '+key);
  const only=apply(original,duplicate(sat,sat2,{attached:false}));
  assert.equal(only.responses[0].copies.length,1);
  const edits=apply(project,{action:'set',id:sat2,values:{perigeeKm:665}});
  assert.equal(buildGraph(edits.project).items.get(sat).record[16].definition.perigeeKm,475);
  assert.equal(buildGraph(edits.project).items.get(sat2).record[16].definition.perigeeKm,665);
});

test('receiver studies are rebound while external clocks and scenario-level mission stay shared',()=>{
  const p=pntExample(),key=p.selectedId;
  p.workspace.engineering=newEngineering(p);
  p.workspace.radiation={[key]:{...defaults,offset:120,duration:500}};
  const {project,responses}=apply(p,duplicate('sat:'+key,sat2));
  const map=ids(responses[0]),index=registry(project);
  assert.ok(map.has('@pnt:space'));
  assert.equal(index.describe(map.get('@pnt:space')).owner,sat2);
  assert.equal(index.describe('@pnt:space').owner,'sat:'+key);
  assert.equal(index.describe('@radiation:'+sat2.slice(4)).owner,sat2);
  assert.equal(project.workspace.engineering.spacecraft,key);
  assert.deepEqual(project.workspace.pnt.clocks,p.workspace.pnt.clocks);
});

test('coverage copies preserve figure IDs in their new scope and rebind only their own saved outputs',()=>{
  const p=apply(seed(),...fixture('output').setup,item('output')).project;
  const {project,responses}=apply(p,duplicate('coverage:access','coverage:more'));
  const map=ids(responses[0]),index=registry(project);
  assert.equal(index.items.get(map.get('output:curve')).output.coverageId,'more');
  assert.equal(index.items.get('output:curve').output.coverageId,'access');
  const from=[...map.keys()].find(id=>id.startsWith('figure:'));
  assert.ok(index.items.has(map.get(from)));
  const id='figure:more:other';
  const q=apply(project,duplicate(map.get(from),id,{name:'One more'}),rename(id,'New name')).project;
  assert.equal(registry(q).items.get(id).name,'New name');
});

test('carrier copies include RF mounts and hardware without retargeting shared links',()=>{
  const p=apply(seed(),item('point'),item('rfAntenna'),{...item('rfEquipment'),spec:{...item('rfEquipment').spec,mount:'dish'}}).project;
  const {project,responses}=apply(p,duplicate(station,'point:copy'));
  const map=ids(responses[0]),g=buildGraph(project);
  const front=g.items.get(map.get('front'));
  assert.equal(front.refs.parent,'point:copy');
  assert.equal(front.refs.mount,map.get('dish'));
  assert.equal(g.items.get('front').refs.mount,'dish');
});

test('invalid edits are atomic, including collisions in generated fields',()=>{
  const p=apply(seed(),item('vehicle'),item('device'),
    insert('component','target-axis',{name:'Occupied',op:'constant',params:{value:1,unit:'1'}})).project;
  const original=structuredClone(p);
  for(const change of [duplicate('camera','target'),duplicate('camera','camera'),duplicate(sat,'sat:1'),
    duplicate(sat,sat2,{attached:0}),duplicate('earth','other'),rename('earth','Other'),rename('camera',' ')]){
    assert.throws(()=>apply(p,rename(sat,'Changed'),change),/Command 2/);
    assert.deepEqual(p,original);
  }
  assert.equal(apply(p,rename('@scenario','Clean title')).project.name,'Clean title');
});

test('copies keep template inheritance, explicit overrides remain local and cloned templates start unassigned',()=>{
  const template={action:'template',templateId:'height'};
  const {project}=apply(seed(),item('point'),
    {...template,mode:'create',id:station,name:'Height',keys:['heightKm'],ids:[station]},
    duplicate(station,'point:b'),
    {...template,mode:'override',ids:['point:b'],values:{heightKm:5}},
    duplicate('point:b','point:c'),
    {...template,mode:'update',values:{heightKm:2}},
    rename('@template:height','New height'),
    duplicate('@template:height','@template:other'));
  assert.deepEqual(project.targets.map(t=>t.heightKm),[2,5,5]);
  const {templates,bindings}=project.workspace.objectTemplates;
  assert.equal(templates[0].name,'New height');
  assert.equal(templates[1].id,'other');
  assert.deepEqual(bindings.map(b=>b.templateId),['height','height','height']);
  assert.deepEqual(bindings[2].overrides,['heightKm']);
});
