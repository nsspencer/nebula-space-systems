import {evaluateFigures,formatValue,figureRows,csvTable,STATISTICS} from './figures.mjs';
import {createRegionMap,regionScale} from './region-map.mjs';
import {download,iso,exportView,figureImage,svgElement,captionLines} from './studio-plot.mjs';
import {coverageDiagnostics} from './coverage.mjs';
import {deliveryPanel} from './delivery-results.mjs';
import {coverageBasis,basisText,coverageLoss} from './coverage-stages.mjs';
import {compareStages} from './coverage-chain.mjs';

// Coverage changes on event boundaries, not at evenly spaced plot samples.
export function fractionAt(series,t) {
  let lo=0,hi=series.length;
  while(hi-lo>1) {
    const mid=(lo+hi)>>1;
    if(series[mid].time>t)hi=mid;else lo=mid;
  }
  return series[lo].coveragePct;
}
function curve(host,result,seek,legend,el) {
  const {series,start,end}=result;
  const canvas=el(host,'canvas','','st-curve');
  canvas.setAttribute('aria-label','Percent covered over time. Click to seek.');
  canvas.setAttribute('aria-description',legend.title);
  const cursor=el(host,'i','','st-cursor');
  const c=canvas.getContext('2d');
  let width,now=start;
  const x=t=>48+(width-66)*(t-start)/(end-start);
  function sync(t) {
    now=t;cursor.hidden=t<start||t>=end;
    cursor.style.left=x(t)+'px';
    legend.textContent=cursor.hidden?'Outside interval':formatValue(fractionAt(series,t),'%');
  }
  function draw() {
    width=canvas.clientWidth;
    const height=canvas.clientHeight,scale=Math.min(2,devicePixelRatio);
    canvas.width=width*scale;canvas.height=height*scale;
    c.scale(scale,scale);
    const y=p=>height-31-(height-50)*p/100;
    c.font='10px monospace';c.fillStyle='#a3b9cb';
    for(const p of [0,25,50,75,100]) {
      c.fillText(p+'%',9,y(p)+3);
      c.fillStyle='#b4d2ef22';c.fillRect(48,y(p),width-66,1);c.fillStyle='#a3b9cb';
    }
    const ticks=Math.max(1,Math.floor((width-66)/127));
    for(let i=0;i<=ticks;i++) {
      const t=start+(end-start)*i/ticks;
      c.textAlign=i===0?'left':i===ticks?'right':'center';
      c.fillText(iso(t).slice(end-start>=86400000?5:11,19),x(t),height-10);
    }
    c.beginPath();c.moveTo(x(start),y(0));
    let prev=0;
    for(const s of series) {
      c.lineTo(x(s.time),y(prev));c.lineTo(x(s.time),y(s.coveragePct));prev=s.coveragePct;
    }
    c.strokeStyle='#83e5ed';c.lineWidth=1.5;c.stroke();
    const fill=c.createLinearGradient(0,0,0,height);
    fill.addColorStop(0,'#66d2e76b');fill.addColorStop(1,'#399cc417');
    c.fillStyle=fill;c.fill();sync(now);
  }
  canvas.onclick=e=>seek(Math.round(start+Math.min(1,Math.max(0,(e.offsetX-48)/(width-66)))*(end-start)));
  const resize=new ResizeObserver(draw);resize.observe(canvas);
  draw();
  return {sync,dispose:()=>resize.disconnect()};
}
function histogramImage(data,period,description) {
  if(data.length<2)return;
  const width=900,notes=captionLines(description,width),height=100+30*(data.length-1)+15*notes.length;
  const plot=svgElement('svg',{width,height,'font-family':'sans-serif','font-size':13,fill:'#dcebff'});
  const label=(x,y,text,attrs={})=>svgElement('text',{x,y,...attrs},plot).textContent=text;
  label(22,28,data[1][0]+(data[1][1]?' ('+data[1][1]+')':''),{'font-size':17,'font-weight':'bold'});
  label(22,50,period,{fill:'#a4bbd5'});
  label(22,74,'Bin bounds');
  label(875,74,'Count  ·  '+data[0][6],{'text-anchor':'end'});
  const bins=data.slice(1),peak=Math.max(...bins.map(row=>row[6]))||1;
  for(const [i,[,,lo,hi,,count,share]] of bins.entries()){
    const y=91+i*30;
    label(22,y+11,formatValue(lo)+(lo===hi?'':' – '+formatValue(hi)));
    svgElement('rect',{x:228,y,width:466,height:13,rx:3,fill:'#1d354f'},plot);
    svgElement('rect',{x:228,y,width:466*share/peak,height:13,rx:3,fill:'#72ddec'},plot);
    label(875,y+11,count+'  ·  '+share.toFixed(1)+'%',{'text-anchor':'end'});
  }
  notes.forEach((s,i)=>label(22,height-12-(notes.length-i-1)*15,s,{'font-size':11,'font-family':'monospace',fill:'#b8cfdd'}));
  return plot;
}
export function coveragePanel(container,{output,definition,result,close,seek,el,btn,earth,stageLayer,publish,run,state}) {
  const {targets,cells}=result;
  const seriesMode=output.kind==='curve';
  const rows=seriesMode?[]:evaluateFigures(result,output.kind==='map'?
    definition.figures.filter(f=>f.id===output.figureId):definition.figures,{lookupOnly:true});
  const basis=coverageBasis(result,rows);
  const description=basisText(basis)+(seriesMode?' Instantaneous qualified opportunity share at each event boundary.':'');
  const top=el(container,'div','','st-row st-plot-head st-coverage-head');
  const title=el(top,'strong',output.name);title.title=output.name;
  const tools=el(container,'div','','st-row st-coverage-tools');
  const legend=el(tools,'span');
  const basisInfo=el(container,'details','','st-stage-description');
  const summary=basis.metrics.length===1?basis.metrics[0].stage:seriesMode?'Instantaneous opportunities':'Coverage metrics';
  const basisTitle=el(basisInfo,'summary',summary+' · '+basis.count+' '+basis.population+' · ≥'+basis.required+
    ' simultaneous '+basis.countBy+' · Calculation details');
  const basisCaption=basisTitle.textContent,basisNote=el(basisInfo,'p',description);
  const body=el(container,'div','','st-plot-body');
  const ledger=result.delivery&&deliveryPanel({result,top,body,el,btn,seek,output,download,run,state});
  let exportRows,distribution,selected;
  btn(top,'Compare stages',()=>compareStages({container,result,selected,seek,el,btn,download,output,run,state,stageLayer}));
  top.dataset.export='coverage';
  function tableRows(){
    const data=exportRows();
    if(data[0].includes('coverage_basis'))return data;
    return data.map((row,i)=>[...row,i?basisNote.textContent:'coverage_basis']);
  }
  const exporter=btn(top,'Export…',()=>{
    let data=tableRows();
    let units;
    if(seriesMode){
      data[0]=['UTC','Coverage','Calculation basis'];units=['','%',''];
    }else if(!siteView.hidden)units=['','','','','s',''];
    else if(distribution){
      const unit=rows.find(r=>r.figure.id===output.figureId).figure.unit;
      data=data.slice();data[0]=[...data[0]];data[0][1]='Source unit';
      units=['','',unit,unit,'','','%',''];
    }else units=['','','°','°','km','km2','','','',...definition.figures.map(f=>f.unit)];
    const period=iso(result.start)+' – '+iso(result.end)+' UTC';
    return exportView({title:output.name,filename:output.name,rows:data,units,
      visual:distribution?histogramImage(data,period,description):figureImage(body,output.name,period,description),
      metadata:{run:run&&{...run,state:state()},basis,caption:basisNote.textContent,start:new Date(result.start).toISOString(),end:new Date(result.end).toISOString(),definition:definition.name}});
  });
  exporter.dataset.runExport='';
  const csv=btn(top,'CSV',()=>download(csvTable(tableRows()),output.id+(run?'-'+run.revision:'')+'.csv','text/csv'));
  csv.dataset.runCsv='';
  const expand=btn(top,'Expand',()=>expand.textContent=container.classList.toggle('tall')?'Reduce':'Expand');
  expand.dataset.earthReduce='';
  btn(top,'×',close).setAttribute('aria-label','Close results');
  container.classList.remove('tall');
  if(seriesMode){
    const {series}=result;
    legend.title=description;
    tools.remove();top.insertBefore(legend,csv);
    exportRows=()=>[['utc','coverage_pct'],...series.map(s=>[new Date(s.time).toISOString(),s.coveragePct])];
    if(publish){
      const field=btn(top,'Use as field',()=>publish(definition.name+' · coverage','%',series.map(v=>[v.time,v.coveragePct]),definition.name));
      top.insertBefore(field,csv);
      field.title='Copy the coverage at each event boundary as a held time series';
    }
    const plot=curve(body,result,seek,legend,el);
    if(!earth)return plot;
    let moment=result.start,painted;
    const data={samples:cells.length?cells:targets,points:!cells.length,step:definition.settings.grid?.spacing,
      title:definition.name+' · Access',time:()=>iso(moment)+' UTC',
      scale:{low:0,high:1,binary:true,colors:['#24385c','#325783','#479eaf','#6ce7ca','#9afeac'],label:v=>v?'In access':'Outside'},
      read:site=>{
        if(moment<result.start||moment>=result.end||!site.intervals)return null;
        let i=0,j=site.intervals.length;
        while(i<j){const k=(i+j)>>1;if(site.intervals[k].end<=moment)i=k+1;else j=k;}
        return Number(i<site.intervals.length&&site.intervals[i].start<=moment);
      }};
    const field=earth(top,data);
    return {...plot,sync(t){
      plot.sync(t);moment=t;
      if(field.enabled&&painted!==t){field.update(data,false);painted=t;}
    }};
  }
  const stamp=t=>new Date(t).toISOString().slice(0,-1).replace('T',' ');
  const siteView=el(container,'div','','st-plot-body st-site-view');
  siteView.hidden=true;
  const siteTools=el(container,'div','','st-row st-coverage-tools');
  siteView.before(siteTools);siteTools.hidden=true;
  let now=result.start,contactRows=[];
  let diagnostics,updateStatus;
  const back=btn(siteTools,output.kind==='map'?'← Map':'← Locations',()=>{
    body.hidden=tools.hidden=false;siteView.hidden=siteTools.hidden=true;
    updateStatus=null;
    if(ledger)ledger.strip.hidden=false;
    basisTitle.textContent=basisCaption;basisNote.textContent=description;
    if(diagnostics){diagnostics.hidden=false;basisInfo.hidden=true;}
    csv.title='Export results by location';
    contactRows=[];siteView.replaceChildren();
    returnFocus?.focus({preventScroll:true});
  });
  let returnFocus;
  const siteTitle=el(siteTools,'span');
  function publishSite(){
    const samples=new Map([[result.start,0],[result.end,0]]);
    for(const span of selected.intervals){samples.set(span.start,1);samples.set(span.end,0);}
    publish(selected.label+' · access','1',[...samples].sort(([a],[b])=>a-b),definition.name+' · entry and exit instants');
  }
  if(publish)btn(siteTools,'Point history',publishSite).title='Capture coverage at this location as a held 0 or 1 series';
  function sync(t){
    now=t;
    updateStatus?.(t);
    for(const {start,end,tr} of contactRows){
      const active=t>=start&&t<end;
      if(active!==tr.hasAttribute('aria-current')){
        if(active)tr.setAttribute('aria-current','true');else tr.removeAttribute('aria-current');
      }
    }
  }
  function openSite(site,opener){
    returnFocus=opener;selected=site;
    if(diagnostics)diagnostics.hidden=true;
    body.hidden=tools.hidden=true;siteView.hidden=siteTools.hidden=false;
    const intervals=site.intervals;
    const sampled=site.areaKm2&&cells.length>1&&definition.settings.grid?.mode!=='refined';
    const timing=sampled?definition.settings.stepSeconds+' s samples':'refined';
    siteTitle.textContent=site.label+' · '+intervals.length+(intervals.length===1?' contact':' contacts')+
      ' · '+formatValue(site.contactMs/1000,'s')+' · '+timing;
    const reference=cells.length&&!site.areaKm2?'Reference target outside grid denominator · ':'';
    basisTitle.textContent=reference+'Qualified opportunities · ≥'+basis.required+' simultaneous '+basis.countBy+' · Calculation details';
    basisNote.textContent=reference+'Qualified opportunity intervals at '+site.label+' · '+timing+'. Parent study · '+description;
    basisInfo.hidden=false;
    siteTitle.title=siteTitle.textContent+' · '+basisNote.textContent;
    siteView.replaceChildren();
    if(ledger){
      ledger.strip.hidden=true;
      const row=el(siteView,'div','','st-row');
      btn(row,'Images · '+site.delivery.indices.length,()=>ledger.show(site));
      el(row,'span',coverageLoss(site,result.settings)??'Delivered · '+site.delivery.latencyS+' s after exposure');
    }
    if(site.assetContacts){
      const detail=el(siteView,'details','','st-asset-status');
      detail.open=true;
      const heading=el(detail,'summary'),list=el(detail,'div');
      let last='';
      updateStatus=t=>{
        const state=coverageDiagnostics(site,result.settings,t,result.satellites);
        heading.textContent=stamp(t)+' UTC · '+state.count+' of '+state.requiredCount+' required · '+
          (state.met?'Met':state.missing.length?'Missing '+state.missing.join(', '):'Insufficient contributors');
        const key=state.rows.map(r=>r.status).join('|');
        if(last===key)return;
        last=key;
        list.replaceChildren();
        for(const r of state.rows)el(list,'span',r.name+' · '+r.status,r.active?'ok':'');
      };
      updateStatus(now);
    }
    csv.title='Export contacts at '+site.label;
    if(!intervals.length){
      el(siteView,'p','No contact at '+site.label+' during the analysis period.');
    }else{
      const table=el(siteView,'table');
      const header=el(el(table,'thead'),'tr');
      for(const label of ['Pass','Entry UTC','Exit UTC','Duration · s'])el(header,'th',label);
      const tbody=el(table,'tbody');
      contactRows=intervals.map(({start,end},index)=>{
        const tr=el(tbody,'tr');
        el(tr,'td',String(index+1));
        for(const time of [start,end])btn(el(tr,'td'),stamp(time),()=>seek(time)).title='Seek to this UTC boundary';
        el(tr,'td',formatValue((end-start)/1000));
        return {tr,start,end};
      });
      sync(now);
    }
    siteView.scrollTop=0;back.focus({preventScroll:true});
  }
  const sites=!targets.length?cells:!cells.length?targets:targets.concat(cells);
  let filtered=sites;
  csv.title='Export results by location';
  exportRows=()=>{
    if(!siteView.hidden)return [['Location','Pass','Entry UTC','Exit UTC','Duration s'],...contactRows.map(({start,end},i)=>
      [selected.label,i+1,new Date(start).toISOString(),new Date(end).toISOString(),(end-start)/1000])];
    if(distribution)return distribution;
    return figureRows(result,definition.figures,filtered,rows.length===definition.figures.length?rows:undefined);
  };
  if(output.kind==='map'){
    const row=rows.find(r=>r.figure.id===output.figureId);
    const f=row.figure;
    const contacts=btn(tools,'Contacts',()=>openSite(selected,contacts));
    contacts.disabled=true;contacts.title='Select a cell or target to inspect and seek its contacts';
    const history=btn(tools,'Point history',publishSite);
    tools.classList.add('st-map-tools');
    contacts.hidden=history.hidden=true;
    history.disabled=true;history.title='Select a cell or target to capture its 0 or 1 coverage time series';
    const canvas=el(body,'canvas','','st-map');
    canvas.setAttribute('aria-description',f.name+' map. Select a grid cell or target for its contacts. '+description);
    const summary=STATISTICS[f.statistic]+' · '+formatValue(row.value,f.unit)+
      (row.satisfiedPct==null?'':' · '+formatValue(row.satisfiedPct,'%')+(cells.length?' area':' targets')+' met '+(f.relation==='gte'?'≥ ':'≤ ')+formatValue(f.threshold,f.unit));
    const population=cells.length?cells:targets;
    // Count all stages, locate extrema and bound the histogram in one pass.
    // Counts refer to distinct locations with positive duration, not area.
    const stages=[
      ['geometric','Voted geometry','Check the orbit, elevation limit, simultaneous count and required groups.'],
      ['attitude','Field of view','Check pointing, sensor angles, range and availability.'],
      ['daylight','Ground light','Check the target lighting filter and orbital phase.'],
      ['lighting','Spacecraft light','Check the spacecraft lighting filter.']
    ];
    const counts=stages.map(()=>0);
    let checks=true;
    let low=Infinity,high=-Infinity,total=0,valid=0,lowest,highest,missing;
    for(const site of population){
      const value=row.bySite.get(site);
      total+=site.areaKm2||1;
      if(Number.isFinite(value)){
        if(value<low){low=value;lowest=site;}
        if(value>high){high=value;highest=site;}
        valid++;
      }else missing??=site;
      const durations=site.stages;
      if(!durations){checks=false;continue;}
      for(let i=0;i<stages.length;i++)if(durations[stages[i][0]]>0)counts[i]++;
    }
    if(population.length&&checks){
      const blocked=counts.indexOf(0);
      diagnostics=el(container,'details','','st-diagnostics');
      basisInfo.hidden=true;
      body.before(diagnostics);
      const sampledGrid=cells.length>1&&definition.settings.grid?.mode!=='refined';
      const timing=sampledGrid?definition.settings.stepSeconds+' s samples':'Refined events';
      const label=el(diagnostics,'summary',blocked<0?counts[3]+' of '+population.length+
        (cells.length?' cells':' targets')+' with qualified access · ≥'+basis.required+' simultaneous '+basis.countBy+' · '+timing+' · Details':
        'No contacts · '+[basis.required>1||basis.groups.length?'Geometry never meets the vote':'No geometric access','No time in the available field of view',
          'No passes meet the ground lighting requirement','No passes meet the spacecraft lighting requirement'][blocked]);
      label.title=description;
      const text=el(diagnostics,'div');
      el(text,'span',stages.map(([,name],i)=>name+' '+counts[i]).join('  →  '));
      el(text,'p','Counts show locations with time left after each test. '+
        (blocked<0?'Select a location to see its durations.':stages[blocked][2])+
        (result.missingMs?' Part of this period lacks orbital data.':''));
      if(sampledGrid)el(text,'p','Short overlaps may fall between samples. In the coverage definition, choose Refined events for gaps and revisits.');
      el(text,'p',description);
      if(blocked>=0)diagnostics.dataset.empty='true';
    }
    function describe(){
      legend.textContent=selected?selected.label+' · '+formatValue(row.bySite.get(selected),f.unit):summary;
      if(diagnostics){
        diagnostics.querySelector('span').textContent=stages.map(([key,name],i)=>name+' '+
          (selected?formatValue(selected.stages[key]/1000,'s'):counts[i])).join('  →  ');
        diagnostics.querySelector('p').hidden=!!selected;
      }
      legend.title=summary+' · '+description;
    }
    describe();
    const map=createRegionMap(canvas,site=>{
      selected=site;contacts.disabled=!site;history.disabled=!publish||!site;
      contacts.hidden=history.hidden=!site;
      describe();
    });
    const figure={title:f.name,unit:f.unit,values:row.bySite,fit:f.palette==='fit',requirement:f.palette==='requirement',figure:f};
    const scale=regionScale('figure0',sites,figure);
    map.draw({cells,targets,polygon:definition.settings.grid?.polygon,metric:'figure0',figure},scale);
    const inspect=el(tools,'select');
    inspect.title='Zoom to the first location with the selected result';
    inspect.setAttribute('aria-label','Inspect extreme locations');
    inspect.add(new Option('Inspect…',''));
    const choices={lowest,highest,missing};
    if(lowest)inspect.add(new Option('Minimum','lowest'));
    if(highest)inspect.add(new Option('Maximum','highest'));
    if(missing)inspect.add(new Option('No data','missing'));
    inspect.onchange=()=>{map.inspect(choices[inspect.value]);inspect.value='';};
    inspect.hidden=population.length<2;
    if(earth){
      const requirement=f.palette==='requirement';
      const read=requirement?p=>{
        const v=scale.valueOf(p);
        return Number.isFinite(v)?Number(f.relation==='lte'?v<=f.threshold:v>=f.threshold):null;
      }:scale.valueOf;
      earth(tools,{samples:population,scale,read,step:definition.settings.grid?.spacing,
        points:!cells.length,title:output.name,unit:f.unit,
        description:requirement?f.name+' '+(f.relation==='lte'?'≤ ':'≥ ')+f.threshold+' '+f.unit:'',
        time:()=>iso(result.start)+' – '+iso(result.end)+' UTC'});
    }
    const hist=el(body,'div','','sd-hist');hist.hidden=true;
    const histogram=btn(tools,'Histogram',()=>{
      const on=hist.hidden;
      if(diagnostics){diagnostics.hidden=on;basisInfo.hidden=!on;}
      hist.hidden=!on;canvas.hidden=on;
      contacts.hidden=history.hidden=on||!selected;
      inspect.hidden=on||population.length<2;
      histogram.textContent=on?'← Map':'Histogram';
      hist.replaceChildren();distribution=null;
      csv.title=on?'Export histogram bins':'Export results by location';
      if(!on){describe();return;}
      // Use the same population as the figure. Targets are reference markers
      // when a grid exists. Show both unweighted counts and area shares.
      const region=cells.length?'grid cells':'targets';
      legend.textContent=valid+' / '+population.length+' valid '+region;
      legend.title=legend.textContent+' · '+description;
      distribution=[['Figure','Unit','Lower inclusive','Upper','Upper inclusive','Count',cells.length?'Area %':'Targets %']];
      if(!valid){el(hist,'p','No valid samples');return;}
      const bins=Array.from({length:high===low?1:12},()=>({count:0,weight:0}));
      const width=(high-low)/bins.length;
      for(const site of population){
        const value=row.bySite.get(site);
        if(!Number.isFinite(value))continue;
        const i=width?Math.min(bins.length-1,Math.floor((value-low)/width)):0;
        bins[i].count++;bins[i].weight+=site.areaKm2||1;
      }
      el(hist,'p',f.name+(f.unit?' ('+f.unit+')':'')+' · '+(cells.length?'Grid count and share of total area':'Count and share of all targets'));
      const peak=Math.max(...bins.map(bin=>bin.weight));
      for(const [i,bin] of bins.entries()){
        const line=el(hist,'div');
        const a=low+i*width,b=i===bins.length-1?high:a+width;
        const share=100*bin.weight/total;
        distribution.push([f.name,f.unit,a,b,i===bins.length-1,bin.count,share]);
        el(line,'span',formatValue(a)+(a===b?'':' – '+formatValue(b)));
        const track=el(line,'meter');track.max=peak;track.value=bin.weight;
        const readout=bin.count+' · '+share.toFixed(1)+'%';
        track.setAttribute('aria-label',readout);
        el(line,'span',readout);
      }
    });
    return {sync,dispose:()=>map.destroy()};
  }
  if(earth&&rows.length){
    const metric=el(tools,'select');metric.setAttribute('aria-label','Earth layer metric');
    for(const r of rows)metric.add(new Option(r.figure.name,r.figure.id));
    function source(){
      const r=rows.find(r=>r.figure.id===metric.value),f=r.figure;
      const samples=cells.length?cells:targets,read=p=>r.bySite.get(p);
      const scale=regionScale('figure0',samples,{title:f.name,unit:f.unit,fit:true,valueAt:read});
      return {samples,read,scale,title:definition.name+' · '+f.name,unit:f.unit,points:!cells.length,
        step:definition.settings.grid?.spacing,time:()=>iso(result.start)+' – '+iso(result.end)+' UTC'};
    }
    const field=earth(tools,source());
    metric.onchange=()=>{field.update(source(),true,true);field.setVisible(true);};
  }
  const search=el(tools,'input');search.type='search';search.placeholder='Find location…';search.setAttribute('aria-label','Find location');
  const scope=el(tools,'select');scope.setAttribute('aria-label','Location type');
  scope.add(new Option('All locations','all'));scope.add(new Option('Targets','targets'));scope.add(new Option('Grid cells','cells'));
  scope.hidden=!cells.length||!targets.length;
  const table=el(body,'table');
  const header=el(el(table,'thead'),'tr');
  const columns=[['Location',s=>s.label],['Latitude',s=>s.latitude],['Longitude',s=>s.longitude],
    ...rows.map(r=>[(r.figure.name+' '+r.figure.unit).trim(),s=>r.bySite.get(s)])];
  const tbody=el(table,'tbody');
  let from=0,sort=-1,sign=1;
  const headings=columns.map(([name],i)=>{
    const th=el(header,'th');
    const b=btn(th,name,()=>{sign=sort===i?-sign:1;sort=i;order();});
    b.title='Sort by '+name;
    return b;
  });
  function order(){
    const q=search.value.trim().toLowerCase();
    const source=scope.value==='cells'?cells:scope.value==='targets'?targets:sites;
    filtered=q?source.filter(s=>s.label.toLowerCase().includes(q)):sort>=0?source.slice():source;
    if(sort>=0){
      const value=columns[sort][1];
      filtered.sort((a,b)=>{
        const x=value(a),y=value(b);
        if(x==null||y==null)return Number(y!=null)-Number(x!=null);
        return sign*(sort?x-y:x.localeCompare(y));
      });
    }
    for(const [i,b] of headings.entries()){
      b.textContent=columns[i][0]+(i===sort?(sign===1?' ↑':' ↓'):'');
      b.parentNode.setAttribute('aria-sort',sort===i?(sign===1?'ascending':'descending'):'none');
    }
    page(0);
  }
  function page(i){
    from=i;tbody.replaceChildren();
    for(const site of filtered.slice(i,i+100)){
      const tr=el(tbody,'tr');
      const location=btn(el(tr,'td'),site.label,()=>openSite(site,location));
      location.title='Show contacts at '+site.label;
      for(const value of [site.latitude.toFixed(3),site.longitude.toFixed(3),...rows.map(r=>formatValue(r.bySite.get(site)))])el(tr,'td',value);
    }
    legend.textContent=filtered.length?(i+1)+'–'+Math.min(i+100,filtered.length)+' / '+filtered.length:'No matching locations';
    prev.disabled=!i;next.disabled=i+100>=filtered.length;body.scrollTop=0;
    jump.hidden=filtered.length<=200;
    jump.max=String(Math.ceil(filtered.length/100));
    jump.value=String(i/100+1);
    jump.title='Page '+jump.value+' of '+jump.max;
  }
  search.oninput=scope.onchange=order;
  const prev=btn(tools,'←',()=>page(from-100));
  const jump=el(tools,'input');
  jump.type='number';jump.min='1';jump.style.width='76px';
  jump.setAttribute('aria-label','Go to results page');
  jump.onchange=()=>page(jump.checkValidity()&&jump.value?(Number(jump.value)-1)*100:from);
  const next=btn(tools,'→',()=>page(from+100));
  prev.setAttribute('aria-label','Previous locations');next.setAttribute('aria-label','Next locations');
  page(0);
  return {sync,dispose(){}};
}
