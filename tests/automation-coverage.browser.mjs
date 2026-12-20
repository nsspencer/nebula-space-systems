import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/coverage';
await mkdir(folder,{recursive:true});
const {client,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,900));
  revision=response.revision;
  return response.data;
};
const batch=commands=>call('of_commands',{revision,mode:'commit',document:{version:1,commands}});
const wait=async(job,state='complete')=>{
  const end=Date.now()+60000;
  while(Date.now()<end){
    const status=await call('of_job',{job});
    if(status.state!=='running'){
      assert.equal(status.state,state,JSON.stringify(status.error));
      return status;
    }
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw Error('Timed out waiting for '+job);
};
async function run(name,args,count=50){
  const {id:job}=await call(name,args);
  await wait(job);
  return {...await call('of_results',{job,count}),job};
}

try{
  await connect();
  await call('of_status');
  const start=1797292800000;
  await call('of_new',{revision,name:'Two-pass design',start,end:start+7200000,epoch:start});
  const id='coverage:network';
  const definition={action:'insert',kind:'coverage',id,spec:{
    name:'Fleet access',assetIds:['3000000701','3000000702'],targetIds:['gs'],
    settings:{mask:5,requiredCount:2,grid:{spacing:2,mode:'sampled',streamed:true},stepSeconds:30},
    figures:[{id:'duration',metric:'contactS',threshold:30},{id:'gap',metric:'longestGapS',statistic:'p95'},
      {id:'score',metric:'custom',expression:'contactS / windowS',unit:'1'}]}};
  await batch([{action:'insert',kind:'point',id:'point:gs',spec:{label:'South',latitude:0,longitude:-84,heightKm:0}},
    ...[1,2].map(i=>({action:'insert',kind:'vehicle',id:'sat:300000070'+i,
      spec:{kind:'ideal',name:'Coast '+i,epoch:start,perigeeKm:475,inclination:52,raan:i-1}})),definition]);
  const absent=await client.call('of_coverage',{id:'coverage:absent',mode:'estimate'});
  assert.equal(absent.error.code,'UNKNOWN_COVERAGE');
  const estimate=await call('of_coverage',{mode:'estimate',id,cellIntervals:true});
  assert.equal(estimate.cells,16200);
  const cancelled=await call('of_coverage',{mode:'run',id});
  await call('of_job',{job:cancelled.id,action:'cancel'});
  await wait(cancelled.id,'cancelled');
  const original=await run('of_coverage',{mode:'run',id,cellIntervals:true});
  const {run:meta,tables}=original.summary;
  assert.equal(meta.basis.required,2);
  assert.equal(meta.basis.population,'cells');
  assert.equal(tables.length,7);
  const precise=await run('of_precision',{mode:'coverage',id,axis:'time',saveCells:true});
  const changes=await run('of_precision',{mode:'table',job:precise.job,table:'changes'});
  assert.ok(changes.summary.summary.changeTotals);
  const proposal=await call('of_precision',{mode:'proposal',job:precise.job,id:'coverage:twice'});
  assert.equal(proposal.document.commands[0].spec.settings.stepSeconds,15);
  await call('of_commands',{revision,mode:'preview',document:proposal.document});
  const summary=original.rows[0];
  assert.ok(summary.meanCoveragePct>0&&summary.meanCoveragePct<100);
  assert.ok(Math.abs(summary.meanCoveragePct-100*summary.figure_score)<1e-9);
  const read=(table,count)=>run('of_coverage',{mode:'table',job:original.job,table},count);
  const cells=await read('cells',1),timeline=await read('timeline',500),intervals=await read('intervals',3);
  assert.equal(cells.total,estimate.cells);
  assert.equal(intervals.rows[0].site,'point:gs');
  assert.ok(intervals.rows.some(r=>r.kind==='cell'));
  const cellPage=await call('of_results',{job:cells.job,offset:510,count:4});
  assert.deepEqual(cellPage.rows.map(r=>r.site),['cell:510','cell:511','cell:512','cell:513']);
  let integrated=0;
  for(const [i,row] of timeline.rows.entries())if(i)integrated+=timeline.rows[i-1].coveragePct*(row.time-timeline.rows[i-1].time);
  const errorPct=Math.abs(integrated/(summary.end-summary.start)-summary.meanCoveragePct);
  assert.ok(errorPct<1e-9);
  const freeze={job:timeline.job,id:'saved-area',column:'coveragePct',time:'time',interpolation:'hold',name:'Frozen area'};
  const originalRevision=revision;
  const proposed=await call('of_publish',{...freeze,revision,mode:'preview'});
  assert.equal(revision,originalRevision);assert.equal(proposed.rows,timeline.total);
  assert.equal((await call('of_publish',{...freeze,revision,mode:'commit'})).unit,'%');
  const sample=timeline.rows[Math.floor(timeline.rows.length/2)];
  const checkFrozen=async()=>{
    const fixed=await run('of_run',{request:{id:'saved-area',time:sample.time,mode:'at'}});
    assert.equal(fixed.rows[0].value,sample.coveragePct);
  };
  await checkFrozen();
  const transformed=await run('of_transform',{mode:'run',sources:[{job:cells.job,id:'fleet'}],
    spec:{version:1,filters:[{column:'met_duration',op:'eq',value:true}],
      select:[{column:'site'},{column:'longitude'},{column:'latitude'},{column:'figure_duration',unit:'min'}],
      sort:[{column:'figure_duration',direction:'desc'}]}},3);
  assert.ok(transformed.total>0&&transformed.total<estimate.cells);
  assert.ok(transformed.rows[0].figure_duration>0);
  const csv=await call('of_export',{kind:'csv',job:transformed.job,count:3});
  assert.match(csv.text,/longitude/);
  assert.match(csv.text,/cell:/);
  await batch([{action:'insert',kind:'point',id:'point:other',spec:{label:'Unselected',latitude:25,longitude:12,heightKm:0}}]);
  assert.equal((await wait(original.job)).current,true);
  await batch([{...definition,action:'replace',spec:{...definition.spec,settings:{...definition.spec.settings,requiredCount:1}}}]);
  for(const result of [original,cells,timeline,transformed])assert.equal((await wait(result.job)).current,false);
  assert.deepEqual((await read('cells',1)).rows,cells.rows);
  const revised=await run('of_coverage',{mode:'run',id,table:'timeline'});
  await checkFrozen();
  assert.equal((await client.call('of_publish',{...freeze,mode:'commit',revision,id:'duplicate-area'})).error.code,'STALE');
  assert.equal(revised.summary.run.basis.required,1);
  assert.equal(revised.summary.table.time,'time');
  assert.notEqual(revised.summary.run.revision,meta.revision);
  assert.deepEqual(errors,[]);
  const evidence={tables,estimate,summary,maximumTimelineMeanDifferencePct:errorPct,
    qualifiedCells:transformed.total,sample:transformed.rows,engine:meta.execution.engine,
    conditions:['unknown ID rejected','worker cancelled','cross-page IDs contiguous',
      'unrelated insertion current','selected definition change stale','frozen page unchanged','fresh timing rerun']};
  await writeFile(join(folder,'coverage.json'),JSON.stringify(evidence,null,2)+'\n');
  await writeFile(join(folder,'qualifying-sites.csv'),csv.text);
  console.log('Coverage browser',summary.cells,'cells,',timeline.total,'events,',transformed.total,'qualified, mean error',errorPct);
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
