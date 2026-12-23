import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {automationTools} from '../public/automation-tools.mjs';

export async function analyzeSite(invoke,names,page,checkMaps,blocked){
  assert.deepEqual([...names].sort(),automationTools().map(t=>t.name).sort());
  const used=new Set();
  let revision,calls=0;
  const run=async(name,args={})=>{
    const reply=await invoke(name,args);
    assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
    used.add(name);calls++;revision=reply.revision;
    return reply.data;
  };
  const complete=async(name,args)=>{
    const {id}=await run(name,args);
    const result=await run('of_wait',{job:id,timeoutMs:10000});
    assert.equal(result.state,'complete',name+' '+JSON.stringify(result.error));
    return id;
  };
  const hashes={};
  const file=async(job,format)=>{
    const desc=await run('of_stream',{mode:'file',job});
    const parts=[];
    for(let offset=0;offset<desc.bytes;){
      const {base64}=await run('of_transfer',{action:'read',transfer:desc.transfer,offset,count:24576});
      const bytes=Buffer.from(base64,'base64');
      assert.ok(bytes.length>0);offset+=bytes.length;parts.push(bytes);
    }
    const data=Buffer.concat(parts);
    assert.equal(data.length,desc.bytes);
    assert.equal(createHash('sha256').update(data).digest('hex'),desc.sha256);
    hashes[format]=desc.sha256;
    await run('of_transfer',{action:'drop',transfer:desc.transfer});
    return data;
  };
  const status=await run('of_status');
  assert.equal(status.mode,'live');
  assert.ok((await run('of_catalog',{section:'layers',id:'satellites'})).rows.length);
  const example=(await run('of_catalog',{section:'examples',id:'Look angle report'})).rows[0];
  const start=example.scenario.start;
  await run('of_new',{revision,...example.scenario,name:'Codex · coastal downlink'});
  await page.locator('#st-scenario').filter({hasText:'coastal downlink'}).waitFor();
  await run('of_commands',{mode:'preview',document:example.document,revision});
  await run('of_commands',{mode:'commit',document:example.document,revision});
  const site='point:gs',vehicle='sat:3000000701';
  const job=await complete('of_run',{request:{id:'angles'}});
  const {total}=await run('of_results',{job,count:1});
  assert.equal(total,361);
  for(const table of ['access','lighting']){
    const job=await complete('of_passes',{vehicle,station:site,table});
    const res=await run('of_results',{job,count:1});
    assert.ok(res.summary.table.columns.some(c=>c.id==='durationSeconds'));
    if(table==='lighting')assert.ok(res.total);
  }
  console.log('Live scenario, report and geometric event tables passed.');
  const recipe=(await run('of_catalog',{section:'guides',id:'formulas'})).rows[0].example;
  await run('of_workflow',recipe);
  const {id}=await run('of_workflow',{...recipe,mode:'start'});
  let state;
  for(let tries=0;tries<100;tries++){
    await sleep(80);
    state=await run('of_workflow',{mode:'status',id});
    if(state.state!=='running')break;
  }
  assert.equal(state.state,'complete',JSON.stringify(state.error));
  const result=async step=>(await run('of_workflow',{mode:'result',id,step})).data;
  assert.equal(await result('check'),17);
  const watts=(await result('plot')).id;
  assert.deepEqual((await run('of_results',{job:watts})).rows.map(r=>r.watts),[4,6,7]);
  const percentiles=await complete('of_query',{job:watts,column:'watts',percentiles:[0,50,100],output:'percentiles'});
  assert.equal((await run('of_results',{job:percentiles})).total,3);
  const checks=await complete('of_validate',{job:watts,column:'watts',unit:'W',maximum:8,output:'checks'});
  assert.ok((await run('of_results',{job:checks})).total>0);
  for(const format of ['csv','tsv','json','txt','html']){
    const formatted=await run('of_export',{kind:'table',job:watts,preset:{format,precision:3}});
    assert.ok(formatted.text.includes('watts'),format);
  }
  for(const format of ['csv','jsonl','svg']){
    const exportId=await complete('of_stream',{mode:'start',format,job:watts});
    const bytes=await file(exportId,format);
    assert.match(bytes.toString(),format==='svg'?/<svg/:/watts/i);
  }
  console.log('Named formulas and typed exports passed.');
  await page.requestGC();
  const fields=['latitude','longitude','value','reference'];
  const ground=await complete('of_design',{sources:[{id:'stations',dataset:{
    version:1,columns:fields.map((id,i)=>({id,unit:i<2?'deg':'km'})),
    rows:[[-32,28,180,145],[-17,12,120,140],[0,-65,260,190],[20,14,90,122],[36,22,160,121],[48,31,220,160]]}}],
    spec:{version:1}});
  const plot={series:['value','reference'],x:'latitude',styles:{reference:{color:'#faae68',stroke:'dash'}}};
  const table={fields:['latitude','value'],count:3,digits:5};
  const map={latitude:'latitude',longitude:'longitude',value:'value',shape:'points'};
  const geography=[{projection:'map',imagery:true,job:ground,map},
    {projection:'globe',imagery:true,job:ground,map:{...map,shape:'cells',widthDeg:15,heightDeg:10}}];
  const maps=await file(await complete('of_render',{mode:'start',time:start,width:640,height:260,columns:2,views:geography}),'geography');
  assert.equal(maps.readUInt32BE(0),0x89504e47);
  checkMaps();
  await run('of_view',{window:'dashboard',jobId:ground,...plot,...table,map,offset:1,title:'Station ranges'});
  await page.locator('.ai-result canvas.ai-map').waitFor();
  await page.locator('.ai-result figure canvas[data-renderer="'+(blocked?'canvas':'echarts')+'"]').waitFor({timeout:8000});
  assert.equal(await page.locator('.ai-map[data-renderer="echarts"]').count(),0);
  await page.locator('.ai-result figure canvas').hover();
  await page.locator('.ai-result small').filter({hasText:'3 sites on this page'}).waitFor({timeout:6000});
  assert.equal(await page.locator('.ai-result tbody tr').count(),3);
  await run('of_view',{window:'dismiss'});
  assert.equal(await page.locator('.ai-result').count(),0);
  await page.requestGC();
  const render={mode:'start',time:start,width:900,height:540,columns:2,views:[
    ...geography,
    {projection:'plot',title:'Range by latitude',job:ground,...plot},
    {projection:'table',title:'Station ranges',job:ground,...table}]};
  const dir='output/agent-platform';
  await mkdir(dir,{recursive:true});
  const png=await file(await complete('of_render',render),'png');
  assert.equal(png.readUInt32BE(0),0x89504e47);
  await writeFile(dir+'/site-dashboard.png',png);
  const videoJob=await complete('of_render',{...render,format:'webm',quality:.87,frames:3,fps:2,end:start+3000});
  const movie=await file(videoJob,'webm');
  assert.equal(movie.readUInt32BE(0),0x1a45dfa3);
  assert.ok(movie.includes('V_VP8'));
  await writeFile(dir+'/site-video.webm',movie);
  await page.locator('#of-connected').click();
  await page.locator('#of-pair [data-file]').selectOption(videoJob);
  await page.locator('#of-pair [data-preview-file]').click();
  await page.waitForFunction(()=>document.querySelector('[data-movie]')?.videoWidth===900,null,{timeout:8000});
  await page.locator('#of-pair [data-hide]').click();
  await run('of_view',{window:'2d',timeSec:120,objectId:site});
  assert.equal((await run('of_live')).camera.view,'map');
  await run('of_view',{window:'3d',latitudeDeg:8,longitudeDeg:-48,zoom:1.1});
  assert.equal((await run('of_live')).camera.view,'globe');
  await run('of_view',{window:'timeline'});
  console.log('Verified file hashes, dashboard, video and live 2D/3D views.',calls,'calls');
  return {calls,discovered:names.length,exercised:[...used],angleSamples:total,calibratedWatts:[4,6,7],hashes};
}
