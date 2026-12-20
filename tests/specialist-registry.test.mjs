import test from 'node:test';
import assert from 'node:assert/strict';
import {pntExample} from '../public/pnt-example.mjs';
import {newEngineering,assignMissionPoint} from '../public/engineering-mission.mjs';
import {defaults} from '../public/radiation-settings.mjs';
import {registry} from '../public/studio-registry.mjs';
import {applyActions} from '../public/analysis-api.mjs';
import {validateScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {readFileSync} from 'node:fs';

function example(){
  const p=pntExample(),w=p.workspace;
  w.engineering=newEngineering(p);
  assignMissionPoint(p,w.engineering,'stations','station');
  w.radiation={[p.selectedId]:{...defaults,offset:120,duration:500}};
  return validateScenario(p);
}

test('specialist studies follow a site without invalidating an unrelated exposure',()=>{
  const p=example(),a=registry(p),site='point:station';
  const risk=a.impact(site).affected.map(n=>n.id);
  for(const id of ['@pnt:buoy','@pnt:space','@engineering'])assert.ok(risk.includes(id),id);
  const rad='@radiation:'+p.selectedId;
  assert.ok(!risk.includes(rad));
  assert.equal(a.describe(rad).validity.start,p.start+120000);
  const q=importScenario(exportScenario(p,{includePrivate:true}));
  const b=registry(q);
  for(const id of ['@pnt:buoy','@engineering',rad])assert.equal(a.revision(id),b.revision(id),id);
  q.targets[0].latitude+=1;
  const c=registry(q);
  assert.notEqual(a.revision('@pnt:space'),c.revision('@pnt:space'));
  assert.notEqual(a.revision('@engineering'),c.revision('@engineering'));
  assert.equal(a.revision(rad),c.revision(rad));
  assert.equal(a.describe('@pnt:space').owner,'sat:'+p.selectedId);
  assert.ok(a.links('@clock:oven',true).includes('@pnt:space'));
  const doc={version:1,commands:[{action:'impact',id:site},{action:'inspect',id:'@pnt:space'}]};
  const {responses}=applyActions(p,doc);
  assert.deepEqual(responses[0],a.impact(site));
  assert.equal(responses[1].revision,a.revision('@pnt:space'));
});
test('frozen evidence remains separate from references even after source removal',()=>{
  const p=example();
  const before={source:'old-source',id:'frozen-a',revision:'old',name:'old station',run:{dependencies:[{id:'point:station'}]}};
  p.workspace.desk={frozen:[before]};
  const impact=registry(p).impact('point:station');
  assert.equal(impact.preserved[0].revision,'old');
  assert.ok(!impact.affected.some(x=>x.id===before.id));
  assert.deepEqual(registry(p).impact('sat:'+p.selectedId).preserved,[]);
});
test('antenna change propagates into the operations study through linked RF paths',()=>{
  const p=importScenario(readFileSync('output/Kestrel/Kestrel.json','utf8')),a=registry(p);
  const antenna=a.links('@rfOperations',false,true).find(id=>a.items.get(id)?.op==='rfAntenna');
  assert.ok(antenna);
  assert.ok(a.impact(antenna).affected.some(n=>n.id==='@rfOperations'));
  const q=structuredClone(p);
  q.lab.nodes.find(n=>n.id===antenna).params.efficiency=.637;
  assert.notEqual(a.revision('@rfOperations'),registry(q).revision('@rfOperations'));
});
