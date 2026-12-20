// Run with Node 22+. This example never loads the private observer or a live feed.
import { mkdir, writeFile } from 'node:fs/promises';
import * as library from 'satellite.js';
import { auroraSizing } from '../public/studio-script.mjs';
import * as astronomy from 'astronomy-engine';
import { studioExample, exportScenario, newEngine, reportCSV, solveLabTrade, labTradeCSV } from '../analysis.mjs';

const project=await studioExample();
const engine=newEngine(library,astronomy);
const report=engine.run(project,{id:'survey'});
const map=engine.run(project,{id:'footprint'});
const trade=solveLabTrade(project,auroraSizing,library,astronomy);

const dir=new URL('../output/',import.meta.url);
await mkdir(dir,{recursive:true});
for (const [file,data] of Object.entries({
  'Aurora-scenario.json':exportScenario(project,{includePrivate:true}),
  'Aurora-power.csv':reportCSV(report),
  'Aurora-contacts.csv':reportCSV(report,true),
  'Aurora-grid.csv':reportCSV(map),
  'Aurora-trade.json':JSON.stringify(trade.recipe,null,2),
  'Aurora-trade.csv':labTradeCSV(trade),
})) await writeFile(new URL(file,dir),data);

console.log(report.series[1].intervals.length,'contacts,',map.sites.length,'locations,',
  trade.rows.filter(x=>x.feasible).length,'of',trade.rows.length,'cases meet the charge constraint.');
