// Local files only. No GUI session, browser storage, or saved case cache.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {applyActions,createScenario,createEvaluator,buildGraph,importScenario,solveLabTrade} from '../analysis.mjs';
import {archivedStudy} from '../public/lab-trade.mjs';
import {compareStudy} from '../public/analysis-api.mjs';

const args=process.argv.slice(2),fromCommands=args.includes('--from-commands');
const file=args.find(x=>!x.startsWith('--'))??new URL('../output/Tidewatch-fleet-study.json',import.meta.url);
const local=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'));
let study;
const original=importScenario(readFileSync(file,'utf8'),{onStudy:entry=>{study=entry;}});
if(!study)throw Error('Choose a full scenario package including the saved study.');
const saved=archivedStudy(original,study);
let project=original,recipe=study.recipe;
if(fromCommands){
  const inputs=local('./tidewatch-study.json');
  project=applyActions(createScenario(inputs.scenario),local('./tidewatch-commands.json')).project;
  recipe=inputs.recipe;
}
// Compare physical inputs and the complete recipe, ignoring the random project
// ID, transient window layout, result caches and GUI provider pin markers.
function inputs(p,recipe){
  const {start,end,mask,records,targets,coverageDefinitions,activeCoverageId,lab=buildGraph(p).lab}=p;
  return {start,end,epoch:p.epoch??start,mask,records,targets,coverageDefinitions,activeCoverageId,
    constraints:p.workspace?.constraints,recipe,lab:{...lab,nodes:lab.nodes.map(({provider,...node})=>node)}};
}
const canonical=value=>JSON.parse(JSON.stringify(value,(_key,v)=>
  v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v));
const model=canonical(inputs(project,recipe));
if(!isDeepStrictEqual(model,canonical(inputs(original,study.recipe))))throw Error('The command-built inputs differ from the saved scenario.');
const hash=createHash('sha256').update(JSON.stringify(model)).digest('hex');
const result=compareStudy(saved,solveLabTrade(project,recipe,library,astronomy));
const intervals={};
if(!args.includes('--skip-intervals')){
  const graph=buildGraph(project);
  const evaluator=createEvaluator({project,objects:graph.objects,library,astronomy});
  for(const node of graph.objects.values())if(node.relationship||node.device){
    intervals[node.id]=evaluator.intervals(node.id,project.start,project.end,30);
  }
}
console.log(JSON.stringify({inputSha256:hash,start:project.start,end:project.end,intervals,...result},null,2));
if(!result.matches)process.exitCode=1;
