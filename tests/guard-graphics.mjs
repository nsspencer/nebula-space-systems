// Windows runs own exactly one browser process tree per guarded session.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {basename} from 'node:path';

export function guardGraphics(file){
  if(process.platform!=='win32')return;
  const test=basename(fileURLToPath(file),'.browser.mjs');
  if(process.env.ORBITAL_GUARDED_TEST===test)return;
  const runner=fileURLToPath(new URL('../validation/guarded_graphics.py',import.meta.url));
  const result=spawnSync('python',['-B',runner,test],{stdio:'inherit',windowsHide:true});
  if(result.error)throw result.error;
  process.exit(result.status??1);
}
