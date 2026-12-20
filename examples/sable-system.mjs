// Portable synthetic configuration. Only this build utility uses Node.
// The scenario contains model inputs. The browser computes every result.
import {readFileSync,writeFileSync} from 'node:fs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {shareEquipment} from '../public/rf-equipment.mjs';
import {normalizeRFOperations} from '../public/rf-operations-model.mjs';
import {buildGraph} from '../public/lab-engine.mjs';

const p=importScenario(readFileSync(new URL('../output/Sable/Sable-study.json',import.meta.url),'utf8'));
p.name='Sable · Shared receiver';
p.id='sable-shared-receiver';
let count=0;
const paths=rfPaths(p);
p.lab=shareEquipment(p,paths,{name:'Sable',makeId:()=>'sable-gear-'+(++count)}).lab;
for(const n of p.lab.nodes){
  if(n.op==='rfChannel')n.hardware.electronics={filter:{model:'butterworth',order:4}};
}
p.workspace.rfOperations=normalizeRFOperations({
  ids:paths.map(path=>path.id),start:p.start,end:p.end,overloadScope:'pool',
  channels:1,spanMHz:.55,retune:.25,acquire:.5,recover:.1,loadW:9,recordMbps:.25,
  dutyPct:80,detectPct:98,missingPct:2,falsePct:1,sharedSigma:.2,noiseSigma:.1,
  pathSigma:.25,fadeSigma:.1,fadeSeconds:20,draws:32,axis:'channels',levels:[1,2,3]
});
buildGraph(p);
writeFileSync(new URL('../output/Sable-system.json',import.meta.url),exportScenario(p,{includePrivate:true})+'\n');
