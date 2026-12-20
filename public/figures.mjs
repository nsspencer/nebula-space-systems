import {basisText,coverageBasis} from './coverage-stages.mjs';
// One evaluator for map cells, point reports and scripted studies. Time in
// the expression language is seconds, regardless of the displayed units.
export const METRICS = {
  coveragePct:['Time covered','%'], contactS:['Total contact','s'], longestGapS:['Longest gap','s'],
  meanRevisitS:['Mean revisit gap','s'], p95RevisitS:['95th percentile revisit gap','s'],
  firstAccessS:['Time to first access','s'], passes:['Contact count','count'],
  maxSimultaneous:['Peak simultaneous','count'], meanPassS:['Mean contact length','s'],
  shortestPassS:['Shortest contact','s'], longestPassS:['Longest contact','s'],
  geometricS:['Geometric access','s'], sensorS:['After pointing','s'], daylightS:['After ground light','s'],
  geometricPct:['Geometric opportunity','%'],visiblePct:['Sensor visibility','%'],
  capturedPct:['Scheduled collection','%'],deliveredPct:['Delivered by deadline','%'],
  latencyS:['First delivery latency','s'],deliveredMB:['Data received for location','MB'],
  windowS:['Window length','s'], custom:['Expression',''],
};
export const STATISTICS = {mean:'Weighted mean',min:'Minimum',max:'Maximum',p05:'5th percentile',p50:'Median',p95:'95th percentile',p99:'99th percentile'};
const allowed = Object.keys(METRICS).filter(key=>key!=='custom');
const builtins = {abs:Math.abs, sqrt:Math.sqrt, min:Math.min, max:Math.max, log:Math.log, exp:Math.exp};
function check(value,msg) { if(!value) throw new Error(msg); }

// Parse a bounded scalar expression rather than evaluating imported text as
// executable JavaScript. Unavailable variables and invalid arithmetic stay null.
export function compileExpression(expression,dependencies) {
  check(typeof expression==='string' && expression.trim() && expression.length<=256,'Enter a formula up to 256 characters.');
  const parts = expression.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z][a-zA-Z0-9]*|[^\s]/g);
  check(parts.length<=128,'Use a shorter formula.');
  let i=0;
  function expect(text) { check(parts[i++]===text,'Expected '+text+' in formula.'); }
  function term() {
    const token=parts[i++];
    if (token==='(') { const fn=add(); expect(')'); return fn; }
    if (token==='-' || token==='+') {
      const fn=term();
      return x=>token==='-' ? -fn(x) : fn(x);
    }
    if (token && Number.isFinite(Number(token))) return ()=>Number(token);
    if (allowed.includes(token)) { dependencies?.add(token); return row=>row[token] ?? NaN; }
    check(Object.hasOwn(builtins,token),'Unknown formula term '+(token??'at end')+'.');
    expect('(');
    const a=add(), two=['min','max'].includes(token);
    if (two) expect(',');
    const b=two ? add() : null;
    expect(')');
    return row=>two ? builtins[token](a(row),b(row)) : builtins[token](a(row));
  }
  function chain(parse,ops) {
    let lhs=parse();
    while (ops.includes(parts[i])) {
      const op=parts[i++], a=lhs, b=parse();
      lhs=row=>{
        const l=a(row), r=b(row);
        if (!Number.isFinite(l) || !Number.isFinite(r)) return NaN;
        return op==='+' ? l+r : op==='-' ? l-r : op==='*' ? l*r : r===0 ? NaN : l/r;
      };
    }
    return lhs;
  }
  const multiply=()=>chain(term,['*','/']);
  const add=()=>chain(multiply,['+','-']);
  const fn=add();
  check(i===parts.length,'Unexpected formula token '+parts[i]+'.');
  return row=>{const v=fn(row);return Number.isFinite(v)?v:null;};
}

export function normalizeFigure(spec={},index=0) {
  const { id='figure-'+(index+1), metric='coveragePct', statistic='mean', threshold=null, relation='gte' }=spec;
  check(typeof id==='string' && /^[\w-]{1,96}$/.test(id),'Invalid figure ID.');
  check(typeof metric==='string' && Object.hasOwn(METRICS,metric),'Unknown figure of merit.');
  check(typeof statistic==='string' && Object.hasOwn(STATISTICS,statistic),'Unknown figure statistic.');
  check(['gte','lte'].includes(relation) && (threshold===null || Number.isFinite(threshold)),'Check the figure threshold.');
  const name=spec.name ?? METRICS[metric][0];
  check(typeof name==='string' && name.trim() && name.length<=60,'Name each figure of merit.');
  const figure={id,name:name.trim(),metric,statistic,threshold,relation,unit:METRICS[metric][1]};
  if(spec.palette){
    check(['fit','requirement','auto'].includes(spec.palette),'Choose a figure palette.');
    if(spec.palette==='requirement')check(threshold!=null,'Enter a threshold for a satisfaction map.');
    figure.palette=spec.palette;
  }
  if(metric==='custom'){
    compileExpression(spec.expression);
    figure.expression=spec.expression.trim();
    const unit=spec.unit??'';
    check(typeof unit==='string' && unit.length<=16 && !/[\r\n]/.test(unit),'Use a short unit label.');
    figure.unit=unit.trim();
  }
  return figure;
}

// Read only the fields a figure needs. Contact lists may be decoded lazily,
// and most maps need neither those lists nor a sort of every revisit gap.
const passes=s=>s.passCount??s.intervals.length;
function passExtreme(site,extreme){
  let duration=null;
  for(const {start,end} of site.intervals)duration=duration===null?end-start:extreme(duration,end-start);
  return duration===null?null:duration/1000;
}
const readers={
  coveragePct:s=>s.coveragePct,contactS:s=>s.contactMs/1000,longestGapS:s=>s.longestGapMs/1000,
  meanRevisitS:s=>s.meanRevisitMs==null?null:s.meanRevisitMs/1000,
  p95RevisitS:s=>{
    const gaps=[...s.revisitsMs].sort((a,b)=>a-b);
    return gaps.length?gaps[Math.ceil(.95*gaps.length)-1]/1000:null;
  },
  firstAccessS:(s,r)=>s.firstAccess==null?null:(s.firstAccess-r.start)/1000,passes,
  maxSimultaneous:s=>s.maxSimultaneous,
  meanPassS:s=>{const n=passes(s);return n?s.contactMs/1000/n:null;},
  shortestPassS:s=>passExtreme(s,Math.min),longestPassS:s=>passExtreme(s,Math.max),
  geometricS:s=>s.stages.geometric/1000,sensorS:s=>s.stages.attitude/1000,daylightS:s=>s.stages.daylight/1000,
  geometricPct:s=>s.stages.geometric>0?100:0,visiblePct:s=>passes(s)?100:0,
  capturedPct:s=>s.delivery?.capturedPct??null,deliveredPct:s=>s.delivery?.deliveredPct??null,
  latencyS:s=>s.delivery?.latencyS??null,deliveredMB:s=>s.delivery?.deliveredMB??null,
  windowS:(_,r)=>(r.end-r.start)/1000,
};
export function locationMetrics(site,result) {
  const row={};
  for(const name of allowed)row[name]=readers[name](site,result);
  return row;
}

function reader(figure){
  if(figure.metric!=='custom')return readers[figure.metric];
  const keys=new Set();
  const apply=compileExpression(figure.expression,keys);
  const row={};
  return (site,result)=>{
    for(const key of keys)row[key]=readers[key](site,result);
    return apply(row);
  };
}

function percentile(values,stat,weight){
  values.sort((a,b)=>a[0]-b[0]);
  let remaining=weight * Number(stat.slice(1))/100;
  for(const [n,w] of values) { remaining-=w; if(remaining<=weight*1e-13) return n; }
  return values.at(-1)[0];
}

export function evaluateFigures(result,figures=[{}],{lookupOnly=false}={}) {
  const sites=result.cells.length ? result.cells : result.targets;
  return figures.map((spec,index)=>{
    const figure=normalizeFigure(spec,index);
    const apply=reader(figure),stat=figure.statistic;
    // Renderers need only get(site). Don't keep a separate hash table of
    // scalars already present on every cell for every open tab. Expensive
    // history reductions and scripted callers still receive a real Map.
    const direct=lookupOnly&&!['custom','shortestPassS','longestPassS','p95RevisitS'].includes(figure.metric);
    const bySite=direct?{get:site=>apply(site,result)}:new Map();
    const entries=stat.startsWith('p')?[]:null;
    let all=0,valid=0,met=0,aggregate=null;
    for (const site of sites) {
      const value=apply(site,result), w=site.areaKm2||1;
      if(!direct)bySite.set(site,value);
      all+=w;
      if(!Number.isFinite(value)) continue;
      valid+=w;
      if(entries)entries.push([value,w]);
      else if(stat==='min')aggregate=aggregate===null?value:Math.min(aggregate,value);
      else if(stat==='max')aggregate=aggregate===null?value:Math.max(aggregate,value);
      if(figure.threshold!=null && (figure.relation==='gte'?value>=figure.threshold:value<=figure.threshold)) met+=w;
    }
    if(valid&&entries)aggregate=percentile(entries,stat,valid);
    if(valid&&stat==='mean'){
      aggregate=0;
      for(const site of sites){
        const value=bySite.get(site);
        if(Number.isFinite(value))aggregate+=value*((site.areaKm2||1)/valid);
      }
    }
    if(!direct&&result.cells.length)for(const site of result.targets)bySite.set(site,apply(site,result));
    // The denominator includes missing locations. Their fraction is reported
    // separately so a failed revisit cannot inflate a requirement score.
    return {figure,value:aggregate,bySite,
      validPct:100*valid/all, satisfiedPct:figure.threshold==null?null:100*met/all};
  });
}

const numberFormat = new Intl.NumberFormat('en-US',{maximumFractionDigits:3});
export function formatValue(value,unit='') {
  if (!Number.isFinite(value)) return 'No data';
  return numberFormat.format(Number(value.toFixed(3)))+(unit==='%'?'%':unit?' '+unit:'');
}

export function plotCSV(report,index){
  const panel=report?.blocks?.find(row=>row.index===index);
  if(!panel?.visible||!panel.series?.length||panel.series.some(s=>s.pending||!s.data))
    throw Error('Request readouts with samples and wait for a visible plot to finish drawing.');
  const rows=[['panel','line','name','subject','record_id','source','inputs','unit','kind','utc','unix_ms','value']];
  for(const [i,s] of panel.series.entries()){
    const base=[index+1,i+1,s.name,s.subject,s.recordId,s.source,JSON.stringify(s.inputs??{}),s.unit];
    const add=(kind,t,v)=>rows.push([...base,kind,new Date(t).toISOString(),t,v]);
    add('cursor',report.time,s.value);
    for(const [t,v] of s.data)add('sample',t,v);
  }
  return csvTable(rows);
}
export function csvTable(rows) {
  return rows.map(row=>row.map(value=>{
    if (value==null) return '';
    if (typeof value==='number'&&!Number.isInteger(value)) return String(Number(value.toPrecision(12)));
    const cell=typeof value==='string' && /^\s*[=+@-]/.test(value) ? "'"+value : String(value);
    return /[",\r\n]/.test(cell)?'"'+cell.replaceAll('"','""')+'"':cell;
  }).join(',')).join('\r\n')+'\r\n';
}

// A sorted or filtered table can pass its display order without changing
// the population used to evaluate the definition.
export function figureRows(result,figures,sites=[...result.targets,...result.cells],rows=evaluateFigures(result,figures,{lookupOnly:true})) {
  const basis=basisText(coverageBasis(result,rows));
  const header=['type','location','latitude_deg','longitude_deg','height_km','area_km2','start_utc','end_utc','coverage_basis',
    ...rows.map(({figure:f})=>f.name+(f.unit?' ('+f.unit+')':''))];
  const start=new Date(result.start).toISOString(),end=new Date(result.end).toISOString();
  const output=[header];
  for(const site of sites)output.push([site.areaKm2?'cell':'target',site.label,
    site.latitude,site.longitude,site.heightKm,site.areaKm2,start,end,basis,...rows.map(row=>row.bySite.get(site))]);
  return output;
}
export function figureCsv(result,figures,sites) {
  return csvTable(figureRows(result,figures,sites));
}
