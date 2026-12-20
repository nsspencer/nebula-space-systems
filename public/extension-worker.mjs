import {compileExtension} from './extension-schema.mjs';
import {workerDispatcher} from './worker-protocol.mjs';
// Explicit admission on source and materialized outputs, plus termination
// from the parent on cancellation or elapsed budget. No executable uploads.
async function compile({file,text,budgetMiB,options},progress){
  if(!Number.isFinite(budgetMiB)||budgetMiB<=0)throw Error('Set a positive working memory allowance.');
  const size=file?file.size:new TextEncoder().encode(text).length;
  const limit=budgetMiB*1048576;
  const guard=n=>{if(n>limit)throw Error('Estimated working data exceeds the memory allowance. Increase the budget or split the package.')};
  guard(12*size);
  progress(0);
  const raw=file?await file.text():text;
  const result=compileExtension(raw,options,progress);
  const output=new TextEncoder().encode(JSON.stringify(result)).length;
  const estimatedBytes=12*size+4*output;
  guard(estimatedBytes);
  return {...result,estimatedBytes};
}
self.onmessage=workerDispatcher({compile});
