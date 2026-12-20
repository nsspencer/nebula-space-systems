import { evaluateFigures,STATISTICS,formatValue,figureCsv,figureRows } from './figures.mjs';
import {basisText,coverageBasis} from './coverage-stages.mjs';
import { tradeCSV,tradeRows,metricValue,rankTrade,tradeSensitivity,tradeStatistics } from './trades.mjs';
import {studyRun} from './run-manifest.mjs';
import { PARAMETERS,tradeMetrics } from './definitions.mjs';

const el=(tag,text)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;return node;};
const pct=value=>formatValue(value,'%');
function download(name,text,revision) {
  const link=el('a');
  link.download=name.replace(/[^a-z0-9_-]+/gi,'-').slice(0,90)+'-'+revision+'.csv';
  link.href=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function archivedRun({name,definition,inputs,id,provenance},trade=false){
  const {start,end}=inputs;
  return {...studyRun({name,start,end},'coverage',trade?'@coverage:trade':'@coverage:figures',
    {inputs,definition,provenance,reportId:id},
    [...inputs.records.map(r=>'sat:'+r[0]),...(inputs.targets??[]).filter(t=>t.id).map(t=>'point:'+t.id)],
    {stepSeconds:inputs.stepSeconds,method:trade?definition.sweep.method:undefined}),state:'frozen'};
}
export async function downloadFigures(report,configure=false) {
  const run=archivedRun(report);
  if(configure){
    const {openExport}=await import('./studio-export.mjs');
    openExport({title:report.name+' · Figures',filename:report.name+'-figures',
      rows:figureRows(report.result,report.definition?.figures),metadata:{run,basis:coverageBasis(report.result)}});
    return;
  }
  download(report.name+'-figures',figureCsv(report.result,report.definition?.figures),run.revision);
}

function requirement(row) {
  const f=row.figure;
  return (f.threshold==null?'':(f.relation==='gte'?'≥ ':'≤ ')+formatValue(f.threshold,f.unit)+' · '+pct(row.satisfiedPct)+' meet  ')+
    (row.validPct<99.99999?pct(row.validPct)+' valid':'');
}

// Evaluate B's metrics on both runs so their units and expression stay fixed.
export function reportFigures(host,report,baseline,comparison) {
  host.replaceChildren();
  const metrics=report.definition?.figures;
  const views=new Map();
  if(!metrics)return views;
  const rows=evaluateFigures(report.result,metrics);
  const previous=baseline&&evaluateFigures(baseline.result,metrics);
  const title=el('div',report.definition.name);
  title.className='figure-caption';
  title.title=(baseline?'A · '+basisText(coverageBasis(baseline.result,previous))+'\nB · ':'')+
    basisText(coverageBasis(report.result,rows));
  host.append(title);
  rows.forEach((row,i)=>{
    const f=row.figure, key=(comparison?'deltaFigure':'figure')+i;
    const values=new Map();
    if(comparison){
      for(const site of [...comparison.cells,...comparison.targets]){
        const a=previous[i].bySite.get(site.a), b=row.bySite.get(site.b);
        values.set(site,!site.missing&&a!=null&&b!=null?b-a:null);
      }
    }
    const view={title:(comparison?'Δ ':'')+f.name,unit:comparison&&f.unit==='%'?'pp':f.unit,
      values:comparison?values:row.bySite,figure:f};
    const button=el('button');
    button.type='button';
    button.title='Show '+view.title+' on map\n'+title.title;
    button.append(el('small',f.name+'  /  '+STATISTICS[f.statistic]));
    const a=previous?.[i].value,b=row.value;
    if(comparison) {
      button.append(el('strong','A '+formatValue(a,f.unit)+'   B '+formatValue(b,f.unit)));
      button.append(el('span',comparison.deltaPct!=null&&a!=null&&b!=null?'Δ '+formatValue(b-a,view.unit):'Different scope or data gap'));
    } else button.append(el('strong',formatValue(b,f.unit)));
    const note=requirement(row);
    if(note)button.append(el('span',(comparison?'B  ':'')+note));
    if(f.expression)button.append(el('code',f.expression));
    host.append(button);
    views.set(key,{...view,button});
  });
  return views;
}

const concise=n=>typeof n==='number'?Number(n.toPrecision(5)).toLocaleString('en-US',{maximumSignificantDigits:5}):n??'—';
const svg=(tag,attributes={},text)=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attributes))node.setAttribute(k,v);
  if(text!=null)node.textContent=text;
  return node;
};
function axis(options,selected,name){
  const field=el('select');
  field.setAttribute('aria-label',name);
  for(const [key,label] of Object.entries(options))field.append(new Option(label,key));
  field.value=selected;
  return field;
}
function scatter(host,rows,x,y,chosen,inspect,readout,connect){
  const xy=rows.map(row=>({row,x:metricValue(row,x),y:metricValue(row,y)}))
    .filter(p=>Number.isFinite(p.y)&&(typeof p.x==='string'||Number.isFinite(p.x)));
  host.replaceChildren();
  if(!xy.length){host.append(el('p','No cases have both selected values.'));return;}
  const view=svg('svg',{viewBox:'0 0 490 208',role:'group','aria-label':'Trade cases. Choose a point to inspect its coverage.'});
  host.append(view);
  function scale(values,lo,hi){
    const keys=typeof values[0]==='string'?[...new Set(values)]:null;
    const a=keys?0:values.reduce((x,y)=>Math.min(x,y)), b=keys?keys.length-1:values.reduce((x,y)=>Math.max(x,y));
    const at=v=>lo+(hi-lo)*(a===b?.5:((keys?keys.indexOf(v):v)-a)/(b-a));
    return {at,ticks:keys??(a===b?[a]:Array.from({length:5},(_,i)=>a+i*(b-a)/4))};
  }
  const xs=scale(xy.map(p=>p.x),66,458),ys=scale(xy.map(p=>p.y),173,16);
  for(const tick of xs.ticks){
    const x=xs.at(tick);
    view.append(svg('path',{d:'M'+x+' 10V180'}),svg('text',{x,y:198,'text-anchor':'middle'},concise(tick)));
  }
  for(const tick of ys.ticks){
    const y=ys.at(tick);
    view.append(svg('path',{d:'M59 '+y+'H468'}),svg('text',{x:51,y:y+4,'text-anchor':'end'},concise(tick)));
  }
  const points=xy.filter(p=>p.row.pareto).sort((a,b)=>a.x-b.x);
  if(connect&&points.length>1)view.append(svg('polyline',{points:points.map(p=>xs.at(p.x)+','+ys.at(p.y)).join(' ')}));
  let markers=xy;
  if(xy.length>2048){
    const groups=new Map();
    for(const p of xy){
      const key=Math.round(xs.at(p.x)/5)+','+Math.round(ys.at(p.y)/5);
      if(!groups.has(key)||p.row.index===chosen)groups.set(key,p);
    }
    markers=Array.from(groups.values());
    host.append(el('small',markers.length+' plotted groups. The table and export include all '+xy.length+' complete points.'));
  }
  for(const p of markers.sort((a,b)=>Number(a.row.index===chosen)-Number(b.row.index===chosen))){
    const {row}=p;
    const label='Case '+(row.index+1)+' · '+concise(p.x)+' / '+concise(p.y)+' · '+
      (row.pareto?'Pareto':row.feasible?'Front '+row.front:row.reasons.join(', '));
    const dot=svg('circle',{cx:xs.at(p.x),cy:ys.at(p.y),r:row.index===chosen?7:5,
      class:row.pareto?'pareto':row.feasible?'feasible':'excluded',role:'button',tabindex:0,
      'aria-label':label,'aria-pressed':String(row.index===chosen)});
    dot.append(svg('title',{},label));
    dot.onfocus=dot.onpointerenter=()=>{readout.textContent=label;};
    dot.onclick=()=>inspect(row.index);
    dot.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect(row.index);}};
    view.append(dot);
  }
}

function effects(host,definition,rows,metric){
  host.replaceChildren();
  const data=tradeSensitivity(definition,rows,metric);
  const all=data.flatMap(axis=>axis.bins.map(b=>b.mean));
  if(!all.length)return;
  const min=Math.min(...all),max=Math.max(...all);
  const y=v=>max===min?21:37-32*(v-min)/(max-min);
  for(const {parameter,bins,effect} of data){
    const card=el('div'),chart=svg('svg',{viewBox:'0 0 144 42','aria-hidden':true});
    const x=i=>bins.length===1?72:5+134*i/(bins.length-1);
    chart.append(svg('polyline',{points:bins.map((b,i)=>x(i)+','+y(b.mean)).join(' ')}));
    bins.forEach((bin,i)=>{
      const point=svg('circle',{cx:x(i),cy:y(bin.mean),r:3});
      point.append(svg('title',{},concise(bin.lo)+(bin.hi===bin.lo?'':' to '+concise(bin.hi))+
        ' · mean '+concise(bin.mean)+' · '+bin.count+' cases'));
      chart.append(point);
    });
    card.append(el('small',PARAMETERS[parameter]),chart,el('span',concise(bins[0].lo)+' → '+concise(bins.at(-1).hi)+' · Δ '+concise(effect)));
    host.append(card);
  }
}

// Only the selected full solution stays resident. Rows and charts use
// small summaries, and inspect a point by rerunning its exact input.
export function tradePanel(host,definition,cases,openCase,activate,source) {
  const rows=[];
  const plan=definition.sweep,advanced=!!plan.dimensions;
  const dims=plan.dimensions??[plan],metrics=tradeMetrics(definition.figures);
  const bar=el('div');
  bar.className='trade-heading';
  const title=el('strong',definition.name+' · '+(advanced?({grid:'Full grid',latin:'Latin hypercube','monte-carlo':'Monte Carlo'})[plan.method]:
    PARAMETERS[plan.parameter]));
  const save=el('button','Trade CSV ↓');
  const run=archivedRun({...source,definition},true);
  save.disabled=true;
  save.title='Plain values. Select Export trade… below for the saved inputs.';
  save.onclick=()=>download(definition.name+'-trade',tradeCSV(definition,rows),run.revision);
  bar.append(title,save);
  const use=el('button','Open selected case ↗');
  use.id='trade-activate';use.disabled=true;
  let selected,ranked,preferred;
  if(activate)bar.append(use);
  const status=el('p'),plot=el('div'),graphic=el('div'),readout=el('output'),analysis=el('div');
  plot.className='trade-plots';graphic.className='trade-scatter';analysis.className='trade-effects';
  const xOptions={...Object.fromEntries(dims.map(d=>['parameter:'+d.parameter,PARAMETERS[d.parameter]])),...metrics};
  const defaultX=plan.objectives?.[1]?.metric??'parameter:'+dims[0].parameter;
  const defaultY=plan.objectives?.[0]?.metric??'meanCoveragePct';
  const x=axis(xOptions,defaultX,'Horizontal metric'),y=axis(metrics,defaultY,'Vertical metric');
  const left=el('div'),right=el('div'),axes=el('div');
  axes.className='trade-chart-axes';
  axes.append('X',x,'Y',y);
  left.append(axes,graphic,readout);
  right.append(el('strong','Parameter sensitivity'),analysis,el('p','Mean Y by setting or range. Δ is the spread between means across complete cases. Other parameters can also affect Y.'));
  plot.append(left,right);plot.hidden=true;
  const wrap=el('div');
  wrap.className='trade-grid';
  const table=el('table'), head=table.createTHead().insertRow(),body=table.createTBody();
  const names=definition.figures.map(f=>f.name+' · '+STATISTICS[f.statistic]);
  const extra=advanced?['Rank','Front',...dims.map(d=>PARAMETERS[d.parameter]),'Assets','Worst gap · s','Mean eclipse · s']:[];
  for(const name of ['Case',...extra,'Coverage',...names])head.append(el('th',name));
  const help=el('p','Choose a case for its map and contacts below. The gold frontier contains feasible designs that no other case improves without a trade-off.');
  wrap.append(table);host.replaceChildren(bar,status,plot,wrap,help);host.hidden=false;
  const size=150,previous=el('button','Previous'),next=el('button','Next'),page=el('span'),change=el('p');
  let start=0;
  if(cases.length>size)bar.append(previous,page,next);
  if(activate)bar.after(change);
  function paint(offset){
    start=offset;
    body.replaceChildren();
    for(const item of (advanced?ranked:rows).slice(start,start+size))append(item);
    page.textContent=(start+1)+'–'+Math.min(start+size,rows.length)+' of '+rows.length;
    previous.disabled=start===0;next.disabled=start+size>=rows.length;
    wrap.scrollTop=0;
  }
  previous.onclick=()=>paint(Math.max(0,start-size));
  next.onclick=()=>paint(start+size);
  function inspect(index){openCase(cases[index],index);}
  function draw(){
    if(!ranked)return;
    const stats=tradeStatistics(ranked,y.value);
    status.textContent=stats.feasible+' of '+stats.total+' feasible · '+ranked.filter(r=>r.pareto).length+' on the frontier'+
      (advanced&&plan.method!=='grid'?' · seed '+plan.seed:'')+' · '+metrics[y.value]+' · P05 / median / P95  '+
      [stats.p05,stats.p50,stats.p95].map(concise).join(' / ')+' · '+stats.count+' complete';
    readout.textContent='Gold · Pareto     Cyan · feasible     Coral · excluded';
    const connect=plan.objectives?.length===2&&x.value===defaultX&&y.value===defaultY;
    scatter(graphic,ranked,x.value,y.value,selected,inspect,readout,connect);
    effects(analysis,definition,ranked,y.value);
    plot.hidden=false;
  }
  x.onchange=y.onchange=draw;
  function select(index) {
    selected=index;
    if(index!=null){
      const position=advanced?ranked.findIndex(row=>row.index===index):index;
      if(position<start||position>=start+size)paint(size*Math.floor(position/size));
      change.textContent='New scenario · '+dims.map(({parameter:k})=>{
        const prior=plan.constellation?.[k]??definition.settings[k]??definition.settings.grid?.[k];
        return PARAMETERS[k]+' · '+(prior??'Selected fleet')+' → '+cases[index].parameters[k];
      }).join(' · ');
    }
    for(const row of body.rows)row.querySelector('button').setAttribute('aria-pressed',String(+row.dataset.case===index));
    use.disabled=index==null;
    use.textContent=index==null?'Open selected case ↗':'Open case '+(index+1)+' ↗';
    use.onclick=()=>activate(cases[index]);
    draw();
  }
  function append(row) {
    const index=row.index;
    const line=body.insertRow();
    line.dataset.case=index;
    if(row.basis)line.title=row.basis;
    const link=el('button',(advanced?String(index+1):String(row.value))+' ↗');
    link.setAttribute('aria-pressed',String(index===selected));
    link.onclick=()=>inspect(index);
    line.insertCell().append(link);
    if(advanced){
      line.className=row.pareto?'pareto':row.feasible?'':'excluded';
      const rank=line.insertCell();
      rank.textContent=row.feasible?row.rank:'Excluded';
      if(!row.feasible)rank.append(el('small',row.reasons.join(', ')));
      line.insertCell().textContent=row.front??'—';
      for(const d of dims)line.insertCell().textContent=concise(row.parameters[d.parameter]);
      for(const v of [row.spacecraft,row.longestGapS,row.meanEclipseS])line.insertCell().textContent=concise(v);
    }
    const cell=line.insertCell();
    cell.textContent=pct(row.meanCoveragePct)+(row.partial?' · partial':'');
    const meter=el('div');meter.style.width=Math.max(0,Math.min(100,row.meanCoveragePct))+'%';cell.append(meter);
    for(const item of row.figures){
      const cell=line.insertCell();
      cell.textContent=formatValue(item.value,item.figure.unit);
      if(item.satisfiedPct!=null)cell.append(el('small',pct(item.satisfiedPct)+' meet'));
      if(item.validPct<99.99999)cell.append(el('small',pct(item.validPct)+' valid'));
    }
  }
  function add(row){
    rows.push(row);
    if(rows.length!==cases.length)return;
    ranked=rankTrade(definition,rows);
    preferred=advanced&&ranked[0].feasible?ranked[0].index:cases.length-1;
    paint(0);
    save.disabled=false;
  }
  async function exportTable(){
    const {openExport}=await import('./studio-export.mjs');
    openExport({title:definition.name+' · Coverage trade',filename:definition.name+'-trade',
      rows:tradeRows(definition,rows),metadata:{run,selection:{cases:rows.length}}});
  }
  return {add,select,exportTable,get preferred(){return preferred;}};
}
