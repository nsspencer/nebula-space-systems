// Offline packaging only. Copy frozen inputs and independent references, never model outputs as truth.
// The archived JS norms form a separate numerical replay check with explicit provenance.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {velocity} from './forecast.mjs';

export const sha256=content=>createHash('sha256').update(content).digest('hex');
export function buildBundle(){
  const hashes={};
  function read(path,format='json'){
    const source=readFileSync(new URL(path,import.meta.url),'utf8').replaceAll('\r\n','\n');
    hashes[path]=sha256(source);
    return format==='json'?JSON.parse(source):source;
  }
  const input=id=>read('inputs/'+id+'.json');
  const accuracy={policy:input('accuracy-policy'),oracle:input('accuracy-reference')};
  for(const name of ['accuracy-orekit.py','advanced-orekit.py','inputs/egm96-12.txt','inputs/accuracy-policy.json']){
    read(name,'text');
    assert.equal(hashes[name],accuracy.oracle.sha256[name.split('/').at(-1)],name);
  }
  read('forecast.mjs','text');
  const standard=read('orekit-reference.json');
  const designs=Object.fromEntries(['Blue-Ridge','Coastal-link','Atlantic-imaging','Coast-watch','Bergen-recipe'].map(k=>[k,input(k)]));
  // Strip unrelated camera and UI state from exported projects.
  for(const pkg of Object.values(designs)){
    if(!pkg.project)continue;
    delete pkg.project.camera;
    pkg.project.workspace={outputs:pkg.project.workspace?.outputs??[]};
  }
  const frames=input('iau-frames');
  const radio=read('rf-reference.json');
  const advanced=read('advanced-reference.json'),cases=read('advanced-cases.json');
  assert.equal(advanced.meta.sha256['advanced-cases.json'],hashes['advanced-cases.json']);
  const fleet=read('fleet-reference.json'),operations=read('fleet-network.json'),mission=read('../output/Tidewatch-fleet.json');
  delete mission.project.camera;
  const arcs=[];
  for(const campaign of ['forecast-results','forecast-june']){
    const {runs,sha256:checks}=input(campaign);
    const products={};
    for(const [key,digest] of Object.entries(checks)){
      const product=input(key);
      assert.equal(hashes['inputs/'+key+'.json'],digest,key);
      if(key==='truth-june')Object.assign(products,product);
      else if(key.startsWith('truth-')&&product.objects)products[key.slice(6)]=product;
    }
    const data={};
    for(const [source,product] of Object.entries(products)){
      for(const [key,values] of Object.entries(product.objects)){
        const id=source==='sentinel-2019'?'S1A19':key;
        data[id]={source,values,epochs:new Map(values.map(([time],i)=>[time,i]))};
      }
    }
    for(const {id,spec,start,current,maneuvers} of runs){
      assert.equal(spec.epoch,start);
      assert.equal(current.length,169);
      const {source,epochs,values}=data[id];
      const rates=[];
      const truth=current.map((_,hour)=>{
        const epoch=start+hour*3600000;
        const index=epochs.get(epoch),sample=values[index]?.slice(1,4);
        assert.ok(sample?.length===3&&sample.every(Number.isFinite),id+' epoch '+epoch);
        if([24,72,168].includes(hour)){
          // For GNSS SP3 positions only, differentiate the same past-only
          // sequence used in the original independent product comparison.
          const rate=velocity(values.slice(Math.max(0,index-24),index+1));
          assert.ok(rate.length===3&&rate.every(Number.isFinite));
          rates.push(rate);
        }
        return sample;
      });
      arcs.push({source,spec,maneuvers,truth,rates,archived:current.map(([norm])=>norm)});
    }
  }
  assert.equal(arcs.length,66);
  return {schema:1,hashes,frames,radio,standard,designs,advanced,cases,fleet,operations,mission,arcs,accuracy};
}

if(import.meta.main){
  const json=JSON.stringify(buildBundle());
  if(process.argv.includes('--write'))writeFileSync(new URL('../public/validation-bundle.json',import.meta.url),json+'\n');
  else assert.equal(json,readFileSync(new URL('../public/validation-bundle.json',import.meta.url),'utf8').trim());
  console.log(json.length,'bytes · SHA-256',sha256(json));
}
