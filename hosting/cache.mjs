import {promises as fs} from 'node:fs';
import {dirname,join} from 'node:path';
export const MiB=1024*1024;

// One writer per directory. Include temporary files and replacement overlap.
// An exhausted budget leaves the last published files untouched.
export function boundedWriter(limit) {
  let tail = Promise.resolve();
  return function write(path,bytes) {
    if (!limit) return fs.writeFile(path,bytes);
    const work = tail.then(async()=>{
      const dir = dirname(path);
      let total = Buffer.byteLength(bytes);
      for (const entry of await fs.readdir(dir,{withFileTypes:true})) {
        if (!entry.isFile()) continue;
        const file = join(dir,entry.name);
        const stat = await fs.stat(file).catch(error=>{
          if(error.code!=='ENOENT') throw error;
        });
        if(!stat)continue;
        if (/\.[a-f0-9-]{36}\.part$/.test(entry.name) && Date.now()-stat.mtimeMs>3600000) {
          await fs.unlink(file);
        } else total+=stat.size;
      }
      if(total>limit) throw Error('Feed cache budget exhausted');
      try {await fs.writeFile(path,bytes);}
      catch(error){await fs.unlink(path).catch(()=>{});throw error;}
    });
    tail = work.catch(()=>{});
    return work;
  };
}
