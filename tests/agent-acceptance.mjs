// All mission operations pass through the caller's Codex app-server transport.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
export async function exerciseAgent(run,page){
  const folder='output/agent-platform/';
  await mkdir(folder,{recursive:true});
  const start=Date.UTC(2026,11,13,12),begin=performance.now(),evidence=[];
  async function wait(name,args){
    let status=await run(name,args);
    const job=status.id;
    while(status.state==='running')status=await run('of_wait',{job,timeoutMs:5000});
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    return job;
  }
  async function result(name,args){
    const job=await wait(name,args);
    return {job,...(await run('of_results',{job,count:3})).summary};
  }
  async function project(name,commands){
    const scene={start,epoch:start,end:start+7200000,name};
    await run('of_status');const base=run.revision();
    await run('of_new',{...scene,revision:base});
    const revision=await run.revision();
    const document={version:1,commands};
    await run('of_session',{revision,objective:name,assumptions:['Fixed station','Synthetic orbit']});
    await run('of_commands',{mode:'preview',document,revision});
    const report=await run('of_commands',{mode:'commit',document,revision});
    evidence.push({scene,document,changes:report.changes.length});
    console.log('Mission',name,report.changes.length,'changes');
  }
  const site={action:'insert',kind:'point',id:'point:gs',spec:{label:'Guayaquil',latitude:-2.2,longitude:-79.9,heightKm:.01}};
  const vehicle=(i,name,props)=>({action:'insert',kind:'vehicle',id:'sat:300000070'+i,spec:{kind:'ideal',epoch:start,name,...props}});
  const views=[{projection:'globe',follow:'sat:3000000701',grid:true},{projection:'map',grid:true}];
  await project('Coastal network',[site,...[1,2,3].map(i=>vehicle(i,'Coast '+i,{perigeeKm:550,inclination:53,raan:(i-1)*15})),
    {action:'insert',kind:'coverage',id:'coverage:coast',spec:{name:'Dual visibility',assetIds:['3000000701','3000000702','3000000703'],
      targetIds:['gs'],settings:{mask:5,requiredCount:2,grid:{spacing:10,mode:'sampled',streamed:true},stepSeconds:60},
      figures:[{id:'gap',metric:'longestGapS'}]}},
    {action:'insert',kind:'component',id:'el',spec:{op:'elevation',name:'Coast 1 elevation',refs:{from:'point:gs',to:'sat:3000000701'}}},
    {action:'insert',kind:'report',id:'angles',spec:{name:'Coast tracking',channels:['el'],stepSeconds:10}}]);
  const coverage=await result('of_coverage',{mode:'run',id:'coverage:coast'});
  assert.equal(coverage.run.basis.required,2);
  evidence.at(-1).coverage=coverage.run.basis;
  const totals=(await run('of_results',{job:coverage.job,count:1})).rows[0];
  assert.ok(totals.meanCoveragePct>0&&totals.meanCoveragePct<100);
  evidence.at(-1).meanCoveragePct=totals.meanCoveragePct;
  const camera={mode:'start',views,width:1100,height:400,time:start+3000000};
  const frame=await wait('of_render',camera);
  const png=await run('of_render',{mode:'preview',job:frame});
  const bytes=Buffer.from(png.base64,'base64');
  assert.equal(createHash('sha256').update(bytes).digest('hex'),png.sha256);
  await writeFile(folder+'coast.png',bytes);
  const report=await wait('of_run',{request:{id:'angles'}});
  const dashboard=await wait('of_render',{...camera,columns:2,views:[views[0],{projection:'plot',job:report,column:'el'}]});
  const capture=await run('of_render',{mode:'preview',job:dashboard});
  await writeFile(folder+'dashboard.png',Buffer.from(capture.base64,'base64'));
  const movie=await wait('of_render',{...camera,width:640,height:240,frames:4,fps:2,end:start+3800000});
  const file=await run('of_stream',{mode:'file',job:movie});
  const pieces=[];
  for(let offset=0;offset<file.bytes;){
    const data=await run('of_transfer',{action:'read',transfer:file.transfer,offset});
    const part=Buffer.from(data.base64,'base64');
    assert.ok(part.length);pieces.push(part);offset+=part.length;
  }
  const image=Buffer.concat(pieces);
  assert.equal(createHash('sha256').update(image).digest('hex'),file.sha256);
  assert.ok(image.includes(Buffer.from('acTL'))&&image.includes(Buffer.from('fdAT')));
  await writeFile(folder+'coast.apng',image);
  const frames=await page.evaluate(async encoded=>{
    const decoder=new ImageDecoder({type:'image/png',data:Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),preferAnimation:true});
    await decoder.tracks.ready;
    const n=decoder.tracks.selectedTrack.frameCount;
    for(let frameIndex=0;frameIndex<n;frameIndex++){
      const frame=await decoder.decode({frameIndex});
      frame.image.close();
    }
    decoder.close();return n;
  },image.toString('base64'));
  assert.equal(frames,4);
  console.log('Dual coverage, rendered preview and APNG verified');
  await project('Geosynchronous relay',[{...site,spec:{label:'Singapore',latitude:1.35,longitude:103.82,heightKm:.015}},
    vehicle(1,'Relay',{perigeeKm:35786,inclination:0,propagator:'two-body'}),
    {action:'insert',kind:'component',id:'el',spec:{op:'elevation',name:'Elevation',refs:{from:'point:gs',to:'sat:3000000701'}}},
    {action:'insert',kind:'report',id:'angles',spec:{name:'Relay tracking',channels:['el'],stepSeconds:60}}]);
  const relay=await result('of_run',{request:{id:'angles'}});
  const stats=await result('of_query',{job:relay.job,column:'el',buckets:10,percentiles:[5,50,95]});
  assert.equal(stats.stats.valid,121);
  assert.ok(stats.stats.min>70,'Geostationary relay above the Singapore station');
  assert.ok(stats.stats.max-stats.stats.min<.1,'Two body GEO should remain near stationary');
  const validation=await result('of_validate',{job:relay.job,column:'el',minimum:-90,maximum:90,maxStepSeconds:60});
  assert.equal(validation.checks.find(c=>c.name==='limits').state,'pass');
  assert.equal(validation.checks.at(-1).state,'unavailable');
  const orbit=await result('of_orbit_check',{vehicle:'sat:3000000701',minimumHeightKm:35700,stepSeconds:60});
  assert.equal(orbit.valid,121);
  assert.ok(orbit.checks.every(c=>c.state==='pass'),JSON.stringify(orbit.checks));
  evidence.at(-1).physics=orbit;
  evidence.at(-1).stats=stats.stats;
  evidence.at(-1).validation=validation.checks;
  const gmat=await result('of_controls',{mode:'gmat',options:{}});
  assert.ok(gmat.summary.gates>0);assert.equal(gmat.summary.failures,0);
  console.log('GEO, statistics, limits and',gmat.summary.gates,'GMAT regression gates passed');
  await project('High latitude relay',[vehicle(1,'Apogee relay',{sourceType:'elliptical',perigeeKm:600,apogeeKm:39700,inclination:63.4,argument:270,anomaly:0,propagator:'two-body'})]);
  const checks={vehicle:'sat:3000000701',stepSeconds:30,minimumHeightKm:700,maxEpochDistanceHours:1};
  const predicted=await run('of_orbit_check',{...checks,estimate:true});
  const high=await result('of_orbit_check',checks);
  assert.equal(high.valid,predicted.states);
  assert.equal(high.checks.filter(c=>c.state==='fail').length,2);
  const clearance=high.checks.find(c=>c.name.includes('height')).observed.minimum;
  assert.ok(clearance>=599&&clearance<=623,'Perigee height accounts for the WGS84 ellipsoid');
  const fine=await result('of_orbit_check',{...checks,stepSeconds:10,minimumHeightKm:550,maxEpochDistanceHours:2});
  assert.equal(fine.valid,721);
  assert.ok(fine.checks.every(c=>c.state==='pass'));
  assert.ok(Math.abs(clearance-fine.checks.find(c=>c.name.includes('height')).observed.minimum)<.01);
  evidence.at(-1).screen={checks,high,fine};
  console.log('HEO detected both clearance and epoch violations, refined minimum agreed within 10 m');
  await writeFile(folder+'missions.json',JSON.stringify({evidence,gmat:gmat.summary,elapsedMs:performance.now()-begin},null,2));
}
