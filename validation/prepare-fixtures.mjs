// Restore only missing example and regression files. Never replace local study results.
import {constants} from 'node:fs';
import {copyFile, mkdir, readdir, lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
let added=0;
async function prepare(source,destination){
  await mkdir(destination,{recursive:true});
  const info=await lstat(destination);
  if(info.isSymbolicLink()||!info.isDirectory())throw Error('Expected a local directory at '+destination);
  for(const entry of await readdir(source,{withFileTypes:true})){
    const input=join(source,entry.name),output=join(destination,entry.name);
    if(entry.isDirectory())await prepare(input,output);
    else if(entry.isFile()){
      try{await copyFile(input,output,constants.COPYFILE_EXCL);added++;}
      catch(error){if(error.code!=='EEXIST')throw error;}
    }
  }
}
await prepare(join(root,'examples','bundled'),join(root,'output'));
console.log('Prepared '+added+' missing sample files.');
