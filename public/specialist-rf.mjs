import {powerUnits} from './rf-spectrum.mjs';
import {radioFields} from './studio-link-budget.mjs';
export {rfStudySources} from './specialist-rf-state.mjs';

// Frequency and bandwidth are part of the key. Binding by ordinal alone
// silently moves the measurement when a receiver is retuned or resized.
function spectrumBatches({grid,frames},{input:{config,paths},run}){
  const {min,width,bins}=run.settings.axis,unit=powerUnits[config.units];
  const frequency=j=>min+(j+.5)*width;
  const {times,data}=grid;
  const spectrum={title:paths[0].name,frame:'Spectrum · '+config.filter+' · receive UTC',
    gapSeconds:Math.ceil((times.at(-1)-times[0])/(times.length-1))/1000};
  const columns={};
  for(let j=0;j<bins;j++){
    const center=frequency(j);
    columns[center+'MHz-'+width+'MHz']=[center+' MHz · '+width*1000+' kHz',unit,'nearest',(_,i)=>data[i*bins+j]];
  }
  return [
    {...spectrum,id:'frame',rows:frames,columns:{
      integratedDbm:['Integrated power','dBm','nearest'],
      integratedW:['Integrated power · linear','W','nearest',r=>Number.isFinite(r.integratedDbm)?10**((r.integratedDbm-30)/10):null],
      peak:['Peak bin',unit,'nearest'],
      peakMHz:['Peak frequency','MHz','nearest',r=>Number.isFinite(r.peak)&&r.peakBin>=0?frequency(r.peakBin):null],
      count:['Contributing carriers','1','nearest'],active:['Primary active','1','nearest'],
      dopplerHz:['Primary Doppler','Hz','nearest']}},
    {...spectrum,id:'bin',rows:times,time:t=>t,columns}
  ];
}

// Workbench hold refuses to bridge an NA endpoint. Store the last valid
// millisecond before an unavailable segment and before the exclusive stop.
export function bookingHistory(bookings){
  const known=b=>b&&b.code!=='missing'&&b.code!=='unknown';
  const rows=[];
  for(const [i,b] of bookings.entries()){
    if(b.end<=b.start)continue;
    const ok=!!known(b);
    const row={time:b.start,known:ok,locked:ok?b.code==='locked':null,occupied:ok?b.channel!=null:null,
      setup:ok?b.code==='setup':null,overload:ok?b.code==='overload':null,
      channel:ok?b.channel??0:null};
    rows.push(row);
    if(ok&&!known(bookings[i+1])&&b.end-b.start>1)rows.push({...row,time:b.end-1});
  }
  const stop=bookings.at(-1)?.end;
  if(rows.length&&rows.at(-1).time<stop-1)rows.push({...rows.at(-1),time:stop-1});
  return rows;
}
const observables=[['delay','Delay','µs'],['frequency','Frequency','Hz'],['azimuth','Azimuth','°']];
function observationColumns(pair,oscillator){
  const columns=pair?{}:{
    detected:['Detected','1','exact',r=>r.status==='missing'?null:r.status==='detected'],
    valid:['Record available','1','exact',r=>r.status!=='missing'],
    snrDb:['SINR','dB','exact'],
    ...(oscillator&&{receiverTimeNs:['Receiver clock offset','ns','exact'],receiverRatePpb:['Receiver fractional rate','ppb','exact']})
  };
  for(const [i,[key,label,unit]] of observables.entries()){
    const title=pair?label+' difference':label;
    columns[key]=[title+' · measured',unit,'exact',r=>r.observed?.[i]];
    columns[key+'Truth']=[title+' · truth',unit,'exact',r=>r.truth?.[i]];
    if(pair)columns[key+'Error']=[title+' · error',unit,'exact',r=>r.err?.[i]];
    else{
      columns[key+'Fit']=[title+' · fit',unit,'exact',r=>r.fit?.[i]?.value];
      columns[key+'Slope']=[title+' · rate',unit+'/s','exact',r=>r.fit?.[i]?.slope];
      columns[key+'Half95']=[title+' · 95% half-width',unit,'exact',r=>r.fit?.[i]?.half95];
    }
  }
  return columns;
}
function operationBatches({settings,allocation:a,observations:o},{input:{paths}}){
  const out=[{id:'allocation',title:'Receiver allocation',summary:a,columns:{
    unionS:['Any lock','s'],shortestS:['Shortest total lock per path','s']}}];
  const frame='Receiver · receive UTC',gapSeconds=Math.round(settings.sampleS*1000)/1000;
  for(const [i,{id,name:title,profile}] of paths.entries()){
    const summary=a.stats[i];
    out.push({id:'allocation/'+id,title,summary,columns:{
      visibleS:['Visible','s'],qualifiedS:['Qualified before allocation','s'],occupiedS:['Receiver occupied','s'],
      allocatedS:['Locked','s'],recordedMB:['Recorded data','MB'],energyWh:['Energy','Wh'],
      ...(profile.service!=='passive'&&{deliveredMB:['Delivered data','MB']})}});
    out.push({id:'receiver/'+id,title,frame,rows:bookingHistory(a.bookings[i]),columns:{
      locked:['Locked','1','hold'],occupied:['Receiver occupied','1','hold'],known:['Ephemeris available','1','hold'],
      setup:['Acquiring or retuning','1','hold'],overload:['Saturated','1','hold'],channel:['Allocated channel (0 idle)','1','hold']}});
    const series=o?.series[i];
    if(!series)continue;
    out.push({id:'counts/'+id,title,summary:series.counts,columns:{
      detected:['Detections'],missed:['Missed detections'],quiet:['Quiet samples'],falseAlarm:['False alarms'],missing:['Missing records']}});
    out.push({id:'observations/'+id,title,frame,gapSeconds,rows:series.records,columns:observationColumns(false,settings.oscillator)});
  }
  for(const {i,j,matches} of o?.pairs??[]){
    out.push({id:'difference/'+paths[i].id+'/'+paths[j].id,title:paths[i].name+' − '+paths[j].name,
      frame,gapSeconds,rows:matches,columns:observationColumns(true)});
  }
  return out.map(batch=>({...batch,window:settings}));
}
const campaignUnits={channels:'1',spanMHz:'MHz',retune:'s',acquire:'s',recover:'s',lossDb:'dB',storageMB:'MB',
  loadW:'W',energyWh:'Wh'};
function campaignBatches({trade:{axis,rows}},{input:{settings,paths}}){
  const batches=[],unit=campaignUnits[axis];
  for(const [i,row] of rows.entries()){
    const cases=[];
    if(!i)cases.push('baseline/'+axis);
    if(i||settings.levels.includes(row.value))cases.push('level/'+axis+'/'+row.value);
    for(const id of cases){
      const title=(id.startsWith('baseline/')?'Baseline · ':'')+axis+' · '+row.value+' '+unit;
      const summary={value:row.value,requiredS:settings.requirement,jointPct:100*row.probability,
        low95Pct:100*row.ci[0],high95Pct:100*row.ci[1],winPct:100*row.winShare,
        p05:row.p05,median:row.median,p95:row.p95};
      const columns={value:[axis,unit],requiredS:['Required per path','s'],jointPct:['All paths meet requirement','%'],
        low95Pct:['Wilson 95% lower','%'],high95Pct:['Wilson 95% upper','%'],winPct:['Share of wins','%'],
        p05:['P05 shortest lock','s'],median:['Median shortest lock','s'],p95:['P95 shortest lock','s']};
      for(const {name,r} of row.drivers){
        columns['driver/'+name]=['Correlation · '+name,'1'];
        summary['driver/'+name]=r;
      }
      batches.push({id,title,summary,columns,window:settings});
      for(const [j,p] of paths.entries()){
        batches.push({id:id+'/path/'+p.id,title:title+' · '+p.name,window:settings,
          summary:{nominalS:row.nominal[j],medianS:row.perPath[j].median,successPct:100*row.perPath[j].probability},
          columns:{nominalS:['Nominal lock','s'],medianS:['Median lock','s'],successPct:['Requirement met','%']}});
      }
    }
  }
  return batches;
}
function studyBatches(r,{input:{path,settings:{axis}}}){
  const [label,unit]=radioFields[axis];
  const out=[{id:'window',title:path.name,summary:r,columns:{
    seconds:['Study duration','s'],available:['Available ephemeris','s'],visible:['Visible','s']}}];
  for(const [i,row] of r.rows.entries()){
    const batch={title:label+' · '+row.value+' '+unit,summary:row,columns:{
      value:[label,unit],nominalS:['Nominal service','s','constant',r=>r.nominal.seconds],
      minMargin:['Nominal minimum margin','dB','constant',r=>r.nominal.minMargin],
      p05:['P05 service','s'],p50:['Median service','s'],p95:['P95 service','s'],
      lowMargin:['P05 minimum margin','dB'],successPct:['Trials with service','%'],
      ...(!r.passive&&{nominalMB:['Nominal data','MB','constant',r=>r.nominal.mb],medianMB:['Median data','MB']})}};
    // The first case always denotes the current link design. Also expose an
    // invariant level if it was explicitly requested and coincides with it.
    if(!i)out.push({...batch,id:'baseline/'+axis,title:'Baseline · '+batch.title});
    if(i||r.settings.levels.includes(row.value))out.push({...batch,id:'level/'+axis+'/'+row.value});
  }
  return out.map(batch=>({...batch,window:r.settings}));
}
export const rfAdapters={
  'rf-spectrum':{label:'RF spectrum',worker:'rf-spectrum-worker.mjs',example:'@spectrum',
    description:'Receive-time power, carrier and frequency-bin histories. Center at UTC milliseconds (at) or the scenario midpoint.',
    batches:spectrumBatches,summary:({grid})=>({frames:grid.times.length,missing:grid.missing})},
  'rf-operations':{label:'RF operations',worker:'rf-operations-worker.mjs',example:'@rfOperations',
    description:'Lock, occupancy and gated allocation with exact-epoch observations from the saved receiver study.',
    batches:operationBatches,summary:({allocation})=>({unionS:allocation.unionS,shortestS:allocation.shortestS})},
  'rf-campaign':{label:'RF campaign',worker:'rf-operations-worker.mjs',example:'@rfOperations',
    description:'Paired Monte Carlo allocation results by level and path, confidence bounds and sensitivity correlations.',
    batches:campaignBatches,summary:({trade},{input:{settings}})=>({axis:trade.axis,levels:trade.rows.length,
      draws:settings.draws,seed:settings.seed})},
  'rf-study':{label:'RF trade',worker:'rf-study-worker.mjs',example:'@rfStudy',
    description:'Nominal and seeded trial statistics for the baseline and each explicitly swept level.',
    batches:studyBatches,summary:r=>({levels:r.rows.length,axis:r.settings.axis,draws:r.settings.draws,seed:r.settings.seed})}
};
