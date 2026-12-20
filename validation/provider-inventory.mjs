// Replay the catalog on authored projects. Scope is the union of live providers,
// published studies and authored components for each binding in these projects.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {registry} from '../public/studio-registry.mjs';
import {fieldsFor} from '../public/studio-catalog.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {transferFixture} from '../tests/published-fixture.mjs';
import {studioExample} from '../public/studio-script.mjs';
const paths=['Integrity/imaging-design','Civil-altimeter/design','Constellation/one-or-more','Constellation/two-or-more'];
const cases=[['Clock and link',transferFixture().p],['Aurora',await studioExample()],
  ...paths.map(path=>[path,importScenario(readFileSync('output/'+path+'.json','utf8'))])];
mkdirSync('output/Published-quantities',{recursive:true});
const inventory=[];
for(const [name,p] of cases){
  const r=registry(p),g=r.graph;
  const sources=[...g.objects.values()].filter(o=>!o.op).map(o=>o.id);
  const summary={name,objects:r.items.size,bindings:0,entries:0,nodes:g.lab.nodes.length,operations:{},domains:{}};
  const first=new Map();
  for(const [owner,o] of r.items){
    const pairs=g.objects.has(owner)&&!o.op?['',...sources.filter(id=>id!==owner)]:[''];
    for(const partner of pairs){
      const fields=r.available(owner,partner);
      const lookup=new Map(fields.map(f=>[f.key,f]));
      const label=[name,owner,partner].join(' ');
      assert.equal(fields.length,lookup.size,label);
      const mustInclude=key=>assert.ok(lookup.has(key),label+' missing '+key);
      for(const n of g.lab.nodes)mustInclude('component:'+n.id);
      mustInclude('elapsed');
      if(g.objects.has(owner))for(const f of fieldsFor(g,owner,partner,{components:false}))
        mustInclude(f.node.id?'component:'+f.node.id:f.key);
      summary.bindings++;summary.entries+=fields.length;
      for(const f of fields){
        const signature=f.node.id||JSON.stringify([f.owner,f.key,f.node.refs]);
        if(first.has(signature))continue;
        const m=r.fieldMetadata(f);
        assert.ok(m.name&&m.type&&m.behavior&&m.interpolation&&m.source&&m.revision&&m.domain&&m.unit!=null&&Number.isFinite(m.start+m.end),label+JSON.stringify(m));
        first.set(signature,{...m,key:f.key,owner:f.owner,partner});
        for(const [bank,k] of [[summary.operations,m.operation],[summary.domains,m.domain]])bank[k]=(bank[k]??0)+1;
      }
    }
  }
  summary.distinct=first.size;
  inventory.push({...summary,providers:[...first.values()]});
  console.log(name,summary.bindings,summary.entries,summary.distinct,Object.keys(summary.operations).length);
}
writeFileSync('output/Published-quantities/inventory.json',JSON.stringify(inventory,null,2)+'\n');
