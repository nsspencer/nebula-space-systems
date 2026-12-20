// An analyst can keep different flights side by side. The clocks of detached
// plots follow the Studio epoch. The analysis itself remains frozen.
import {loadCoastlines} from './radiation-plots.mjs';
const dayS=86400;
const finite=Number.isFinite;
const date=t=>new Date(t).toISOString().slice(0,10);
const number=v=>finite(v)?v.toLocaleString('en-US',{maximumFractionDigits:2}):'—';
export function pairDays(current,previous=[]){
  const byDay=new Map(previous.map(d=>[d.startUtc,d]));
  return current.map(row=>{
    const base=byDay.get(row.startUtc);
    return {...row,capturePct:row.requested?100*row.captured/row.requested:null,
      previousRequested:base?.requested??null,previousDelivered:base?.delivered??null,previousPct:base?.onTimePct??null,
      deltaPp:finite(row.onTimePct)&&finite(base?.onTimePct)?row.onTimePct-base.onTimePct:null};
  });
}
// Archived flight files deliberately omit the full ledger. Require an unfiltered
// Products export and reconcile every request-day cohort before joining it.
export function checkedProducts(products,source){
  const days=source.operationsReport.daily,counts=days.map(()=>[0,0,0]),ids=new Set();
  const mismatch=()=>{throw Error('Products do not match this flight. Choose the complete, unfiltered Products JSON export.');};
  if(!Array.isArray(products)||products.length!==source.metrics.requested)mismatch();
  for(const p of products){
    if(!p||!Number.isSafeInteger(p.id)||ids.has(p.id)||typeof p.source!=='string'||typeof p.status!=='string'||
      !finite(p.requestedS)||!finite(p.deadlineS)||p.requestedS>p.deadlineS||
      !Object.hasOwn(p,'captureS')||!Object.hasOwn(p,'receiptS'))mismatch();
    ids.add(p.id);
    const row=counts[Math.floor(p.requestedS/dayS)];
    if(!row)mismatch();
    row[0]++;row[1]+=Number(finite(p.captureS));row[2]+=Number(p.status==='delivered');
    if((p.status==='delivered')!==(finite(p.receiptS)&&p.receiptS<=p.deadlineS+1e-8))mismatch();
  }
  if(days.some((d,i)=>d.requested!==counts[i][0]||d.captured!==counts[i][1]||d.delivered!==counts[i][2]))mismatch();
  return products;
}
export function productMilestones(job){
  return [['Request',job.requestedS],['Capture',job.captureS],['Window closes',job.closesS],['Processing complete',job.processedS],
    ['Last arrival',job.lastArrivalS],['Receipt',job.receiptS],['Deadline',job.deadlineS]]
    .filter(([,t])=>finite(t)&&t>=job.requestedS).sort((a,b)=>a[1]-b[1])
    .map(([event,tS])=>({event,tS,elapsedS:tS-job.requestedS,id:job.id,source:job.source,status:job.status,
      reason:job.reason,route:job.route,sentMB:job.sentMB}));
}
export function incidentIndex(products,epoch,windows=[]){
  const groups=new Map(),issues=[];
  for(const p of products){
    if(p.status==='delivered')continue;
    const day=1+Math.floor(p.requestedS/dayS),reason=p.reason||p.status;
    const key=JSON.stringify([day,p.source,reason]);
    let group=groups.get(key);
    if(!group){
      group={day,date:date(epoch+(day-1)*86400000),source:p.source,reason,affected:0,firstS:p.requestedS,lastS:p.requestedS,firstId:p.id};
      groups.set(key,group);issues.push(group);
    }
    group.affected++;group.lastS=p.requestedS;
  }
  const outageDays=new Map();
  for(const w of windows)for(let i=1+Math.floor(w.startS/dayS);i<=Math.ceil(w.endS/dayS);i++){
    if(!outageDays.has(i))outageDays.set(i,new Set());
    outageDays.get(i).add(w.station);
  }
  return {issues:issues.sort((a,b)=>a.day-b.day||b.affected-a.affected),outageDays};
}
function element(parent,tag,label,cls){
  const el=document.createElement(tag);if(label!=null)el.textContent=label;
  if(cls)el.className=cls;parent.append(el);return el;
}
function button(host,name,fn){
  const b=element(host,'button',name);b.type='button';b.onclick=fn;return b;
}
function field(parent,label,tag='select'){
  const l=element(parent,'label',label);const f=element(l,tag);f.setAttribute('aria-label',label);return f;
}
function chart(host,title){
  const canvas=element(host,'canvas',null,'en-trace');canvas.setAttribute('aria-label',title);
  canvas.width=1700;canvas.height=350;
  const g=canvas.getContext('2d');g.scale(2,2);
  const frac=e=>Math.max(0,Math.min(1,((e.clientX-canvas.getBoundingClientRect().left)/canvas.clientWidth*850-64)/772));
  return {
    canvas,frac,
    draw(xStart,xEnd,cursor,series,{threshold=null,axisLabel=t=>number(t),min,max}={}){
      const loX=xStart,dx=xEnd-xStart||1;
      let a=min??Infinity,b=max??-Infinity;
      for(const {data} of series)for(const [t,v] of data){
        if(t<loX||t>xEnd||!finite(v))continue;
        if(min==null)a=Math.min(a,v);
        if(max==null)b=Math.max(b,v);
      }
      if(finite(threshold)){a=Math.min(a,threshold);b=Math.max(b,threshold);}
      if(!finite(a)||!finite(b)){a=0;b=1;}
      if(!(b>a)){b+=.5;a-=.5;}
      const x=t=>64+772*(t-loX)/dx,y=v=>145-(v-a)*128/(b-a);
      g.fillStyle='#071621';g.fillRect(0,0,850,175);g.font='11px monospace';
      for(let i=0;i<=4;i++){
        const val=a+i*(b-a)/4;
        g.fillStyle='#1c3446';g.fillRect(64,y(val),772,1);
        g.textAlign='right';g.fillStyle='#94b1cb';g.fillText(number(val),58,y(val)+4,54);
        g.textAlign=i===4?'right':i===0?'left':'center';
        const t=loX+i*dx/4;
        if(i===0||xEnd!==loX)g.fillText(axisLabel(t),x(t),166);
      }
      if(finite(threshold)){g.fillStyle='#ce9559';for(let j=64;j<836;j+=8)g.fillRect(j,y(threshold),5,1);}
      for(const {data,color} of series){
        g.lineWidth=1.6;g.strokeStyle=color;g.fillStyle=color;g.beginPath();let broken=true,count=0,point;
        for(const [t,v] of data){
          if(t<loX||t>xEnd||!finite(v)){broken=true;continue;}
          g[broken?'moveTo':'lineTo'](x(t),y(v));broken=false;count++;point=[x(t),y(v)];
        }
        g.stroke();if(count===1)g.fillRect(point[0]-3,point[1]-3,6,6);
      }
      if(finite(cursor)&&cursor>=loX&&cursor<=xEnd){
        g.fillStyle='#f9ecdb';g.fillRect(x(cursor),9,1,140);
        for(const {data,color} of series){
          const point=data.find(([t])=>t===cursor);
          if(!finite(point?.[1]))continue;
          g.beginPath();g.arc(x(cursor),y(point[1]),4,0,Math.PI*2);g.fillStyle=color;g.fill();
        }
      }
    }
  };
}
export function showInvestigation(host,{rows,incidents,goal,onJump,compare,reference,prev,save,load,initialDay,onDay,network}){
  const core=element(host,'div',null,'en-investigate'),tools=element(core,'div',null,'en-irow');
  const select=field(tools,'Daily quantity');
  const labels={onTimePct:'On time (%)',capturePct:'Captured (%)',requested:'Requests',delivered:'Delivered',expired:'Expired',late:'Late',meanLatencyS:'Mean latency (s)'};
  for(const [key,title] of Object.entries(labels))select.add(new Option(title,key));
  const threshold=field(tools,'Delivery goal (%)','input');
  threshold.type='number';threshold.min=0;threshold.max=100;threshold.value=goal;
  const preferences=network?.state??{};
  if(Object.hasOwn(labels,preferences.quantity))select.value=preferences.quantity;
  if(finite(preferences.threshold))threshold.value=preferences.threshold;
  let index=0;
  const worst=()=>rows.reduce((i,r,k)=>(r.onTimePct??Infinity)<(rows[i].onTimePct??Infinity)?k:i,0);
  button(tools,'Worst day',()=>move(worst()));
  const next=button(tools,'Next miss',()=>{
    for(let j=1;j<=rows.length;j++){
      const k=(j+index)%rows.length;
      if(missed(rows[k])){move(k);break;}
    }
  });
  button(tools,'Save view',()=>save({quantity:select.value,threshold:+threshold.value}));
  button(tools,'Restore view',async()=>{const p=await load();if(p&&Object.hasOwn(labels,p.quantity)){select.value=p.quantity;threshold.value=p.threshold;render();}});
  const legend=element(core,'div',null,'en-legend');
  element(legend,'span','●  Current  '+reference.slice(0,10));
  if(prev)element(legend,'span','●  Comparison  '+prev.slice(0,10));
  const total=element(legend,'span');
  const plot=chart(core,'Daily performance and comparison by UTC date');
  const range=element(core,'input',null,'en-range');range.type='range';range.min=1;range.max=rows.length;range.setAttribute('aria-label','Request day');
  const summary=element(core,'div',null,'en-digest'),strip=element(core,'div',null,'en-irow');
  const linked=network&&networkPanel(core,network,t=>move(Math.min(rows.length-1,Math.floor(t/dayS))));
  const out=element(core,'div',null,'en-issues');
  const missed=r=>finite(r.onTimePct)&&r.onTimePct<Number(threshold.value);
  function render(){
    const r=rows[index],key=select.value,align=compare&&key==='onTimePct';
    preferences.quantity=key;preferences.threshold=+threshold.value;
    onDay?.(r.day);
    linked?.(r.day);
    const values=rows.map((v,i)=>[i,v[key]]);
    const series=[{color:'#72dfcc',data:values}];
    if(align)series.unshift({color:'#a4a3ff',data:rows.map((v,i)=>[i,v.previousPct])});
    const below=rows.filter(missed).length;
    next.disabled=!below;
    total.textContent=below+' days below goal · '+rows.filter(v=>!finite(v.onTimePct)).length+' days without requests';
    plot.draw(0,rows.length-1,index,series,{min:0,max:key.endsWith('Pct')?100:undefined,
      threshold:key==='onTimePct'?Number(threshold.value):null,axisLabel:i=>rows[Math.round(i)].startUtc.slice(5,10)});
    summary.replaceChildren();
    for(const [name,value] of [['Request day',r.startUtc.slice(0,10)],['On time',r.delivered+' / '+r.requested],
      ['Delivery',number(r.onTimePct)+(finite(r.onTimePct)?'%':'')],[align?'Change (pp)':'Missed captures',align?number(r.deltaPp):r.requested-r.captured]]){
      const b=element(summary,'div');element(b,'small',name);element(b,'strong',value);
    }
    strip.replaceChildren();out.replaceChildren();
    button(strip,'Go to day',()=>onJump(index*dayS));
    const offline=incidents.outageDays.get(r.day)?.size??0;
    element(strip,'span',labels[key]+'   '+number(r[key])+'   ·   '+offline+(offline===1?' site':' sites')+' with outages');
    const issues=incidents.issues.filter(i=>i.day===r.day);
    if(!issues.length)element(out,'p',r.requested===r.delivered?'All requests met their deadlines.':'Load the product ledger to inspect individual failures.');
    for(const i of issues){
      const line=element(out,'div');
      button(line,'#'+i.firstId,()=>onJump(i.firstS,i.firstId));
      element(line,'span',i.source);element(line,'span',i.reason);element(line,'b',i.affected+' affected');
    }
    if(align&&r.previousRequested!==r.requested)element(out,'p','The comparison uses different request counts or has no matching date. Review the denominators before comparing percentages.');
  }
  function move(n){index=n;range.value=n+1;render();}
  select.onchange=render;threshold.onchange=()=>{threshold.value=Math.max(0,Math.min(100,+threshold.value));render();};
  plot.canvas.onclick=e=>move(Math.round(plot.frac(e)*(rows.length-1)));
  range.oninput=()=>move(+range.value-1);move(initialDay>=1&&initialDay<=rows.length?initialDay-1:worst());
}
export function detachedTrace(ctx,result,key,title,id){
  const pane=ctx.windowFor(id,title,'wide'),root=element(pane.body,'div',null,'en-investigate');
  const bar=element(root,'div',null,'en-irow'),range=field(bar,'Time span');
  for(const [value,title] of [[0,'Whole run'],[604800,'Week'],[86400,'Day'],[5400,'90 minutes']])range.add(new Option(title,String(value)));
  const read=element(bar,'span'),plot=chart(root,title),samples=result.samples;
  const epoch=result.inputs.context.epoch,end=result.metrics.durationS;
  const data=samples.map(r=>[r.tS,r[key]==null?null:Number(r[key])]);
  let x0=0,x1=end;
  const scrub=element(root,'input',null,'en-range');scrub.type='range';scrub.min=0;scrub.max=data.length-1;
  scrub.setAttribute('aria-label','Trace sample');
  const hint=element(root,'p');
  const change=index=>ctx.seek(epoch+1000*data[index][0]);
  plot.canvas.onclick=e=>{const t=x0+plot.frac(e)*(x1-x0);change(Math.max(0,data.findLastIndex(x=>x[0]<=t)));};
  scrub.oninput=()=>change(+scrub.value);
  function draw(ms){
    const t=(ms-epoch)/1000;
    const index=Math.max(0,data.findLastIndex(x=>x[0]<=t));
    scrub.value=index;
    const dt=Math.min(end,+range.value||end);
    x0=Math.max(0,Math.min(end-dt,t-dt/2));x1=x0+dt;
    const s=data[index];
    const valid=t>=0&&t<=end;
    read.textContent=valid?new Date(epoch+s[0]*1000).toISOString().slice(0,19)+' UTC   ·   '+number(s[1]):'Outside saved flight';
    plot.draw(x0,x1,valid?s[0]:null,[{color:'#7ce5d5',data}],{axisLabel:x=>dt>=86400?number(x/86400)+'d':number(x/60)+'m'});
    hint.textContent='Frozen flight '+result.review.manifest.metricSha256.slice(0,12)+' · '+samples.length.toLocaleString()+' retained samples. Click the trace or use the slider to seek Studio.';
  }
  range.onchange=()=>draw(last);
  let last=epoch,painted=0;draw(epoch);
  return {pane,update:ms=>{
    if(last===ms)return;
    const now=performance.now();
    if(now-painted<75&&Math.abs(last-ms)<1000)return;
    last=ms;painted=now;draw(ms);
  }};
}

// A flight may omit the detailed transfer log. Missing logs never mean zero service.
export function checkedTransfers(data,source){
  const rows=Array.isArray(data)?data:data?.rows;
  const sites=source.operationsReport.rows,bySite=new Map(sites.map(r=>[r.station,0]));
  const bad=()=>{throw Error('Transfer log does not match this flight. Import the full unfiltered transfer JSON.');};
  const key=data?.metadata?.run?.settings?.inputSha256;
  if(!Array.isArray(rows)||key&&key!==source.review.manifest.inputSha256)bad();
  for(const row of rows){
    if(!row||!bySite.has(row.station)||![row.tS,row.endS,row.mb].every(finite)||row.tS<0||
      row.endS>source.metrics.durationS+1e-6||row.endS<=row.tS||row.mb<0)bad();
    bySite.set(row.station,bySite.get(row.station)+row.mb);
  }
  for(const {station,sentMB} of sites)if(!finite(sentMB)||Math.abs(sentMB-bySite.get(station))>1e-8*Math.max(1,sentMB))bad();
  return rows;
}
export function networkInterval(flight,transfers,startS,endS){
  const {rows,windows}=flight.operationsReport;
  if(![startS,endS].every(finite)||startS<0||endS<=startS||endS>flight.metrics.durationS)throw Error('Choose an interval inside the flight.');
  const overlap=(a,b)=>Math.max(0,Math.min(endS,b)-Math.max(startS,a));
  const utc=t=>new Date(flight.inputs.context.epoch+Math.round(t*1000)).toISOString();
  const run=flight.review.manifest.metricSha256;
  const out=new Map(rows.map(r=>[r.station,{station:r.station,latDeg:r.latDeg,lonDeg:r.lonDeg,
    startUtc:utc(startS),endUtc:utc(endS),outageS:0,causes:[],transferCount:transfers?0:null,sentMB:transfers?0:null,run}]));
  const spans=windows.filter(w=>overlap(w.startS,w.endS)).sort((a,b)=>a.startS-b.startS);
  const ends=new Map();
  for(const w of spans){
    const r=out.get(w.station);
    if(!r)throw Error('Unknown outage station '+w.station+'.');
    const end=ends.get(w.station)??startS;
    r.outageS+=overlap(Math.max(w.startS,end),w.endS);
    ends.set(w.station,Math.max(end,w.endS));
    if(!r.causes.includes(w.cause))r.causes.push(w.cause);
  }
  for(const t of transfers??[]){
    const dt=overlap(t.tS,t.endS);if(!dt)continue;
    const r=out.get(t.station);
    if(!r)throw Error('Unknown transfer station '+t.station+'.');
    r.transferCount++;
    r.sentMB+=t.mb*dt/(t.endS-t.tS);
  }
  return [...out.values()].map(r=>({...r,causes:r.causes.join(', ')}));
}

function networkPanel(host,{source,transfers,state,seek,exportRows},moveDay){
  const {rows:stations,windows}=source.operationsReport;
  if(!stations.length)return;
  const duration=source.metrics.durationS,epoch=source.inputs.context.epoch;
  const shell=element(host,'section',null,'en-network');
  const bar=element(shell,'div',null,'en-irow');
  element(bar,'strong','Station service');
  const filter=field(bar,'Station');
  filter.add(new Option('All stations',''));
  for(const s of stations)filter.add(new Option(s.station,s.station));
  const zoom=field(bar,'Span');
  for(const [name,v] of [['Day',86400],['Six hours',21600],['Hour',3600],['Full run',0]])zoom.add(new Option(name,String(v)));
  filter.value=stations.some(s=>s.station===state.station)?state.station:'';
  zoom.value=String(state.span??86400);
  const color=field(bar,'Outages','input');color.type='color';color.value=state.color??'#ffad75';
  const sorted=windows.slice().sort((a,b)=>a.startS-b.startS||a.station.localeCompare(b.station));
  let selected=sorted.find(w=>w.startS===state.startS&&w.station===state.active);
  let day=1,lo=0,hi=0,hits=[],coast,sites=[],current=[],redrawMap=()=>{};
  const matching=()=>filter.value?sorted.filter(w=>w.station===filter.value):sorted;
  function choose(w){
    if(!w)return;
    selected=w;state.startS=w.startS;state.active=w.station;
    moveDay(w.startS);seek(w.startS);
  }
  function cycle(dir){
    const list=matching();if(!list.length)return;
    const i=list.indexOf(selected);
    const j=i>=0?(i+dir+list.length)%list.length:list.findIndex(w=>w.endS>lo);
    choose(list[j<0?0:j]);
  }
  const previous=button(bar,'Previous outage',()=>cycle(-1));
  const next=button(bar,'Next outage',()=>cycle(1));
  const save=button(bar,'Export interval…',()=>exportRows(current));
  const caption=element(shell,'div',null,'en-focus');
  caption.setAttribute('role','status');
  const track=element(shell,'div',null,'en-track');
  const lanes=element(track,'canvas',null,'en-outages');
  lanes.setAttribute('aria-label','Outages by station. Select a bar or use Next outage.');lanes.tabIndex=0;
  const grid=element(shell,'div',null,'en-interval');
  const map=element(grid,'canvas');map.width=1536;map.height=768;
  map.setAttribute('aria-label','Flight stations in the selected UTC interval');
  const scroll=element(grid,'div',null,'en-scroll'),table=element(scroll,'table');
  const header=element(element(table,'thead'),'tr');
  for(const t of ['Station','Offline · s','Sent · MB'])element(header,'th',t);
  const body=element(table,'tbody');
  const hint=element(shell,'p',transfers?'Teal marks stations that sent data. Outages are merged per site. Partial transfers are prorated by duration.':
    'Outages only · no transfer log attached. A dash means unavailable.');
  hint.className='en-hint';
  loadCoastlines().then(path=>{if(map.isConnected){coast=path;redrawMap();}});
  const xy=r=>[(180+r.lonDeg)*1536/360,(90-r.latDeg)*768/180];
  function highlight(id){
    state.focus=id;
    for(const row of body.children)row.classList.toggle('active',row.dataset.station===id);
    const active=body.querySelector('.active');
    if(active)scroll.scrollTop=active.getBoundingClientRect().top-scroll.getBoundingClientRect().top+
      scroll.scrollTop-(scroll.clientHeight-active.offsetHeight)/2;
    redrawMap();
  }
  map.onclick=e=>{
    const x=e.offsetX*map.width/map.clientWidth,y=e.offsetY*map.height/map.clientHeight;
    let best=62,hit;
    for(const r of current){
      const [a,b]=xy(r),distance=Math.hypot(a-x,b-y);
      if(distance<best){best=distance;hit=r.station;}
    }
    if(hit)highlight(hit);
  };
  lanes.onclick=e=>{
    const x=e.offsetX/lanes.clientWidth*960,y=e.offsetY/lanes.clientHeight*lanes.height/2;
    const row=sites[Math.floor((y-21)/20)];
    const hit=hits.filter(h=>h.station===row&&x>=h.x0-2&&x<=h.x1+2).sort((a,b)=>Math.abs(a.x0-x)-Math.abs(b.x0-x))[0];
    if(hit)choose(hit.w);
  };
  lanes.onkeydown=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();cycle(e.key==='ArrowRight'?1:-1);}};
  function draw(){
    const dayStart=(day-1)*dayS,dayEnd=Math.min(dayStart+dayS,duration);
    const active=selected&&selected.startS<dayEnd&&selected.endS>dayStart&&(!filter.value||selected.station===filter.value)?selected:null;
    const span=Math.min(duration,+zoom.value||duration);
    const focus=active?(active.startS+active.endS)/2:dayStart+span/2;
    lo=span===dayS?dayStart:Math.max(0,Math.min(duration-span,focus-span/2));hi=Math.min(duration,lo+span);
    sites=stations.map(s=>s.station).filter(s=>!filter.value||s===filter.value);
    const x=t=>154+Math.max(0,Math.min(1,(t-lo)/(hi-lo)))*794;
    const h=26+sites.length*20;
    lanes.width=1920;lanes.height=h*2;
    const g=lanes.getContext('2d');g.scale(2,2);g.font='13px monospace';
    const date=t=>new Date(epoch+Math.round(t*1000)).toISOString();
    for(let i=0;i<=4;i++){
      const t=lo+i*(hi-lo)/4;
      g.fillStyle='#b0c8d9';g.textAlign=i===4?'right':'left';g.fillText(date(t).slice(5,16).replace('T',' '),x(t),14);
    }
    g.textAlign='left';
    for(const [i,k] of sites.entries()){
      g.fillStyle='#bbd0e3';g.fillText(k,6,34+i*20,143);
      g.fillStyle='#17354b';g.fillRect(154,21+i*20,794,16);
    }
    hits=[];const byId=new Map(sites.map((v,i)=>[v,i]));
    for(const w of sorted){
      if(w.startS>=hi||w.endS<=lo||!byId.has(w.station))continue;
      const y=21+20*byId.get(w.station),x0=x(w.startS),x1=Math.max(x0+2,x(w.endS));
      hits.push({w,x0,x1,station:w.station});
      g.fillStyle=color.value;g.fillRect(x0,y,x1-x0,16);
      if(active===w){g.strokeStyle='#fff';g.lineWidth=2;g.strokeRect(x0-1,y-1,x1-x0+2,18);}
    }
    previous.disabled=next.disabled=!matching().length;
    const start=active?.startS??lo,end=active?.endS??hi;
    current=networkInterval(source,transfers,start,end);
    caption.textContent=(active?active.station+' · '+active.cause:'Visible interval')+'   '+date(start).slice(0,19)+' → '+date(end).slice(0,19)+' UTC';
    caption.dataset.start=String(start);caption.dataset.end=String(end);
    save.disabled=!current.length;
    body.replaceChildren();
    for(const row of current){
      const tr=element(body,'tr');tr.dataset.station=row.station;
      const style=row.sentMB>0?'#64dfbd':row.outageS>0?color.value:'#9eb6cf';
      const site=button(element(tr,'td'),row.station,()=>highlight(row.station));site.style.color=style;
      site.title=row.causes||'Locate on map';
      element(tr,'td',number(row.outageS));element(tr,'td',number(row.sentMB));
    }
    redrawMap=()=>{
      const g=map.getContext('2d');g.fillStyle='#081723';g.fillRect(0,0,1536,768);
      g.strokeStyle='#1c3e55';g.lineWidth=2;g.beginPath();
      for(let i=0;i<=1536;i+=128){g.moveTo(i,0);g.lineTo(i,768);if(i<=768){g.moveTo(0,i);g.lineTo(1536,i);}}
      g.stroke();
      if(coast){g.strokeStyle='#7195ae';g.lineWidth=3;g.stroke(coast);}
      for(const r of current){
        const [x,y]=xy(r);
        g.fillStyle=r.sentMB>0?'#64dfbd':r.outageS>0?color.value:'#9eb6cf';
        g.beginPath();g.arc(x,y,15,0,2*Math.PI);g.fill();
        if(r.outageS>0){g.strokeStyle=color.value;g.lineWidth=5;g.stroke();}
        if(r.station===state.focus){
          g.strokeStyle='#fff';g.lineWidth=5;g.beginPath();g.arc(x,y,27,0,2*Math.PI);g.stroke();
          g.font='bold 40px monospace';g.textAlign=x>965?'right':'left';
          g.lineWidth=11;g.strokeStyle='#071926';g.strokeText(r.station,x,y<90?y+74:y-41);
          g.fillStyle='#fff';g.fillText(r.station,x,y<90?y+74:y-41);
        }
      }
      map.dataset.station=state.focus??'';
    };
    highlight(active?.station??state.focus??current[0]?.station);
  }
  color.oninput=()=>{state.color=color.value;draw();};
  zoom.onchange=()=>{state.span=+zoom.value;draw();};
  filter.onchange=()=>{state.station=filter.value;selected=null;state.active=null;draw();};
  return index=>{day=index;draw();};
}
