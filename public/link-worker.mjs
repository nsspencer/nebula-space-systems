import * as satellite from '/assets/satellite.mjs';
import {satelliteRecord} from './astro.mjs';
import {sampleLink} from './link-geometry.mjs';
let satrec;
self.onmessage=({data:{record,point,start,end,id}})=>{
  try {
    if(record)satrec=satelliteRecord(record,satellite);
    const samples=sampleLink(satrec,point,start,end,satellite);
    self.postMessage({id,samples},Object.values(samples).map(a=>a.buffer));
  } catch(error) {self.postMessage({id,error:error.message});}
};
