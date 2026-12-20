import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import * as lib from 'satellite.js';
import {applyActions,createScenario} from '../analysis.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {inspectPass} from '../public/studio-link-pass.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {epoch,scenario,setup} from './rf-automation-case.mjs';
const p=applyActions(createScenario({...scenario,lab:{},workspace:{}}),{version:1,commands:setup}).project;
const path=rfPaths(p)[0];
const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/rf-pass';
const {client,connect,close,errors}=await automationFixture();
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify(reply.error));
  revision=reply.revision;return reply.data;
}
async function run(args,state='complete'){
  const {id:job}=await call('of_rf',args);
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
    const status=await call('of_job',{job});
    if(status.state!=='running'){
      assert.equal(status.state,state,JSON.stringify(status.error));
      if(state==='failed')return status.error;
      return {...await call('of_results',{job,count:500}),job};
    }
    await new Promise(r=>setTimeout(r,30));
  }
  throw Error('Timed out waiting for pass.');
}
const read=(job,table)=>run({mode:'table',job,table});
const profile={electronics:{quality:{packetBits:32,ber:[[-200,.001],[200,.001]]}},signals:[
  {name:'Burst',frequencyMHz:2200,widthMHz:1,powerDbw:-125,start:epoch+5000,end:epoch+5200},
  {name:'Side carrier',frequencyMHz:2209,widthMHz:2,powerDbw:-130}
]};
try{
  await connect();await call('of_status');
  await call('of_new',{revision,...scenario});
  await call('of_commands',{revision,mode:'commit',document:{version:1,commands:setup}});
  const initial=revision,info=await call('of_rf',{mode:'inspect'});
  assert.ok(info.passControls.fields.bandwidthMHz);
  const settings={...info.paths[0].defaults.pass,profile};
  const request={mode:'run',domain:'pass',settings};
  const estimate=await call('of_rf',{...request,mode:'estimate'});
  assert.equal(estimate.manualChecks,2*estimate.samples);
  const evidence=[];
  let csv;
  for(const overrides of [profile,{...profile,txPowerW:10,frequencyMHz:2201,bandwidthMHz:20}]){
    const actual=await run({...request,settings:{...settings,profile:overrides}});
    const expected=inspectPass({...path.profile,...overrides},{...path,...scenario,lib});
    const summary=actual.rows[0];
    assert.equal(summary.passes,expected.access.length);
    assert.ok(summary.grossMB>summary.volumeMB&&summary.volumeMB>0);
    assert.ok(Math.abs(summary.volumeMB-expected.volumeMB)<1e-8);
    const passes=await read(actual.job,'passes');
    assert.ok(passes.rows[0].selected);
    const segments=await read(actual.job,'segments');
    const signals=await read(actual.job,'signals');
    const quality=await read(actual.job,'quality');
    assert.equal((await read(actual.job,'qualified')).total,expected.rows.filter(r=>r.qualified).length);
    assert.equal((await read(actual.job,'manual')).total,2);
    assert.equal(segments.total,expected.rows.length);
    const contributors=expected.rows.flatMap((r,i)=>(r.carriers??[]).map(c=>({i,...c})));
    assert.equal(signals.total,contributors.length);
    for(const [i,s] of contributors.entries()){
      const row=signals.rows[i];
      assert.equal(row.segment,s.i);
      assert.equal(row.manual,true);
      for(const k of ['id','name','frequencyMHz','widthMHz','powerDbw','inputDbw','overlap','filteredDbw'])
        assert.equal(row[k],s[k]??null,k);
    }
    for(const [i,r] of expected.rows.entries()){
      const segment=segments.rows[i],q=quality.rows[i];
      for(const k of ['start','end','time','mode','reason','bitErrorRate','packetErrorRate','meanGoodputMbps'])
        assert.equal(q[k],r[k]??null,k);
      assert.ok(Math.abs(segment.powerDbw-r.powerDbw)<1e-7);
    }
    assert.ok(signals.rows.some(r=>r.name==='Burst'&&r.end-r.start===200));
    csv=await call('of_export',{job:signals.job,kind:'csv'});
    assert.match(csv.text,/Side carrier/);
    assert.match(csv.text,/filteredDbw/);
    evidence.push({summary,revision:actual.summary.run.revision,powerDbw:segments.rows[0].powerDbw,
      signals:signals.total,overlap:signals.rows.find(r=>r.name==='Side carrier').overlap});
  }
  assert.notEqual(evidence[0].revision,evidence[1].revision);
  assert.ok(evidence[1].overlap>evidence[0].overlap);
  assert.ok(evidence[1].powerDbw>evidence[0].powerDbw);
  const missing=await run({...request,settings:{...settings,index:1}},'failed');
  assert.equal(missing.code,'INVALID_RF');
  assert.equal(initial,revision);
  assert.deepEqual(errors,[]);
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'verified.json'),JSON.stringify(evidence,null,2)+'\n');
  await writeFile(join(folder,'signals.csv'),csv.text);
  console.log('RF pass comparisons verified.',JSON.stringify(evidence));
}finally{await close();}
