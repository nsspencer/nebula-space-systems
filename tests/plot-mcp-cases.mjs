import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';

// These are user-supplied bench data with no satellite or built-in provider.
const modes=['Acquire','Track','Transmit','Idle'];
const watts={field:'watts',name:'Measured',color:'#69e3d7'};
const target={field:'target',name:'Reference',color:'#ffbb70'};
const power={version:1,name:'Power cycles',columns:[
  {id:'seconds',unit:'s'},{id:'mode',type:'text'},{id:'watts',unit:'W'},{id:'target',unit:'W'}
],rows:Array.from({length:129},(_,i)=>{
  const k=Math.floor(i/32)%4,base=[25,42,58,16][k];
  // The last sample is beyond the first 120-row page. Omitting it would
  // produce a plausible-looking box plot with the key observation missing.
  return [i*2,modes[k],i===128?81.25:+(base+3*Math.sin(i*.45)+Math.cos(i*2)).toFixed(2),base];
})};
const groups={version:1,name:'Mode means',columns:power.columns.slice(1),
  rows:modes.map((mode,i)=>[mode,[26,45,56,15][i],[25,42,58,16][i]])};
const matrix={version:1,name:'Module power',columns:[
  {id:'mode',type:'text'},{id:'module',type:'text'},{id:'watts',unit:'W'}
],rows:['Payload','Radio','Bus'].flatMap((module,i)=>modes.map((mode,j)=>
  [mode,module,[[8,25,16,4],[5,7,33,2],[13,13,7,9]][i][j]]))};
const boxes={type:'boxplot',title:'Mode distributions',x:'mode',series:[watts],whiskers:'tukey',outliers:true};
const bars={type:'bar',title:'Measured and reference',x:'mode',series:[watts,target]};
const native={line:'line',step:'line',scatter:'scatter',area:'line',bar:'bar',boxplot:'boxplot',cdf:'line',
  histogram:'bar',heatmap:'heatmap',pie:'pie',donut:'pie'};

// Inspect actual rendered series through the public ECharts API. Do not
// access the Studio session or call application rendering functions directly.
async function traces(canvas){
  const lib=await import('/vendor/echarts/echarts.esm.min.js');
  const instance=lib.getInstanceByDom(canvas);
  if(!instance)return null;
  return instance.getOption().series.map(s=>({
    type:s.type,name:s.name,step:s.step,area:s.areaStyle!=null,
    values:s.data.map(d=>d?.value??d)
  }));
}

export async function plotCases(invoke,page,out){
  let calls=0,revision;
  const run=async(name,args={})=>{
    const reply=await invoke(name,args);
    assert.equal(reply.ok,true,name+' '+JSON.stringify(reply.error));
    calls++;revision=reply.revision;
    return reply.data;
  };
  const complete=async(name,args)=>{
    const {id}=await run(name,args);
    const job=await run('of_wait',{job:id,timeoutMs:15000});
    assert.equal(job.state,'complete',name+' '+JSON.stringify(job.error));
    return id;
  };
  const hashes={};
  const download=async(job,name)=>{
    const desc=await run('of_stream',{mode:'file',job}),parts=[];
    for(let offset=0;offset<desc.bytes;){
      const {base64}=await run('of_transfer',{action:'read',transfer:desc.transfer,offset,count:24576});
      const bytes=Buffer.from(base64,'base64');
      assert.ok(bytes.length>0);
      parts.push(bytes);offset+=bytes.length;
    }
    const file=Buffer.concat(parts);
    assert.equal(file.length,desc.bytes);
    assert.equal(createHash('sha256').update(file).digest('hex'),desc.sha256);
    hashes[name]=desc.sha256;
    await run('of_transfer',{action:'drop',transfer:desc.transfer});
    await writeFile(out+'/'+name,file);
    return file;
  };
  assert.equal((await run('of_status')).mode,'live');
  const start=Date.UTC(2026,0,1);
  await run('of_new',{revision,start,end:start+3600000,name:'Payload power test'});
  const catalog=await run('of_catalog',{section:'charts',detail:'full',count:32});
  assert.deepEqual(catalog.rows.map(r=>r.id).sort(),Object.keys(native).sort());
  for(const entry of catalog.rows)assert.equal(entry.example.chart.type,entry.id);
  const design=(dataset,chart)=>complete('of_design',{sources:[{id:'bench',dataset}],spec:{version:1},...(chart&&{view:{chart}})});
  const samples=await design(power,boxes),summary=await design(groups),modules=await design(matrix);
  assert.equal((await run('of_results',{job:samples,count:1})).total,129);
  const time={x:'seconds',xLabel:'Elapsed time (s)',yLabel:'Power (W)'};
  const cases=[
    [samples,{type:'line',title:'Power history',...time,series:[watts,{...target,type:'step'}]}],
    [samples,{type:'scatter',title:'Power samples',...time,series:[{...watts,symbolSize:6,symbol:'diamond'}]}],
    [samples,{type:'area',title:'Measured power',...time,series:[watts]}],
    [samples,{type:'step',title:'Expected power',...time,series:[target]}],
    [summary,bars],
    [samples,boxes],
    [samples,{type:'histogram',title:'Sample frequency',series:[watts],bins:12,normalize:'percent'}],
    [samples,{type:'cdf',title:'Cumulative power',series:[watts]}],
    [modules,{type:'heatmap',title:'Module loads',x:'mode',y:'module',series:[watts]}],
    [summary,{type:'pie',title:'Mode shares',x:'mode',series:[watts]}],
    [samples,{type:'donut',title:'Cycle energy shares',x:'mode',series:[watts],aggregate:'sum'}]
  ];
  const charts=[];
  for(const [jobId,chart] of cases){
    const {type}=chart;
    const reply=await run('of_view',{window:'plot',jobId,...(type==='boxplot'?{}:{chart})});
    assert.equal(reply.chart.type,type);
    if(jobId===samples)assert.equal(reply.chart.rows,129);
    const live=page.locator('.ai-result figure canvas[data-renderer="echarts"][data-chart-type="'+type+'"]');
    await live.waitFor({timeout:6000});
    const series=await live.evaluate(traces);
    assert.ok(series?.length,type+' missing its live ECharts instance');
    const trace=series.find(s=>s.type===native[type]);
    assert.ok(trace?.values.length,type+' did not populate the expected series');
    if(type==='boxplot'){
      assert.equal(trace.values.length,4);
      assert.ok(series.some(s=>s.type==='scatter'&&s.values.some(v=>v.includes(81.25))),'Outlier after the first page disappeared');
      await live.screenshot({path:out+'/plot-mcp-boxplot.png'});
    }
    if(type==='line')assert.ok(series.some(s=>s.step),'Per-series step override lost');
    if(type==='step')assert.ok(trace.step);
    if(type==='area')assert.ok(trace.area);
    if(type==='scatter')assert.equal(trace.values.length,129);
    if(type==='bar')assert.equal(series.filter(s=>s.type==='bar'&&s.values.length===4).length,2);
    if(type==='heatmap')assert.equal(trace.values.length,12);
    if(type==='histogram'){
      assert.equal(trace.values.length,12);
      const sum=trace.values.reduce((n,v)=>n+(Array.isArray(v)?v.at(-1):v),0);
      assert.ok(Math.abs(sum-100)<1e-6,'Expected percentage frequencies, got '+sum);
    }
    if(type==='pie'||type==='donut')assert.equal(trace.values.length,4);
    // Edit the already-mounted plot using only the human controls. MCP should
    // see the applied style, never a draft, or another window's changes.
    const trigger=page.locator('.ai-result').getByRole('button',{name:'Trace style'});
    const editor=page.getByRole('dialog',{name:'Trace style'});
    await trigger.click();
    if(type==='line'){
      await editor.getByLabel('Width (px)',{exact:true}).fill('4');
      await editor.getByRole('button',{name:'Cancel',exact:true}).click();
      await trigger.click();
      assert.equal(await editor.getByLabel('Width (px)',{exact:true}).inputValue(),'1.8');
      await editor.getByLabel('Width (px)',{exact:true}).fill('3.5');
    }
    await editor.getByLabel('Outline (px)').fill('2');
    await editor.getByLabel('Outline color').fill('#ec71cb');
    await editor.getByRole('button',{name:'Apply'}).click();
    assert.equal(await editor.count(),0,'Could not apply trace style on '+type);
    const changed=(await run('of_windows',{action:'list',id:reply.tabId})).windows[0].chart;
    assert.equal(changed.series[0].outlineWidth,2);
    assert.equal(changed.series[0].outlineColor,'#ec71cb');
    if(type==='line'){
      assert.equal(changed.series[0].weight,3.5);assert.deepEqual(changed.series[1],chart.series[1]);
      const svg=await complete('of_stream',{mode:'start',job:jobId,format:'svg',figure:{chart:changed}});
      assert.match((await download(svg,'plot-mcp-styled.svg')).toString(),/stroke="#ec71cb"/i);
    }
    assert.deepEqual((await live.evaluate(traces))[0].values,series[0].values,type+' lost data on edit');
    charts.push(type);
    const previous=await live.elementHandle();
    await run('of_view',{window:'dismiss'});
    assert.equal(await page.locator('.ai-result').count(),0);
    assert.equal(await previous.evaluate(traces),null,'Leaked '+type+' chart');
    await previous.dispose();
    console.log('Verified live',type);
  }
  await page.requestGC();
  for(const [job,chart] of [[samples,boxes],[summary,bars]]){
    // First export inherits the design. Second tests an explicit override.
    const id=await complete('of_stream',{mode:'start',job,format:'svg',
      ...(job===summary&&{figure:{chart:{...chart,width:840,height:420,orientation:'horizontal'}}})});
    const svg=(await download(id,'plot-mcp-'+chart.type+'.svg')).toString();
    assert.match(svg,/<svg\b/);
    if(job===summary)assert.match(svg,/viewBox="0 0 840 420"/);
    assert.ok(svg.includes(chart.title),chart.type+' SVG lost its title');
    assert.doesNotMatch(svg,/<script\b|\bNaN\b|\bInfinity\b/i);
  }
  const views=cases.filter(([,c])=>['line','scatter','bar','boxplot','histogram','heatmap'].includes(c.type))
    .map(([job,chart])=>({projection:'plot',job,...(chart.type==='boxplot'?{}:{chart})}));
  const width=1260,height=650;
  const estimate=await run('of_render',{mode:'estimate',width,height,columns:3,views,format:'png'});
  assert.ok(estimate.scratchBytes<=32*1048576,'Dashboard must fit the default worker memory budget');
  const image=await complete('of_render',{mode:'start',width,height,columns:3,views,format:'png'});
  const png=await download(image,'plot-mcp-dashboard.png');
  assert.equal(png.readUInt32BE(0),0x89504e47);
  assert.equal(png.readUInt32BE(16),width);
  assert.equal(png.readUInt32BE(20),height);
  const list=async()=> (await run('of_live')).windows.filter(w=>w.group==='tab');
  const arrange=async(action,id,props={})=>(await run('of_windows',{action,id,...props})).windows.filter(w=>w.group==='tab');
  const graph=(await run('of_view',{window:'plot',jobId:samples,chart:cases[0][1]})).tabId;
  const rows=(await run('of_view',{window:'table',jobId:samples,title:'Power samples',count:10})).tabId;
  const table=page.locator('.ai-result[data-kind=table]');
  await table.getByRole('button',{name:'Next'}).click();
  await table.locator('nav span').filter({hasText:'11–20'}).waitFor();
  const dist=(await run('of_view',{window:'plot',jobId:samples,placement:'compare',tabId:graph})).tabId;
  const tabs=await list();
  assert.deepEqual(tabs.map(w=>w.id),[graph,rows,dist]);
  assert.ok(tabs.every(w=>w.jobId===samples));
  assert.equal(tabs.filter(w=>w.visible).length,2);
  assert.equal(await page.locator('.sd-split canvas[data-renderer=echarts]').count(),2);
  await arrange('single',rows);
  assert.match(await table.locator('nav span').textContent(),/11–20/);
  assert.equal((await arrange('move',dist,{index:0}))[0].id,dist);
  assert.equal((await arrange('rename',dist,{title:'By mode'}))[0].title,'By mode');
  await arrange('activate',graph);
  await page.locator('.sd-tablist [aria-selected=true]').press('Home');
  assert.equal((await list()).find(w=>w.active).id,dist);
  await page.locator('[data-menu=Window]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Power history/}).click();
  assert.equal((await list()).find(w=>w.active).id,graph);
  assert.ok((await arrange('float',graph)).every(w=>w.floating));
  assert.ok((await arrange('fold',graph)).every(w=>w.folded&&!w.visible));
  assert.ok((await arrange('restore',graph)).find(w=>w.visible));
  assert.ok((await arrange('dock',graph)).every(w=>!w.floating));
  await run('of_view',{window:'2d'});
  const globe=(await run('of_live')).windows.find(w=>w.kind==='3d');
  assert.ok(globe);
  await arrange('activate',globe.id);
  assert.equal((await list()).length,3);
  const replacement=(await run('of_view',{window:'report',jobId:summary,chart:bars,placement:'replace',tabId:rows})).tabId;
  assert.deepEqual((await list()).map(w=>w.id),[dist,graph,replacement]);
  await arrange('compare',graph,{otherId:dist});
  await page.locator('.sd-active .ai-result button').filter({hasText:'Expand'}).click();
  await page.locator('#st-plot.tall').waitFor({timeout:3000});
  await page.waitForFunction(()=>[...document.querySelectorAll('.ai-result figure')].every(el=>
    el.clientWidth>350&&Math.abs(el.clientWidth-el.querySelector('canvas').clientWidth)<3),null,{timeout:4000});
  await page.screenshot({path:out+'/window-comparison.png'});
  assert.ok(!(await arrange('reduce',graph)).find(w=>w.active).expanded);
  assert.ok((await arrange('expand',graph)).find(w=>w.active).expanded);
  assert.ok((await arrange('activate',globe.id)).every(w=>w.folded));
  await arrange('restore',graph);
  await arrange('close',dist);
  await run('of_job',{action:'forget',job:samples});
  assert.deepEqual((await list()).map(w=>w.id),[replacement]);
  console.log('Verified chart, report and table tabs, paging, UI and MCP selection, compare, replace, docking, Earth windows and cleanup');
  return {charts,calls,hashes,windows:true};
}
