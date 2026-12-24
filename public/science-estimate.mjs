import {lookupDataset,outputFile} from './science-model.mjs';
import {pythonMemoryPlan} from './science-memory.mjs';

// Keep render-time estimates separate from enforcement on resolved inputs.
// The binary representation understates the JS object, quality, transfer
// and output costs. Unknown native results must be checked again at dispatch.
export function nativeEstimate(files,limits,study){
  let inputBytes=0,expandedBytes=0;
  for(const file of files){
    inputBytes+=file.bytes;
    expandedBytes+=file.total*(112+32*file.table.columns.length)+2*file.bytes;
  }
  const outputBytes=limits.outputBytes??limits.bufferBytes;
  const limitBytes=limits.memoryMiB?limits.memoryMiB*1048576:8*limits.bufferBytes;
  const peakBytes=inputBytes*3+expandedBytes*2+outputBytes*5+(study?.estimatedBytes??0);
  return {inputBytes,expandedBytes,outputBytes,peakBytes,limitBytes};
}
export function estimateExecution(model,current,d,parameters,environment,study,limits){
  const inputs=[],warnings=[];
  for(const p of d.inputs){
    const file=p.dataset?lookupDataset(model,p.dataset):
      p.analysis&&current.has(p.analysis)?outputFile(model,current.get(p.analysis),p.output):null;
    if(file)inputs.push({id:p.id,file});
    else warnings.push('Input '+p.id+' must be resolved before a complete estimate is available.');
    if(p.columns&&file&&p.columns.length<file.table.columns.length)
      warnings.push('Estimate includes all columns before projecting '+p.id+'.');
  }
  const files=inputs.map(i=>i.file);
  const cases=study?.count??1;
  const caseSize=d.mode==='stream'?Math.max(1,files[0]?.pages.length??1):1;
  const count=caseSize*Math.ceil(cases/(d.vectorBatch??1));
  const estimate=d.engine==='python'?pythonMemoryPlan({definition:d,parameters,inputs,count,caseSize,cases,limits,environment,sweep:study}):
    nativeEstimate(files,limits,study);
  const {peakBytes}=estimate;
  if(study?.estimatedBytes>limits.bufferBytes)warnings.push('Study report exceeds the current working allowance.');
  return {...estimate,peakBytes,cases,batches:count,complete:inputs.length===d.inputs.length,
    reusable:!study&&current.has(d.id),warnings:[...warnings,...(estimate.warnings??[])]};
}
