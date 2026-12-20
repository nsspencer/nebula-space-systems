// Recalculate both votes on the identical 12 buses, as a cache hit would.
// Never seed a trajectory, contact time or vote from the external reference.
import * as lib from 'satellite.js';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,appendFileSync} from 'node:fs';
import {coverageInputs} from '../public/definitions.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {coverageBatch,coveragePlan,gridAssembler,withCoverageRuntime} from '../public/coverage.mjs';
import {runtimeFor} from '../public/compute-engine.mjs';
import {csvTable,figureRows,locationMetrics,normalizeFigure} from '../public/figures.mjs';

const names=['one-or-more','two-or-more'];
const metrics=['coveragePct','longestGapS','meanRevisitS','p95RevisitS','passes','maxSimultaneous','firstAccessS'];
const base='output/Meridian/',cache='.orbital-cache/meridian/';
mkdirSync(cache,{recursive:true});
mkdirSync(base,{recursive:true});
const projects=names.map(n=>importScenario(readFileSync('validation/inputs/Meridian/'+n+'.json','utf8')));
const inputs=projects.map(p=>coverageInputs(p));
assert.deepEqual(inputs[0],{...inputs[1],requiredCount:1});
assert.equal(inputs[1].requiredCount,2);
const runtime=await runtimeFor({engine:'wasm',stateCache:65536},{binary:readFileSync('public/compute-kernel.wasm')});
for(const mode of ['sampled','refined']){
  const t=performance.now();
  const runs=projects.map((p,i)=>{
    const input={...inputs[i],grid:{...inputs[i].grid,mode}};
    const job=coveragePlan(input,lib).next().value;
    const {start,end,settings}=job;
    const name=base+names[i]+'-refined';
    const definition=p.coverageDefinitions[0];
    if(mode==='refined'){
      p.name='Meridian · '+(i+1)+'+ · refined';
      definition.settings.grid.mode=mode;
      p.study.grid.mode=mode;
      for(const metric of metrics.slice(2))definition.figures.push(normalizeFigure({metric,id:'meridian-'+metric}));
      const json=exportScenario(p,{includePrivate:true});
      assert.deepEqual(coverageInputs(importScenario(json)),input);
      writeFileSync(name+'.json',json);
    }
    return {name,job,data:[],figures:definition.figures,assemble:gridAssembler(settings,start,end)};
  });
  const {orbits,settings,grid,start,end}=runs[0].job;
  assert.equal(grid.length,64800);
  const batch=withCoverageRuntime(runtime,()=>coverageBatch(orbits,settings,lib));
  const step=256;
  for(let i=0;i<grid.length;i+=step){
    const places=grid.slice(i,i+step);
    const rows=batch(places);
    for(const run of runs){
      const cells=places.map((p,j)=>run.assemble(p,rows[j]));
      const result={cells,start,end,targets:[]};
      for(const s of cells){
        const row=locationMetrics(s,result);
        run.data.push(metrics.map(k=>row[k]));
      }
      if(mode==='refined'){
        const table=figureRows(result,run.figures);
        if(i) table.shift();
        appendFileSync(run.name+'.csv',csvTable(table),{flag:i?'a':'w'});
      }
    }
    if(i%4096===0)console.log(mode,i,Math.round(performance.now()-t),'ms');
  }
  writeFileSync(cache+'studio-'+mode+'.json',JSON.stringify({columns:metrics,
    data:{1:runs[0].data,2:runs[1].data}}));
  console.log(mode,'done',Math.round(performance.now()-t),'ms',runtime.take());
}
runtime.close();
