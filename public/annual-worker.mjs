import * as lib from '/assets/satellite.mjs';
import {loadAnnual,annualReplay} from './annual-checks.mjs';

self.onmessage=async({data})=>{
  try{
    const bundle=await loadAnnual();
    const result=annualReplay(bundle,lib,{...data,onProgress:p=>self.postMessage(p)});
    self.postMessage({result});
  }catch(e){self.postMessage({error:e.message});}
};
