import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,open,readFile,readdir,writeFile} from 'node:fs/promises';
import {availableParallelism,cpus,platform,arch,release,totalmem,freemem} from 'node:os';
import {join,resolve} from 'node:path';
import {gateStatus} from './release-metrics.mjs';

const profiles=[
  'engineering-scenario','engineering-navigation','engineering-sequence','installed-equipment',
  'access-boundaries','coastal-mission','mission-targeting','coverage-journey','coverage-followup','published-quantities',
  'rf-study','rf-operations','rf-export','specialist-exports','mission-sequence','pnt-checkpoint','rf-spectrum',
  'annual-checks','gmat-checks','client-compute','live-navigation','catalog-freeze',
  'extension-schema','portable-project','frame-metadata','resolution','experiment',
  'automation','bridge-transport','script-editor','object-templates','automation-workspace','workspace-script',
  'specialist-automation','specialist-panel','specialist-config','automation-coverage','extension-composition',
  'report-designer','report-transform','report-map','studio-export','automation-controls','automation-schedule',
  'automation-transfer','automation-artifacts','automation-campaign','automation-rf','automation-trades',
  'automation-workflow','agent-replay','agent-workflow','automation-evidence','object-edits','automation-catalog',
  'automation-comparison','automation-lunar','automation-engineering','specialist-registry','workbench',
  'calculation-library','report-composer','wide-reports','report-stream','studio-recovery','automation-pass',
  'automation-properties','automation-estimate','automation-rf-live',
  'automation-projects','automation-validation','automation-benchmark','workspace-controls','specialist-rf','automation-stream','report-input','property-edits','schedule','named-schedules','study-charts','radiation-journey'
];
const args=new Set(process.argv.slice(2));
for(const a of args)if(!['--unit','--navigation','--retry'].includes(a)&&!a.startsWith('--profiles='))throw Error('Unknown option '+a);
const selected=[...args].filter(a=>a.startsWith('--profiles=')).flatMap(a=>a.slice(11).split(','));
for(const name of selected)if(!profiles.includes(name))throw Error('Unknown browser check '+name);
if([args.has('--unit'),args.has('--navigation'),selected.length>0].filter(Boolean).length>1)throw Error('Choose one suite.');
const unitOnly=args.has('--unit'),timingOnly=args.has('--navigation');
// Browser profiles have isolated servers, caches and output directories.
// Heavy validation and navigation timings stay in their own sequential phases.
const browserJobs=Number(process.env.ORBITAL_BROWSER_JOBS??1);
if(!Number.isSafeInteger(browserJobs)||browserJobs<1)throw Error('ORBITAL_BROWSER_JOBS must be a positive integer.');
const time=new Date().toISOString();
await mkdir('output/Release',{recursive:true});
const dir=await mkdtemp(resolve('output/Release',time.replaceAll(':','-')+'-'));
// The project may be run from an ordinary folder with no VCS metadata.
// Record exactly which source versions were there when the gate started.
async function sources(){
  const map={};
  const files=['package.json','package-lock.json','public/validation-bundle.json','public/annual-reference.json',
    ...['eop','policy','stanford-reference'].map(s=>'validation/inputs/gmat-'+s+'.json')];
  for(const folder of ['.','public','tests','examples','validation']){
    for(const name of await readdir(folder)){
      if(/\.(mjs|css|html|wasm)$/.test(name))files.push(join(folder,name).replaceAll('\\','/'));
    }
  }
  for(const file of files.sort())map[file]=createHash('sha256').update(await readFile(file)).digest('hex');
  return map;
}
const initial=await sources();
await writeFile(join(dir,'sources.json'),JSON.stringify(initial,null,2));
const report={
  started:time,options:[...args],completed:false,fullRelease:!unitOnly&&!timingOnly&&!selected.length,
  environment:{node:process.version,system:[platform(),arch(),release()].join(' '),cpu:cpus()[0]?.model,
    availableCores:availableParallelism(),totalBytes:totalmem(),freeBytes:freemem()},
  profiles,browserJobs,attempts:[]
};
console.log('Release evidence:',dir);
let pendingSave=Promise.resolve();
const save=()=>pendingSave=pendingSave.then(()=>writeFile(join(dir,'summary.json'),JSON.stringify(report,null,2)));
await save();
async function attempt(name,argv,category,index){
  const folder=name+'-'+index;
  const out=join(dir,folder);
  await mkdir(out);
  const env={...process.env,ORBITAL_TEST_OUTPUT:out};
  // A release run always uses its own offline server and never refreshes
  // archived example evidence, even in a shell used for manual RF checks.
  for(const key of ['RF_HOST','SAVE_RF','SAVE_KESTREL','SAVE_SPECTRUM_SHOT'])delete env[key];
  if(name==='agent-workflow'){
    const prior=report.attempts.findLast(entry=>entry.name==='agent-replay'&&entry.code===0);
    if(prior)env.ORBITAL_REPLAY_INPUT=join(dir,prior.folder);
  }
  if(name!=='unit')env.CATALOG_CACHE=join(out,'cache');
  const file=await open(join(out,'run.log'),'wx');
  const attempt={name,folder,category,index,started:new Date().toISOString(),argv};
  console.log('Starting',folder);
  const t=performance.now();
  try{
    const proc=spawn(process.execPath,argv,{windowsHide:true,env,stdio:['ignore',file.fd,file.fd]});
    proc.on('error',e=>attempt.spawnError=e.message);
    await new Promise(resolve=>proc.once('close',(code,signal)=>{
      Object.assign(attempt,{code,signal});
      resolve();
    }));
  }finally{await file.close();}
  attempt.elapsedMs=Math.round(performance.now()-t);
  const log=await readFile(join(out,'run.log'),'utf8');
  if(name==='unit'){
    attempt.counts=Object.fromEntries([...log.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)/gm)].map(([,key,n])=>[key,Number(n)]));
    console.log('Tests',attempt.counts);
  }
  if(category==='timing'){
    const result=await readFile(join(out,'navigation.json'),'utf8').catch(()=>null);
    if(result){
      attempt.timings=JSON.parse(result).summary;
      console.log('Orbit ready · nearest rank',attempt.timings);
    }
  }
  report.attempts.push(attempt);
  await save();
  console.log(folder,attempt.code===0?'OK':'FAILED',attempt.elapsedMs+' ms');
  if(attempt.code!==0)console.error(attempt.spawnError??log.slice(-1500));
  return attempt.code===0;
}
async function check(name,argv){
  if(!await attempt(name,argv,'gate',1)&&args.has('--retry'))await attempt(name,argv,'gate',2);
}
async function checkBrowsers(names){
  const queue=[...new Set(names)];
  // This profile checks reload during draft writes and recovery. Do not add
  // contention from other GPU processes to its navigation timeout.
  const reload=browserJobs>1&&queue.includes('studio-recovery');
  if(reload)queue.splice(queue.indexOf('studio-recovery'),1);
  // The workflow consumes the files generated during the recorder check.
  const replay=queue.includes('agent-replay')&&queue.includes('agent-workflow');
  if(replay)queue.splice(queue.indexOf('agent-workflow'),1);
  async function lane(){
    while(queue.length){
      const name=queue.shift();
      await check(name,['tests/'+name+'.browser.mjs']);
      if(replay&&name==='agent-replay')await check('agent-workflow',['tests/agent-workflow.browser.mjs']);
    }
  }
  await Promise.all(Array.from({length:Math.min(queue.length,browserJobs)},lane));
  if(reload)await check('studio-recovery',['tests/studio-recovery.browser.mjs']);
}
if(selected.length){
  await checkBrowsers(selected);
}else if(!timingOnly){
  const files=(await readdir('tests')).filter(f=>f.endsWith('.test.mjs')).sort().map(f=>'tests/'+f);
  if(!files.length)throw Error('No Node tests found.');
  await check('unit',['--test','--test-reporter=tap','--test-concurrency=4',...files]);
  if(!unitOnly){
    await check('module-routes',['validation/release-routes.mjs']);
    await checkBrowsers(profiles);
  }
}
if(!unitOnly&&!selected.length){
  report.navigationComplete=await attempt('navigation',['validation/release-navigation.mjs'],'timing',1);
  if(!report.navigationComplete)console.warn('Navigation benchmark incomplete. Review its separate log.');
}
const final=await sources();
report.changedSources=Object.keys({...initial,...final}).filter(file=>initial[file]!==final[file]);
if(report.changedSources.length)console.warn('Source changed during the run. Repeat against a stable build.',report.changedSources);
report.finished=new Date().toISOString();
report.gates=gateStatus(report.attempts);
report.completed=true;
await save();
console.log('Correctness gates:',report.gates,'· Evidence:',join(dir,'summary.json'));
if(report.gates==='fail'||(timingOnly&&!report.navigationComplete))process.exitCode=1;
