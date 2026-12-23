import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {importScenario,exportScenario} from '../public/scenarios.mjs';

const cases=['Aster-RF','Atlantic-scenario','Aurora-scenario','Sable/Sable-selected','Sable-system',
  'Tidewatch-advanced','Tidewatch-fleet','Tidewatch-selected','Orbit-forecast/Scenarios/G03-2024-03-10',
  'Orbit-forecast/Scenarios/C38-2024-03-17-fit'];
const hash=text=>createHash('sha256').update(text).digest('hex');
// Keep the CLI's hashes byte-exact. Compatibility tests can additionally
// compare a specific archived format without changing production exports.
export function replayContracts(projectBytes=bytes=>bytes){
  return cases.map(name=>{
    const text=readFileSync(new URL('../examples/bundled/'+name+'.json',import.meta.url),'utf8').replace(/^\uFEFF/,''),data=JSON.parse(text);
    const project=importScenario(text);
    project.id=data.project.id; // import intentionally assigns a new ID
    const digest=options=>hash(projectBytes(exportScenario(project,options)));
    return {name,input:hash(text),public:digest(),full:digest({includePrivate:true})};
  });
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const rows=replayContracts(),dir='output/Import-audit';
  mkdirSync(dir,{recursive:true});
  const filename=join(dir,'replay-'+new Date().toISOString().replaceAll(':','-')+'.json');
  writeFileSync(filename,JSON.stringify(rows,null,2));
  console.log(rows.length,filename);
}
