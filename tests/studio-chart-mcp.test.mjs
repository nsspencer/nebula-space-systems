import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as echarts from 'echarts';
import {reportChartOptions,passAxis} from '../public/studio-chart.mjs';

const lane={
  left:65,right:365,top:10,bottom:110,low:0,high:50,min:0,max:10,
  xs:[0,10,20,30,40,50],passes:[{first:0,after:6}],
  series:[{values:[1,5,null,7,2,1],color:'#50d4e3',weight:2}]
};

test('ECharts aligns the report and cursor across lanes, keeps gaps and skips HTML tooltips',()=>{
  const secondary={...lane,top:120,bottom:220,series:[{...lane.series[0],color:'#ffcc80',stroke:'dash'}]};
  const options=reportChartOptions([lane,secondary]);
  assert.equal(options.tooltip.show,false);
  assert.equal(options.animation,false);
  const chart=echarts.init(null,null,{renderer:'svg',ssr:true,width:400,height:240});
  try{
    chart.setOption(options,{notMerge:true,silent:true});
    assert.deepEqual(chart.convertToPixel({seriesIndex:0},[20,5]),[185,60]);
    assert.deepEqual(chart.convertToPixel({seriesIndex:1},[20,5]),[185,170]);
    const svg=chart.renderToSVGString();
    assert.match(svg,/M65 100L125 60M245 40L305 90L365 100/);
    assert.match(svg,/stroke="#ffcc80"/);
    assert.match(svg,/stroke-dasharray/);
    assert.doesNotMatch(svg,/NaN|undefined|Infinity/);
  }finally{chart.dispose()}
});

test('broken passes keep their gutters, pass colors, overlays, step shapes and isolated markers',()=>{
  const passes=[{start:0,end:10,first:0,after:2},{start:30,end:50,first:3,after:6}];
  const {x:project}=passAxis(passes,lane.left,lane.right);
  const layer={...lane,passes,project,settings:{byPass:true},
    series:[{...lane.series[0],interpolation:'hold'},{...lane.series[0],values:[1,null,null,4,null,6]}]};
  const {series}=reportChartOptions([layer]);
  assert.deepEqual(series.map(s=>s.type),['line','line','scatter','scatter']);
  assert.notEqual(series[0].lineStyle.color,series[1].lineStyle.color);
  assert.equal(series[0].step,'end');
  assert.equal(series[0].data.at(-1)[0],project(10));
  assert.equal(series[1].data[0][0],project(30));
  assert.deepEqual(series[3].data,[[project(30),4],[project(50),6]]);
  const both=reportChartOptions([{...lane,horizontal:true,xs:[-2,2,1,0,-1,4],
    series:[{...lane.series[0],stroke:'both'}],settings:{bridge:true}}]);
  assert.deepEqual(both.series[0].data.map(pt=>pt[0]),[-2,2,0,-1,4]);
  assert.deepEqual(both.series[1].data,both.series[0].data);
  const overlay=reportChartOptions([{...lane,series:[{...lane.series[0],indices:[0,1,4,5],
    passList:[{first:0,after:4}]}]}]);
  assert.deepEqual(overlay.series[0].data,[[0,1],[10,5],[40,2],[50,1]]);
});

test('dense time curves retain extrema and discontinuities without changing exported samples',()=>{
  const n=5000,xs=Array.from({length:n},(_,i)=>i),values=xs.map(()=>3);
  values[400]=12;values[401]=-1;values[402]=null;values[404]=10;
  const input={...lane,high:n-1,xs,passes:[{first:0,after:n}],series:[{...lane.series[0],values}]};
  const points=reportChartOptions([input]).series[0].data;
  assert.ok(points.length<4*(lane.right-lane.left)+10);
  assert.deepEqual(points.filter(p=>p[1]!==3&&Number.isFinite(p[1])),[[400,12],[401,-1],[404,10]]);
  assert.ok(points.some(p=>Number.isNaN(p[1])));
  assert.equal(input.series[0].values.length,n);
  assert.deepEqual(input.series[0].values.slice(400,405),[12,-1,null,3,10]);
  const strip=reportChartOptions([{...input,strip:true,low:390,high:410,stepMs:1}]);
  const shown=strip.series[0].data;
  assert.equal(shown[0][0],389);assert.equal(shown.at(-1)[0],411);
  assert.equal(reportChartOptions([{...input,left:100,right:60}]),null);
});
