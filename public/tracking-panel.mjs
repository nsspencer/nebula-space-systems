import {trackingDefaults,trackingHeader,trackingCsv} from './tracking-estimation.mjs';
import {download} from './studio-plot.mjs';
import {frameSummary} from './frame-metadata.mjs';

const label={range:'Range · m',rangeRate:'Range rate · m/s',azimuth:'Azimuth · °',elevation:'Elevation · °'};
const stamp=t=>new Date(t).toISOString(),pretty=x=>Number.isFinite(x)?String(+x.toPrecision(5)):'—';
const pct=x=>Number.isFinite(x)?(100*x).toFixed(1)+'%':'—';
const colors={accepted:'#7bc6ed',downweighted:'#f7c684',rejected:'#ff8275',holdout:'#63ebca'};
export function mountTracking(ctx,{extra,output,trial,task,clear,insert,measurements}){
  const {el,btn,input,select}=ctx;
  const {records,targets}=ctx.project,sites=targets.filter(t=>t.id&&!t.geometry);
  if(!records.length||!sites.length){
    el(extra,'p','Insert a satellite and a fixed station to start tracking. Use Frames & time to import station coordinates.');
    return;
  }
  el(extra,'p','Estimate an orbit from simultaneous geometric range, rate and angle observations. Use calibrated data with propagation delays removed.','sd-source');
  const row=el(extra,'div','','sd-pair');
  const orbit=select(row,'Seed orbit','trackingSeed',Object.fromEntries(records.map(r=>[r[0],r[1]])),trial.value,true);
  const file=input(row,'Measurements · CSV or JSON','observations','','file',{accept:'.csv,.json,.txt'});
  file.style.maxWidth='100%';
  const getSeed=()=>records.find(r=>r[0]===orbit.value);
  const help=el(extra,'details');
  el(help,'summary','Observation format & station IDs');
  el(help,'p',trackingHeader,'sd-sample');
  el(help,'p','One row per measurement in increasing UTC with Z. Use range in m, rangeRate in m/s, azimuth clockwise from north and elevation in deg. Sigma is the independent 1σ uncertainty. Bias adds a known offset to the prediction. Bias sigma enables a constant station and observable correction.','sd-source');
  const ids=sites.map(s=>['point:'+s.id,s.label]);
  el(help,'p',ids.map(([id,name])=>id+' · '+name).join('  |  '),'sd-source');
  btn(help,'Download CSV template',()=>download(trackingHeader+'\n'+stamp(ctx.project.start)+','+ids[0][0]+',range,m,,5,0,0\n','observations.csv','text/csv'));
  const source=el(extra,'p','','sd-source'),map=el(extra,'div','','sd-pair');
  const timing=el(extra,'div','','sd-pair');
  const cutoff=input(timing,'Fit through · UTC','trackingCutoff','','datetime-local',{step:'.001'});
  const model=select(timing,'Dynamics','trackingModel',{kepler:'GCRF two-body',nominal:'Follow seed trajectory + local corrections'});
  const settings=el(extra,'details');
  el(settings,'summary','Prior, process noise & robust weighting');
  el(settings,'p','The prior applies at the first observation. White acceleration drives process noise. Set a gate to zero to disable it. Nominal mode follows your seed trajectory between updates. The correction dynamics and covariance use central gravity only.','sd-source');
  const options=el(settings,'div','','sd-pair'),fields={};
  const labels={positionM:'Position σ per axis · m',velocityMps:'Velocity σ per axis · m/s',noise:'Acceleration noise · m/s²/√Hz',
    step:'Maximum step · s',mask:'Minimum elevation · °',bounds:'Prediction bounds · σ',soft:'Huber threshold · σ',reject:'Rejection threshold · σ',biasScale:'Bias prior scale'};
  for(const [k,name] of Object.entries(labels))fields[k]=input(options,name,'tracking_'+k,trackingDefaults[k],'number',{min:k==='mask'?-90:0});
  const channels=el(extra,'details');
  el(channels,'summary','Observable calibration & bias estimation');
  el(channels,'p','Leave blanks to use each file value. A positive prior sigma estimates a separate constant bias per station. A zero prior holds calibration fixed.','sd-source');
  const overrides={};
  for(const [kind,name] of Object.entries(label)){
    const line=el(channels,'fieldset');el(line,'legend',name);
    const controls=el(line,'div','','sd-pair');
    overrides[kind]={};
    for(const [key,title] of Object.entries({sigma:'Noise σ',bias:'Known bias',biasSigma:'Bias prior σ'}))
      overrides[kind][key]=input(controls,title,'tracking_'+kind+'_'+key,'','number',{placeholder:'From file',required:false});
  }
  let picks={},preview;
  const info=el(extra,'p','','sd-source');
  const run=btn(extra,'Estimate from stations',()=>{
    const options={model:model.value,channels:{}};
    for(const [name,field] of Object.entries(fields)){
      if(!field.reportValidity())return;
      options[name]=field.valueAsNumber;
    }
    for(const [kind,row] of Object.entries(overrides)){
      for(const [k,control] of Object.entries(row)){
        if(!control.reportValidity())return;
        if(control.value)(options.channels[kind]??={})[k]=control.valueAsNumber;
      }
    }
    const mapping=Object.fromEntries(Object.entries(picks).map(([id,field])=>[id,field.value]));
    if(!cutoff.reportValidity())return;
    task('tracking',{trial:getSeed(),stations:sites,options,mapping,cutoff:Date.parse(cutoff.value+'Z'),file:file.files[0]},(result,manifest)=>{
      render(result,manifest);
      output.scrollIntoView({block:'nearest'});
    });
  },'primary');
  function update(){
    clear();
    run.disabled=!preview||Object.values(picks).some(p=>!p.value);
    if(!preview){info.textContent='Choose a file to inspect the station names, epochs and data volume.';return}
    const pinned=preview.eopDays||getSeed()[16]?.forces?.eop?.length;
    info.textContent=(pinned?pinned+' daily EOP rows · '+(preview.eopDays?'observation file':'seed orbit'):
      'Missing EOP · constant UT1−UTC and polar motion approximation')+
      ' · roughly '+(preview.count*1900/1048576).toFixed(1)+' MiB for measurements and residuals, plus worker, source and covariance.';
    info.classList.toggle('sd-warning',!pinned);
  }
  extra.oninput=update;
  file.onchange=()=>{
    map.replaceChildren();picks={};preview=null;source.textContent='';update();
    if(!file.files.length)return;
    task('trackingPreview',{file:file.files[0]},data=>{
      preview=data;
      source.textContent=data.count.toLocaleString()+' observations · '+stamp(data.start)+' – '+stamp(data.end)+' · '+data.kinds.join(', ');
      for(const id of data.ids){
        const match=ids.some(([key])=>key===id);
        picks[id]=select(map,id,'map_'+id.slice(6),{'':'Assign station',...Object.fromEntries(ids.map(([key,name])=>[key,name+' · '+key]))},match?id:'',true);
      }
      cutoff.value=stamp(Math.round(data.start+.75*(data.end-data.start))).slice(0,-1);
      update();
    });
  };
  update();
  function render(result,manifest){
    const {source:s,training,prediction,options,rows}=result;
    const head=el(output,'div','','sd-summary');
    el(head,'strong',s.name+' · '+training.count+' updates · '+result.rejected+' rejected · '+result.downweighted+' downweighted · '+result.excluded+' excluded');
    el(head,'strong',prediction.count+' held out · '+pct(prediction.contained)+' within ±'+options.bounds+'σ · normalized RMS '+pretty(prediction.rmsZ));
    el(head,'p',s.cutoff+' ends the fit. Prediction intervals include observation noise. Later measurements never update the orbit.','sd-source');
    for(const [k,v] of Object.entries(result.byKind))if(v.count){
      const compare=v.seedRms==null?'':' · unmodified seed '+pretty(v.seedRms)+' '+v.unit;
      el(head,'p',label[k]+' · held-out RMS '+pretty(v.rms)+' '+v.unit+compare,'sd-source');
    }
    if(prediction.rmsZ<.5)el(head,'p','Residuals are small compared with the bounds. Review the measurement weights, priors, process noise and number of independent passes before relying on containment.','sd-source');
    const details=el(output,'details');
    el(details,'summary','State, biases, interval calibration & frames');
    const table=el(el(details,'div','','sd-summary'),'table');
    function add(values,tag='td'){
      const row=el(table,'tr');
      for(const value of values)el(row,tag,String(value));
    }
    add(['Observable','Held out','RMS z','Inside bounds'],'th');
    for(const [k,v] of Object.entries(result.byKind))if(v.count)add([label[k],v.count,pretty(v.rmsZ),pct(v.contained)]);
    add(['GCRF at cutoff','Estimate','σ','Unit'],'th');
    ['X','Y','Z','VX','VY','VZ'].forEach((name,i)=>add([name,result.fitted.state[i].toFixed(5),pretty(result.fitted.sigma[i]),i<3?'m':'m/s']));
    if(result.fitted.biases.length){
      add(['Station / channel','Bias','σ','Prior σ'],'th');
      for(const b of result.fitted.biases)add([b.key,pretty(b.value),pretty(b.sigma),pretty(b.prior)]);
    }
    el(details,'p',frameSummary(result.frames),'sd-source');
    el(details,'p','Observation SHA-256 · '+s.observationSha256,'sd-source').style.overflowWrap='anywhere';
    const bar=el(output,'div','','sd-actions');
    const station=select(bar,'Station','residualStation',{'':'All stations',...Object.fromEntries(s.stations.map(t=>[t.id,t.label]))});
    const channel=select(bar,'Observable','residualKind',{'':'All channels',...label});
    const status=select(bar,'Updates','residualStatus',{'':'All',accepted:'Accepted',holdout:'Held out',rejected:'Rejected',downweighted:'Downweighted',excluded:'Excluded'});
    const scale=select(bar,'Vertical range','residualScale',{core:'Core · clip extremes',all:'Full range'});
    const canvas=el(output,'canvas');
    canvas.style.cssText='width:100%;height:155px;background:#06101c;border-radius:6px;cursor:crosshair';
    canvas.width=1400;canvas.height=310;canvas.setAttribute('aria-label','Normalized innovations across the observation interval');
    const slider=el(output,'input');Object.assign(slider,{type:'range',min:0,step:1});
    slider.setAttribute('aria-label','Tracking residual sample');slider.style.width='100%';
    const text=el(output,'p','','sd-sample');
    const actions=el(output,'div','','sd-actions');
    let selected;
    const seek=btn(actions,'Go to observation',()=>ctx.seek(Date.parse(selected[+slider.value].utc)));
    const csv=btn(actions,'Export filtered CSV',()=>download(trackingCsv({rows:selected}),'tracking-'+manifest.revision+'.csv','text/csv'));
    btn(actions,'Export tracking JSON',()=>download(JSON.stringify({...result,run:manifest,selection:{
      station:station.value,channel:channel.value,status:status.value}}),'tracking-'+manifest.revision+'.json','application/json'));
    const publish=btn(actions,'Add normalized residuals',()=>{
      const v=selected.filter(r=>Number.isFinite(r.z)).map(r=>[Date.parse(r.utc),r.z]);
      return measurements(station.value+' '+channel.value,['z'],v,'1','Normalized innovation',s.name+' · '+s.observationSha256.slice(0,10),manifest);
    });
    btn(actions,'Insert predicted arc',()=>task('trackingInsert',{name:s.name.slice(0,53)+' · prediction',rows:result.predictionArc,
      metadata:{source:s,frames:result.frames,options,prediction,fitted:result.fitted}},insert));
    const c=canvas.getContext('2d'),start=Date.parse(s.start),end=Date.parse(s.end),x=v=>96+1280*(Date.parse(v)-start)/(end-start);
    let extent;
    const y=v=>124-104*Math.max(-1,Math.min(1,v/extent));
    function draw(){
      const row=selected[+slider.value];
      text.textContent=row?[row.utc,row.station,label[row.kind],row.status,row.reason,
        'Measured '+pretty(row.value),'Predicted '+pretty(row.prediction),'Innovation '+pretty(row.innovation),'z '+pretty(row.z),
        'Interval ['+pretty(row.lower)+', '+pretty(row.upper)+']'].filter(Boolean).join(' · '):'No observations match.';
      const t=Date.parse(row?.utc);
      seek.disabled=!row||t<ctx.project.start||t>ctx.project.end;
      c.clearRect(0,0,1400,310);
      c.fillStyle='#193142';c.fillRect(96,y(options.bounds),1280,y(-options.bounds)-y(options.bounds));
      c.font='21px Consolas,monospace';c.fillStyle='#9ab2c6';
      const tick=y(0)-y(options.bounds)>28?options.bounds:extent;
      for(const v of [tick,0,-tick])c.fillText(String(+v.toPrecision(3)),2,y(v)+6);
      for(let i=0;i<5;i++){
        const t=start+(end-start)*i/4;
        c.fillText('+'+pretty((t-start)/3600000)+' h',94+306*i,260);
      }
      c.fillText('z · accepted',74,300);c.fillStyle=colors.downweighted;c.fillText('downweighted',288,300);
      c.fillStyle=colors.rejected;c.fillText('rejected',540,300);
      c.fillStyle=colors.holdout;c.fillText('held out',730,300);c.fillRect(x(s.cutoff),8,2,220);
      let clipped=0;
      for(const r of selected)if(Number.isFinite(r.z)){
        c.fillStyle=colors[r.status];
        if(Math.abs(r.z)>extent){
          clipped++;
          const u=x(r.utc),v=y(r.z);
          c.beginPath();c.moveTo(u-6,v);c.lineTo(u,v-10*Math.sign(r.z));c.lineTo(u+6,v);c.fill();
        }else c.fillRect(x(r.utc)-2,y(r.z)-2,5,5);
      }
      if(clipped){c.fillStyle='#ffca9d';c.fillText(clipped+' outside ±'+pretty(extent)+'σ',960,300)}
      if(row){c.fillStyle='#fff';c.fillRect(x(row.utc),8,1,222);if(Number.isFinite(row.z))c.fillRect(x(row.utc)-5,y(row.z)-5,10,10)}
    }
    function filter(){
      selected=rows.filter(r=>(!station.value||station.value===r.station)&&(!channel.value||channel.value===r.kind)&&(!status.value||status.value===r.status));
      const full=selected.reduce((v,r)=>Math.max(v,Math.abs(r.z??0)),Math.max(options.bounds*1.5,3));
      extent=scale.value==='all'?full:Math.min(full,Math.max(4,options.bounds*2));
      slider.max=Math.max(0,selected.length-1);slider.value=slider.max;slider.disabled=csv.disabled=!selected.length;
      const epochs=selected.filter(r=>Number.isFinite(r.z)).map(r=>r.utc);
      publish.disabled=!(station.value&&channel.value&&epochs.length>=2&&new Set(epochs).size===epochs.length);
      publish.title=publish.disabled?'Select a station and channel with two or more distinct epochs.':'Add the filtered normalized innovations to the scenario';
      draw();
    }
    station.onchange=channel.onchange=status.onchange=scale.onchange=filter;
    slider.oninput=draw;
    canvas.onclick=e=>{
      const px=e.offsetX*1400/canvas.clientWidth,py=e.offsetY*310/canvas.clientHeight;
      let best=Infinity;
      selected.forEach((r,i)=>{
        const d=Math.hypot(px-x(r.utc),py-y(r.z??0));
        if(d<best){slider.value=i;best=d}
      });
      draw();
    };
    filter();
  }
}
