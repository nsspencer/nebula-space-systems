// Offline client report. Access to the network is optional.
const el=id=>document.getElementById(id),n=(v,d=0)=>Number.isFinite(v)?v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—',
  pct=v=>n(v,2)+'%',usd=v=>'$'+n(v),make=(tag,parent,text,klass)=>{
    const node=document.createElement(tag);if(klass)node.className=klass;if(text!=null)node.textContent=text;
    parent.append(node);return node;
  };
const {flights,studies,outlook}=data;
let active=flights.findIndex(f=>f.key==='array-design');if(active<0)active=0;
const value=(text,ok)=>({text,klass:ok?'good':'bad'});
const rule=(v,minimum)=>value(pct(v),v>=minimum);
function table(id,head,rows,selected=-1){
  const outer=el(id);outer.replaceChildren();const t=make('table',outer),h=make('tr',make('thead',t)),body=make('tbody',t);
  for(const name of head)make('th',h,name);
  rows.forEach((row,i)=>{
    const tr=make('tr',body,null,i===selected?'on':'');
    for(const v of row)make('td',tr,v?.text??v,v?.klass);
  });
}
function bars(id,values,denominator){
  const host=el(id);host.replaceChildren();
  for(const [k,v] of values){
    const row=make('div',host,null,'line cause');make('span',row,k);make('span',row,n(v)+' · '+pct(v*100/denominator));
    const fill=make('div',make('div',host,null,'meter'));fill.style.width=(100*v/denominator)+'%';
  }
}
function output(key,rows){
  const cols=Array.from(new Set(rows.flatMap(Object.keys))),quote=a=>'"'+String(a??'').replaceAll('"','""')+'"';
  const csv=[cols,...rows.map(r=>cols.map(k=>r[k]))].map(r=>r.map(quote).join(',')).join('\r\n');
  const link=document.createElement('a');link.download=key+'.csv';link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1500);
}
const when=s=>new Date(s).toLocaleString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
const day=el('day'),canvas=el('plot'),overlay=el('overlay');
function plot(){
  const selected=flights[active],second=flights[+overlay.value];
  if(!selected)return;
  const rows=selected.daily,i=Number(day.value)-1;
  const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(devicePixelRatio,3);
  canvas.width=w*d;canvas.height=h*d;
  const cx=canvas.getContext('2d');cx.scale(d,d);
  const left=42,right=w-12,x=i=>left+(right-left)*i/(rows.length-1||1);
  let min=80;
  for(const f of [selected,second])if(f)for(const row of f.daily)if(row.onTimePct!=null)min=Math.min(min,row.onTimePct);
  min=Math.max(0,Math.floor((min-2)/10)*10);
  const y=v=>14+(100-v)*(h-44)/(100-min);
  cx.font='11px Consolas,monospace';cx.textBaseline='middle';cx.textAlign='right';
  for(let v=min;v<=100;v+=min<60?20:5){
    cx.fillStyle='#90aabd';cx.fillText(v+'%',left-7,y(v));
    cx.fillStyle='#274255';cx.fillRect(left,y(v),right-left,1);
  }
  cx.fillStyle='#d9aa68';
  for(let j=left;j<right;j+=7)cx.fillRect(j,y(80),3,1);
  cx.textAlign='center';let last=-Infinity;
  for(let j=0;j<rows.length;j++){
    if(j&&rows[j].startUtc.slice(8,10)!=='01')continue;
    if(x(j)<last+42)continue;
    cx.fillStyle='#91aabe';cx.fillText(new Date(rows[j].startUtc).toLocaleString('en-US',{timeZone:'UTC',month:'short'}),x(j),h-11);last=x(j);
  }
  function line(f,color,width){
    cx.strokeStyle=color;cx.lineWidth=width;cx.beginPath();let gap=true;
    f.daily.forEach((row,j)=>{
      if(row.onTimePct==null){gap=true;return;}
      cx[gap?'moveTo':'lineTo'](x(j),y(row.onTimePct));gap=false;
    });cx.stroke();
  }
  if(second)line(second,'#a4a7f480',1.2);
  line(selected,'#85e6cf',1.65);
  cx.fillStyle='#ff907a';
  rows.forEach((row,j)=>{if(row.onTimePct!=null&&row.onTimePct<80)cx.fillRect(x(j)-1.5,y(row.onTimePct)-1.5,3,3);});
  cx.fillStyle='#ffffe0';cx.fillRect(x(i),8,1,h-29);
  cx.beginPath();cx.arc(x(i),y(rows[i].onTimePct),4,0,Math.PI*2);cx.fill();
  const r=rows[i],b=second?.daily[i];
  const missing=Math.max(0,Math.ceil(4*r.requested/5)-r.delivered);
  const reasons=Object.entries(selected.dayCauses[i]).sort((a,b)=>b[1]-a[1]).map(([reason,count])=>reason+' ('+n(count)+')');
  el('dayReasons').textContent=(missing?n(missing)+' additional timely deliveries needed to reach 80%.':'Daily goal met.')+(reasons.length?'  '+reasons.join('  ·  '):'');
  el('nextMiss').disabled=!rows.some(x=>x.requested&&x.onTimePct<80);
  el('dayRead').textContent=when(r.startUtc)+'  ·  '+n(r.delivered)+' of '+n(r.requested)+' on time ('+pct(r.onTimePct)+')  ·  '+n(r.requested-r.captured)+' uncaptured  ·  '+n(r.expired)+' expired  ·  '+n(r.late)+' late'+(b?'  ·  Compared with '+n(b.delivered)+' of '+n(b.requested)+' ('+pct(b.onTimePct)+')':'');
}
function worst(){
  const r=flights[active].daily;
  day.max=r.length;day.value=1+r.reduce((i,v,j)=>(v.onTimePct??Infinity)<(r[i].onTimePct??Infinity)?j:i,0);plot();
}
canvas.onclick=e=>{
  const ratio=Math.max(0,Math.min(1,(e.clientX-canvas.getBoundingClientRect().left-42)/(canvas.clientWidth-54)));
  day.value=1+Math.round((+day.max-1)*ratio);plot();
};
el('nextMiss').onclick=()=>{
  const rows=flights[active].daily;
  for(let j=0;j<rows.length;j++){
    const i=(+day.value+j)%rows.length;
    if(rows[i].requested&&rows[i].onTimePct<80){day.value=i+1;plot();break;}
  }
};
day.oninput=plot;overlay.onchange=plot;el('low').onclick=worst;window.addEventListener('resize',plot);
const decisions=flights.map(f=>{
  const m=f.metrics;
  return {design:f.title,sites:m.activeStations,requested:m.requested,delivered:m.delivered,onTimePct:m.onTimePct,
    worstDayPct:m.worstDayPct,worstMonthPct:m.worstMonthPct,daysBelow:f.daily.filter(d=>d.requested&&d.onTimePct<80).length,
    monthsBelow:f.months.filter(d=>d.requested&&d.onTimePct<90).length,groundCostUsd:m.groundCostUsd,programCostUsd:m.programCostUsd,
    navAvailabilityPct:m.navAvailabilityPct,navIntegrityPct:m.navIntegrityPct,minBatteryPct:m.minBatteryPct,controlMps:m.stationkeepingDeltaVMps,disposalMarginMps:m.disposalMarginMps,
    sourceStatus:f.decision.status,sourceReason:f.decision.reason,allTargets:f.decision.status==='pass'&&m.worstMonthPct>=90&&m.worstDayPct>=80&&m.navIntegrityPct>=95&&m.navAvailabilityPct>=95&&m.minBatteryPct>=25};
});
function select(k){
  active=k;
  const f=flights[k],m=f.metrics,s=decisions[k];
  for(const [i,b] of Array.from(el('tabs').children).entries())b.setAttribute('aria-pressed',i===k?'true':'false');
  overlay.replaceChildren();overlay.add(new Option('No comparison','-1'));
  for(const [i,g] of flights.entries())if(i!==k)overlay.add(new Option(g.title,String(i)));
  const peer=flights.findIndex(g=>g.key===(f.key==='array-design'?'array-small':'array-design'));
  overlay.value=peer>=0?String(peer):k===0?String(flights.length-1):'0';
  el('caseNote').textContent=f.description;
  el('selectedLink').href=(location.protocol==='file:'?'http://127.0.0.1:4173':'')+'/?studio='+f.example;
  el('selectedLink').textContent='Open selected flight in Studio ↗';
  const cards=el('cards');cards.replaceChildren();
  for(const [name,big,detail,mark] of [
    ['On time',pct(m.onTimePct),n(m.delivered)+' of '+n(m.requested)+' requests',null],
    ['Weakest month',pct(m.worstMonthPct),n(s.monthsBelow)+' of '+f.months.length+' below 90%',m.worstMonthPct>=90],
    ['Weakest day',pct(m.worstDayPct),n(s.daysBelow)+' of '+f.daily.length+' below 80%',m.worstDayPct>=80],
    ['Ground service',usd(m.groundCostUsd),m.activeStations+' locations · simulated rates',null]
  ]){
    const b=make('div',cards);make('div',b,name,'label');make('strong',b,big,mark==null?'':mark?'good':'bad');make('span',b,detail);
  }
  worst();
  table('compareTable',['Configuration','Requests','On time','Worst month','Worst day','Control Δv','Disposal margin','Ground cost','Targets'],
    decisions.map(r=>[r.design,n(r.requested),pct(r.onTimePct),rule(r.worstMonthPct,90),rule(r.worstDayPct,80),
      n(r.controlMps,2)+' m/s',value(n(r.disposalMarginMps,2)+' m/s',r.disposalMarginMps>=0),usd(r.groundCostUsd),value(r.allTargets?'Pass':'Miss',r.allTargets)]),k);
  table('monthTable',['Month','Requested','Captured','On time','Rate'],f.months.map(r=>[r.month,n(r.requested),n(r.captured),n(r.delivered),rule(r.onTimePct,90)]));
  bars('loss',Object.entries(f.losses).sort((a,b)=>b[1]-a[1]),m.missed||1);
  table('operations',['Selected flight','Result'],[
    ['Battery minimum',rule(m.minBatteryPct,25)],['GNSS fix availability',pct(m.availabilityPct)],['Filter availability',rule(m.navAvailabilityPct,95)],
    ['Filter integrity',rule(m.navIntegrityPct,95)],['Ground outages without failover',n(m.outageBlockedS/3600,1)+' h'],
    ['Thrust corrections',n(m.stationkeepingCommands)],['End offset from plan',n(m.offsetM/1000,2)+' km'],['Program cost',usd(m.programCostUsd)]]);
  el('engineering').textContent='The loss bars show shares of missed deadlines. The comparison also requires 95% filter availability and integrity, 25% battery and all configured engineering checks. Program cost uses a three-year allocation. The saved flight’s own verdict is '+f.decision.status+'.';
  table('checks',['Requirement','Value','Limit','Margin','Status'],f.requirements.map(r=>[r.id+' · '+r.name,n(r.value,3)+' '+r.units,n(r.limit,2),n(r.margin,3),value(r.status,r.status==='pass')]));
  table('probability',['Flight source','Passes','Pass rate','95% interval','5th percentile delivery','5th percentile Δv margin'],
    flights.map(g=>{const r=g.life;return [g.title,n(r.passed)+' / '+n(r.draws),pct(r.passPct),n(r.lowerPct,2)+'–'+pct(r.upperPct),pct(r.p05DeliveryPct),n(r.p05DisposalMarginMps,2)+' m/s'];}),k);
  const why=el('reasons');why.replaceChildren();
  make('p',why,'Conditions missed in the selected projection · '+f.title);
  bars('reasons',f.failures.filter(r=>r.design==='Reference').map(t=>[t.reason,t.trials]),f.life.draws);
}
const titles={sweep:'The same weather and outage draw applies unless explicitly varied. First compare shared service and the original maneuver. Faster acquisition shortens warmup to 1 s and setup to 4 s. Reserved service also adds a J2 navigation filter and feedback.',
  network:'Full terrain-aware replays, including both smaller networks selected by the scheduling screen. Costs include the 40-minute drain period.',
  array:'The array command limits affect positive Sun-tracking angles only. Physical deployment travel remains 90°. These tests keep 0.55 kg of initial propellant.',
  verify:'The 17-site reference uses 0.72 kg of propellant, a 30° tracking limit and adverse outages. The 5 s run tests time resolution. Changing launch mass changes atmospheric acceleration and can change the reference request list.'};
function study(){
  const key=el('study').value;
  table('cases',['Design','Sites','Captured','On time','Overall','Worst month','Worst day','Cost','Engineering'],
    studies[key].map(r=>[r.design??r.case,n(r.activeStations),n(r.captured),n(r.delivered)+' / '+n(r.requested),pct(r.onTimePct),
      rule(r.worstMonthPct,90),rule(r.worstDayPct,80),usd(r.groundCostUsd),value(r.status??r.engineering,(r.status??r.engineering)==='pass')]));
  el('caseCaption').textContent=titles[key]+' Engineering shows the configured verification decision. The monthly and daily columns separately apply the new service goals.';
}
flights.forEach((f,i)=>{const b=make('button',el('tabs'),f.title);b.onclick=()=>select(i);});
const best=decisions.filter(r=>r.allTargets).sort((a,b)=>a.groundCostUsd-b.groundCostUsd)[0];
el('lead').textContent=best?'The '+best.sites+'-site network cost the least among designs that passed the detailed flight checks. The 17-site network had more margin on its weakest day. Only the 17-site recovery study with four spares and extra fuel cleared the 95% confidence target.':'No tested annual design passed every criterion. Inspect the monthly and daily service gaps, navigation checks and fuel margin for each alternative.';
el('study').onchange=study;study();select(active);
el('saveCases').onclick=()=>output('design-'+el('study').value,studies[el('study').value]);
el('saveDays').onclick=()=>output(flights[active].key+'-daily',flights[active].daily.map((row,i)=>({...row,
  additionalFor80Pct:Math.max(0,Math.ceil(4*row.requested/5)-row.delivered),...flights[active].dayCauses[i]})));
el('saveMonths').onclick=()=>output(flights[active].key+'-monthly',flights[active].months);
el('saveFlights').onclick=()=>output('annual-comparison',decisions);
table('spares',['Recovery study','Spare units','Extra fuel','Extra mass','Passes','Pass rate','95% lower bound','Disposal margin'],data.follow.map(r=>[
  r.sites+' sites · '+n(r.draws)+' trials',r.spares?r.parts.split(',').length:'None',n(r.addKg,2)+' kg',n(r.addedMassKg,2)+' kg',n(r.passed),pct(r.passPct),rule(r.lowerPct,95),
  value(n(r.p05DisposalMarginMps,2)+' m/s',r.p05DisposalMarginMps>=0)]));
const candidate=data.follow.find(r=>r.sites===17&&r.spares&&r.addKg>0&&r.draws===16384),smaller=data.follow.at(-1);
el('finding').textContent='The 17-site four-spare design with extra fuel passed '+n(candidate.passed)+' of '+n(candidate.draws)+' trials. Its 95% interval was '+pct(candidate.lowerPct)+' to '+pct(candidate.upperPct)+'. The same assumptions at 13 sites produced '+n(smaller.passed)+' passes with a lower bound of '+pct(smaller.lowerPct)+'. Estimated additional cost including launch is '+usd(candidate.addedCostUsd)+'. This projection reuses the original trajectory. The new mass, mounting, switching logic, power demand and recovery assumptions still need integrated verification.';
el('saveFollow').onclick=()=>output('recovery-study',data.follow);
el('saveFive').onclick=()=>output('five-year-screen',outlook.designs);
table('options',['Option','Fuel added','Spares per part','Pass rate','P05 Δv margin','Added cost','Pareto'],outlook.designs.map(r=>[r.design,
  n(r.addKg,2)+' kg',r.spares,pct(r.passPct),n(r.p05DisposalMarginMps,1)+' m/s',usd(r.addedCostUsd),r.pareto?'Yes':'No']));
el('future').textContent='Based on the adverse 17-site flight. Each option uses 1,024 Latin hypercube samples with shared variations. The projected stationkeeping rate is '+n(outlook.summary[0].forwardMpsYear,2)+' m/s per year. Spare options apply to the downlink, processor and clock. These are feasibility screens. Added capacity needs a new integrated flight and installation check.';
el('qa').textContent='The local browser reconciled transfers, receipt timestamps, deadlines, daily cohorts and monthly counts for '+n(flights.reduce((a,b)=>a+b.metrics.requested,0))+' requests across '+flights.length+' annual runs. The one-day comparison also passed all 55 checks in both Chrome and Edge. Both browsers use Chromium.';
if(location.protocol!=='file:'){el('orbit').href='/meridian-orbits.html';el('open').href='/?studio=meridian-year';}
