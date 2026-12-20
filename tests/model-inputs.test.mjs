import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {studioExample,makeNode} from '../public/studio-script.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {nativeParameters,assignNative} from '../public/studio-data.mjs';
import {fieldsFor,materialize,providerInputs,configureProvider,providerUsers} from '../public/studio-catalog.mjs';
import {groupIssues} from '../public/studio-spatial.mjs';
import {attachDevice} from '../public/studio-devices.mjs';
import {linkField} from '../public/studio-links.mjs';
import {labTradeOptions,solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';
import {FORCE_LIMITS,ECOM_TERMS} from '../public/forces.mjs';
import {unitInfo} from '../public/studio-units.mjs';
import {normalizeWorkspace} from '../public/workspace-model.mjs';

const sample=await studioExample(),[role,second]=sample.lab.groups[0].members,site='point:atlantic';
const fresh=()=>structuredClone(sample);
const advanced=(r,changes={})=>createVehicle({...r[16],id:r[0],name:r[1],epoch:r[2],propagator:'advanced',
  forces:{drag:true,gravity:2,cd:2.1,srp:true,dragAreaM2:2,srpAreaM2:3,massKg:100},...changes},library);
function catalog(p){
  const graph=buildGraph(p),fields=fieldsFor(graph,role,site,{configurable:true});
  const input=providerInputs(graph,fields),field=key=>fields.find(f=>f.key===key);
  return {graph,field,input,configure:(op,keys,params)=>configureProvider(graph,field('configure:'+op),
    Object.fromEntries(Object.entries(keys).map(([slot,key])=>[slot,input.get(key)])),params)};
}
test('Advanced force settings and mission mass use one validated source with declared units and coupled limits',()=>{
  const p=fresh(),r=p.records[0]=advanced(p.records[0],{sequence:{massKg:100,propellantKg:25,ispSeconds:320,
    segments:[{type:'coast',seconds:60}]}});
  const {graph,field}=catalog(p);
  const fields=nativeParameters(graph.objects.get(role)).filter(f=>f.force);
  assert.equal(fields.length,Object.keys(FORCE_LIMITS).length+ECOM_TERMS.length);
  assert.equal(fields.filter(f=>f.key.includes('massKg')).length,1);
  for(const f of fields){
    assert.doesNotThrow(()=>unitInfo(f.unit));
    assert.ok(f.frame&&f.min<=f.value&&f.value<=f.max);
  }
  assert.match(field('property:force_dragAreaM2').description,/Frame.*Limits.*1 m² per kg/);
  const c=r[16],assign=(key,value)=>assignNative(c.definition,key,value,c);
  assign('seq_massKg',95);assert.equal(c.forces.massKg,95);
  assign('force_ecom_D0',20);assert.deepEqual(c.forces.ecom,[20,0,0,0,0,0,0]);
  assert.throws(()=>assign('force_massKg',8),/Unknown force/);
  assert.throws(()=>assign('force_cd',8),/between/);
  assign('force_dragAreaM2',96);assert.throws(()=>advanced(r,c),/area/);
});
test('inactive settings explain pinned data and disabled effects without masquerading as trade axes',()=>{
  const p=fresh(),day=Math.floor(p.start/86400000)*86400000;
  p.records[0]=advanced(p.records[0],{forces:{drag:false,srp:true,eop:[[day,0,0,0,'OBS']]}});
  const {graph,field}=catalog(p),axes=labTradeOptions(graph).inputs.filter(f=>f.node===role);
  assert.match(field('property:force_cd').description,/drag is off/);
  assert.match(field('property:force_xpArcsec').description,/Pinned/);
  assert.ok(axes.some(f=>f.key==='force_cr'));
  assert.ok(!axes.some(f=>['force_cd','force_xpArcsec'].includes(f.key)));
});
test('new multi-input fields materialize lazily and share bindings in formulas, filtered reports, studies and imports',()=>{
  const p=fresh();p.records[0]=advanced(p.records[0]);
  const {graph,configure,field}=catalog(p),before=p.lab.nodes.length;
  const inputs={a:'property:force_cd',b:'property:force_dragAreaM2',c:'property:force_massKg'};
  const args={formula:'a*b/c',unitPolicy:'checked',unit:'m²/kg'};
  assert.throws(()=>configure('calculate',inputs,{...args,formula:'a+b'}),/dimensions/);
  const calc=configure('calculate',inputs,args),other=configure('calculate',inputs,{...args,formula:'a*b/c/2'});
  assert.notEqual(calc.bindingKey,other.bindingKey);
  assert.equal(p.lab.nodes.length,before);
  const id=materialize(p.lab,calc,graph);
  assert.equal(materialize(p.lab,configure('calculate',inputs,args),graph),id);
  materialize(p.lab,other,graph);
  assert.equal(p.lab.nodes.length,before+5);
  const drag=materialize(p.lab,field('property:force_cd'),graph);
  p.lab.nodes.push(makeNode('positive','threshold',{refs:{value:id},params:{threshold:.03,relation:'gte'}}));
  p.lab.reports.push({id:'area-ratio',name:'Drag response',channels:[drag,id],stepSeconds:60,
    selection:{start:p.start,end:p.start+120000,intervalId:'positive',eventStep:60}});
  const g=buildGraph(p),engine=newEngine(library,astronomy);
  const read=p=>engine.run(p,{id:'area-ratio'}).series[1].values;
  assert.deepEqual(read(p),[.042,.042,.042]);
  assert.ok(providerUsers(g,field('property:force_cd')).includes('Drag response'));
  const recipe={stepSeconds:120,dimensions:[{node:role,key:'force_cd',values:[1.6,2.4]}],
    metrics:[{node:id,stat:'max',direction:'max'}]};
  const results=solveLabTrade(p,recipe,library,astronomy);
  assert.equal(results.baseline.parameters.p0,2.1);
  for(const row of results.rows){
    const q=labTradeProject(p,recipe,row.index,library);
    assert.equal(row.m0,row.parameters.p0*2/100);
    assert.notEqual(buildGraph(q).signature(id),g.signature(id));
    assert.deepEqual(read(importScenario(exportScenario(q,{includePrivate:true}))),[row.m0,row.m0,row.m0]);
  }
  assert.deepEqual(read(p),[.042,.042,.042]);
  assert.ok(groupIssues(g,id,role,p.lab.groups[0].members).some(s=>s.includes('Drag coefficient')));
  p.lab.nodes.push(linkField('incompatible','Fleet area',{source:id,group:'fleet',role,reduction:'mean'}));
  assert.throws(()=>buildGraph(p),/Missing Drag coefficient/);
});
test('grouped mounted camera, satellite normal and station geometry agree with per-spacecraft calculations after edits',()=>{
  const p=fresh(),engine=newEngine(library,astronomy);
  const {id,lab}=attachDevice(p,{name:'Camera',parent:role,target:site,kind:'sensor',law:'nadir',tiltDeg:7});
  p.lab=lab;
  const {graph,configure}=catalog(p);
  assert.throws(()=>configure('signedAngle',{a:'direction',b:id+'-axis',normal:'elevation'}),/vector/);
  const field=configure('signedAngle',{a:'direction',b:id+'-axis',normal:'field:velocity'});
  const source=materialize(p.lab,field,graph);
  p.lab.nodes.push(linkField('best','Best view',{source,group:'fleet',role,reduction:'max'}));
  p.lab.nodes.push(makeNode('limit','threshold',{refs:{value:'best'},params:{threshold:0}}));
  p.lab.reports.push({id:'view',name:'Best view over time',channels:['best','limit'],stepSeconds:600});
  p.lab.grids.push({...p.lab.grids[0],id:'field-grid',name:'Camera angle',component:'best',stat:'instant'});
  p.workspace=normalizeWorkspace(p,{},v=>v);
  const view=p.workspace.views[0];
  view.bindings={[role]:{id:'best',effect:'size',low:-180,high:180,from:'#ff0000',to:'#ffffff',time:'clock',missing:'hide'}};
  const at=(p,id='best')=>engine.run(p,{id,time:p.start,mode:'at'}).value;
  const values=()=>p.lab.groups[0].members.map(sat=>{
    const q=fresh(),device=attachDevice(q,{name:'Camera',parent:sat,target:site,kind:'sensor',law:'nadir',
      tiltDeg:p.lab.nodes.find(n=>n.id===id+'-axis').params.tiltDeg});
    q.lab=device.lab;
    q.lab.nodes.push(makeNode('line','vector',{refs:{from:sat,to:site}}),
      makeNode('normal','velocity',{refs:{object:sat}}),
      makeNode('angle','signedAngle',{refs:{a:'line',b:device.id+'-axis',normal:'normal'}}));
    return at(q,'angle');
  });
  const first=at(p);
  assert.equal(first,Math.max(...values()));
  const users=providerUsers(buildGraph(p),{node:{id:source}},p.workspace);
  for(const name of ['Best view','Best view over time','Camera angle'])assert.ok(users.includes(name));
  assert.ok(users.some(s=>s.includes('(graphics)')));
  p.lab.nodes.find(n=>n.id===id+'-axis').params.tiltDeg=17;
  assert.notEqual(at(p),first);
  assert.equal(at(p),Math.max(...values()));
  assert.equal(engine.run(p,{id:'view'}).series[0].values[0],at(p));
  assert.equal(at(p,'limit'),at(p)>=0);
  const cells=engine.run(p,{id:'field-grid',time:p.start}).sites;
  assert.ok(new Set(cells.map(c=>c.value)).size>1,'The group reader must substitute the station per cell');
  for(const cell of [cells[0],cells[15],cells.at(-1)]){
    const q=structuredClone(p),target=q.targets.find(t=>t.id==='atlantic');
    Object.assign(target,{latitude:cell.latitude,longitude:cell.longitude,heightKm:cell.heightKm});
    assert.equal(at(q),cell.value);
  }
  const recipe={stepSeconds:600,dimensions:[{node:id+'-axis',key:'tiltDeg',values:[2,6]}],
    metrics:[{node:'best',stat:'max',direction:'min'}]};
  const results=solveLabTrade(p,recipe,library,astronomy);
  for(const row of results.rows){
    const q=labTradeProject(p,recipe,row.index,library);
    const table=engine.run(q,{id:'view'});
    assert.equal(row.m0,Math.max(...table.series[0].values));
  }
  const copy=importScenario(exportScenario(p,{includePrivate:true}));
  assert.equal(copy.workspace.views[0].bindings[role].id,'best');
  assert.equal(at(copy),at(p));
});
test('substituted endpoints use each member’s mask and invalidate existing results when it changes',()=>{
  const p=fresh(),engine=newEngine(library,astronomy);
  p.workspace=normalizeWorkspace(p,{},v=>v);
  p.workspace.constraints={[role]:{mask:89,maxRangeKm:0},[second]:{mask:5,maxRangeKm:0}};
  p.lab.groups[0].members=[second];
  const contact=p.lab.nodes.find(n=>n.id==='contact');
  contact.inheritConstraints=true;
  p.lab.nodes.push(linkField('visible','Visible',{source:'contact',group:'fleet',role,reduction:'any'},true),
    {...makeNode('member','access',{refs:{from:site,to:second},params:{mask:5}}),inheritConstraints:true});
  const passes=id=>engine.run(p,{id,mode:'intervals',stepSeconds:10}).yes;
  const initial=passes('visible');
  assert.ok(initial.length);
  assert.deepEqual(initial,passes('member'));
  p.workspace.constraints[second].mask=89;
  assert.deepEqual(passes('visible'),[]);
});
