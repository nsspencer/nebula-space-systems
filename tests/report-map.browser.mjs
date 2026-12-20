import assert from 'node:assert/strict';
import {automationFixture} from './automation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/report-map';
await mkdir(out,{recursive:true});
const {client,page,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.equal(response.ok,true,JSON.stringify(response.error??response.code));
  revision=response.revision;
  return response.data;
};
async function finished(job){
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
    const state=await call('of_job',{job});
    if(state.state!=='running')return state;
    await page.waitForTimeout(50);
  }
  throw Error('Design timed out.');
}
const pane=page.locator('#sd-designer');
const button=name=>pane.getByRole('button',{name,exact:true});
const map=pane.locator('.rd-map'),canvas=map.locator('canvas');
const field=name=>map.locator('[name="map-'+name+'"]');
async function script(){
  const [file]=await Promise.all([page.waitForEvent('download'),button('Export script').click()]);
  await file.saveAs(out+'/design.json');
  return JSON.parse(await readFile(out+'/design.json','utf8'));
}
try{
  await connect();
  const {document,scenario}=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  const site=document.commands.find(c=>c.kind==='point');
  document.commands.push({action:'insert',kind:'grid',id:'visibility',spec:{
    name:'Elevation at epoch',component:'el',pointId:site.id,stat:'instant',stepSeconds:30,
    south:-87.5,north:87.5,west:-177.5,east:177.5,spacing:5,heights:[0]}});
  await call('of_new',{...scenario,revision});
  await call('of_commands',{document,mode:'commit',revision});
  const schema=(await call('of_catalog',{section:'map'})).rows[0];
  assert.ok(schema.properties.colors);
  await page.locator('#of-pair [data-open]').click();
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Report Designer/}).click();
  const args={sources:[{id:'source',request:{id:'visibility'}}],
    spec:{version:1,select:[{column:'latitude',as:'y',unit:'rad'},{column:'longitude',as:'x',unit:'rad'},
      {column:'heightKm',as:'z',unit:'m'},{column:'visibility',as:'angle'}],
      sort:[{column:'visibility',direction:'desc'}]},
    view:{name:'Global elevation',map:{latitude:'y',longitude:'x',height:'z',value:'angle',unit:'deg',globe:true}}};
  const advanced=pane.locator('details').filter({hasText:'Edit or paste a script'});
  await advanced.locator('summary').click();
  await advanced.locator('textarea').fill(JSON.stringify({name:'of_design',arguments:args}));
  await button('Apply script').click();
  await button('Run design').click();
  await pane.locator('tbody tr').first().waitFor();
  await button('Map').click();
  await canvas.waitFor();
  await map.getByText(/2,592 colored of 2,592/).waitFor();
  await pane.getByText('All 2,592 rows',{exact:true}).waitFor();
  assert.equal(await button('Next').isDisabled(),true);
  await map.locator('summary').click();
  await field('title').fill('Elevation');
  await field('digits').fill('5');
  await field('palette').selectOption('Diverging');
  await field('range').selectOption('fixed');
  await field('minimum').fill('-90');
  await field('maximum').fill('90');
  await button('Apply map').click();
  await map.locator('summary').click();
  await field('globe').uncheck();
  await field('globe').check();
  await map.locator('.ef-style').click();
  await page.locator('.ef-panel [aria-label="Opacity"]').fill('66');
  await page.locator('.ef-panel').getByRole('button',{name:'Done'}).click();
  await page.waitForTimeout(200);
  await pane.screenshot({path:out+'/map.png'});
  const command=await script();
  const style=command.arguments.view.map;
  assert.equal(style.minimum,-90);assert.equal(style.maximum,90);
  assert.equal(style.title,'Elevation');assert.equal(style.digits,5);
  assert.equal(style.colors[0],'#ff9064');assert.equal(style.globe,true);
  const dimensions=await canvas.evaluate(c=>({w:c.clientWidth,h:c.clientHeight}));
  await canvas.click({position:{x:Math.round(dimensions.w*.54),y:Math.round((dimensions.h-42)*.43)}});
  await button('Show row').waitFor();
  const selected=await map.getByText(/^Row \d+ ·/).innerText();
  const index=Number(/^Row (\d+)/.exec(selected)[1])-1;
  await button('Show row').click();
  const row=pane.locator('tr[aria-selected=true]');
  await row.waitFor();
  const text=await row.locator('td').allInnerTexts();
  const run=await call(command.name,command.arguments);
  const terminal=await finished(run.id);
  assert.equal(terminal.state,'complete',JSON.stringify(terminal.error));
  const result=await call('of_results',{job:run.id,count:3000});
  assert.equal(result.total,2592);
  assert.deepEqual(result.summary.map,style);
  const values=result.rows[index];
  for(const [i,key] of ['y','x','z','angle'].entries())assert.ok(Math.abs(Number(text[i])-values[key])<1e-6);
  const [lat,lon]=selected.match(/(-?\d+(?:\.\d+)?)°,\s*(-?\d+(?:\.\d+)?)°/).slice(1).map(Number);
  assert.ok(Math.abs(lat-values.y*180/Math.PI)<1e-8);
  assert.ok(Math.abs(lon-values.x*180/Math.PI)<1e-8);
  const globe=await page.evaluate(async ({columns,style,rows,index})=>{
    const {reportMapData}=await import('/report-map.mjs');
    const {gridLayer}=await import('/studio-layer.mjs');
    const {Color}=await import('three');
    const data=reportMapData(columns,style);
    data.append({rows});
    const {sites,cells,scale}=data.frame();
    const layer=gridLayer(sites,scale);
    const geometry=layer.group.children[0].geometry;
    const xyz=geometry.attributes.position.array.slice(index*3,index*3+3);
    const actual=geometry.attributes.color.array.slice(index*3,index*3+3);
    const color=new Color(scale.color(rows[index].angle)).toArray();
    const maxColorError=Math.max(...color.map((c,i)=>Math.abs(c-actual[i])));
    const count=geometry.drawRange.count;
    layer.dispose();
    return {count,maxColorError,cells:cells.length,lon:Math.atan2(-xyz[2],xyz[0])*180/Math.PI};
  },{columns:result.summary.table.columns,style,rows:result.rows,index});
  assert.equal(globe.count,2592);assert.equal(globe.cells,2592);
  assert.ok(globe.maxColorError<1e-6&&Math.abs(globe.lon-lon)<1e-5);
  const invalid=structuredClone(command.arguments);
  invalid.view.map.latitude='z';
  const failed=await finished((await call('of_design',invalid)).id);
  assert.equal(failed.state,'failed');
  assert.match(failed.error.message,/latitude/);
  const appearance=pane.locator('details').filter({hasText:'Columns, units and graph style'});
  if(!await appearance.evaluate(e=>e.open))await appearance.locator(':scope > summary').click();
  await button('Clear map style').click();
  assert.equal((await script()).arguments.view.map,undefined);
  assert.deepEqual(errors,[]);
  const evidence={date:new Date().toISOString(),rows:result.total,selected,index,values,globe,
    styleVerified:true,invalidLatitudeRejected:true,cleared:true};
  await writeFile(out+'/verified.json',JSON.stringify(evidence,null,2)+'\n');
  console.log(evidence);
}catch(e){
  if(await pane.isVisible()){
    console.error((await pane.innerText()).slice(-950));
    await pane.screenshot({path:out+'/failure.png'});
  }
  throw e;
}finally{await close();}
