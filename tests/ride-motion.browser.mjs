import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const liveScience=process.env.NEBULA_LIVE_SITE==='yes';
const {client,page,connect,errors,close}=await automationFixture({agentOnly:true,liveScience,softwareGraphics:false});
let revision;
const objectId='sat:3000000701',q=s=>page.locator(s),field=k=>q('[data-motion="'+k+'"]');
async function call(name,args={}){
  const r=await client.call(name,args);
  assert.ok(r.ok,name+' '+JSON.stringify(r.error));revision=r.revision;return r.data;
}
try{
  // A ride also streams close-range surface imagery. Block just those
  // public tile GETs without permitting off-site traffic in the MCP test.
  if(liveScience){
    const tiles=[
      /^https:\/\/tiles\.maps\.eox\.at\/wmts\/1\.0\.0\/s2cloudless\/default\/WGS84\/\d+\/\d+\/\d+\.jpg$/,
      /^https:\/\/gibs\.earthdata\.nasa\.gov\/wmts\/epsg4326\/best\/VIIRS_Night_Lights\/default\/2016-01-01\/500m\/\d+\/\d+\/\d+\.png$/,
      /^https:\/\/gibs\.earthdata\.nasa\.gov\/wmts\/epsg4326\/best\/BlueMarble_NextGeneration\/default\/500m\/\d+\/\d+\/\d+\.jpg$/,
    ];
    for(const pattern of tiles)await page.context().route(pattern,r=>r.request().method()==='GET'?r.abort():r.fallback());
  }
  await connect(['write','run'],'live');
  await q('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Rotation verification',revision});
  const {document}=example;
  await call('of_commands',{mode:'preview',document,revision});
  await call('of_commands',{mode:'commit',document,revision});
  const epoch=example.scenario.start;
  const motion={mode:'tumble',epoch,rateDegS:[0,0,6],inertiaKgM2:[12,13,14],quaternion:[0,0,0,1]};
  const ride=async opts=>(await call('of_view',{window:'ride',objectId,revision,...opts})).rideMotion;
  const first=await ride({timeSec:10,motion});
  assert.equal(first.source,'custom');
  const read=async()=>(await call('of_live')).rideMotion;
  await q('#st-ride-motion').click({timeout:6000});
  assert.equal(await field('rateDegSZ').inputValue(),'6');
  if(process.env.NEBULA_MOTION_SCREENSHOT==='yes')await q('#orbit-sources').screenshot({path:'.orbital-cache/motion-controls.png'});
  assert.ok(Math.abs((await read()).quaternion[2]-.5)<1e-6);
  await field('inertiaKgM2X').fill('1000');
  await field('apply').click();
  assert.match(await field('status').textContent(),/moment/);
  await field('inertiaKgM2X').fill('12');
  await field('rateDegSZ').fill('3');
  await field('apply').click();
  await field('status').filter({hasText:'Applied'}).waitFor();
  assert.equal((await read()).initial.rateDegS[2],3);
  await field('mode').selectOption('measured');
  await field('csv').fill('elapsed_s,qx,qy,qz,qw\n0,0,0,0,1\n20,1,0,0,0');
  await field('apply').click();
  await field('status').filter({hasText:'Applied'}).waitFor();
  const arc=await read();
  assert.equal(arc.source,'measured');
  assert.ok(Math.abs(arc.quaternion[0]-Math.SQRT1_2)<1e-6);
  await q('#sources-close').click();
  assert.equal((await ride({timeSec:30})).source,'outside arc');
  assert.equal((await ride({timeSec:10})).source,'measured');
  assert.equal((await ride({motion:{mode:'auto'}})).source,'mission');
  const benchmark=await page.evaluate(async()=>{
    const {createRideMotion}=await import('/ride-motion.mjs');
    const now=Date.now(),record=['51','ECHO 1 DEB'],poses=[];
    let sum=0,start=performance.now();
    for(let i=0;i<50;i++)poses.push(createRideMotion(record,null,[1.2,.8,.2]));
    const init=(performance.now()-start)/poses.length;
    const sample=poses[0].sample;
    for(let i=0;i<2000;i++)sum+=sample(now+i*10)[0];
    const times=[];
    for(let i=0;i<5;i++){
      start=performance.now();
      for(let j=0;j<10000;j++)sum+=sample(now+(j%2?1:-1)*j*3600000)[0];
      times.push((performance.now()-start)/10);
    }
    return {setupMs:init,medianUsPerPose:times.sort((a,b)=>a-b)[2],finite:isFinite(sum)};
  });
  assert.ok(benchmark.finite);
  console.log('Browser · one active model · 50,000 random-access poses',benchmark);
  assert.deepEqual(errors,[]);
  console.log('Ride motion passed. MCP selection, timeline seeks, override, GUI validation, measured CSV, reset.',page.url());
}catch(e){
  console.error(errors.slice(0,3),await page.evaluate(()=>[document.querySelector('#orbit-view')?.dataset.phase,document.querySelector('#orbit-attitude-mode')?.textContent,document.querySelector('[data-motion=status]')?.textContent]).catch(()=>null));
  throw e;
}finally{await close()}
