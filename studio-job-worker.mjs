// Accept validated, declarative study definitions only. No uploaded code.
import {parentPort,workerData} from 'node:worker_threads';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {solveLabTrade} from './public/lab-trade.mjs';
const {project,recipe}=workerData;
try{
  let stamp=0;
  const result=solveLabTrade(project,recipe,library,astronomy,{onProgress:progress=>{
    if(Date.now()-stamp>=200){parentPort.postMessage({progress});stamp=Date.now();}
  }});
  parentPort.postMessage({result});
}catch(e){parentPort.postMessage({error:e.message});}
