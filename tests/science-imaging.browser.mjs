// Atlantic regional access from freshly generated J2 orbits. Sites are
// independent grid centers. No operator, home station or live data is used.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const {atlantic:reference}=JSON.parse(await readFile(new URL('../validation/orekit-reference.json',import.meta.url)));
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error??reply.code));revision=reply.revision;
  return reply.data;
}
async function run(name,args,count=500){
  const {id:job}=await call(name,args);
  const status=await call('of_wait',{job,timeoutMs:45000});
  assert.equal(status.state,'complete',JSON.stringify(status.error));
  return {...await call('of_results',{job,count}),job};
}
const edit=args=>call('of_custom',{...args,commit:true,revision});
const q=s=>page.locator(s);
const designer=q('#sd-designer'),editor=q('#sd-science');
const click=(pane,name)=>pane.getByRole('button',{name,exact:true}).click();
const start=Date.UTC(2026,11,15),end=start+86400000;
const spacecraft='3000000430';
const region=[[-81,32],[-65,32],[-65,46],[-81,46]];
const coverage=mode=>({action:'insert',kind:'coverage',id:'coverage:'+mode,spec:{
  name:'Atlantic '+mode,assetIds:[spacecraft],
  settings:{mask:10,halfCone:90,attitude:'nadir',lighting:'any',daylight:'any',stepSeconds:60,requiredCount:1,
    sensitivity:false,grid:{mode,spacing:2,polygon:region}},
  figures:[{id:'covered',metric:'coveragePct',statistic:'mean'},{id:'outage',metric:'longestGapS',statistic:'max'}]}});
function score(oracle,mean,summary,cells,intervals){
  const expected=new Map(oracle.map(cell=>[[cell.lat,cell.lon].join(','),cell]));
  const bySite=new Map(),error={contacts:intervals.length,weightedMeanPp:Math.abs(summary.meanCoveragePct-mean),
    maxCellPp:0,boundaryMs:0,longestGapMs:0,meanRevisitMs:0,p95RevisitMs:0};
  assert.equal(summary.cells,56);assert.equal(summary.assets,1);assert.equal(summary.missingS,0);
  assert.equal(cells.length,56);assert.equal(summary.start,start);assert.equal(summary.end,end);
  assert.ok(Math.abs(summary.figure_covered-summary.meanCoveragePct)<1e-9);
  for(const r of intervals){
    assert.equal(r.kind,'cell');
    if(!bySite.has(r.site))bySite.set(r.site,[]);
    bySite.get(r.site).push(r);
  }
  for(const row of cells){
    const key=[row.latitude,row.longitude].join(','),truth=expected.get(key);
    assert.ok(truth,'unexpected or duplicated grid cell '+key);expected.delete(key);
    const passes=(bySite.get(row.site)??[]).sort((a,b)=>a.pass-b.pass);
    bySite.delete(row.site);
    assert.equal(passes.length,truth.access.length,key);
    assert.equal(row.passes,passes.length,key);
    assert.equal(row.maxSimultaneous,1);
    error.maxCellPp=Math.max(error.maxCellPp,Math.abs(row.coveragePct-truth.coveragePct));
    error.longestGapMs=Math.max(error.longestGapMs,1000*Math.abs(row.longestGapS-truth.longestGapS));
    const gaps=[];
    for(const [i,[a,b]] of truth.access.entries()){
      const pass=passes[i];
      assert.equal(pass.pass,i+1);
      error.boundaryMs=Math.max(error.boundaryMs,Math.abs(pass.start-a),Math.abs(pass.end-b));
      if(i)gaps.push(a-truth.access[i-1][1]);
    }
    assert.ok(gaps.length);
    const average=gaps.reduce((sum,x)=>sum+x,0)/gaps.length;
    const p95=gaps.sort((a,b)=>a-b)[Math.ceil(.95*gaps.length)-1];
    error.meanRevisitMs=Math.max(error.meanRevisitMs,Math.abs(row.meanRevisitS*1000-average));
    error.p95RevisitMs=Math.max(error.p95RevisitMs,Math.abs(row.p95RevisitS*1000-p95));
  }
  assert.equal(expected.size,0);assert.equal(bySite.size,0);
  assert.ok(error.weightedMeanPp<1e-6&&error.maxCellPp<1e-5&&error.boundaryMs<1.1&&
    error.longestGapMs<1.1&&error.meanRevisitMs<2.2&&error.p95RevisitMs<2.2,JSON.stringify(error));
  return error;
}
async function calculate(mode,oracle,expectedMean){
  const id='coverage:'+mode;
  assert.equal((await call('of_coverage',{mode:'estimate',id,cellIntervals:true})).cells,56);
  const result=await run('of_coverage',{mode:'run',id,cellIntervals:true});
  const table=table=>run('of_coverage',{mode:'table',job:result.job,table});
  const cells=await table('cells'),intervals=await table('intervals');
  assert.equal(intervals.rows.length,intervals.total);
  const errors=score(oracle,expectedMean,result.rows[0],cells.rows,intervals.rows);
  console.log('Atlantic',mode,JSON.stringify({meanPct:result.rows[0].meanCoveragePct,...errors}));
  return {cells,errors};
}
try{
  await page.setViewportSize({width:1280,height:820});
  await connect(['write','run','export'],'live');
  await q('#of-pair [data-hide]').click();await call('of_status',{compact:true});
  await call('of_new',{name:'Atlantic imaging windows',start,end,epoch:start,revision});
  const vehicle={action:'insert',kind:'vehicle',id:'sat:'+spacecraft,spec:{kind:'ideal',name:'Atlantic observer',epoch:start,
    sourceType:'circular',perigeeKm:550,inclination:51.6,raan:45,argument:0,anomaly:0,propagator:'j2'}};
  await call('of_commands',{revision,mode:'commit',document:{version:1,commands:[vehicle,coverage('sampled'),coverage('refined')]}});
  const sampled=await calculate('sampled',reference.grid,reference.weightedMeanPct);
  const refined=await calculate('refined',reference.refinedGrid,reference.refinedWeightedMeanPct);
  assert.equal(sampled.errors.contacts,320);assert.equal(refined.errors.contacts,321);
  const columns=['latitude','longitude','coveragePct','longestGapS','meanRevisitS','p95RevisitS','passes'];
  await edit({mode:'capture',job:refined.cells.job,id:'regionalGrid',kind:'grid',shape:[7,8],columns});
  const definition={version:1,id:'atlanticWindows',name:'Regional access windows',engine:'transform',
    inputs:[{id:'grid',dataset:'regionalGrid'}],spec:{version:1},outputs:[{id:'windows',kind:'grid',shape:[7,8]}]};
  await edit({mode:'define',definition});
  const product=await run('of_custom',{mode:'run',id:definition.id});
  assert.equal(product.total,56);
  assert.deepEqual(product.summary.table.columns.map(c=>c.id),columns);
  await edit({mode:'retain',job:product.job});
  await disconnect();
  if(await q('#of-pair').isVisible())await q('#of-pair [data-hide]').click();
  await q('[data-science=atlanticWindows]').click();
  await click(editor,'Results');await click(editor,'Charts, maps & exports');
  await click(designer,'Run design');await designer.locator('tbody tr').first().waitFor();
  await click(designer,'Map');
  const canvas=designer.locator('.rd-map-canvas');
  await canvas.waitFor();
  const matches=needle=>page.waitForFunction(s=>document.querySelector('.rd-map-canvas')?.getAttribute('aria-description')?.includes(s),needle);
  await matches('56 colored of 56');
  const field=key=>designer.locator('[name="map-'+key+'"]');
  assert.equal(await field('value').inputValue(),'coveragePct');
  assert.equal(await field('globe').isChecked(),true);
  await designer.locator('.rd-map details summary').first().click();
  await field('shape').selectOption('cells');
  await field('widthDeg').fill('2');await field('heightDeg').fill('2');
  await click(designer,'Apply map');await matches('56 colored of 56');
  await field('value').selectOption('longestGapS');
  await matches('Longest gap');await matches('56 colored of 56');
  assert.ok(await canvas.isVisible());assert.deepEqual(errors,[]);
  console.log('Detached GUI regional cells and longest gap layer',await canvas.getAttribute('aria-description'));
}catch(e){
  console.error('Imaging',await designer.locator('.sd-notice').allTextContents(),errors.slice(0,2));
  throw e;
}finally{await close()}
