import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/specialist-config';
await mkdir(folder,{recursive:true});
const {client,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,900));
  revision=response.revision;
  return response.data;
};
const batch=(commands,mode='commit')=>call('of_commands',{revision,mode,document:{version:1,commands}});
const catalog=async section=>(await call('of_catalog',{section})).rows;
async function run(name,args){
  const {id:job}=await call(name,args);
  const end=Date.now()+90000;
  while(Date.now()<end){
    const status=await call('of_job',{job});
    if(status.state!=='running'){
      assert.equal(status.state,'complete',JSON.stringify(status.error));
      return {...await call('of_results',{job,count:1000}),job};
    }
    await new Promise(resolve=>setTimeout(resolve,60));
  }
  throw Error('Timed out waiting for '+job);
}
try{
  await connect();
  const config=await catalog('studyConfig');
  const {scenario,setup}=config[0];
  await call('of_new',{revision,name:'Power and exposure',...scenario});
  const commands=[...setup,...config.map(c=>c.example)];
  const before=revision;
  await batch(commands,'preview');
  assert.equal(revision,before);
  await batch(commands);
  const sources=await catalog('sources');
  const evidence={};
  for(const {domain,request} of config){
    assert.ok(sources.some(r=>r.source===request.source&&r.id===domain),domain);
    const result=await run('of_analysis',{request});
    const {rows,summary,job}=result;
    assert.equal(summary.run.domain,domain);
    assert.ok(rows.length);
    const quantity=domain==='engineering'?'flight/altitudeKm':domain==='radiation'?'belt-3000000701-worst/tid':rows.find(r=>r.count>1)?.quantity;
    const meta=rows.find(r=>r.quantity===quantity);
    assert.ok(meta&&meta.count>1,domain+' '+JSON.stringify(rows.slice(0,2)));
    const values=await run('of_quantity',{job,quantity});
    assert.equal(values.total,meta.count);
    evidence[domain]={count:rows.length,quantity,samples:values.total,unit:meta.unit,first:values.rows[0],last:values.rows.at(-1),revision:summary.run.revision};
    console.log(domain,evidence[domain]);
    if(domain==='radiation'||domain==='engineering'){
      const key=domain==='engineering'?'metrics/minBatteryPct':'dose-3000000701-worst/total';
      const scalar=rows.find(r=>r.quantity===key);
      assert.ok(Number.isFinite(scalar.value));
      Object.assign(evidence[domain],{quantityKey:key,value:scalar.value,headline:summary.headline});
      if(domain==='engineering')assert.ok(Math.abs(scalar.value-84.9394370378296)<1e-7);
      else assert.equal(scalar.value,summary.headline.runs[0].totalRadSi);
      for(const behavior of ['live','frozen']){
        const opts={mode:'commit',revision,id:domain+'-'+behavior,name:domain+' '+behavior,behavior,quantity:key,request};
        await call('of_bind',opts);
      }
    }
  }
  const initial=await catalog('bindings');
  assert.equal(initial.length,2);assert.ok(initial.every(k=>k.state==='current'));
  await batch([{action:'insert',kind:'component',id:'design-factor',spec:{op:'constant',name:'Design factor',params:{unit:'1',value:1}}}]);
  const design=await run('of_study',{mode:'start',recipe:{method:'grid',stepSeconds:60,
    dimensions:[{node:'design-factor',key:'value',values:[1,2]}],
    metrics:[{node:'design-factor',stat:'max',direction:'max'},{node:'radiation-live',stat:'mean'}]}});
  assert.equal(design.total,2);assert.ok(design.rows.every(row=>!row.partial));
  assert.equal((await call('of_job',{job:design.job})).current,true);
  const radiation=config.find(c=>c.domain==='radiation').example;
  await batch([{...radiation,mode:'update',spec:{depth:4}}]);
  assert.equal((await call('of_job',{job:design.job})).current,false);
  assert.equal((await client.call('of_promote',{job:design.job,mode:'commit',index:0,revision})).ok,false);
  assert.equal((await client.call('of_study',{mode:'resume'})).ok,false);
  const stale=await catalog('bindings');
  assert.deepEqual(stale.filter(s=>s.state==='stale').map(s=>s.id),['radiation-live']);
  await call('of_refresh',{revision,mode:'commit',ids:['radiation-live']});
  assert.ok((await catalog('bindings')).every(s=>s.state==='current'));
  const mission=config.find(c=>c.domain==='engineering').example;
  await batch([{...mission,mode:'update',spec:{operations:{timing:{durationS:400}}}}]);
  assert.deepEqual((await catalog('bindings')).filter(s=>s.state==='stale').map(s=>s.id),['engineering-live']);
  await call('of_refresh',{revision,mode:'commit'});
  assert.ok((await catalog('bindings')).every(s=>s.state==='current'));
  // A single maximum-phase comparison becomes the last case when the
  // comparison order reverses and both solar phases are enabled. Migrate
  // the old ordinal from the original private project, never from new rows.
  const [a,b]=['3000000702','3000000703'];
  const vehicle=(id,perigeeKm)=>({...setup[0],id:'sat:'+id,spec:{...setup[0].spec,name:'Comparison '+id,perigeeKm}});
  const change=spec=>({...radiation,mode:'update',spec});
  await batch([vehicle(a,20200),vehicle(b,1120),change({model:'max',compare:[a,b]})]);
  assert.equal((await catalog('bindings')).find(x=>x.id==='radiation-live').state,'unavailable');
  const request=config.find(c=>c.domain==='radiation').request;
  const dose='dose-'+a+'-max/total',belt='belt-'+a+'-max/tid';
  for(const [id,quantity] of [['comparedDose',dose],['comparedBelt',belt]]){
    await call('of_bind',{revision,mode:'commit',id,name:id,behavior:'live',request,quantity});
  }
  const readProject=async()=>JSON.parse((await call('of_export',{kind:'project',private:true})).text);
  const legacy=await readProject();
  const node=(file,id)=>file.project.lab.nodes.find(n=>n.id===id);
  const original=node(legacy,'comparedDose').params.value;
  const originalBelt=node(legacy,'comparedBelt').params.csv;
  const old=node(legacy,'comparedDose');
  old.origin.quantity=old.specialist.quantity='dose-1/total';
  await call('of_import',{revision,text:JSON.stringify(legacy)});
  const oldState=(await catalog('bindings')).find(x=>x.id==='comparedDose');
  assert.equal(oldState.state,'stale',JSON.stringify(oldState));
  assert.ok(oldState.reason.includes(dose));
  await batch([change({model:'both',compare:[b,a]})]);
  const ids=['comparedDose','comparedBelt'];
  const preview=await call('of_refresh',{revision,mode:'preview',ids});
  assert.deepEqual(preview.updated,ids);
  assert.equal(node(await readProject(),'comparedDose').origin.quantity,'dose-1/total');
  await call('of_refresh',{revision,mode:'commit',ids});
  const updated=await readProject();
  assert.equal(node(updated,'comparedDose').origin.quantity,dose);
  assert.equal(node(updated,'comparedDose').specialist.quantity,dose);
  assert.equal(node(updated,'comparedDose').params.value,original);
  assert.equal(node(updated,'comparedBelt').specialist.quantity,belt);
  assert.equal(node(updated,'comparedBelt').params.csv,originalBelt);
  assert.deepEqual(node(updated,'radiation-frozen'),node(legacy,'radiation-frozen'));
  const reordered=await run('of_analysis',{request});
  assert.equal(reordered.rows.find(row=>row.quantity===dose).value,original);
  assert.notEqual(reordered.rows.find(row=>row.quantity==='dose-3000000701-max/total').value,original);
  evidence.radiation.migration={before:oldState.quantity,after:dose,belt,original};
  assert.deepEqual(errors,[]);
  await writeFile(join(folder,'results.json'),JSON.stringify({evidence,stale,errors},null,2));
}finally{await close()}
