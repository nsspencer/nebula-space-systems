import {openLab} from '../agent-lab.mjs';
import {writeFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/workspace';
await mkdir(out,{recursive:true});
const client=await openLab();
let revision;
const call=async(name,args={})=>{
  const reply=await client.call(name,args);
  assert.equal(reply.ok,true,JSON.stringify(reply.error??reply.code));
  revision=reply.revision;
  return reply.data;
};
const batch=(...commands)=>call('of_commands',{document:{version:1,commands},revision,mode:'commit'});
const read=async()=> (await call('of_commands',{document:{version:1,commands:[{action:'workspace'}]},mode:'inspect'})).responses[0];
const edit=spec=>({action:'configureWorkspace',spec});
const wait=async job=>{
  let item=job;
  const deadline=Date.now()+30000;
  while(item.state==='running'){
    assert.ok(Date.now()<deadline);
    await new Promise(r=>setTimeout(r,50));item=await call('of_job',{job:item.id});
  }
  assert.equal(item.state,'complete',JSON.stringify(item.error));
  return call('of_results',{job:item.id,count:300});
};
try{
  const {scenario,document}=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{revision,...scenario});
  const kinds=(await call('of_catalog',{section:'kinds'})).rows;
  const relay=kinds.find(c=>c.kind==='chain'),output=kinds.find(c=>c.kind==='output');
  const [first,vehicle,last]=relay.example.spec.paths[0].nodes;
  const second=structuredClone(document.commands[1]);second.id='sat:3000000789';second.spec.perigeeKm=610;
  relay.example.spec.paths.push({nodes:[first,second.id,last],legs:[{},{}]});
  await batch(...document.commands,second,relay.setup.at(-1),relay.example,output.setup.at(-1),output.example);
  const routes=await wait(await call('of_run',{request:{id:relay.example.id,mode:'routes',stepSeconds:10}}));
  assert.equal(routes.summary.routes,2);
  assert.ok(routes.rows.some(r=>r.set==='route'&&r.route===2));
  const report=await wait(await call('of_run',{request:{id:'angles'}}));
  const epoch=scenario.start;
  const camera=(x,zoom)=>({view:'map',map:{x,y:.45,zoom}});
  const view={id:'map2',name:'Pacific',layers:{clouds:false,borders:true},camera:camera(.96,2),
    graphics:{[first]:{visible:false}}};
  const settings={views:[view],activeView:view.id,lanes:[relay.example.id],time:epoch+15000,visible:true,
    units:{angle:'rad',distance:'m'},cameras:{tracking:{from:vehicle,to:first,up:'local'},
    keyframes:[{time:epoch,camera:camera(.96,2)},{time:epoch+30000,camera:camera(.04,8)}],animate:true,
    scenes:[{rate:8,paused:false,view:{name:'Globe',camera:{view:'globe',inertial:true}}}]},
    task:{mode:'save',name:'Analyst',selected:vehicle}};
  await batch(edit(settings));
  const state=await read();
  assert.ok(Math.abs(state.interpolatedCamera.map.x-1)<1e-12);
  assert.ok(Math.abs(state.interpolatedCamera.map.zoom-4)<1e-12);
  assert.equal(state.views[1].graphics[first].visible,false);
  assert.equal(state.views[0].graphics?.[first],undefined);
  assert.equal(state.desk.cameras.tracking.from,vehicle);
  assert.equal(state.desk.selected,vehicle);
  assert.equal(state.outputs.length,1);
  assert.equal((await call('of_job',{job:report.job.id})).current,true);
  await batch(edit({activeView:'main',time:epoch,lanes:[]}));
  await batch(edit({task:{name:'Analyst',mode:'restore'}}));
  assert.deepEqual(await read(),state);
  const file=await call('of_export',{kind:'project',private:true});
  await call('of_import',{revision,text:file.text});
  assert.deepEqual(await read(),state);
  const invalid=await client.call('of_commands',{revision,mode:'commit',document:{version:1,commands:[
    edit({time:epoch+20000}),edit({cameras:{tracking:{to:'point:missing'}}})]}});
  assert.ok(!invalid.ok);assert.deepEqual(await read(),state);
  await batch({action:'scenario',spec:{start:epoch+60000,mask:8}},{action:'remove',id:output.example.id});
  assert.equal((await read()).time,epoch+60000);assert.equal((await read()).outputs.length,0);
  await writeFile(out+'/case.json',JSON.stringify({state,routes,invalid},null,2));
  console.log('Camera interpolation, view isolation, task restore, layers, output, timeline, route intervals:',routes.rows.length);
}finally{await client.close()}
