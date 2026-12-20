import * as satellite from '/assets/satellite.mjs';
import { streamCoverage } from './coverage-stream.mjs';
import { runtimeFor,executionLabel } from './compute-engine.mjs';

self.onmessage = async ({ data:{input,compute,tiles=true,preview=true} }) => {
  let runtime;
  const execution=()=>runtime?{...runtime.stats,engine:executionLabel(runtime.stats),policy:runtime.settings}:{};
  try {
    if(input.grid)runtime=await runtimeFor(compute);
    let lastProgress=-Infinity,lastTile=-Infinity;
    const result = await streamCoverage(input, satellite,{
      runtime,preview,
      onTimeline:timeline=>self.postMessage({timeline},[timeline.buffer]),
      onPacket:packet=>self.postMessage({packet},[packet.data.buffer]),
      onProgress:progress=>{
        const now=performance.now();
        if(progress===1||now-lastProgress>=100){lastProgress=now;self.postMessage({progress});}
      },
      onTile:tiles?tile=>{
        const now=performance.now();
        if(preview||tile.completed===tile.total||now-lastTile>=120){lastTile=now;self.postMessage({tile});}
      }:undefined
    });
    self.postMessage({ result,execution:execution() });
  } catch (error) {
    self.postMessage({ error: error.message,execution:execution() });
  }finally{runtime?.close();}
};
