import {budgetWorker} from './compute-settings.mjs';
import {runTask} from './worker-protocol.mjs';

export function prepareExtension(input,{timeSeconds=10,budgetMiB=64,signal,progress,...options}={}){
  if(!(Number.isFinite(timeSeconds)&&timeSeconds>0&&Number.isFinite(budgetMiB)&&budgetMiB>0))
    throw Error('Set positive extension memory and execution budgets.');
  const source=input instanceof Blob?{file:input}:{text:typeof input==='string'?input:JSON.stringify(input)};
  const worker=budgetWorker('/extension-worker.mjs','Check provider package',{interactive:true,workerMiB:Math.ceil(budgetMiB)});
  return runTask(worker,'compile',{...source,budgetMiB,options},{signal,progress,timeoutMs:Math.ceil(timeSeconds*1000)});
}
