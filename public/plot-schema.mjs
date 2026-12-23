// One declarative chart contract for the MCP registry, site tools and SDK.
// This is not an ECharts option passthrough. Only allow data and named styles.
const cartesian=['line','area','step','scatter','bar'];
const types=[...cartesian,'boxplot','histogram','cdf','heatmap','pie','donut'];
const choice=values=>({type:'string',enum:values});
const text={type:'string',minLength:1},label={...text,maxLength:120};
const bool={type:'boolean'},color={type:'string',pattern:'^#[a-fA-F0-9]{6}$'};
const num={type:'number'},positive={...num,exclusiveMinimum:0};
const pair={type:'array',items:num,minItems:2,maxItems:2};
export const traceOutline={
  outlineColor:{...color,description:'Outline color for lines, markers, bars, boxes or cells.'},
  outlineWidth:{...num,minimum:0,maximum:12,description:'Outline width in pixels. Zero disables the outline.'},
};
const series={type:'object',additionalProperties:false,required:['field'],properties:{
  field:{...text,description:'Numeric value column ID.'},name:label,color,
  type:{...choice(cartesian),description:'Override a Cartesian series, e.g. a line over bars.'},
  axis:choice(['left','right']),opacity:{...num,minimum:0,maximum:1},
  weight:{...positive,maximum:12},dash:choice(['solid','dashed','dotted']),
  ...traceOutline,fillOpacity:{...num,minimum:0,maximum:1,description:'Area or box fill opacity relative to the trace opacity.'},
  outlierColor:{...color,description:'Boxplot outlier marker color.'},
  symbol:choice(['circle','rect','triangle','diamond','roundRect','pin','arrow','none']),
  symbolSize:{...positive,maximum:100},sizeField:{...text,description:'Scatter bubble size column. Missing sizes are omitted.'},
  boxBounds:{type:'array',items:text,minItems:4,maxItems:4,
    description:'Precomputed boxplot only. Field is the median. Provide [lowWhisker, Q1, Q3, highWhisker] column IDs. One row per category.'},
  smooth:bool,connectNulls:bool
}};
export const plotSchema={
  type:'object',additionalProperties:false,required:['type','series'],
  description:'Chart over ALL rows of a typed job. Use of_design for arbitrary data. See of_catalog section charts for complete examples. Use instead of legacy flat series, x and stroke.',
  properties:{
    type:choice(types),series:{type:'array',items:series,minItems:1},
    x:{...text,description:'X field, category or box group. Default UTC/row for XY, row for bars, one box per series without x. Omit for histogram and cdf.'},
    y:{...text,description:'Heatmap Y category field. Use one series for cell values.'},
    title:label,xLabel:label,yLabel:label,rightLabel:label,
    limits:{...pair,description:'Value axis bounds, or heatmap color limits.'},xLimits:pair,rightLimits:pair,
    xScale:choice(['linear','log','category']),yScale:choice(['linear','log']),
    legend:bool,grid:bool,tooltip:bool,zoom:bool,labels:bool,
    orientation:{...choice(['vertical','horizontal']),description:'Bar or boxplot layout.'},
    stacked:{...bool,description:'Stack bars or areas with a common unit.'},
    aggregate:{...choice(['sum','mean','min','max','count','first','last']),description:'Resolve repeated categories or heatmap coordinates. Required for duplicates.'},
    bins:{type:['integer','array'],minimum:1,items:num,minItems:2,description:'Histogram count or increasing bin edges. Defaults to Sturges.'},
    range:{...pair,description:'Histogram sample range with uniform bins.'},
    normalize:choice(['count','probability','density','percent']),
    whiskers:choice(['tukey','extent']),iqrFactor:{...num,minimum:0},outliers:bool,
    palette:{type:'array',items:color,minItems:2},
    width:{type:'integer',minimum:320,description:'SVG width. Use of_render.width for raster exports.'},
    height:{type:'integer',minimum:180,description:'SVG height.'}
  }
};
export function badPlot(message,path='chart',code='INVALID_ARGUMENT'){
  throw Object.assign(Error(message),{code,path,hint:'Inspect of_results summary.table.columns and of_catalog section charts.'});
}
export function plotBudget(chart,total){
  const n=chart.series.length;
  const bins=Array.isArray(chart.bins)?chart.bins.length-1:chart.bins??1;
  // Account for decoded samples, series buffers, indices and retained chart objects.
  const double=chart.series.filter(s=>['line','area','step','cdf'].includes(s.type??chart.type)&&(s.outlineWidth??0)>0).length;
  return 524288+total*n*(chart.type==='line'||chart.type==='area'||chart.type==='step'?512:1024)+
    total*256*(chart.stacked&&double?n:double)+
    (chart.type==='histogram'?bins*n*1024:0);
}
export function withChart(view,saved,svg=false){
  const flat=(svg?['columns','series','x','overlay','limits']:['column','series','x','limits','xLimits','styles','color','weight','stroke'])
    .find(key=>view[key]!=null);
  if(flat&&view.chart)badPlot('Choose either chart or the legacy plot fields.',flat);
  const chart=view.chart??(!flat?saved:null);
  const title=svg?view.name:view.title;
  return chart?{...view,chart:title&&!chart.title?{...chart,title}:chart}:view;
}
export function validatePlot(table,c,path='chart'){
  const fail=(key,message)=>badPlot(message,path+'.'+key);
  const {type:t,series}=c,xy=cartesian.includes(t),pie=['pie','donut'].includes(t);
  const numeric=f=>['number','scalar'].includes(f?.type);
  const cols=new Map(table.columns.map((v,i)=>[v.id,{...v,index:i}]));
  for(const f of cols.values())if(f.qualityColumn)f.qualityIndex=cols.get(f.qualityColumn)?.index;
  const x=cols.get(c.x??(xy&&t!=='bar'?table.time:null)),y=cols.get(c.y);
  if(c.x&&!x||(!c.x&&(pie||t==='heatmap')))fail('x','Choose an existing X column.');
  if(t==='heatmap'&&!y)fail('y','Choose an existing heatmap row column.');
  if((pie||t==='heatmap')&&series.length!==1)fail('series','Use one value series for this chart.');
  const categorical=xy&&(t==='bar'||c.xScale==='category'||x&&!numeric(x)&&x.type!=='time'||series.some(s=>s.type==='bar'));
  const summaries=series.some(s=>s.boxBounds);
  if(summaries&&(t!=='boxplot'||series.some(s=>!s.boxBounds)))fail('series','Use boxBounds on every series of a precomputed boxplot only.');
  const supports={
    y:t==='heatmap',x:!['histogram','cdf'].includes(t),aggregate:categorical||pie||t==='heatmap',
    orientation:t==='bar'||t==='boxplot',stacked:t==='bar'||t==='area',bins:t==='histogram',range:t==='histogram',
    normalize:t==='histogram',whiskers:t==='boxplot'&&!summaries,outliers:t==='boxplot'&&!summaries,iqrFactor:t==='boxplot'&&!summaries&&c.whiskers!=='extent',
    xScale:xy&&(!categorical||c.xScale==='category'),yScale:xy,limits:!pie,xLimits:xy&&!categorical||t==='cdf',
    rightLabel:xy&&series.some(s=>s.axis==='right'),rightLimits:xy&&series.some(s=>s.axis==='right'),
    xLabel:!pie,yLabel:!pie,grid:!pie,zoom:!pie&&t!=='heatmap'
  };
  for(const [k,ok] of Object.entries(supports))if(!ok&&c[k]!==undefined)fail(k,'Remove '+k+' for this chart configuration.');
  if(Array.isArray(c.bins)&&(c.range||c.bins.some((v,i)=>i&&v<=c.bins[i-1])))fail('bins','Use increasing bin edges without a separate range.');
  for(const key of ['limits','xLimits','rightLimits','range'])
    if(c[key]&&!(c[key][0]<c[key][1]))fail(key,'Choose two increasing values.');
  if(x?.type==='time'&&(c.xScale==='log'||c.xLimits?.some(v=>Math.abs(v)>8.64e15)))fail('x','Use a linear UTC axis within the date range.');
  if(c.xScale==='log'&&c.xLimits?.[0]<=0||c.yScale==='log'&&c.limits?.[0]<=0)fail('limits','Logarithmic bounds must be positive.');
  if(c.yScale==='log'&&(c.stacked||t==='bar'||series.some(s=>s.type==='bar')))fail('yScale','Bars and stacks require a linear baseline.');
  const units=new Map();
  const fields=series.map((s,i)=>{
    const field=cols.get(s.field),size=cols.get(s.sizeField),kind=s.type??t;
    const check=(k,msg)=>fail('series['+i+'].'+k,msg);
    if(!numeric(field))check('field','Choose a numeric Y column. Check '+s.field+'.');
    if(!xy&&(s.type||s.axis))check('type','Only Cartesian series can override type or axis.');
    if(s.sizeField&&(kind!=='scatter'||!numeric(size)||categorical))check('sizeField','Use a numeric size field and numeric or time X for a scatter plot.');
    if(s.axis==='right'&&c.orientation==='horizontal')check('axis','Use vertical bars for a secondary axis.');
    if(c.orientation==='horizontal'&&t==='bar'&&kind!=='bar')check('type','Use vertical bars for a mixed plot.');
    if(c.stacked&&(kind!==t||s.axis==='right'))check('type','Stack only like series on the same primary axis.');
    if(s.symbol==='none'&&kind==='scatter')check('symbol','Scatter requires a visible marker.');
    const axis=s.axis??'left',unit=field.unit??'1';
    if(units.has(axis)&&units.get(axis)!==unit)check('field','Use the same units per axis. Convert via of_transform or select a right axis.');
    units.set(axis,unit);
    const bounds=s.boxBounds?.map(key=>cols.get(key));
    if(bounds?.some(f=>!numeric(f)||(f.unit??'1')!==unit))check('boxBounds','Use four numeric columns with the median’s unit.');
    return {field,size,kind,axis,bounds};
  });
  if(!units.has('left'))fail('series','Choose a primary (left) axis series.');
  return {fields,x,y,pass:cols.get('pass'),categorical,summaries};
}
export function plotExamples(){
  const base={field:'value'},series=[base],paired=[base,{field:'reference',color:'#ffc889'}];
  const data={version:1,columns:[{id:'site',type:'text'},{id:'sample'},{id:'value',unit:'km'},{id:'reference',unit:'km'}],
    rows:[['A',1,4,5],['A',2,8,5],['A',3,7,5],['B',1,12,9],['B',2,14,9],['B',3,35,9]]};
  const source={sources:[{id:'data',dataset:data}],spec:{version:1}};
  return types.map(type=>{
    const extras={
      bar:{x:'site',aggregate:'mean',series:paired},boxplot:{x:'site',whiskers:'tukey',outliers:true},
      histogram:{bins:5,normalize:'percent'},cdf:{},heatmap:{x:'site',y:'sample'},
      pie:{x:'site',aggregate:'sum'},donut:{x:'site',aggregate:'sum'},
      scatter:{x:'sample',series:[{...base,symbol:'diamond',sizeField:'reference',outlineColor:'#112032',outlineWidth:1}]}
    }[type]??{series:paired};
    const chart={type,series,...extras};
    return {id:type,title:type==='boxplot'?'Box and whisker':type,source,example:{window:'plot',jobId:'JOB',chart}};
  });
}
