// Rebuild with Node 22 and WABT 1.0.37 in the project's isolated build cache.
// npm install --prefix .orbital-cache/compute-build --ignore-scripts --no-fund --no-audit wabt@1.0.37
import {readFile,writeFile} from 'node:fs/promises';
import wabt from '../.orbital-cache/compute-build/node_modules/wabt/index.js';
const api=await wabt(),features={simd:true};
const source=await readFile(new URL('./compute-kernel.wat',import.meta.url),'utf8');
const module=api.parseWat('compute-kernel.wat',source,features);
module.resolveNames();module.validate(features);
const {buffer}=module.toBinary({write_debug_names:false});
if(!WebAssembly.validate(buffer))throw Error('Kernel failed native validation.');
const path=new URL('../public/compute-kernel.wasm',import.meta.url);
if(process.argv.includes('--check')){
  if(!Buffer.from(buffer).equals(await readFile(path)))throw Error('Rebuild the changed kernel.');
}else await writeFile(path,buffer);
console.log(buffer.byteLength,'bytes · WebAssembly SIMD');
