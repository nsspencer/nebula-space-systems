// node examples/ocean-trade.mjs
// Use the same North Atlantic definition as the browser demo, switching
// all three simulated spacecraft to the J2 + J3 numerical force model.
import { mkdir, writeFile } from 'node:fs/promises';
import { exampleSurvey } from '../public/studies.mjs';
import { createVehicle, validateScenario, runSweep, tradeSummary, tradeCSV, exportScenario, exportReport } from '../analysis.mjs';

const project = await exampleSurvey();
project.name = 'North Atlantic · J2 + J3';
project.activeCoverageId = 'ocean';
project.records = project.records.map(record => {
  const [id,name,epoch]=record;
  const {model,color,attitude,definition}=record[16];
  return createVehicle({kind:'ideal',id,name,epoch,model,color,attitude,definition,propagator:'j3'});
});
const scenario = validateScenario(project);
const definition = scenario.coverageDefinitions.find(d => d.id===scenario.activeCoverageId);
const output = new URL('../output/', import.meta.url);
await mkdir(output,{recursive:true});
const write=(file,text)=>writeFile(new URL(file,output),text,'utf8');
const rows=[];
for(const entry of runSweep(scenario)){
  rows.push(tradeSummary(entry,entry.result));
  if(entry.value===60)await write('Atlantic-60deg-report.json',exportReport(entry.report,{includePrivate:true}));
}
await write('Atlantic-scenario.json',exportScenario(scenario,{includePrivate:true}));
const table=tradeCSV(definition,rows);
await write('Atlantic-trade.csv',table);
console.log(table.trim());
