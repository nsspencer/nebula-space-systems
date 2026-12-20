import {curves,paged,fmt,stamp} from './radiation-plots.mjs';
import {makeNode} from './studio-script.mjs';
import {publishChannel,studyRun} from './run-manifest.mjs';
import {newId} from './scenario-contract.mjs';
import {openExport} from './studio-export.mjs';
import {clockParameters,clockOutputs} from './component-catalog.mjs';
import {measurementHeader,measurementRows,receptionHeader,receptionRows} from './pnt-model.mjs';

import {pntLabels} from './specialist-fields.mjs';
export {pntLabels};
const labels=pntLabels;
const label=k=>labels[k].split('|')[0],caption=k=>labels[k].replace('|',' · ');
const views={overview:'System performance',timing:'Clock comparison',frequency:'Frequency & carrier',
  navigation:'Position & velocity',geometry:'Visibility & DOP',reception:'Antenna reception',observations:'Observation inspector',link:'Time transfer',
  stamps:'Timestamp exchanges',guidance:'Pointing & track guidance',stability:'Allan deviation',trades:'Oscillator sizing',ensemble:'Monte Carlo trials',history:'All channels'};
const columns={
  reception:'geometric visible used blocked weak acquiring other switches meanCn0 minCn0 reason',
  timing:'timingNs phaseNs gnssNs transferNs referenceNs phaseMeanNs phaseSigmaNs gnssAgeS ageS equivalentM',
  frequency:'timingPpb frequencyPpb gnssPpb transferPpb frequencySigmaPpb coastRatePpb carrierHz',
  navigation:'positionM positionSigmaM velocityMps velocitySigmaMps eastM northM upM horizontalM clockEstimateNs clockSigmaNs frequencyEstimatePpb driftSigmaPpb x y z vx vy vz reason',
  geometry:'geometric visible used valid reason pdop hdop vdop tdop gdop codeRmsM rateRmsMps',
  link:'status ageS transferNs transferSigmaNs relativeNs measuredNs estimateNs innovationNs relativePpb estimatePpb transferPpb transferSigmaPpb',
  stamps:'status rangeM forwardS reverseS t1S t2S t3S t4S measuredNs innovationNs',
  guidance:'pointingArcsec slewErrorArcsecS trackArcsec alongM crossM distanceM rangeErrorM azDeg elDeg closingMps ux uy uz dux duy duz'
};
const histories={
  timing:['Time error · ns','phaseNs gnssNs transferNs','GNSS uses its last measured rate through gaps. Transfer errors are relative to the reference clock. Free and GNSS errors are relative to scenario time.'],
  frequency:['Frequency error · ppb','frequencyPpb gnssPpb transferPpb','Carrier error is the selected timing rate error multiplied by the configured carrier frequency.'],
  navigation:['Position error · m','positionM positionSigmaM horizontalM upM','Position and velocity are Earth-fixed estimates. Errors compare with trajectory truth. The formal 3D RMS is the square root of the covariance trace.'],
  geometry:['Dilution of precision','pdop hdop vdop tdop','Geometry only. DOP is dimensionless. Select an epoch to inspect individual measurements.'],
  link:['Time transfer · ns','transferNs transferSigmaNs','Residual is the local clock minus reference minus the filter estimate. σ excludes unmodeled biases. The link coasts between successful exchanges.'],
  stamps:['Travel time · s','forwardS reverseS','Timestamp columns use seconds since initialization on the sending and receiving clocks. Only completed exchanges are listed.'],
  guidance:['Direction error · arcsec','pointingArcsec trackArcsec','Command is the ECEF unit vector toward the known reference from the estimated receiver. Track compares Earth-fixed velocity directions. Sightline commands require a fix and an unobstructed path.']
};
const selectRows=(data,keys)=>[['UTC','Elapsed · s',...keys.map(caption)],...data.map(r=>[stamp(r.time),r.t,...keys.map(k=>r[k]??null)])];
const pc=v=>fmt(v)+'%';
const verdict=v=>v==null?'No data':v?'Pass':'Fail';
const numeric=(rows,k)=>rows.some(r=>Number.isFinite(r[k]));

export function publishPnt(g,p,q,keys){
  if(!keys.length)throw Error('Choose at least one channel to publish.');
  const {start,end,step}=q.period,stepSeconds=Math.min(86400,Math.max(.1,step/1000));
  const lab=p.lab=structuredClone(g.lab),channels=[];
  const tag=q.c.name.slice(0,46);
  // Clock-sizing alternatives belong to the full study export. Changing an
  // unused alternative must not invalidate the primary receiver's history.
  const bank=p.workspace?.pnt,selected=bank?.studies.find(s=>s.id===q.c.id);
  let run=q.manifest;
  if(selected){
    const s={...selected,local:selected.installationId?selected.reference:selected.local};
    const ids=[s.receiver,s.peer,s.guide,...(s.source==='scenario'?s.transmitters:[])].filter(Boolean);
    const workspace={version:1,active:s.id,studies:[s],clocks:bank.clocks.filter(v=>v.id===s.local||v.id===s.reference)};
    const project={start:p.start,end:p.end,records:p.records.filter(r=>ids.includes('sat:'+r[0])),
      targets:p.targets.filter(t=>ids.includes('point:'+t.id))};
    if(s.installationId)project.lab={nodes:g.lab.nodes.filter(v=>v.id===s.installationId)};
    run=studyRun(p,'pnt','@pnt:'+s.id,{project,workspace},[...ids,s.installationId||'@clock:'+s.local,'@clock:'+s.reference],
      {model:'PNT v2',referenceOrbit:'Scenario trajectories'});
  }
  for(const k of keys){
    const id='pnt-'+newId().slice(0,12),data=q.rows.filter(r=>Number.isFinite(r[k]));
    if(k.startsWith('model.')){
      const quantity=k.slice(6);
      publishChannel(lab,makeNode(id,'pntClock',{name:(clockOutputs[quantity][0]+' · '+tag).slice(0,90),
        params:clockParameters(q.local,quantity,q.c.offsetS,q.c.limits.k)}),run,k);
      channels.push(id);continue;
    }
    if(!data.length)throw Error('No samples are available for '+label(k)+'.');
    channels.push(id);
    publishChannel(lab,makeNode(id,'measurements',{name:(label(k)+' · '+tag).slice(0,90),params:{
      interpolation:['valid','visible','used'].includes(k)?'hold':'linear',gapSeconds:step/1000,outside:'missing',
      unit:labels[k].split('|')[1]??'1',source:('Frozen PNT · '+q.c.receiver+' · '+q.local.name+' · '+q.c.timing).slice(0,110),
      frame:'ECEF · '+q.c.source+' · '+q.c.name.slice(0,65),csv:q.rows.map(r=>stamp(r.time)+','+(Number.isFinite(r[k])?r[k]:'NA')).join('\n')}}),run,k);
  }
  const id='pnt-'+newId().slice(0,12);
  lab.reports.push({id,name:'PNT · '+tag,channels,stepSeconds,selection:{start,end}});
  return id;
}

function sky(host,obs){
  const svg=(tag,attrs={},parent=host,text)=>{
    const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    if(text!=null)e.textContent=text;parent.append(e);return e;
  };
  const s=svg('svg',{viewBox:'0 0 300 282',role:'img','aria-label':'Visible navigation signals in local sky',
    fill:'#bcd1e1','font-family':'monospace','font-size':10,'text-anchor':'middle'});
  svg('rect',{width:300,height:282,rx:7,fill:'#081627'},s);
  const lower=obs.some(o=>o.elDeg<0)?-90:0,R=e=>112*(90-e)/(90-lower);
  for(let d=lower;d<90;d+=30)svg('circle',{cx:150,cy:141,r:R(d),stroke:d===0?'#6e94af':'#264158',fill:'none'},s);
  for(const [n,x,y] of [['N',150,17],['S',150,271],['W',20,145],['E',280,145]]){
    svg('line',{x1:150,y1:141,x2:x,y2:y-4,stroke:'#27455e'},s);svg('text',{x,y},s,n);
  }
  for(const o of obs){
    const a=o.azDeg*Math.PI/180,r=R(o.elDeg),x=150+r*Math.sin(a),y=141-r*Math.cos(a);
    const h=o.hardware,off=h&&!h.accepted;
    const col=off?h.reason==='acquiring'?'#f6bd76':'#fc8e80':o.elDeg<0?'#f6bd76':'#76e3d1';
    const dot=svg('circle',{cx:x,cy:y,r:4,stroke:col,fill:off?'none':col},s);
    svg('title',{},dot,o.id+' · '+fmt(o.elDeg)+'°'+(h?' · '+h.antenna+' · '+(h.reason??h.status)+' · '+fmt(h.cn0DbHz)+' dB-Hz':''));
    if(obs.length<30)svg('text',{x,y:y-7,fill:col},s,o.id.slice(-6));
  }
  return s;
}

function availabilityChart(panel,cases){
  const add=(parent,tag,attrs,text)=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    if(text!=null)el.textContent=text;
    parent.append(el);return el;
  };
  const height=cases.length*24+62,span=404,left=242;
  const svg=add(panel,'svg',{viewBox:'0 0 740 '+height,role:'img','aria-label':'GNSS fix availability by study',
    'font-family':'IBM Plex Mono,monospace','font-size':11,fill:'#c1d8e8'});
  add(svg,'rect',{width:740,height,rx:5,fill:'#071421'});
  add(svg,'text',{x:14,y:21,fill:'#f5d298'},'GNSS fixes · elapsed minutes');
  add(svg,'text',{x:724,y:21,'text-anchor':'end'},'Fixes');
  for(let j=0;j<=4;j++){
    const x=left+j*span/4;
    add(svg,'text',{x,y:21,'text-anchor':'middle'},fmt(j*cases[0].duration/240));
    add(svg,'line',{x1:x,x2:x,y1:29,y2:height-18,stroke:'#294059'});
  }
  cases.forEach((v,i)=>{
    const y=36+i*24;
    add(svg,'text',{x:14,y:y+10},v.name.length>32?v.name.slice(0,31)+'…':v.name);
    add(svg,'rect',{x:left,y,width:span,height:12,rx:2,fill:'#62cebc'});
    for(const [a,b] of v.gaps){
      const width=Math.max(1,span*(b-a)/v.duration);
      const rect=add(svg,'rect',{x:left+Math.min(span-width,span*a/v.duration),y,width,height:12,fill:'#f48c74'});
      add(rect,'title',{},fmt(a)+' – '+fmt(b)+' s');
    }
    add(svg,'text',{x:724,y:y+10,'text-anchor':'end'},pc(v.availability));
  });
  return svg;
}
export function renderResults(ctx,body,q,ui){
  const {el,btn,select}=ctx,{c,summary:s,rows}=q,key=ui.pane;
  const top=el(body,'div','','rd-flex pnt-top');
  const choices={...views};
  if(q.comparisons)choices.comparison='Study comparison';
  const pick=select(top,'Result','result',choices,key);
  pick.onchange=()=>ui.choose(pick.value);
  const panel=el(body,'div','','pnt-report');
  const hint=(t,parent=panel)=>el(parent,'p',t,'rd-hint');
  const cards=(items,parent=panel)=>{
    const list=el(parent,'div','','rd-summary');
    for(const [l,v,cls] of items){const d=el(list,'div');el(d,'small',l);el(d,'strong',v,cls??'');}
  };
  const meta={study:c,receiver:q.name,local:q.local,reference:q.reference,profiles:ui.bank.clocks,interval:q.period,
    frame:'ECEF m, m/s · elapsed seconds from first sample',model:'PNT v2 · synthetic observables'};
  let data,visual;
  const metadata=()=>({...meta,run:q.manifest&&{...q.manifest,state:ui.state?.()??'frozen'}});
  const exp=btn(top,'Export…',ui.guard(()=>openExport({title:q.name+' · '+choices[key],filename:'pnt-'+key,rows:data,visual,metadata:metadata()})));
  const common=['valid','positionM','velocityMps','timingNs','timingPpb'];
  const channels=key==='history'?Object.keys(labels):columns[key]?.split(' ')??common;
  if(c.installed){
    const n=rows.filter(r=>r.timingCalibrated).length;
    hint(c.installed.name+' · shared LVLH · '+c.installed.referenceMHz+' MHz · '+(c.installed.source||'assumed timing')+
      ' · '+n+' of '+rows.length+' epochs within documented calibration.');
    if(key==='timing')channels.push('installedDelayNs','delayResidualNs','calibrationStatus');
  }
  if(!['observations','ensemble','comparison'].includes(key)){
    const publish=btn(top,'Publish…',()=>{
      dialog.hidden=!dialog.hidden;
      if(!dialog.hidden)dialog.querySelector('input')?.focus();
    });
    const dialog=el(body,'div','','rd-check');body.insertBefore(dialog,panel);dialog.hidden=true;
    el(dialog,'strong','Editable clock model · independent copy for parameter studies');
    const live=el(dialog,'div','','rd-fleet'),keys=new Set();
    for(const [quantity,[name,unit]] of Object.entries(clockOutputs)){
      const l=el(live,'label'),check=el(l,'input'),k='model.'+quantity;
      check.type='checkbox';check.name='publish-'+k;
      if((key==='trades'&&quantity==='boundNs')||(key==='stability'&&quantity==='adev')){check.checked=true;keys.add(k);}
      check.onchange=()=>{if(check.checked)keys.add(k);else keys.delete(k);};l.append(name+' · '+unit);
    }
    el(dialog,'strong','Frozen history · trial 1');
    const list=el(dialog,'div','','rd-fleet');
    for(const k of Object.keys(labels).filter(k=>numeric(rows,k))){
      const l=el(list,'label'),check=el(l,'input');check.type='checkbox';check.name='publish-'+k;check.checked=channels.includes(k);
      if(['trades','stability'].includes(key))check.checked=false;
      if(check.checked)keys.add(k);check.onchange=()=>{if(check.checked)keys.add(k);else keys.delete(k);};l.append(caption(k));
    }
    const bar=el(dialog,'div','','rd-flex');
    btn(bar,'Create report',ui.guard(()=>ui.publish([...keys])),'primary');
    btn(bar,'Clear',()=>{keys.clear();for(const ck of dialog.querySelectorAll('input'))ck.checked=false;});
    el(bar,'small','Adds Workbench inputs and saves settings.');
    publish.title='Choose channels for a new Workbench report';
  }
  function at(time){
    const i=time===q.period.end?rows.length-1:Math.min(rows.length-1,Math.max(0,Math.round((time-q.period.start)/q.period.step)));
    ctx.seek(time);ui.request(i);
  }
  function plot(yTitle,ks,limit,area=panel){
    const lines=ks.map(k=>({title:label(k),points:rows.map(r=>[r.t/60,r[k],r.time])}));
    if(!lines.some(l=>l.points.some(p=>Number.isFinite(p[1])))){
      visual=undefined;hint('No valid samples for this plot. Check the signal geometry, clock source and analysis interval.',area);return;
    }
    if(limit>0)for(const sign of [1,-1])lines.push({title:(sign===1?'+':'−')+'limit',color:'#ea8f76',dashed:true,
      points:[rows[0],rows.at(-1)].map(r=>[r.t/60,sign*limit,r.time])});
    visual=curves(ctx,area,{xTitle:'Elapsed · min',yTitle,lines,seek:at});
  }
  if(key==='overview'){
    const active=c.source!=='off';
    const display=(k,u)=>s.stats[k].count?fmt(s.stats[k].p95)+' '+u:'—';
    cards([[active?'Fix availability':'Time available',pc(active?s.availability:s.timingAvailability)],
      [active?'Position · p95':'Frequency · p95',active?display('positionM','m'):display('timingPpb','ppb')],
      ['Time · abs. p95',display('timingNs','ns')],['All limits at once',pc(s.usable)]]);
    const budget=q.trades.find(x=>x.id===c.local);
    const status=el(panel,'div','','rd-check');
    if(active)el(status,'strong',verdict(s.availability>=c.limits.availability)+' · '+s.fixes+' of '+rows.length+
      ' fixes   /   '+fmt(c.limits.availability)+'% required   /   longest sampled gap '+fmt(s.longest)+' s',
      s.availability>=c.limits.availability?'rd-ok':'rd-warn');
    el(status,'span','Free oscillator · '+fmt(c.limits.durationS)+' s at '+c.limits.k+'σ   /   '+verdict(budget.meets)+
      '   /   '+fmt(budget.timeBoundNs)+' ns   /   '+fmt(budget.frequencyBoundPpb)+' ppb',budget.meets?'rd-ok':'rd-warn');
    const jump=el(panel,'div','','rd-flex');
    btn(jump,'Size clocks',()=>ui.navigate('limits'));
    btn(jump,'Inspect fix',()=>ui.choose('observations'));
    if(c.hardware.enabled&&active)btn(jump,'Antenna reception',()=>ui.choose('reception'));
    if(q.comparisons)btn(jump,'Study comparison',()=>ui.choose('comparison'));
    const bad=rows.findIndex(r=>!r.fix);
    if(active&&bad>=0)btn(jump,'First gap',()=>{at(rows[bad].time);ui.choose('observations');});
    btn(jump,'Compare clocks',()=>ui.choose('trades'));
    if(q.ensemble.length>1)btn(jump,'View '+q.ensemble.length+' trials',()=>ui.choose('ensemble'),'primary');
    data=[['Metric','Verdict','Test value','Limit','Margin','RMS','Peak','Samples'],
      ...s.checks.map(r=>[caption(r.key),verdict(r.passed),r.p95,r.limit,r.margin,r.rms,r.max,r.count])];
    for(const [metric,name] of [['availability','Fix availability'],['timingAvailability','Timing available']]){
      if(!active&&metric==='availability')continue;
      data.push([name+' · %',verdict(s[metric]>=c.limits[metric]),s[metric],c.limits[metric],
        s[metric]-c.limits[metric],null,null,rows.length]);
    }
    paged(ctx,panel,data);
    hint('Trial 1 · test values use absolute p95 among valid samples or availability across all samples. All limits at once requires a fix when enabled and checks pointing during visibility. The separate free-clock bound starts at calibration.');
    plot('Selected time error · ns',['timingNs'],c.limits.timeLimitNs);
  }else if(key==='comparison'){
    const cases=q.comparisons;
    const map=new Map(ui.bank.studies.map(x=>[x.id,x]));
    meta.cases=cases.map(r=>map.get(r.id));
    hint('Trial 1 · '+q.name+'   /   '+rows.length.toLocaleString()+' samples per study   /   '+fmt(c.stepS)+' s step. Teal shows fixes, coral shows sampled gaps. Select a study in the table to edit it.');
    visual=availabilityChart(panel,cases);
    data=[['Study','Fixes · %','Longest gap · s','3D p95 · m','Tracked mean','C/N₀ · dB-Hz','Velocity p95 · m/s','PDOP p95','GNSS |time| p95 · ns','Above mask mean','Fix count','Epochs','Study ID'],
      ...cases.map(v=>[v.name,v.availability,v.longest,v.position,v.tracked,v.cn0,v.velocity,v.pdop,v.clock,v.geometric,v.fixes,v.epochs,v.id])];
    paged(ctx,panel,data,r=>ui.chooseStudy(r.at(-1)));
    hint('Position, velocity and PDOP percentiles use successful fixes. GNSS timing includes coasting after initialization. Mean C/N₀ uses tracked signals only. A high average can accompany long gaps.');
  }else if(key==='reception'){
    if(!c.hardware.enabled){
      hint('This study uses geometry only. Antenna power and acquisition limits are disabled.');
      btn(panel,'Configure antennas',()=>ui.navigate('antennas'));
    }else{
      const sum=k=>rows.reduce((n,r)=>n+(r[k]??0),0);
      cards([['Tracked per epoch',fmt(sum('visible')/rows.length)],['Blocked or masked',sum('blocked')],
        ['Below threshold',sum('weak')],['Antenna switches',sum('switches')]]);
      const bar=el(panel,'div','','rd-flex');
      btn(bar,'Inspect signals',()=>ui.choose('observations'));
      const blocked=rows.findIndex(r=>r.geometric>r.visible);
      if(blocked>=0)btn(bar,'First lost signal',()=>{at(rows[blocked].time);ui.choose('observations');});
      btn(bar,'Antenna settings',()=>ui.navigate('antennas'));
      const chart=select(bar,'Plot','receptionPlot',{links:'Signal count',power:'Carrier to noise',loss:'Signal losses'},'links');
      const area=el(panel,'div');
      chart.onchange=()=>{
        area.replaceChildren();
        if(chart.value==='power')plot('Tracked C/N₀ · dB-Hz',['meanCn0','minCn0'],null,area);
        else if(chart.value==='loss')plot('Rejected signals',['blocked','weak','acquiring','other'],null,area);
        else plot('Signals per epoch',['geometric','visible','used'],null,area);
      };
      chart.onchange();
      hint('Each transmitter counts once per epoch. Losses use the best remaining channel. Selected measurements by antenna   /   '+
        q.selected.map((n,i)=>c.hardware.antennas[i].name+' '+n.toLocaleString()).join('   ·   '));
    }
    data=selectRows(rows,channels);paged(ctx,panel,data,r=>at(Date.parse(r[0])));
  }else if(key==='ensemble'){
    const draws=q.ensemble,peaks=draws.map(d=>d.peak).filter(Number.isFinite).sort((a,b)=>a-b);
    const passed=draws.filter(d=>d.pass).length;
    const count=peaks.filter(x=>x<=c.limits.timeLimitNs).length;
    cards([['Trials',draws.length],['Mission checks pass',passed+' / '+draws.length],
      ['Peak within time limit',c.limits.timeLimitNs?count+' / '+draws.length:'Disabled'],
      ['Peak time · p95',peaks.length?fmt(peaks[Math.ceil(.95*peaks.length)-1])+' ns':'—']]);
    const failures=new Map();
    const why=k=>k==='availability'?'Fix availability':k==='timingAvailability'?'Timing availability':label(k);
    for(const d of draws)for(const k of d.failures)failures.set(k,(failures.get(k)??0)+1);
    if(failures.size)el(panel,'div','Failed checks   /   '+Array.from(failures,([k,n])=>why(k)+' in '+n+' of '+draws.length).join('   ·   '),'rd-check rd-warn');
    hint('Independent seeds, fixed geometry. Mission pass requires all enabled sample p95 and availability checks. Peak timing uses the largest absolute error over initialized epochs in each trial.');
    if(draws.length<2)btn(panel,'Set trial count under Study',()=>ui.navigate('study'));
    else visual=curves(ctx,panel,{xTitle:'Trial',yTitle:'Absolute time error · ns',
      lines:['peak','timing'].map((k,i)=>({title:i?'Sample p95':'Peak',points:draws.map(d=>[d.trial,d[k]])}))});
    data=[['Trial','Mission','Failed checks','Fixes · %','Timing available · %','All limits · %','Position p95 · m','Velocity p95 · m/s','Time p95 · ns','Peak · ns','Frequency p95 · ppb','Pointing p95 · arcsec','Navigation seed','Local seed','Reference seed','Link seed'],
      ...draws.map(d=>[d.trial,verdict(d.pass),d.failures.map(why).join(', '),d.availability,d.timingAvailability,d.usable,d.position,d.velocity,d.timing,d.peak,d.frequency,d.pointing,d.seed,d.localSeed,d.referenceSeed,d.linkSeed])];
    paged(ctx,panel,data);
  }else if(key==='trades'){
    data=[['Clock','Design','Max hold · s','Bound · ns','Bound · ppb','Initial σ max · ppb','White max · ppb','Walk max · ppb','τ · s'],
      ...q.trades.map(t=>[t.name,verdict(t.meets),t.maxHoldS??'Unbounded',t.timeBoundNs,t.frequencyBoundPpb,
        ...[t.maxInitialPpb,t.maxWhitePpb,t.maxWalkPpb].map(x=>x??'Infeasible'),t.tauS])];
    hint('Free oscillators · '+fmt(c.limits.durationS)+' s from calibration · absolute systematic terms plus '+c.limits.k+'σ. Each maximum changes one parameter while leaving the rest fixed.');
    paged(ctx,panel,data);
    const bar=el(panel,'div','','rd-flex');
    btn(bar,'Edit limits',()=>ui.navigate('limits'));btn(bar,'Edit profiles',()=>ui.navigate('clocks'));
  }else if(key==='stability'){
    const v=q.stability;
    data=[['Averaging time · s','Modeled ADEV','Overlapping ADEV','Pairs'],...v.map(r=>[r.tau,r.predicted,r.observed,r.pairs])];
    hint('Noise-only Allan deviation compared with the free clock realization, including aging. Short final steps are omitted. Longer averaging times have fewer pairs.');
    if(v.length)visual=curves(ctx,panel,{xTitle:'Averaging time · s',yTitle:'Allan deviation · fractional',logX:true,logY:true,
      lines:['predicted','observed'].map(k=>({title:k,points:v.map(r=>[r.tau,r[k]])}))});
    else hint('Choose at least three equally spaced samples.');
    paged(ctx,panel,data);
  }else if(key==='observations'){
    const dataset=c.hardware.enabled?select(top,'Show','observables',{measurements:'Measurements',links:'All antenna links'},'links'):null;
    exp.textContent='Export epoch…';
    btn(top,'Export run…',ui.guard(async()=>{
      const links=dataset?.value==='links';
      const records=await ui.signals(links?'links':'measurements');
      if(!records||!panel.isConnected)return;
      if(!records.length)throw Error('No GNSS observations in this study.');
      openExport({title:q.name+(links?' · GNSS links':' · GNSS observations'),filename:links?'pnt-antenna-links':'pnt-gnss-observations',
        rows:[links?receptionHeader:measurementHeader,...records],metadata:{...metadata(),epoch:undefined,trial:1}});
    }));
    exp.disabled=true;
    const bar=el(panel,'div','','rd-flex'),slot=el(panel,'div');
    let index=ui.sample;
    function move(i){
      index=Math.min(rows.length-1,Math.max(0,i));slider.value=index;
      epoch.textContent=stamp(rows[index].time);exp.disabled=true;ui.request(index);
    }
    btn(bar,'Previous epoch',()=>move(index-1));
    const slider=el(bar,'input');slider.type='range';slider.name='epoch';slider.min=0;slider.max=rows.length-1;
    slider.setAttribute('aria-label','Observation epoch');slider.oninput=()=>move(Number(slider.value));
    btn(bar,'Next epoch',()=>move(index+1));
    const epoch=el(bar,'small');btn(bar,'Seek',()=>ctx.seek(rows[index].time));
    if(dataset)dataset.onchange=()=>move(index);
    move(index);
    return e=>{
      slot.replaceChildren();const {nav:n}=e,obs=n.observations;
      const split=el(slot,'div','','pnt-sky'),left=el(split,'div'),right=el(split,'div');
      visual=sky(left,n.links??obs);
      el(right,'h3',n.available?obs.length+' signals · valid fix':n.reason);
      hint(n.links?'North up · filled signals are tracked. Hollow signals are acquiring or rejected. '+obs.length+' of '+n.geometric+' tracked.':'Local sky · north up. Amber signals are below the horizontal plane.',right);
      const r=rows[index];
      const details=[['Elapsed',fmt(r.t)+' s'],['PDOP',fmt(n.pdop)],['3D error · m',fmt(r.positionM)],
        ['Time estimate · ns',fmt(r.clockEstimateNs)],['Clock truth · ns',fmt(r.phaseNs)],['Time σ · ns',fmt(r.clockSigmaNs)],
        ['Reference link',r.status],['Last fix age · s',fmt(r.gnssAgeS)]];
      const dl=el(right,'dl');
      for(const [l,v] of details){el(dl,'dt',l);el(dl,'dd',v);}
      data=dataset?.value==='links'?[receptionHeader,...receptionRows(e)]:[measurementHeader,...measurementRows(e)];
      meta.epoch=e;exp.disabled=data.length<2;
      if(data.length>1)paged(ctx,slot,data);
    };
  }else{
    if(key==='link'||key==='stamps')hint(q.peer+'   /   '+s.exchanges+' successful exchanges   /   '+pc(100*s.stats.transferNs.count/rows.length)+' initialized.');
    if(key==='guidance')hint(q.guide?q.guide+' visible at '+s.visibility+' epochs.':'Select a pointing reference under Study to calculate sightline guidance.');
    if(histories[key]){
      const [title,ks,text]=histories[key];
      const bar=el(panel,'div','','rd-flex'),area=el(panel,'div');
      const fields=ks.split(' ');
      if(key==='navigation')fields.push('eastM','northM');
      const traces=new Map();
      const draw=()=>{
        area.replaceChildren();const chosen=fields.filter(k=>traces.get(k).checked);
        plot(title,chosen,null,area);
      };
      for(const k of fields){
        const l=el(bar,'label'),b=el(l,'input');b.type='checkbox';b.name='trace-'+k;
        b.checked=ks.split(' ').includes(k)&&numeric(rows,k);b.disabled=!numeric(rows,k);
        b.onchange=draw;traces.set(k,b);l.append(label(k));
      }
      draw();hint(text);
    }
    const records=key==='stamps'?rows.filter(r=>r.updated):rows;
    data=selectRows(records,channels);
    if(!records.length)hint('No exchanges. Check link geometry, the ground mask and outage schedule.');
    else paged(ctx,panel,data,r=>at(Date.parse(r[0])));
  }
}
