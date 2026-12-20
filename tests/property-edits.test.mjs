import test from 'node:test';
import assert from 'node:assert/strict';
import {applyActions,createScenario,buildGraph,importScenario,exportScenario} from '../analysis.mjs';
import {commandCatalog,validateCommands} from '../public/command-catalog.mjs';
import {studyConfigCatalog} from '../public/specialist-config.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {scenario,setup,settings,epoch} from './rf-automation-case.mjs';

const fresh=()=>createScenario(scenario);
const run=(p,...commands)=>{
  const doc={version:1,commands};
  assert.deepEqual(validateCommands(doc),[]);
  return applyActions(p,doc);
};
const edit=(p,...commands)=>run(p,...commands).project;
const inspect=(p,id)=>run(p,{action:'inspect',id}).responses[0];
const change=(id,patch,expectedRevision)=>({action:'editProperties',id,patch,...(expectedRevision&&{expectedRevision})});
const kinds=new Map(commandCatalog().kinds.map(k=>[k.kind,k]));
const use=k=>kinds.get(k).example;
const site='point:gs',sat='sat:3000000701';
const style=(projection,style,view)=>({scope:view?'window':'object',projection,...(view&&{view}),style});
const data=(p,id)=>inspect(p,id).editor;
test('Moving locations accept new waypoints and recompute the fixed display anchor, never separate latitude edits',()=>{
  const geometry={kind:'route',vertices:[[-84,0,0,epoch],[-83,1,0,epoch+60000]]};
  const p=edit(fresh(),{...setup[0],spec:{...setup[0].spec,geometry}});
  const q=edit(p,change(site,{settings:{geometry:{vertices:[[-85,2,0,epoch],[-81,1,0,epoch+60000]]}}}));
  assert.equal(q.targets[0].longitude,-85);
  assert.equal(q.targets[0].latitude,2);
  assert.throws(()=>edit(p,change(site,{native:{latitude:7}})),/read-only/);
});
test('Inspector shows authored station limits, project and view overrides separately. Reset preserves other scopes and hardware links.',()=>{
  const horizon={profile:'0,0; 90,10; 180,2; 270,0',liftDeg:0};
  const p=edit(fresh(),...setup,use('access'),{action:'constraints',id:site,values:{mask:12,maxRangeKm:2000,horizon}},
    {action:'configureWorkspace',spec:{views:[{id:'view1',name:'Home',camera:{view:'map'}}]}});
  const sheet=data(p,site);
  assert.equal(sheet.limits.local.mask,12);
  assert.deepEqual(sheet.sections.limits,['mask','maxRangeKm','horizon']);
  const first=change(site,{native:{heightKm:.1},limits:{mask:15},graphics:[style('map',{size:12}),
    style('globe',{size:16}),style('map',{size:18},'view1')]},sheet.revision);
  const q=edit(p,first);
  const result=data(q,site);
  assert.equal(result.graphics.find(x=>x.view==='view1').effective.size,18);
  assert.equal(result.graphics.find(x=>x.view==='view1').inherited.size,12);
  assert.equal(result.limits.local.mask,15);assert.equal(result.limits.local.maxRangeKm,2000);
  assert.equal(result.limits.local.horizon.profile,horizon.profile);
  assert.equal(inspect(q,'downlink').pathLimits[0].mask,15);
  assert.equal(data(q,'contact').settings.mask,10);
  assert.throws(()=>edit(q,first),/Properties changed/);
  const r=edit(q,change(site,{graphics:[style('map',null,'view1'),style('map',null)],limits:{horizon:null}}));
  assert.equal(data(r,site).graphics.find(x=>x.view==='view1').local,null);
  assert.equal(data(r,site).graphics.find(x=>x.projection==='globe').local.size,16);
  assert.equal(data(r,site).limits.local.horizon,undefined);
  assert.equal(data(r,site).limits.local.maxRangeKm,2000);
  assert.equal(data(p,site).limits.local.mask,12);
  assert.throws(()=>edit(q,change(site,{graphics:[style('globe',{size:50})]})),/Invalid marker/);
});
test('Component drivers, fixed inputs, references and menu values share Workbench unit and cycle checks',()=>{
  const constant=(id,value,unit)=>({action:'insert',kind:'component',id,spec:{op:'constant',name:id,params:{value,unit}}});
  const p=edit(fresh(),constant('p1',5,'W'),constant('p2',8,'W'),constant('p3',10,'W'),constant('duration',1,'s'),
    {action:'insert',kind:'component',id:'above',spec:{name:'Gate',op:'threshold',refs:{value:'p1'}}});
  const q=edit(p,change('above',{params:{relation:'lte'},refs:{value:'p2'},drivers:{threshold:'p3'}}));
  assert.equal(data(q,'above').drivers[0].source,'p3');
  assert.equal(data(q,'above').drivers[0].unit,'W');
  assert.equal(buildGraph(q).items.get('above').params.relation,'lte');
  assert.throws(()=>edit(q,change('above',{params:{threshold:13}})),/linked/);
  assert.throws(()=>edit(q,change('above',{drivers:{threshold:'duration'}})),/driver in W/);
  const r=edit(q,change('above',{params:{threshold:13},drivers:{threshold:null}}));
  assert.equal(data(r,'above').drivers[0].source,null);
  assert.equal(data(r,'above').drivers[0].fixed,13);
  assert.throws(()=>edit(q,change('above',{params:{relation:'nonsense'}})),/Invalid relation/);
  assert.throws(()=>edit(q,change('above',{params:{unknown:2}})),/read-only/);
  assert.throws(()=>edit(q,change('above',{refs:{value:'above'}})),/circular|cycle|scalar|compatible/i);
});
test('Managed definitions are rebuilt through their owners, preserving inherited values, constraints and template overrides',()=>{
  const p=edit(fresh(),...setup,use('device'),use('access'),use('coverage'),use('rfEquipment'),
    {action:'template',mode:'create',templateId:'mask',id:site,name:'Limits',keys:['mask'],ids:[site]});
  const old=data(p,'downlink-path1-hop1-rate');
  assert.equal(old.writable,false);assert.equal(old.owner,'downlink');
  assert.throws(()=>edit(p,change(old.id,{params:{txPowerW:10}})),/owning object/);
  const q=edit(p,change(site,{limits:{mask:12}}),change('contact',{settings:{seconds:40}}),
    change('camera',{settings:{halfCone:26}}),
    change('front',{settings:{noiseK:328}}),change('coverage:access',{settings:{settings:{inheritStationConstraints:true}}}),
    change('downlink',{settings:{seconds:5},hops:[{path:0,leg:0,profile:{txPowerW:11}}]}));
  assert.equal(data(q,'camera').settings.halfCone,26);
  assert.equal(data(q,'contact').settings.mask,10);
  assert.equal(data(q,'contact').settings.seconds,40);
  assert.equal(q.coverageDefinitions[0].settings.inheritStationConstraints,true);
  assert.equal(buildGraph(q).items.get('front').params.noiseK,328);
  const modified=rfPaths(q).find(p=>p.owner==='downlink');
  assert.equal(modified.profile.txPowerW,11);
  assert.equal(modified.profile.rxMHz,2200);
  assert.deepEqual(inspect(q,site).templates[0].overrides,['mask']);
  const r=edit(q,{action:'template',mode:'reset',templateId:'mask',ids:[site],keys:['mask']});
  assert.deepEqual(inspect(r,site).templates[0].overrides,[]);
  assert.equal(data(r,site).limits.local.mask,0);
  assert.throws(()=>edit(q,change('downlink',{hops:[{path:1,leg:0,profile:{txPowerW:1}}]})),/distinct existing/);
});
test('Specialist updates retain unedited settings and survive a clean import',()=>{
  const rows=studyConfigCatalog(),{scenario,setup}=rows[0];
  const p=edit(createScenario(scenario),...setup,...rows.map(r=>r.example));
  const clock=p.workspace.pnt.clocks[0];
  const q=edit(p,change('@pnt:main',{settings:{stepS:10}}),change('@clock:'+clock.id,{settings:{name:'Stable timing'}}),
    change('bus',{settings:{params:{baseW:40}}}),change('@radiation:3000000701',{settings:{depth:3}}),
    change('@engineering',{settings:{operations:{timing:{durationS:420}}}}));
  const r=importScenario(exportScenario(q,{includePrivate:true}));
  assert.equal(r.workspace.pnt.studies[0].stepS,10);
  assert.equal(r.workspace.pnt.clocks[0].name,'Stable timing');
  assert.equal(r.workspace.radiation['3000000701'].depth,3);
  assert.equal(r.workspace.engineering.operations.timing.durationS,420);
  assert.equal(buildGraph(r).items.get('bus').params.baseW,40);
  assert.equal(buildGraph(r).items.get('bus').params.sampleS,30);
});
test('RF study settings validate resolved paths, UTC bounds and changed fields without replacing links',()=>{
  const p=edit(fresh(),...setup);
  const c=settings(rfPaths(p)),window={start:epoch,end:epoch+60000};
  p.workspace={spectrum:c.spectrum,rfOperations:{...window,...c.operations},rfStudy:{...window,...c.study}};
  const q=edit(p,change('@spectrum',{settings:{rows:30}}),change('@rfStudy',{settings:{draws:22}}),
    change('@rfOperations',{settings:{channels:2}}));
  assert.equal(q.workspace.spectrum.rows,30);assert.equal(q.workspace.spectrum.sources.length,1);
  assert.equal(q.workspace.rfStudy.draws,22);assert.equal(q.workspace.rfOperations.channels,2);
  assert.throws(()=>edit(q,change('@spectrum',{settings:{sources:['unknown']}})),/Restore RF path/);
  assert.throws(()=>edit(q,change('@rfStudy',{settings:{start:epoch-100}})),/inside the scenario/);
  const r=edit(q,change(sat,{settings:{propagator:'j3',definition:{inclination:54}}}));
  assert.equal(r.records[0][16].propagator,'j3');assert.equal(r.records[0][16].definition.inclination,54);
});
