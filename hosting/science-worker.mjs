// Each conversion gets a fresh, terminable worker. Ship its dependency graph
// in one response so that a round trip doesn't revalidate dozens of modules.
// Keep the large HDF5 runtime lazy, and keep the same URL and cache policy.
import {build} from 'esbuild';

export async function fileWorkerBundle(source){
  const {outputFiles:[file]}=await build({entryPoints:[source],write:false,bundle:true,
    format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'inline',
    define:{process:'undefined'},external:['h5wasm','/vendor/h5/hdf5_hl.js']});
  return file.contents;
}
