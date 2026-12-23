import assert from 'node:assert/strict';
import {automationFixture} from './automation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/designer';
await mkdir(out,{recursive:true});
const {client,page,connect,errors,close}=await automationFixture({agentOnly:true});
let revision;
const call=async(name,args={})=>{
  const r=await client.call(name,args);
  assert.equal(r.ok,true,JSON.stringify(r.error??r.code));
  revision=r.revision;
  return r.data;
};
const pane=page.locator('#sd-designer');
const button=name=>pane.getByRole('button',{name,exact:true});
const file=async(name)=>{
  const [item]=await Promise.all([page.waitForEvent('download'),button(name).click()]);
  const path=out+'/'+item.suggestedFilename();
  await item.saveAs(path);
  return readFile(path,'utf8');
};
try{
  await connect();
  const {document,scenario}=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...scenario,revision});
  await call('of_commands',{document,mode:'commit',revision});
  await page.locator('#of-pair [data-open]').click();
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Report Designer/}).click();
  await pane.locator('[name=source0]').selectOption('angles');
  const step=pane.locator('details').filter({hasText:'Calculate columns'});
  await step.locator('summary').click();
  await step.getByRole('button',{name:'+ Add'}).click();
  await step.locator('[name=formula0]').fill('x+x');
  await step.locator('[name=formula0]').press('Tab');
  await pane.locator('[name=name]').fill('Double elevation');
  const display=pane.locator('details').filter({hasText:'Columns, units and graph style'});
  await display.locator(':scope > summary').click();
  await display.locator('.rd-axis summary').first().click();
  await display.locator('[name=stroke1]').selectOption('dash');
  await display.locator('[name=weight1]').fill('2');
  await display.locator('[name=scale1_0]').fill('-90');
  await display.locator('[name=scale1_1]').fill('90');
  await display.locator('[name=scale1_1]').press('Tab');
  await button('Save template').click();
  await button('Run design').click();
  await pane.locator('tbody tr').first().waitFor();
  await pane.screenshot({path:out+'/table.png'});
  await button('Next').click();
  await pane.getByText('251–361 / 361',{exact:true}).waitFor();
  await button('Previous').click();
  await pane.getByText('1–250 / 361',{exact:true}).waitFor();
  await button('Graph').click();
  await pane.locator('canvas[data-renderer="echarts"]').first().waitFor({timeout:12000});
  await pane.screenshot({path:out+'/graph.png'});
  const trace=await pane.locator('canvas').first().evaluate(c=>{
    const p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    let ink=0;for(let i=0;i<p.length;i+=4)if(p[i+3]>130&&p[i]<145&&p[i+1]>190&&p[i+2]>195)ink++;
    return ink;
  });
  assert.ok(trace>450,'Missing cyan plot trace · '+trace);
  const script=JSON.parse(await file('Export script'));
  const svg=await file('Plot SVG');
  assert.match(svg,/stroke-dasharray="6 5"/);
  assert.match(svg,/361 ROWS/);
  assert.deepEqual(script.arguments.view.columns.el.scale,[-90,90]);
  assert.equal(script.arguments.view.columns.el.weight,2);
  const csv=await file('CSV');
  const jsonl=await file('JSONL');
  const records=jsonl.trim().split('\n').flatMap(line=>JSON.parse(line).rows);
  assert.equal(records.length,361);
  assert.equal(csv.trim().split(/\r?\n/).length,362);
  assert.equal(script.name,'of_design');
  const run=await call(script.name,script.arguments);
  const stop=Date.now()+30000;
  while(true){
    const status=await call('of_job',{job:run.id});
    if(status.state==='complete')break;
    assert.equal(status.state,'running',JSON.stringify(status.error));assert.ok(Date.now()<stop);
    await page.waitForTimeout(50);
  }
  const replay=await call('of_results',{job:run.id,count:500});
  assert.deepEqual(replay.rows,records);
  const task=await call('of_stream',{mode:'start',format:'svg',job:run.id});
  let current=task;
  while(current.state==='running'){
    assert.ok(Date.now()<stop);
    await page.waitForTimeout(60);
    current=await call('of_job',{job:task.id});
  }
  assert.equal(current.state,'complete',JSON.stringify(current.error));
  const desc=await call('of_stream',{mode:'file',job:task.id});
  assert.equal(desc.figure.total,361);
  const {downloadArtifact}=await import('../agent-client.mjs');
  const chunks=[];
  await downloadArtifact(client,desc,b=>chunks.push(b));
  const ua=Buffer.concat(chunks).toString();
  assert.equal(ua.replace(/REVISION   [a-f0-9]+/,'').replace(/&quot;revision&quot;:&quot;[^&]+/,''),
    svg.replace(/REVISION   [a-f0-9]+/,'').replace(/&quot;revision&quot;:&quot;[^&]+/,''));
  for(const r of records)assert.ok(Math.abs(r.derive1-2*r.el)<1e-10);
  await page.setViewportSize({width:390,height:840});
  await page.waitForTimeout(150);
  await page.screenshot({path:out+'/mobile.png'});

  // Paste a portable MCP command. Its sole outlier is on the second table
  // page and must survive the GUI, SVG export, resizing and a round trip.
  await page.setViewportSize({width:920,height:710});
  await button('Edit design').click();
  await pane.getByText('Edit or paste a script',{exact:true}).click();
  const editor=pane.getByLabel('Report command');
  await page.waitForFunction(()=>document.querySelector('#sd-designer textarea')?.value.includes('of_design'));
  const distribution={type:'boxplot',title:'Response time',series:[{field:'delay'}]};
  const custom={name:'of_design',arguments:{
    sources:[{id:'bench',dataset:{version:1,columns:[{id:'delay',unit:'ms'}],
      rows:Array.from({length:251},(_,i)=>[i===250?1000:8+i%5])}}],
    spec:{version:1},view:{chart:distribution}
  }};
  await editor.fill(JSON.stringify(custom));
  await button('Apply script').click();
  assert.equal(await pane.locator('[name=xAxis],.rd-axis').count(),0);
  await button('Run design').click();
  const customPlot=pane.locator('canvas[data-chart-type="boxplot"]');
  await customPlot.waitFor({timeout:12000});
  await pane.locator('.rd-page').getByText('All 251 rows',{exact:true}).waitFor();
  const hasOutlier=async canvas=>{
    const {getInstanceByDom}=await import('/vendor/echarts/echarts.esm.min.js');
    return getInstanceByDom(canvas).getOption().series.some(s=>s.type==='scatter'&&s.data.some(p=>p[1]===1000));
  };
  assert.equal(await customPlot.evaluate(hasOutlier),true);
  const roundTrip=JSON.parse(await file('Export script with private data'));
  assert.deepEqual(roundTrip.arguments.view.chart,distribution);
  assert.equal(roundTrip.arguments.view.columns,undefined);
  assert.match(await file('Plot SVG'),/<title>Response time<\/title>/);
  await button('Table').click();
  await button('Next').click();
  await pane.getByText('251–251 / 251',{exact:true}).waitFor();
  await button('Graph').click();
  await customPlot.waitFor();
  assert.equal(await customPlot.evaluate(hasOutlier),true);
  const wide=await customPlot.evaluate(canvas=>canvas.width);
  await page.setViewportSize({width:390,height:840});
  await page.waitForFunction(width=>document.querySelector('#sd-designer canvas[data-chart-type="boxplot"]')?.width<width,wide);
  await customPlot.screenshot({path:out+'/custom.png'});
  await button('Edit design').click();
  await button('Clear custom chart').click();
  assert.equal(await pane.locator('[name=xAxis]').count(),1);
  await button('Run design').click();
  await pane.locator('.rd-graph canvas[data-renderer="echarts"]:not([data-chart-type])').first().waitFor();
  assert.equal(await customPlot.count(),0);
  await writeFile(out+'/evidence.json',JSON.stringify({rows:records.length,script,replay:replay.summary,errors},null,2));
  assert.deepEqual(errors,[]);
  console.log('Report Designer · GUI, script, JSONL and CSV ·',records.length,'samples');
}catch(e){
  console.error('Panel',await pane.locator('.sd-notice').allTextContents(),errors.slice(0,3));
  await page.screenshot({path:out+'/problem.png'});throw e;
}finally{await close()}
