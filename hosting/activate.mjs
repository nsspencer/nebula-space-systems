import {execFileSync} from 'node:child_process';
import {promises as fs} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

export async function switchRelease(next, {read,point,restart,check,stop}) {
  const old = await read('current');
  const previous = await read('previous');
  if (old === next) return;
  try {
    await point('previous',old);
    await point('current',next);
    await restart();
    await check(next);
  } catch (error) {
    await point('current',old);
    await point('previous',previous);
    if (old) {
      await restart();
      await check(old);
    } else await stop();
    throw error;
  }
}

if (import.meta.main) {
  if(process.platform!=='linux') throw Error('Activation runs only on a provisioned Linux host');
  const base='/srv/orbital';
  const releases=join(base,'releases');
  const next=process.argv[2];
  const valid=name=>/^[0-9a-f]{40}-[0-9]+-[0-9]+$/.test(name);
  if(!valid(next)) throw Error('Invalid release name');
  async function read(key) {
    try {
      const path=await fs.readlink(join(base,key));
      if(!path.startsWith(releases+'/') || !valid(path.slice(releases.length+1))) throw Error('Unexpected release link');
      return path.slice(releases.length+1);
    } catch(error) {if(error.code!=='ENOENT')throw error;return null;}
  }
  async function point(key,name) {
    const link=join(base,key);
    if(!name) {
      if(await read(key))await fs.unlink(link);
      return;
    }
    const staged=link+'.'+process.pid;
    await fs.symlink(join(releases,name),staged);
    await fs.rename(staged,link);
  }
  async function check(name) {
    const manifest=JSON.parse(await fs.readFile(join(releases,name,'.orbital-release','manifest.json')));
    const get=async path=>{
      const response=await fetch('http://127.0.0.1:4173'+path,{signal:AbortSignal.timeout(4000)});
      if(!response.ok)throw Error('Health check failed: '+path);
      return response;
    };
    for(let attempt=0;attempt<25;attempt++) {
      try {
        const health=await (await get('/healthz')).json();
        if(!health.ready||health.release!==manifest.id||!health.objects) throw Error('Release or catalog not ready');
        const head=await (await get('/api/catalog/head')).json();
        if(!head.count || !(await (await get('/static/'+manifest.id+'/app.mjs')).text()).includes('worker.mjs'))
          throw Error('Incomplete release');
        return;
      } catch(error){if(attempt===24)throw error;await wait(1000);}
    }
  }
  const service = action=>execFileSync('sudo',['-n','/usr/bin/systemctl',action,'orbital-field.service']);
  await switchRelease(next,{read,point,check,restart:()=>service('restart'),stop:()=>service('stop')});
  console.log('Healthy release',next);
}
