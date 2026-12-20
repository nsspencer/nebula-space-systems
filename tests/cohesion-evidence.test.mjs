// Release check. Uses the real GUI exports, without starting a graphics process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {importScenario} from '../public/scenarios.mjs';
import {validateCommands} from '../public/command-catalog.mjs';
import {registry,propertyTarget,inspectorPages,quantityActions,objectKind} from '../public/studio-registry.mjs';
const read=name=>readFileSync(new URL('../output/Cohesion/'+name,import.meta.url),'utf8');
const projects=['ai','ai-replay','axes','coast','console','fleet','layout','link','link-repeat','nav','nav-repeat',
  'overlay','parts','recover','redundancy','replay','survey','systems','systems-repeat','views'];
test('reopen GUI project files, resolve each object and discover its calculations',()=>{
  const kinds=new Set(),tools=new Set();
  let items=0,quantities=0;
  for(const name of projects){
    const p=importScenario(read('missions/'+name+'-project.json'));
    const r=registry(p);
    for(const [id,n] of r.graph.items){
      items++;
      const key=name+' · '+id;
      const {tool,id:source}=propertyTarget(n,r.graph);
      assert.ok(r.graph.items.has(source),key);
      kinds.add(objectKind(n));tools.add(tool);
      assert.equal(inspectorPages(n,r.graph).length>0,tool==='properties',key);
      if(!quantityActions(n).length)continue;
      assert.ok(r.quantities(id).some(f=>f.node.id===id),key);
      quantities++;
    }
  }
  assert.ok(items>100&&quantities>10);
  console.log({projects:projects.length,items,quantities,kinds:[...kinds].sort(),tools:[...tools].sort()});
});
test('the reviewed scripts carry valid public commands and requests',()=>{
  const files=['current/run-request','current/value-request','current/elevation',
    ...['ai-complete','axes-commands','coast-commands','console-context','console-commands','console-example',
    'fleet-commands','layout-commands','layout-timeline','link-commands','nav-commands','overlay-comparison-script',
    'parts-commands','recover-commands','redundancy-commands','systems-commands','views-commands'].map(name=>'missions/'+name)];
  for(const name of files){
    const program=JSON.parse(read(name+'.json'));
    assert.deepEqual(validateCommands(program),[],name);
  }
  console.log('Checked',files.length,'saved programs.');
});
