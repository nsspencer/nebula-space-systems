// Rebuild the editable Studio example and archived six-case study offline.
import {writeFile} from 'node:fs/promises';
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {atlanticExample,serviceStudy as recipe} from '../public/studio-script.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {newEngine} from '../public/lab-engine.mjs';
import {solveLabTrade,archivedStudy} from '../public/lab-trade.mjs';
import assert from 'node:assert/strict';

const scenario=await atlanticExample();
const result=solveLabTrade(scenario,recipe,satellite,astronomy);
const engine=newEngine(satellite,astronomy);
const report=engine.run(scenario,{id:'service-report'});
const service=report.series.find(s=>s.id==='available').intervals;
const duration=service.reduce((sum,w)=>sum+w.end-w.start,0);
const coverage=engine.run(scenario,{id:'powered-percent',mode:'at'}).value;
assert.ok(duration>0&&Math.abs(duration*100/(scenario.end-scenario.start)-coverage)<1e-5);
assert.ok(service.some(w=>w.start<=scenario.time&&w.end>scenario.time));
const data=JSON.parse(exportScenario(scenario,{includePrivate:true}));
data.study={version:1,recipe:result.recipe,result,createdUtc:new Date().toISOString()};
const text=JSON.stringify(data,null,2);
assert.equal(archivedStudy(importScenario(text),data.study).rows.length,6);
await writeFile(new URL('../output/Atlantic-service.json',import.meta.url),text);
console.log({passes:service.length,duration,coverage,time:scenario.time,baseline:result.baseline,top:result.rows[0]});
