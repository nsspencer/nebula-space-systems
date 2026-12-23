import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chartModel,chartOptions} from '../public/mcp-chart.mjs';
import {withChart,plotSchema,plotExamples} from '../public/plot-schema.mjs';
import {checkArguments,definition} from '../public/automation-tools.mjs';
import {chunkFor,analyzeTables} from '../public/automation-reports.mjs';
import {inputTable} from '../public/report-input.mjs';
import {validateLiveView,renderPlan} from '../public/agent-camera.mjs';

const table={columns:[
  {id:'site',type:'text'}, {id:'value',unit:'km',type:'number'}, {id:'rate',unit:'km/s',type:'number'},
  {id:'n',type:'number',unit:'1'}, {id:'t',type:'time',unit:'ms'}
],time:'t'};
const rows=[['A',10,2,3,1000],['B',20,3,2,2000],['B',30,4,1,3000],['B',40,5,7,4000]];
const source={table,total:4,chunks:[chunkFor(rows.slice(0,2),0),chunkFor(rows.slice(2),2,[{value:'excluded'}])]};
const series=[{field:'value'}];
const make=chart=>chartModel(source,{series,...chart});

test('per-trace edits add matching outlines without changing points or stacking twice',async()=>{
  const style={field:'value',color:'#22ccff',weight:3,outlineColor:'#102030',outlineWidth:2,fillOpacity:.44};
  const chart={type:'area',stacked:true,series:[style,{field:'value',name:'Second'}]};
  const model=await make(chart);
  const [trace,second,under,transparent]=chartOptions(model,600,340,true).series;
  assert.equal(under.data,trace.data);
  assert.equal(under.lineStyle.width,7);
  assert.equal(under.lineStyle.color,style.outlineColor);
  assert.equal(under.areaStyle,undefined);
  assert.equal(under.silent,true);
  assert.equal(under.name,trace.name);
  assert.equal(transparent.lineStyle.opacity,0);
  assert.equal(trace.areaStyle.opacity,.44);
  assert.equal(trace.stack,second.stack);
  assert.notEqual(trace.stack,under.stack);
  assert.equal(under.stack,transparent.stack);
  for(const change of [{outlineWidth:-1},{outlineWidth:13},{outlineColor:'red'},{fillOpacity:2},{outlierColor:'url(#a)'}]){
    assert.throws(()=>checkArguments(definition('of_view'),{jobId:'bench',window:'plot',
      chart:{type:'line',series:[{...style,...change}]}}));
  }
});
test('marker, bar, histogram and boxplot border styles carry through to export options',async()=>{
  const style={field:'value',color:'#123456',outlineColor:'#ff3344',outlineWidth:2,fillOpacity:1};
  for(const type of ['bar','histogram','scatter','boxplot','heatmap','pie','donut']){
    const chart={type,series:[style],...(['bar','pie','donut'].includes(type)?{x:'site',aggregate:'sum'}:{}),
      ...(type==='heatmap'?{x:'site',y:'n'}:{})};
    const model=await make(chart);
    const trace=chartOptions(model,600,340,false).series[0];
    const item=type==='boxplot'?trace.data[0].itemStyle:trace.itemStyle;
    assert.equal(item.borderWidth,2,type);
    assert.equal(item.borderColor,style.outlineColor,type);
    if(type==='boxplot')assert.equal(item.color,'#123456ff');
  }
  const hist=await make({type:'histogram',bins:[0,20,60],series:[style]});
  const rect=chartOptions(hist,600,340).series[0].renderItem({coordSys:{x:0,y:0,width:40,height:60}},
    {coord:a=>a,value:i=>[0,20,1][i],visual:k=>k==='color'?style.color:1});
  assert.equal(rect.style.stroke,style.outlineColor);
  assert.equal(rect.style.lineWidth,2);
});

test('all discoverable plot examples work as actual design inputs, live charts, images and SVG',async()=>{
  for(const {source,example:{chart}} of plotExamples()){
    const {dataset,id}=source.sources[0];
    checkArguments(definition('of_design'),{...source,view:{chart}});
    checkArguments(definition('of_view'),{jobId:'bench',window:'plot',chart});
    checkArguments(definition('of_render'),{mode:'estimate',views:[{job:'bench',projection:'plot',chart}]});
    checkArguments(definition('of_stream'),{job:'bench',mode:'start',format:'svg',figure:{chart}});
    const chunks=[];
    const result=await analyzeTables({sources:[inputTable(dataset,id)],spec:source.spec},msg=>{if(msg.chunk)chunks.push(msg.chunk)});
    const model=await chartModel({...result,chunks},chart);
    assert.equal(model.metadata.rows,6);
    assert.ok(chartOptions(structuredClone(model),480,265,true).series.length>0);
  }
  for(const schema of [
    definition('of_design').inputSchema.properties.view.properties,
    definition('of_view').inputSchema.properties,
    definition('of_render').inputSchema.properties.views.items.properties,
    definition('of_stream').inputSchema.properties.figure.properties
  ])assert.deepEqual(schema.chart,plotSchema);
});
test('unit-separated axes, quality gaps and logarithmic scales survive structured clone',async()=>{
  const m=await make({type:'line',x:'n',series:[{field:'value',dash:'dotted'},{field:'rate',axis:'right',type:'scatter',sizeField:'value'}],xScale:'log',
    rightLabel:'Closing velocity',rightLimits:[0,9],xLimits:[1,20]});
  const o=chartOptions(structuredClone(m),630,310,true);
  assert.deepEqual(m.data[0],[[3,10],[2,20],[1,null],[7,40]]);
  assert.deepEqual(m.data[1],[[3,2,10],[2,3,20],[7,5,40]]);
  assert.equal(o.series[0].lineStyle.type,'dotted');
  assert.equal(o.series[1].yAxisIndex,1);
  assert.equal(o.series[1].symbolSize([7,5,40]),24);
  assert.equal(o.yAxis[1].name,'Closing velocity');
  assert.equal(o.yAxis[1].max,9);
  assert.equal(o.xAxis.type,'log');
  assert.equal(o.tooltip.renderMode,'richText');
  assert.equal(o.series[0].connectNulls,false);
  assert.equal(chartOptions(await make({type:'line'}),580,300,false).xAxis.type,'time');
});
test('duplicate categories are explicit, missing values remain missing, count is a count',async()=>{
  await assert.rejects(make({type:'bar',x:'site'}),/Repeated/);
  for(const [method,expected] of Object.entries({sum:60,mean:30,min:20,max:40,first:20,last:40,count:2})){
    const m=await make({type:'bar',x:'site',aggregate:method,orientation:'horizontal'});
    assert.equal(m.data[0][1],expected);
    assert.equal(chartOptions(m,560,380,false).yAxis.type,'category');
  }
  const grid=await make({type:'heatmap',x:'site',y:'site',aggregate:'mean'});
  assert.deepEqual(grid.data[0],[[0,0,10],[1,1,30]]);
  const cdf=await make({type:'cdf'});
  assert.deepEqual(cdf.data[0].at(-1),[40,100]);
  assert.deepEqual(cdf.data[0].map(p=>p[0]),[10,10,20,40]);
});
test('box plots honor flags, variable whiskers, explicit summaries and horizontal axes',async()=>{
  const m=await make({type:'boxplot',x:'site',orientation:'horizontal',whiskers:'extent'});
  assert.deepEqual(m.boxes.map(b=>b.five),[[10,10,10,10,10],[20,25,30,35,40]]);
  assert.equal(m.metadata.missing,1);
  assert.equal(chartOptions(m,580,310,false).yAxis.type,'category');
  const fields=['lo','p25','center','p75','hi'];
  const input=values=>({total:1,table:{columns:fields.map(id=>({type:'number',id,unit:'s'}))},chunks:[chunkFor([values],0)]});
  const spec={type:'boxplot',series:[{field:'center',boxBounds:['lo','p25','p75','hi']}]};
  const raw=[1,2,2.2,4,5];
  assert.deepEqual((await chartModel(input(raw),spec)).boxes[0].five,raw);
  await assert.rejects(chartModel(input([1,2,9,4,5]),spec),/ordered/);
  await assert.rejects(chartModel(input(raw),{...spec,whiskers:'extent'}),/Remove whiskers/);
});
test('design defaults, overrides, units, invalid configurations and memory checks',async()=>{
  const chart={type:'bar',series,x:'site',aggregate:'sum'};
  assert.deepEqual(withChart({},chart).chart,chart);
  assert.equal(withChart({column:'value'},chart).chart,undefined);
  assert.throws(()=>withChart({chart,series:['value']}),/legacy/);
  assert.throws(()=>validateLiveView({window:'table',chart}),/Remove chart/);
  assert.throws(()=>renderPlan({start:1,time:1,end:5,records:[]},{views:[{projection:'map',chart}]}),/Remove chart/);
  const args=chart=>({window:'plot',jobId:'job',chart});
  for(const bad of [{formatter:'eval'},{series:[{field:'value',symbol:'image://bad'}]},{type:'unknown'},{bins:2.5}]){
    assert.throws(()=>checkArguments(definition('of_view'),args({...chart,...bad})));
  }
  for(const bad of [
    {type:'line',series:[...series,{field:'rate'}]}, {type:'pie'}, {type:'heatmap',x:'n'},
    {type:'histogram',bins:[1,3,2]}, {type:'histogram',bins:[1,2],range:[1,4]},
    {type:'bar',x:'site',series:[...series,{field:'rate',axis:'right'}],orientation:'horizontal'},
    {type:'scatter',x:'site',series:[{field:'value',sizeField:'n'}]}, {type:'line',x:'unknown'}
  ])await assert.rejects(make(bad),{code:'INVALID_ARGUMENT'});
  await assert.rejects(make({type:'histogram',bins:1e9}),{code:'MEMORY'});
});
