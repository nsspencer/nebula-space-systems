// Generate a single content-addressed module graph, including circular imports,
// import maps, worker entry points and runtime-selected GLBs. Never walk output/.
import {assets} from '../server.mjs';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {brotliCompress,constants,gzip} from 'node:zlib';
import {promisify} from 'node:util';
import {dirname,join} from 'node:path';
import {readPublicObserver} from './release-privacy.mjs';
await readPublicObserver();
const br = promisify(brotliCompress), gz = promisify(gzip);
const target = '.orbital-release';
const hash = createHash('sha256').update(await readFile(new URL(import.meta.url)));
const entries = [...assets].sort(([a],[b])=>a<b?-1:a>b?1:0);
const input = file => file.replace(/^output\//,'examples/bundled/');
for(const [path,[file,type]] of entries) {
  const data = await readFile(input(file));
  hash.update(JSON.stringify([path,type,data.length])).update(data);
}
const id = hash.digest('hex').slice(0,24);
const prefix = '/static/'+id;
const files = {};
let raw=0, compressed=0;
function rewrite(text) {
  return text.replace(/(["'`(])(\/[A-Za-z0-9_./-]+)/g,(match,quote,path)=>{
    if(path === '/' || !(assets.has(path) || /^\/(?:orbit-assets|assets|vendor)\//.test(path))) return match;
    return quote+prefix+path;
  });
}
for(const [path,[file,type]] of entries) {
  const src = input(file);
  const dest = join(target,id,path==='/'?'index.html':path.slice(1));
  await mkdir(dirname(dest),{recursive:true});
  const entry = files[path] = {type};
  if (!/^(?:text\/|application\/(?:json|wasm))/.test(type)) {
    await copyFile(src,dest);
    continue;
  }
  let bytes = await readFile(src);
  if (/^text\/(?:html|css|javascript)/.test(type) && !file.startsWith('node_modules/')) {
    bytes = Buffer.from(rewrite(bytes.toString()));
    if (path === '/weather-tracker.mjs') bytes = Buffer.from(bytes.toString().replace('../cloud-motion.mjs','./cloud-motion.mjs'));
  }
  await writeFile(dest,bytes);
  if (bytes.length < 512) continue;
  const smaller = await br(bytes,{params:{[constants.BROTLI_PARAM_QUALITY]:5}});
  if (smaller.length >= bytes.length) continue;
  entry.encoded = true;
  await writeFile(dest+'.br',smaller);
  await writeFile(dest+'.gz',await gz(bytes,{level:6}));
  raw+=bytes.length;
  compressed+=smaller.length;
}
await writeFile(join(target,'manifest.json'),JSON.stringify({id,files}));
console.log({id,assets:entries.length,compressibleBytes:raw,brotliBytes:compressed});
