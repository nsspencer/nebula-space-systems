// Static same-origin dependency. Loading the globe or opening a table doesn't
// parse ECharts. Never pass a user-provided option object or formatter to it.
import {lineOutline} from './trace-editor.mjs';
let packagePromise;
export function loadCharts(){
  return packagePromise??=import('/vendor/echarts/echarts.esm.min.js').then(charts=>{
    if(typeof document==='undefined'&&typeof OffscreenCanvas==='function'){
      const measure=new OffscreenCanvas(1,1).getContext('2d');
      charts.setPlatformAPI({
        createCanvas:()=>new OffscreenCanvas(1,1),
        measureText(text,font){measure.font=font||'12px sans-serif';return measure.measureText(text)}
      });
    }
    return charts;
  }).catch(error=>{packagePromise=null;throw error});
}

const palette=['#70e1ed','#ffc889','#c9a6ff','#91e9bf','#f6a5bb','#a9caff'];
export function chartTheme(){
  return {
    animation:false,useUTC:true,backgroundColor:'#071323',color:[...palette],
    textStyle:{color:'#bed1e2',fontFamily:'system-ui, sans-serif',fontSize:12},
    grid:{top:40,bottom:40,left:58,right:20},
    tooltip:{trigger:'axis',renderMode:'richText',confine:true,transitionDuration:0,
      backgroundColor:'#102338',borderColor:'#385675',textStyle:{color:'#f0f7ff',fontSize:12},
      axisPointer:{type:'cross',label:{backgroundColor:'#254962'}}}
  };
}
const numeric=(v,n=5)=>Number.isFinite(v)?String(+v.toPrecision(n)):'—';
const label=s=>String(s).replace(/[\x00-\x1f{}]/g,' ').slice(0,120);
const compact=n=>n!==0&&(Math.abs(n)<.0001||Math.abs(n)>=1e6)?n.toExponential(2):numeric(n,6);
const date=(ms,range)=>new Date(ms).toISOString().slice(range>=86400000?5:11,range<10000?23:range>=86400000?16:19).replace('T',' ');
const axis={
  type:'value',scale:true,axisLine:{show:true,lineStyle:{color:'#34516b'}},
  splitLine:{lineStyle:{color:'#1b3249'}},axisTick:{show:false},
  axisLabel:{color:'#a9c4d9',fontSize:11,hideOverlap:true},
  nameTextStyle:{fontSize:11,color:'#adc5d8'},nameLocation:'middle'
};
const fullLabel=f=>label((f.name||f.id)+(f.unit&&f.unit!=='1'&&f.type!=='time'?' ('+f.unit+')':''));

// The plot data has already been validated and masked by the browser table
// reader. Each series contains [x,y] points, with null separating gaps.
export function plotOptions(data,points,view,w,h,interactive){
  const {series,x,timed,start,end}=data,range=end-start;
  const tiny=h<190||w<300,zoom=interactive&&w>=295&&h>=215;
  const base=chartTheme(),numSeries=series.length;
  const title=view.title?label(view.title):'';
  const top=title&&!tiny?28:4;
  const xName=timed?'UTC':x?fullLabel(x):'Row';
  const xBounds=view.xLimits??(range>0?[start,end]:null);
  const names=new Set();
  const traces=series.map((s,i)=>{
    let name=fullLabel(s.field);
    if(names.has(name))name+=' · '+s.field.id;
    names.add(name);
    const scatter=s.stroke==='points';
    return {name:label(name),type:scatter?'scatter':'line',data:points[i],
      connectNulls:false,clip:true,smooth:false,showSymbol:s.stroke==='both'||s.valid===1,
      symbol:'circle',symbolSize:scatter?6:5,step:s.stroke==='step'?'end':false,
      itemStyle:{color:s.color,borderWidth:s.outlineWidth??0,borderColor:s.outlineColor},lineStyle:{color:s.color,width:s.weight,type:s.stroke==='dash'?'dashed':'solid'},
      silent:!interactive,animation:false,emphasis:{disabled:!interactive},progressive:0};
  });
  const legendWidth=Math.max(58,Math.min(210,(w-38)/Math.min(numSeries,3)-33));
  const xLabel=v=>timed?date(v,range):compact(v);
  return {...base,
    title:{show:!!title&&!tiny,text:title,top:2,left:8,textStyle:{fontSize:13,color:'#e8f4ff',width:w-25,overflow:'truncate'}},
    legend:{type:interactive?'scroll':'plain',top,left:6,right:6,itemGap:12,itemWidth:15,itemHeight:8,
      selectedMode:interactive,pageIconColor:'#9bcdea',pageTextStyle:{color:'#abcde3'},inactiveColor:'#62758b',
      textStyle:{color:'#d8e9f7',fontSize:tiny?10:11,width:legendWidth,overflow:'truncate'}},
    grid:{left:8,right:15,top:top+(tiny?24:31),bottom:zoom?53:tiny?7:27,containLabel:true},
    xAxis:{...axis,min:xBounds?.[0],max:xBounds?.[1],boundaryGap:false,splitNumber:Math.max(2,Math.floor(w/(timed?126:85))),
      name:tiny?'':xName,nameGap:29,axisLabel:{...axis.axisLabel,formatter:xLabel}},
    yAxis:{...axis,min:view.limits?.[0],max:view.limits?.[1],splitNumber:Math.max(2,Math.min(6,Math.floor((h-top)/47))),
      axisLine:{show:false},axisLabel:{...axis.axisLabel,formatter:compact}},
    tooltip:interactive?{...base.tooltip,formatter:params=>{
      const items=Array.isArray(params)?params:[params],first=items[0]?.value?.[0];
      if(!Number.isFinite(first))return '';
      return [timed?new Date(first).toISOString():xName+'   '+numeric(first,9),
        ...items.map(p=>label(p.seriesName)+'   '+numeric(p.value?.[1],9))].join('\n');
    }}:{show:false},
    dataZoom:zoom?[{type:'inside',xAxisIndex:0,filterMode:'none',zoomOnMouseWheel:'ctrl',moveOnMouseMove:false},
      {type:'slider',xAxisIndex:0,height:15,bottom:7,filterMode:'none',showDataShadow:false,showDetail:false,
        backgroundColor:'#0c2034',borderColor:'#2d4659',fillerColor:'#5eded940',handleStyle:{color:'#91e7e8'}}]:[],
    series:traces.concat(traces.flatMap((t,i)=>t.type==='line'&&series[i].outlineWidth>0?[lineOutline(t,series[i])]:[]))
  };
}
