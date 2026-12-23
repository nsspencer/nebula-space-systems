// The browser worker scans the complete immutable table, independently of
// the page used for the interactive table or map. Only plain data crosses back.
import {readChunks,visualValue} from './automation-reports.mjs';
import {validatePlot,badPlot,plotBudget} from './plot-schema.mjs';
import {boxSummary,histogramGroups} from './plot-statistics.mjs';
import {chartTheme,loadCharts} from './analysis-charts.mjs';
import {standard,heatColors,lineOutline,repaintStyles} from './trace-editor.mjs';

const safe=s=>String(s).replace(/[\x00-\x1f{}]/g,' ').slice(0,180);
const fmt=v=>Number.isFinite(v)?String(+v.toPrecision(7)):'—';
const name=f=>safe(f.name||f.id);
const unit=f=>f?.unit&&f.unit!=='1'?' ('+safe(f.unit)+')':'';
const caption=f=>f?name(f)+unit(f):'Row';
const category=(f,v)=>f?.type==='time'?new Date(v).toISOString():String(v);
const coord=(i,v,flip)=>flip?[v,i]:[i,v];
function accumulate(cell,v,method){
  if(!cell)return {v,n:1};
  if(!method)badPlot('Repeated category or heatmap cell. Choose an aggregate or transform rows first.','chart.aggregate');
  const n=++cell.n;
  const value=method==='min'?Math.min(v,cell.v):method==='max'?Math.max(v,cell.v):
    method==='last'?v:method==='first'||method==='count'?cell.v:
    method==='mean'?cell.v*((n-1)/n)+v/n:cell.v+v;
  if(!Number.isFinite(value))badPlot('Aggregation overflow. Rescale the inputs.','chart.aggregate');
  cell.v=value;return cell;
}
const get=(cell,method)=>!cell?null:method==='count'?cell.n:cell.v;
function ensure(bytes,budget){
  if(!Number.isSafeInteger(bytes)||bytes>budget)badPlot('Chart needs about '+Math.ceil(bytes/1048576)+
    ' MiB. Increase worker scratch memory or use of_query / of_transform to reduce the data first.','chart','MEMORY');
}
export async function chartModel(source,c,{budgetBytes=32*1048576,progress}={}){
  const {table,total}=source,{fields,x,y,pass,categorical,summaries}=validatePlot(table,c);
  const {type:t,aggregate}=c,pie=t==='pie'||t==='donut',heat=t==='heatmap',box=t==='boxplot';
  const distribution=t==='histogram'||t==='cdf',grouped=box||pie||heat||categorical;
  const estimate=plotBudget(c,total);
  ensure(estimate,budgetBytes);
  const xMap=new Map(),yMap=new Map(),buckets=new Map(),data=fields.map(()=>[]);
  const index=(map,key)=>{if(!map.has(key))map.set(key,map.size);return map.get(key)};
  const interval=table.run?.settings?.stepSeconds??table.run?.provenance?.sources?.[0]?.run?.settings?.stepSeconds;
  let rows=0,valid=0,prev,prevPass,gap=false;
  const spans=fields.map(()=>[Infinity,-Infinity]);
  for await(const block of source.page?[source.page]:readChunks(source)){
    for(const [i,row] of block.rows.entries()){
      const read=f=>visualValue(row,block.quality?.[i],f);
      const a=x?read(x):rows+1,b=y?read(y):null,passId=pass?read(pass):null;
      gap=rows>0&&(prevPass!==passId||x?.type==='time'&&interval&&a-prev>interval*1500);
      prevPass=passId;prev=a;rows++;
      if(rows>total)badPlot('More rows than the source declared.');
      let key;
      if(grouped){
        if(a==null||heat&&b==null)continue;
        const xi=index(xMap,box&&!x&&!summaries?'All':category(x,a));
        const yi=heat?index(yMap,category(y,b)):0;
        key=heat?xi+','+yi:xi;
        if(!buckets.has(key))buckets.set(key,{xi,yi,cells:[]});
      }
      for(const [k,{field,size,kind,axis,bounds}] of fields.entries()){
        const v=read(field),z=size?read(size):1;
        if(bounds){
          const five=bounds.map(read);
          five.splice(2,0,v);
          if(!five.every(Number.isFinite))continue;
          if(five.some((n,i)=>i>0&&n<five[i-1]))badPlot('Box bounds must be ordered low ≤ Q1 ≤ median ≤ Q3 ≤ high. Check row '+rows+'.','chart.series['+k+'].boxBounds');
          const {cells}=buckets.get(key);
          if(cells[k])badPlot('Precomputed box plots require a unique group per row.','chart.x');
          cells[k]={five,outliers:[]};valid++;continue;
        }
        const ok=Number.isFinite(v)&&Number.isFinite(z)&&(grouped||Number.isFinite(a));
        if(ok){
          if((c.xScale==='log'&&a<=0)||(c.yScale==='log'&&axis==='left'&&v<=0))
            badPlot('Logarithmic axes require positive samples. Filter nonpositive values first.','chart');
          if(pie&&v<0)badPlot('A part of a whole cannot be negative.','chart.series');
          valid++;
          if(size){spans[k][0]=Math.min(spans[k][0],z);spans[k][1]=Math.max(spans[k][1],z)}
        }
        if(grouped){
          if(!ok)continue;
          const {cells}=buckets.get(key);
          if(box)(cells[k]??=[]).push(v);
          else cells[k]=accumulate(cells[k],v,aggregate);
        }else if(distribution){if(ok)data[k].push(v)}
        else{
          const series=data[k];
          if((gap||!ok)&&kind!=='scatter'&&series.length&&series.at(-1)[1]!=null)
            series.push([Number.isFinite(a)?a:series.at(-1)[0],null]);
          if(ok)series.push(size?[a,v,z]:[a,v]);
        }
      }
    }
    progress?.(rows/Math.max(total,1));
  }
  if(rows!==total)badPlot('Incomplete chart source.');
  if(!valid)badPlot('No usable samples in the selected columns.','chart.series','NO_SAMPLES');
  const meta={type:t,series:c.series.map(s=>s.field),rows,valid,missing:rows*fields.length-valid,...(x&&{x:x.id})};
  const model={chart:c,fields,x,y,metadata:meta,data,spans,categorical,budgetBytes,labels:[...xMap.keys()],rowLabels:[...yMap.keys()]};
  if(t==='histogram'){
    const {edges,values,counts,excluded}=histogramGroups(data,{...c,budgetBytes});
    if(!counts.some(Boolean))badPlot('No samples in the histogram range.','chart.range','NO_SAMPLES');
    Object.assign(meta,{counts,excluded,bins:edges.length-1});
    model.edges=edges;model.data=values;
  }else if(t==='cdf'){
    model.data=data.map(values=>{
      values.sort((a,b)=>a-b);
      const result=[];
      for(let k=0;k<values.length;k++)if(values[k]!==values[k+1]){
        if(!result.length)result.push([values[k],0]);
        result.push([values[k],(k+1)*100/values.length]);
      }
      return result;
    });
  }else if(box){
    model.boxes=[];model.labels=[];meta.outliers=0;
    for(const {xi,cells} of buckets.values())for(const [k] of fields.entries()){
      const stats=summaries?cells[k]:boxSummary(cells[k]??[],c);
      if(!stats)continue;
      model.boxes.push({...stats,k,xi});
      meta.outliers+=stats.outliers.length;
    }
    const keys=[...xMap.keys()];
    model.labels=model.boxes.map(({k,xi})=>{
      const label=c.series[k].name??name(fields[k].field);
      return x||summaries?keys[xi]+(fields.length>1?' · '+label:''):label;
    });
    meta.boxes=model.boxes.length;
  }else if(heat){
    const cells=[];let lo=Infinity,hi=-Infinity;
    for(const {xi,yi,cells:items} of buckets.values()){
      const v=get(items[0],aggregate);
      if(v!=null){cells.push([xi,yi,v]);lo=Math.min(lo,v);hi=Math.max(hi,v)}
    }
    model.data=[cells];model.extent=c.limits??[lo,hi];
  }else if(grouped){
    for(const {cells} of buckets.values())for(let k=0;k<fields.length;k++)data[k].push(get(cells[k],aggregate));
    if(pie&&!data[0].some(v=>v>0))badPlot('A pie needs at least one positive value.','chart.series');
  }
  return model;
}
export async function prepareChart(source,chart,options){
  const model=await chartModel(source,chart,options);
  return {metadata:model.metadata,options:(w,h,interactive)=>chartOptions(model,w,h,interactive)};
}

const categoryAxis=labels=>({type:'category',data:labels.map(safe),boundaryGap:true});
const magnitude=(low,high,v,max)=>high===low?max:Math.max(3,max*Math.sqrt((v-low)/(high-low)));
const border=(s,width=0,color='#071323')=>({borderWidth:s.outlineWidth??width,borderColor:s.outlineColor??color});
function unevenBars(params,api,s){
  const p=api.coord([api.value(0),api.value(2)]),q=api.coord([api.value(1),0]);
  const rect=params.coordSys;
  const x=Math.max(p[0],rect.x),y=Math.max(p[1],rect.y);
  return {type:'rect',shape:{x,y,width:Math.max(0,Math.min(rect.x+rect.width,q[0])-x-1),
    height:Math.max(0,Math.min(rect.y+rect.height,q[1])-y)},style:{fill:api.visual('color'),opacity:api.visual('opacity')??.8,
      stroke:s.outlineColor??'#071323',lineWidth:s.outlineWidth??0}};
}
export function chartOptions(m,w,h,interactive=false){
  const {chart:c,fields,data,x,y,labels,rowLabels}=m,t=c.type;
  const base=chartTheme(),palette=c.palette??standard;
  const pie=t==='pie'||t==='donut',heat=t==='heatmap',box=t==='boxplot',hist=t==='histogram',cdf=t==='cdf';
  const flipped=c.orientation==='horizontal',multi=fields.length>1,small=w<350||h<230;
  const title=c.title?safe(c.title):'',showLegend=c.legend??(pie||multi&&!box);
  const zoom=interactive&&!pie&&!heat&&c.zoom!==false&&w>=290&&h>=230;
  const top=(title?33:8)+(showLegend?25:0);
  const color=k=>c.series[k].color??palette[k%palette.length];
  const display=k=>safe(c.series[k].name??name(fields[k].field));
  const tooltip={...base.tooltip,show:interactive&&c.tooltip!==false,trigger:'item',renderMode:'richText'};
  const options={...base,color:palette,tooltip,animation:false,
    title:{show:!!title,text:title,top:3,left:8,textStyle:{color:'#e7eff8',fontSize:small?12:14,width:w-24,overflow:'truncate'}},
    legend:{show:showLegend,top:title?30:3,left:6,right:5,type:interactive?'scroll':'plain',
      itemWidth:15,itemHeight:8,itemGap:13,selectedMode:interactive,pageIconColor:'#a4c3de',
      pageTextStyle:{color:'#9db7d1'},textStyle:{color:'#c0d9ed',fontSize:11,overflow:'truncate',
        width:Math.max(50,Math.min(180,(w-35)/Math.min(fields.length,3)-35))}},
    series:[]
  };
  if(pie){
    const slices=data[0].flatMap((value,i)=>value==null?[]:[{name:safe(labels[i]),value}]);
    options.series=[{name:display(0),type:'pie',data:slices,radius:[t==='donut'?'34%':0,small?'61%':'66%'],
      top,bottom:6,stillShowZeroSum:false,avoidLabelOverlap:true,minShowLabelAngle:6,
      itemStyle:{...border(c.series[0],1),opacity:c.series[0].opacity??1},
      label:{show:c.labels??!small,color:'#d7eff8',formatter:p=>safe(p.name)+' '+p.percent+'%',fontSize:11},
      labelLine:{length:8,length2:6},silent:!interactive}];
    tooltip.formatter=p=>safe(p.name)+'   '+fmt(p.value)+unit(fields[0].field)+'   '+p.percent+'%';
    return options;
  }
  const axis={type:'value',scale:true,axisLine:{show:true,lineStyle:{color:'#3a5469'}},axisTick:{show:false},
    splitLine:{show:c.grid!==false,lineStyle:{color:'#1e354a'}},nameLocation:'middle',
    nameTextStyle:{color:'#adcae1',fontSize:11},axisLabel:{color:'#a8c4d9',fontSize:11,hideOverlap:true,formatter:fmt}};
  const category=names=>({...categoryAxis(names),splitLine:{show:false},axisLabel:{...axis.axisLabel,
    formatter:value=>safe(value),overflow:'truncate',width:Math.max(36,w*.21)}});
  const unitName=c.aggregate==='count'?'Count':multi?unit(fields[0].field).slice(2,-1):caption(fields[0].field);
  const hasSecond=fields.some(s=>s.axis==='right');
  const yCaption=hasSecond?caption(fields.find(s=>s.axis==='left').field):unitName;
  const timed=x?.type==='time'&&!m.categorical&&!box&&!heat;
  let horizontal={...axis,type:c.xScale==='log'?'log':timed?'time':'value',min:c.xLimits?.[0],max:c.xLimits?.[1],
    splitNumber:Math.max(2,Math.floor(w/(timed?131:90)))};
  if(timed)horizontal.axisLabel={...axis.axisLabel,formatter:{
    year:'{yyyy}',month:'{MMM} {yyyy}',day:'{MMM} {d}',hour:'{HH}:{mm}',minute:'{HH}:{mm}',second:'{HH}:{mm}:{ss}',millisecond:'{mm}:{ss}.{SSS}'
  }};
  let vertical={...axis,type:c.yScale==='log'?'log':'value',min:c.limits?.[0],max:c.limits?.[1],
    scale:!(hist||fields.some(f=>f.kind==='bar')||c.stacked),splitNumber:Math.min(6,Math.max(2,Math.floor(h/48)))};
  let xLabel=timed?'UTC':caption(x),yLabel=yCaption;
  if(m.categorical||box||heat)horizontal={...axis,...category(labels)};
  if(box){
    xLabel=x?name(x):fields[0].bounds?'Row':'';
    const scatter=[],boxes=m.boxes.map((s,i)=>{
      const style=c.series[s.k];
      if(c.outliers!==false)for(const v of s.outliers)scatter.push({value:coord(i,v,flipped),
        symbol:style.symbol??'circle',symbolSize:style.symbolSize??6,
        itemStyle:{color:style.outlierColor??'#ffbc78',opacity:style.opacity??.95}});
      const alpha=Math.round(255*(style.fillOpacity??80/255)).toString(16).padStart(2,'0');
      return {value:s.five,itemStyle:{color:color(s.k)+alpha,
        ...border(style,style.weight??1.8,color(s.k)),opacity:style.opacity??1}};
    });
    options.series.push({type:'boxplot',name:'Distribution',data:boxes,boxWidth:[2,48],layout:flipped?'vertical':'horizontal'});
    if(scatter.length)options.series.push({type:'scatter',name:'Outliers',data:scatter,symbolSize:c.series[0].symbolSize??6,
      itemStyle:{color:'#ffbc78',opacity:.95}});
    tooltip.formatter=p=>{
      if(p.seriesType==='scatter')return 'Outlier   '+fmt(p.value[flipped?0:1]);
      const s=m.boxes[p.dataIndex];
      return [safe(labels[p.dataIndex])+(s.count?' · n = '+s.count:''),...['Low','Q1','Median','Q3','High'].map((text,i)=>text+'   '+fmt(s.five[i])),
        ...(s.count?['Outliers   '+s.outliers.length]:[])].join('\n');
    };
  }else if(heat){
    vertical={...axis,...category(rowLabels)};yLabel=caption(y);
    options.visualMap={show:!small,type:'continuous',min:m.extent[0],max:m.extent[1],dimension:2,orient:'horizontal',
      left:'center',bottom:4,itemWidth:9,itemHeight:Math.min(w*.42,190),calculable:false,
      inRange:{color:c.palette??heatColors},textStyle:{color:'#bcd6eb',fontSize:10},
      text:[fmt(m.extent[1])+unit(fields[0].field),fmt(m.extent[0])]};
    options.series.push({type:'heatmap',name:display(0),data:data[0],progressive:0,itemStyle:{...border(c.series[0],1),opacity:c.series[0].opacity??1},
      label:{show:c.labels??(data[0].length<40),color:'#fff',fontSize:11,textBorderColor:'#071323',textBorderWidth:2,formatter:p=>fmt(p.value[2])}});
    tooltip.formatter=p=>safe(labels[p.value[0]])+' / '+safe(rowLabels[p.value[1]])+'\n'+display(0)+'   '+fmt(p.value[2]);
  }else{
    if(cdf){xLabel=unitName;yLabel='At or below (%)';vertical.min??=0;vertical.max??=100}
    const edges=m.edges,uneven=hist&&Array.isArray(c.bins);
    if(hist){
      yLabel=({count:'Count',probability:'Probability',density:'Density',percent:'Samples (%)'})[c.normalize??'count'];
      xLabel=unitName+(uneven?'':' · bin center');
      if(uneven)horizontal={...axis,min:edges[0],max:edges.at(-1)};
      else{
        const digits=Math.max(0,Math.min(12,1-Math.floor(Math.log10(edges[1]-edges[0]))));
        const centers=edges.slice(1).map((v,k)=>v/2+edges[k]/2);
        const ticks=centers.map(v=>String(+v.toFixed(digits)));
        horizontal={...axis,...category(new Set(ticks).size===ticks.length?ticks:centers.map(String))};
      }
      tooltip.formatter=p=>'['+fmt(edges[p.dataIndex])+', '+fmt(edges[p.dataIndex+1])+(p.dataIndex===edges.length-2?']':')')+
        '\n'+safe(p.seriesName)+'   '+fmt(data[p.seriesIndex][p.dataIndex]);
    }
    for(const [k,s] of c.series.entries()){
      const {kind,axis:side}=fields[k],scatter=kind==='scatter',bar=kind==='bar'||hist;
      const trace={name:display(k),type:bar?'bar':scatter?'scatter':'line',data:data[k],
        itemStyle:{color:color(k),...border(s),opacity:s.opacity??(scatter ? .86 : 1)},clip:true,progressive:0,
        label:{show:!!c.labels,color:'#d3e6f6',position:flipped?'right':'top',fontSize:10},
        yAxisIndex:side==='right'?1:0};
      if(c.stacked)trace.stack='total';
      if(bar){
        if(hist)Object.assign(trace,{barCategoryGap:'2%',barGap:'4%'});
        else trace.barMaxWidth=56;
        if(uneven)Object.assign(trace,{type:'custom',renderItem:(p,api)=>unevenBars(p,api,s),
          data:data[k].map((v,i)=>[edges[i],edges[i+1],v]),encode:{x:[0,1],y:2},
          itemStyle:{color:color(k),opacity:s.opacity??(multi ? .52 : .96)}});
      }else{
        const size=s.symbolSize??(scatter?7:5);
        trace.symbol=s.symbol??'circle';
        trace.symbolSize=typeof s.sizeField==='string'?v=>magnitude(...m.spans[k],v[2],s.symbolSize??24):size;
        if(!scatter){
          trace.lineStyle={color:color(k),type:s.dash??'solid',width:s.weight??1.8,opacity:s.opacity??1};
          trace.showSymbol=s.symbol!==undefined?s.symbol!=='none':data[k].length<18&&!cdf;
          trace.smooth=s.smooth??false;trace.connectNulls=s.connectNulls??false;
          if(kind==='area')trace.areaStyle={color:color(k),opacity:(s.opacity??1)*(s.fillOpacity??.28)};
          if(kind==='step'||cdf)trace.step='end';
        }
      }
      options.series.push(trace);
    }
    // A separate stack keeps each outline at its foreground's cumulative height.
    // Matching names bind the two strokes to one legend entry.
    if(options.series.some((s,i)=>s.type==='line'&&c.series[i].outlineWidth>0)){
      const strokes=options.series.flatMap((s,i)=>s.type==='line'&&(c.stacked||c.series[i].outlineWidth>0)
        ?[lineOutline(s,c.series[i])]:[]);
      options.series.push(...strokes);
    }
  }
  const right=hasSecond?{...axis,position:'right',min:c.rightLimits?.[0],max:c.rightLimits?.[1],splitLine:{show:false},
    name:safe(c.rightLabel??caption(fields.find(f=>f.axis==='right').field)),nameGap:47}:null;
  const hAxis=flipped?vertical:horizontal,vAxis=flipped?horizontal:vertical;
  hAxis.name=safe((flipped?c.yLabel:c.xLabel)??(flipped?yLabel:xLabel));hAxis.nameGap=28;
  vAxis.name=small?'':safe((flipped?c.xLabel:c.yLabel)??(flipped?xLabel:yLabel));vAxis.nameGap=flipped?Math.min(120,w*.22)+13:46;
  if(hAxis.type==='category')hAxis.axisLabel.width=Math.max(35,Math.min(w*.24,(w-56)/Math.min(5,hAxis.data.length)-3));
  options.xAxis=hAxis;options.yAxis=right?[vAxis,right]:vAxis;
  options.grid={left:vAxis.name?49:9,right:right?50:17,top,bottom:heat&&!small?56:zoom?60:32,containLabel:true};
  if(zoom){
    const index=flipped?{yAxisIndex:0}:{xAxisIndex:0};
    options.dataZoom=[{type:'inside',...index,filterMode:'none',zoomOnMouseWheel:'ctrl',moveOnMouseMove:false},
      {type:'slider',...index,orient:'horizontal',height:14,bottom:12,filterMode:'none',showDataShadow:false,showDetail:false,
        backgroundColor:'#0c2034',borderColor:'#2d4659',fillerColor:'#5eded940',handleStyle:{color:'#91e7e8'}}];
  }
  return options;
}

// Keep UTC seeking and the movie cursor on the same scale as the chart.
function hasClock(m){
  return m.x?.type==='time'&&!m.categorical&&!['pie','donut','heatmap','boxplot'].includes(m.chart.type);
}
async function library(){
  try{return await loadCharts()}catch{
    throw Object.assign(Error('Chart renderer unavailable. Reload the site or verify the offline chart asset.'),{code:'CHART_UNAVAILABLE'});
  }
}
export async function mountChart(canvas,w,h,model,active,seek){
  const echarts=await library();
  if(!active())return;
  const instance=echarts.init(canvas,null,{renderer:'canvas',width:w,height:h,devicePixelRatio:Math.min(devicePixelRatio||1,2)});
  try{
    instance.setOption(chartOptions(model,w,h,true));
    canvas.dataset.renderer='echarts';canvas.dataset.chartType=model.chart.type;
    const timed=hasClock(model);
    if(timed)instance.on('click',p=>{
      if(Number.isFinite(p.value?.[0]))seek(p.value[0]);
    });
    return {timed,restyle(chart){
      ensure(plotBudget(chart,model.metadata.rows),model.budgetBytes);
      const opts=chartOptions({...model,chart},instance.getWidth(),instance.getHeight(),true);
      repaintStyles(instance,opts);
    },resize(width,height){instance.resize({width,height})},dispose(){
      instance.dispose();delete canvas.dataset.renderer;delete canvas.dataset.chartType;
    }};
  }catch(error){instance.dispose();throw error}
}
export async function rasterChart(ctx,w,h,source,c,budgetBytes){
  const model=await chartModel(source,c,{budgetBytes});
  const echarts=await library(),canvas=new OffscreenCanvas(w,h);
  const instance=echarts.init(canvas,null,{renderer:'canvas',ssr:true,width:w,height:h,devicePixelRatio:1});
  try{
    instance.setOption(chartOptions(model,w,h,false));
    instance.getZr().refreshImmediately();
    ctx.drawImage(canvas,0,0);
    if(!hasClock(model))return {timed:false};
    const grid=instance.getModel().getComponent('grid').coordinateSystem.getRect();
    const start=instance.convertFromPixel({xAxisIndex:0},grid.x),end=instance.convertFromPixel({xAxisIndex:0},grid.x+grid.width);
    return {timed:true,start,end,top:grid.y,height:grid.height,px:t=>grid.x+grid.width*(t-start)/(end-start)};
  }finally{instance.dispose();canvas.width=canvas.height=1}
}
