import * as THREE from 'three';
import {gimbalEditor} from './gimbal-editor.mjs';
import {antennaModels,normalizeAntenna,parseAntennaCsv,antennaFields,modelFields} from './rf-antenna.mjs';
import {patternSurface,freePattern} from './rf-antenna-layer.mjs';
import {download} from './studio-plot.mjs';
import {rfExport,rfFrame,propertyRows,radioSource,radioRun} from './rf-export.mjs';
import {clockDefaults} from './pnt-clock.mjs';
import {installedTiming} from './rf-installation.mjs';

const details={
  isotropic:'Ideal 0 dBi reference in every direction. No distinct contour losses.',
  dipole:'Wire along Y. Maximum gain is 2.15 dBi perpendicular to the wire.',
  parabolic:'Circular aperture with uniform illumination. Adjust efficiency and front-to-back rejection.',
  horn:'Uniform rectangular aperture. X and Y set independent beamwidths.',
  helical:'Axial-mode main-lobe estimate. Dimensions use wavelengths at design frequency.',
  array:'Uniform by default. Element weights and coupling change the 3D pattern and all linked budgets. Pitch uses design wavelengths.',
  measured:'Import scalar gain or complex polarized gain. Frequencies beyond the table hold the nearest plane.'
};
const rad=Math.PI/180;
function rowsOf(text,datetime=false){
  return text.trim().split(/\r?\n/).filter(row=>row.trim()).map(row=>row.split(',').map((cell,index)=>{
    const s=cell.trim();
    if(!s)return NaN;
    if(!datetime||index)return Number(s);
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?Z?$/.test(s))return NaN;
    const t=Date.parse(s.endsWith('Z')?s:s+'Z');
    return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s.slice(0,10)?t:NaN;
  }));
}
function preview(canvas,readout){
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,20);
  camera.up.set(0,0,1);
  let renderer,current,az=0,el=0,zoom=1;
  const lines=[];
  for(const r of [.25,.5,.75,1])for(let i=0;i<120;i++)for(const v of [i,i+1])lines.push(r*Math.cos(v*Math.PI/60),r*Math.sin(v*Math.PI/60),0);
  lines.push(-1,0,0,1,0,0,0,-1,0,0,1,0,0,0,-1,0,0,1.12);
  const grid=new THREE.BufferGeometry();
  grid.setAttribute('position',new THREE.Float32BufferAttribute(lines,3));
  scene.add(new THREE.LineSegments(grid,new THREE.LineBasicMaterial({color:0x7cbed8,transparent:true,opacity:.23,depthWrite:false})));
  try{
    renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
  }catch{
    canvas.hidden=true;readout.textContent='3D preview unavailable. See the gain cut below.';
    return {draw(){},reset(){},dispose(){freePattern(scene);}};
  }
  function render(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);
    camera.top=1.1/zoom;camera.right=camera.top*w/h;
    camera.left=-camera.right;camera.bottom=-camera.top;
    camera.position.set(4*Math.cos(az)*Math.cos(el),4*Math.sin(az)*Math.cos(el),4*Math.sin(el));
    camera.lookAt(0,0,0);camera.updateProjectionMatrix();
    renderer.render(scene,camera);
  }
  function reset(){az=-.97;el=.39;zoom=1;render();}
  reset();
  const size=new ResizeObserver(render);size.observe(canvas);
  const ray=new THREE.Raycaster();
  let drag;
  canvas.onpointerdown=e=>{
    drag=[e.clientX,e.clientY,az,el];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onlostpointercapture=()=>{drag=null;};
  canvas.onpointermove=e=>{
    if(drag){
      az=drag[2]+(drag[0]-e.clientX)*.012;
      el=Math.min(1.56,Math.max(-1.56,drag[3]+(e.clientY-drag[1])*.012));
      render();return;
    }
    if(!current)return;
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera({x:2*(e.clientX-rect.left)/rect.width-1,y:1-2*(e.clientY-rect.top)/rect.height},camera);
    const v=ray.intersectObject(current.mesh)[0]?.point;
    readout.textContent=v?'Az '+((360+Math.atan2(v.y,v.x)/rad)%360).toFixed(1)+'° · Off '+(Math.atan2(Math.hypot(v.x,v.y),v.z)/rad).toFixed(1)+
      '° · '+current.read(v).toFixed(2)+' dBi':'Drag to rotate · Hover to read gain';
  };
  canvas.onkeydown=e=>{
    const k=e.key;
    if(!['ArrowRight','ArrowLeft','ArrowDown','ArrowUp','+','-','Home'].includes(k))return;
    e.preventDefault();
    if(k==='Home'){reset();return;}
    az+=k==='ArrowRight' ? .16 : k==='ArrowLeft' ? -.16 : 0;
    el=Math.min(1.56,Math.max(-1.56,el+(k==='ArrowUp' ? .16 : k==='ArrowDown' ? -.16 : 0)));
    zoom=Math.min(3,Math.max(.7,zoom*(k==='+' ? 1.2 : k==='-' ? 1/1.2 : 1)));
    render();
  };
  return {reset,render,draw(data){
    if(current)freePattern(current.object);
    current=data;scene.add(current.object);render();
  },dispose(){
    size.disconnect();freePattern(scene);renderer.dispose();renderer.forceContextLoss();
  }};
}

function drawCut(canvas,{config:p,gain:read,peak},az,f){
  const context=canvas.getContext('2d'),series=[];
  context.setTransform(2,0,0,2,0,0);context.clearRect(0,0,360,135);
  context.lineWidth=.75;context.font='10px monospace';context.fillStyle='#90b3c9';
  for(let i=0;i<=4;i++){
    const y=11+24*i;
    context.textAlign='right';context.fillText((peak-p.spanDb*i/4).toFixed(1),40,y+3);
    context.beginPath();context.moveTo(47,y);context.lineTo(351,y);
    context.strokeStyle='#96c8ec35';context.stroke();
    context.textAlign='center';context.fillText((i*90-180)+'°',49+73*i,124);
  }
  context.beginPath();context.moveTo(199,11);context.lineTo(199,107);
  context.strokeStyle='#bdeaf680';context.stroke();
  context.beginPath();
  for(let i=-720;i<=720;i++){
    const gain=read(f,i<0?az+180:az,Math.abs(i/4));
    series.push([i/4,gain]);
    context.lineTo(199+152*i/720,11+96*Math.min(1,Math.max(0,(peak-gain)/p.spanDb)));
  }
  context.lineWidth=1.45;context.strokeStyle='#71dfd6';context.stroke();
  return series;
}

export function openAntenna(ctx,{parent,id,name,antenna,onSave,onPreview}={}){
  const {el,btn,select,input,graph:g}=ctx;
  const w=ctx.windowFor('antenna',id?'Antenna properties':'Insert antenna','wide');
  w.propertyId=id;
  const owners=Object.fromEntries([...g.objects.values()].filter(n=>n.record||n.point).map(n=>[n.id,n.name]));
  if(!Object.keys(owners).length){
    el(w.body,'p','Add a spacecraft or location to mount an antenna.');
    btn(w.body,'Insert object…',()=>{w.close();ctx.insert();});return;
  }
  const config=normalizeAntenna(antenna),form=el(w.body,'form','','rf-a-form');
  form.onsubmit=e=>e.preventDefault();
  const panel=el(form,'div'),right=el(form,'div','','rf-a-plot');
  const pair=host=>el(host,'div','','sd-pair');
  const title=input(panel,'Antenna name','name',name??'Antenna 1','text',{maxLength:100});
  const owner=select(panel,'Attach to','parent',owners,parent??ctx.selected);
  const model=select(panel,'Pattern model','model',antennaModels,config.model);
  const note=el(panel,'p','','sd-source');
  const fields={},specific=pair(panel);
  function number(host,key){
    const [label,def,min,max,integer]=antennaFields[key];
    const n=fields[key]=input(host,label,key,config[key]??def,'number',{min,max});
    if(integer)n.step='1';
    return n;
  }
  number(specific,'frequencyMHz');
  for(const key of new Set(Object.values(modelFields).flat()))number(specific,key);
  const csv=el(panel,'div');
  const file=input(csv,'Load measured pattern','patternFile','','file',{required:false,accept:'.txt,.csv'});
  const cuts=el(csv,'label','MHz, azimuth °, off-axis °, gain or fields','field');
  const data=el(cuts,'textarea');data.rows=5;data.name='samples';data.spellcheck=false;
  data.value=config.samples?.map(r=>r.join(',')).join('\n')??'';
  data.placeholder='2200,0,0,14\n2200,0,90,-12\n2200,0,180,-25';
  el(csv,'p','After the angles, enter one gain in dBi or four values for Re X, Im X, Re Y, Im Y in √(linear gain). Fields interpolate in the complex plane. Include 0° and 180° and identical angle grids at each frequency.','sd-source');
  function pasteRows(host,caption,key,sample,datetime=false){
    const label=el(host,'label',caption,'field');
    const ta=el(label,'textarea');ta.rows=4;ta.name=key;ta.spellcheck=false;
    ta.value=config[key]?.map(row=>row.map((v,i)=>datetime&&i===0?new Date(v).toISOString():v).join(',')).join('\n')??'';
    ta.placeholder=sample;
    const source=input(host,'Load '+caption.toLowerCase()+' CSV',key+'File','','file',{required:false,accept:'.txt,.csv'});
    source.onchange=async()=>{
      const part=source.files[0];if(!part)return;
      try{
        if(part.size>2*1024*1024)throw Error('Choose a CSV file smaller than 2 MB.');
        ta.value=(await part.text()).trim().replace(/^(?:x|col|az|date|utc|time)[^\r\n]*\r?\n/i,'');update();
      }catch(e){w.notice.textContent=e.message;}
    };
    return ta;
  }
  const weightsBox=el(panel,'details');
  el(weightsBox,'summary','Element weights and coupling');
  const weights=pasteRows(weightsBox,'X, Y, amplitude, phase °','weights','0,0,0.8,15\n1,0,1,-12');
  el(weightsBox,'p','Element indices start at 0. Unlisted elements use unit amplitude and zero phase offset. Loaded weights support up to 1,024 elements. The total excitation power is normalized.','sd-source');
  const related=pair(weightsBox);
  const couplingGain=input(related,'Coupling · amplitude','couplingGain',config.coupling?.[0]??0,'number',{min:0,max:1});
  const couplingPhase=input(related,'Coupling · phase °','couplingPhase',config.coupling?.[1]??0,'number',{min:-360,max:360});
  el(weightsBox,'p','Each of up to four adjacent elements contributes this fraction of its complex voltage. This first-order coupling approximation is optional.','sd-source');
  file.onchange=async()=>{
    const f=file.files[0];if(!f)return;
    try{
      if(f.size>4*1024*1024)throw Error('Use a pattern file up to 4 MB.');
      const text=await f.text();parseAntennaCsv(text);data.value=text;update();
    }catch(e){w.notice.textContent=e.message;}
  };
  const polar=pair(panel),pol=select(polar,'Polarization','polarization',{linear:'Linear',rhcp:'Right circular',lhcp:'Left circular'},config.polarization);
  number(polar,'tiltDeg');
  const fieldNote=el(panel,'p','Complex fields supply their own polarization. +X and +Y refer to a common transverse link basis. Polarization tilt and mount roll rotate the field.','sd-source');
  const aim=el(panel,'details');el(aim,'summary','Mount and pointing');
  const law=select(aim,'Aim','law',{local:'Local axis',track:'Track link partner'},config.law);
  const mounting=pair(aim);
  for(const k of ['mountAzDeg','mountOffDeg','rollDeg'])number(mounting,k);
  const maxTrack=input(mounting,'Tracking limit · °','trackLimitDeg',config.trackLimitDeg??180,'number',{min:0,max:180});
  const mountFrame=select(aim,'Spacecraft reference','mountFrame',{local:'Local · LVLH',bus:'Realized spacecraft bus'},config.mountFrame??'local');
  const limits=pair(aim);
  const rate=input(limits,'Maximum rate · °/s','rateDegS',config.rateDegS??0,'number',{min:0});
  const acceleration=input(limits,'Maximum acceleration · °/s²','acceleration',config.acceleration??0,'number',{min:0});
  const step=input(limits,'Integration step · s','stepSeconds',config.stepSeconds??1,'number',{min:.001});
  const slewEpoch=date(limits,'slewEpoch','Initialize at UTC',config.slewEpoch??ctx.project.start);
  el(aim,'p','Zero disables a limit. Continuous drives start at their first command. Scheduled drives start parked. Each linked path has its own tracking history.','sd-source');
  const mechanism=gimbalEditor(ctx,aim,config,owner);
  const mountNote=el(aim,'p','','sd-source');
  const history=pasteRows(aim,'UTC, azimuth °, tilt °, roll °','mountHistory','2026-10-20T02:00:00Z,2,1,0\n2026-10-20T02:15:00Z,8,5,5',true);
  const deck=el(panel,'details');el(deck,'summary','Shared installation & oscillator');
  const shared=select(deck,'Equipment source','sharedMode',{off:'Pattern only',on:'Shared LVLH installation'},config.installation?'on':'off');
  const dataBox=el(deck,'div'),d=config.installation??{};
  el(dataBox,'p','Use Local axis with no pointing history. RF links use this phase centre and mean clock. Choose this installation in PNT or Mission engineering to reuse its pattern, oscillator and time calibration.','sd-source');
  const coordinates=pair(dataBox),vectors={};
  for(const [k,name] of [['mountM','LVLH mount'],['pcoM','Antenna PCO']]){
    vectors[k]=['X','Y','Z'].map((axis,i)=>input(coordinates,name+' '+axis+' · m',k+i,d[k]?.[i]??0,'number'));
  }
  el(dataBox,'p','Mount X is forward, Y is opposite orbit normal and Z is nadir. The phase-centre offset (PCO) is expressed in the rotated antenna frame.','sd-source');
  const dates=pair(dataBox);
  function date(parent,key,label,time){
    const f=input(parent,label,key,time==null?'':new Date(time).toISOString().slice(0,-1),'datetime-local',{required:false});
    f.step='0.001';return f;
  }
  const epoch=date(dates,'referenceEpoch','Reference UTC',d.epochMs??ctx.project.start);
  const frequencyRef=input(dates,'Reference · MHz','referenceMHz',d.referenceMHz??10,'number');
  const clock={};
  const names={biasNs:'Bias · ns',offsetPpb:'Offset · ppb',agingPpbDay:'Aging · ppb/day',phaseSigmaNs:'Initial time σ · ns',
    frequencySigmaPpb:'Initial rate σ · ppb',whitePpb:'White FM · ppb',walkPpb:'Walk FM · ppb',tauS:'Allan τ · s',gateS:'Readout gate · s',seed:'Noise seed'};
  for(const [key,caption] of Object.entries(names))clock[key]=input(dates,caption,'osc-'+key,d.oscillator?.[key]??clockDefaults[key],'number');
  const calibration=input(dataBox,'Timing calibration source','calibrationSource',d.source??'','text',{required:false,maxLength:240});
  const validity=pair(dataBox);
  const start=date(validity,'validFrom','Valid from UTC',d.startMs),end=date(validity,'validTo','Valid through UTC',d.endMs);
  const delay=pasteRows(dataBox,'Elapsed s, measured ns, correction ns','instrumentDelays','0,8,7.8\n3600,9,8.4');
  delay.value=d.delay?.map(r=>r.join(',')).join('\n')??'';
  el(dataBox,'p','Seconds from reference UTC. One row sets a constant. Multiple rows interpolate linearly. Blank validity means assumed calibration. Outside sample or validity coverage the applied correction is zero.','sd-source');
  const validityText=el(dataBox,'p','','sd-source');
  el(aim,'p','A pointing history replaces the static mount rotation. Angles interpolate between UTC samples and hold at the endpoints. With tracking, angles apply after the tracking limit.','sd-source');
  const installed=el(panel,'details');el(installed,'summary','Installed pattern and source');
  const provenance=input(installed,'Source or calibration reference','antennaSource',config.provenance??'','text',{required:false,maxLength:240});
  const shadows=pasteRows(installed,'Az start / end °, tilt start / end °, loss dB','shadows','350,10,10,90,20\n0,360,150,180,35');
  el(installed,'p','Use five comma-separated values per sector in antenna coordinates. Azimuth wraps from 360° to 0°. Overlapping sectors add their losses. Leave blank for an unobstructed pattern.','sd-source');
  const look=el(panel,'details');el(look,'summary','Globe display and contours');
  const viz=pair(look);
  for(const k of ['scaleKm','spanDb'])number(viz,k);
  const levels=input(look,'Contour losses below peak · dB','contoursDb',config.contoursDb.join(', '));
  function toggle(k,label){
    const l=el(look,'label','','rf-a-check'),box=el(l,'input');box.type='checkbox';box.checked=config[k];box.name=k;
    el(l,'span',label);return box;
  }
  const showPattern=toggle('showPattern','Show 3D pattern'),showContours=toggle('showContours','Project contours from spacecraft');
  el(look,'p','Radius scales the drawing only. Ground projection uses the WGS84 ellipsoid.','sd-source');
  const head=el(right,'div','','rf-a-title'),heading=el(head,'strong'),value=el(head,'span');
  const stage=el(right,'canvas','','rf-a-view');stage.tabIndex=0;
  stage.setAttribute('aria-label','3D antenna pattern. Use arrow keys to rotate, plus and minus to zoom, Home to reset.');
  const bar=el(right,'div','','rf-a-scale'),low=el(bar,'small');el(bar,'i');const high=el(bar,'small');
  const row=el(right,'div','','sd-actions'),readout=el(row,'span','Drag to rotate · Hover to read gain','sd-source');
  const renderer=preview(stage,readout);
  btn(row,'Reset view',renderer.reset);
  const plot=el(right,'canvas','','rf-a-cut');plot.width=720;plot.height=270;plot.setAttribute('aria-label','Gain versus signed off-axis angle');
  const slice=el(right,'div','','sd-actions');
  const previewMHz=input(slice,'Preview · MHz','previewMHz','','number',{min:.001,max:1e6,required:false,placeholder:'Design'});
  const cut=input(slice,'Cut azimuth · °','cut',0,'number',{min:-360,max:360});
  let series,last,queued,frequency,manifest;
  const project=ctx.project;
  radioSource(right,()=>manifest,ctx);
  function repaintCut(){
    if(last&&cut.checkValidity()){
      series=drawCut(plot,last,cut.valueAsNumber,frequency);
      manifest=radioRun(project,'antenna',{antenna:last.config,frequencyMHz:frequency,cutAzimuthDeg:cut.valueAsNumber},[],[id,owner.value]);
    }
  }
  btn(slice,'Save cut CSV',()=>{
    update();
    if(!last||!cut.reportValidity())return;
    download('frequency_MHz,azimuth_deg,signed_angle_deg,gain_dBi\r\n'+series.map(r=>[frequency,cut.valueAsNumber,...r].join(',')).join('\r\n'),'antenna-cut-'+manifest.revision+'.csv','text/csv');
  });
  function proposal(){
    update();
    if(!last)throw Error(w.notice.textContent||'Check antenna inputs first.');
    return last;
  }
  rfExport(right,'Antenna',{
    cut:{label:'Gain cut · data and plot',source:()=>{
      proposal();
      if(!cut.reportValidity())throw Error('Enter a valid cut azimuth.');
      return {rows:[['frequency_MHz','azimuth_deg','signed_angle_deg','gain_dBi'],...series.map(r=>[frequency,cut.valueAsNumber,...r])],
        visual:rfFrame(plot,title.value+' · '+frequency+' MHz','Gain · dBi vs signed off-axis angle · °   /   Azimuth '+cut.value+'°')};
    }},
    pattern:{label:'3D pattern · mesh and image',source:()=>{
      const surface=proposal();
      renderer.render?.();
      return {rows:{header:['frequency_MHz','azimuth_deg','off_axis_deg','gain_dBi'],...surface.samples},
        visual:rfFrame(stage,title.value+' · '+frequency+' MHz',heading.textContent+' · '+low.textContent+' to '+high.textContent)};
    }},
    antenna:{label:'Antenna properties',source:()=>({rows:propertyRows({name:title.value,parent:owner.value,...proposal().config})})}
  });
  const caution=el(right,'p','','sd-source');
  const footer=el(form,'div','','sd-actions rf-a-actions');
  const mark=el(footer,'span','','sd-source');
  btn(footer,'Cancel',w.close);
  function proposalValue(){
    if(ctx.graph!==g)throw Error('The scenario changed. Reopen this antenna.');
    const proposed=read(),label=title.value.trim();
    if(!label)throw Error('Enter an antenna name.');
    return {parent:owner.value,name:label,antenna:proposed};
  }
  if(onPreview)btn(footer,'Show script',()=>onPreview(proposalValue()));
  const save=btn(footer,id?'Apply changes':'Insert antenna',async()=>{
    const value=proposalValue();
    save.disabled=true;
    try{await onSave(value);w.close();}
    finally{save.disabled=false;}
  },'primary');
  function read(){
    const draft={model:model.value,law:law.value,polarization:pol.value,showPattern:showPattern.checked,showContours:showContours.checked,
      contoursDb:levels.value.split(',').map(s=>s.trim()?Number(s):NaN)};
    for(const [k,n] of Object.entries(fields))if(!n.disabled)draft[k]=n.valueAsNumber;
    if(model.value==='measured')draft.samples=parseAntennaCsv(data.value);
    if(model.value==='array'){
      draft.weights=rowsOf(weights.value);
      draft.coupling=[couplingGain.valueAsNumber,couplingPhase.valueAsNumber];
    }
    draft.mountHistory=rowsOf(history.value,true);
    draft.shadows=rowsOf(shadows.value);
    draft.provenance=provenance.value;
    if(shared.value==='on'){
      if(!g.objects.get(owner.value)?.record)throw Error('Choose a spacecraft for a shared installation.');
      const numbers=fields=>fields.map(f=>f.valueAsNumber);
      draft.installation={mountM:numbers(vectors.mountM),pcoM:numbers(vectors.pcoM),referenceMHz:frequencyRef.valueAsNumber,
        epochMs:epoch.valueAsNumber,oscillator:Object.fromEntries(Object.entries(clock).map(([k,f])=>[k,f.valueAsNumber])),
        delay:rowsOf(delay.value),source:calibration.value,startMs:start.value?start.valueAsNumber:null,endMs:end.value?end.valueAsNumber:null};
    }
    if(mountFrame.value==='bus'&&g.objects.get(owner.value)?.record)draft.mountFrame='bus';
    Object.assign(draft,mechanism.read());
    if(draft.mountModel==='joints'||rate.valueAsNumber||acceleration.valueAsNumber)Object.assign(draft,{rateDegS:rate.valueAsNumber,
      acceleration:acceleration.valueAsNumber,stepSeconds:step.valueAsNumber,slewEpoch:slewEpoch.valueAsNumber});
    if(law.value==='track'&&maxTrack.valueAsNumber!==180)draft.trackLimitDeg=maxTrack.valueAsNumber;
    return normalizeAntenna(draft);
  }
  function update(){
    clearTimeout(queued);
    visibility();
    try{
      const p=read();
      if(p.installation){
        const cal=installedTiming(p.installation,ctx.project.start);
        validityText.textContent='At scenario start · '+cal.status+' · '+cal.residualNs.toPrecision(4)+' ns residual';
      }
      if(!title.value.trim())throw Error('Enter an antenna name.');
      if(!previewMHz.checkValidity())throw Error('Preview frequency must be between 0.001 and 1,000,000 MHz. Clear it to use design frequency.');
      frequency=previewMHz.value?previewMHz.valueAsNumber:p.frequencyMHz;
      const surface=patternSurface(p,frequency);
      last=surface;
      const {peak}=surface;
      renderer.draw(surface);repaintCut();
      heading.textContent=antennaModels[p.model];value.textContent=frequency+' MHz';
      low.textContent=(peak-p.spanDb).toFixed(1);high.textContent=peak.toFixed(1)+' dBi';
      const direct=surface.gain(frequency,0,0);
      mark.textContent='Boresight '+direct.toFixed(2)+' dBi · Peak '+peak.toFixed(2)+' dBi';
      const c=p.circumference*frequency/p.frequencyMHz;
      caution.textContent=p.model==='helical'&&(c<.75||c>4/3)?'Outside the axial-mode design range. Interpret the result as an extrapolation.':
        p.samples&&(frequency<p.samples[0][0]||frequency>p.samples.at(-1)[0])?'Beyond the measured frequencies. The preview holds the nearest frequency slice.':
        'Preview and cut controls only affect this plot. Clear preview frequency to use the design value. Peak and contours use angular samples.';
      w.notice.textContent='';save.disabled=false;right.classList.remove('rf-a-invalid');
    }catch(e){
      save.disabled=true;w.notice.textContent=e.message;
      mark.textContent='Preview paused';last=null;right.classList.add('rf-a-invalid');
    }
  }
  function visibility(){
    dataBox.hidden=shared.value!=='on';
    const enabled=modelFields[model.value];
    note.textContent=details[model.value];
    csv.hidden=model.value!=='measured';
    for(const k of new Set(Object.values(modelFields).flat()))fields[k].parentNode.hidden=fields[k].disabled=!enabled.includes(k);
    weightsBox.hidden=model.value!=='array';
    const complex=!csv.hidden&&data.value.trim().split(/\r?\n/).at(-1).split(',').length===7;
    fieldNote.hidden=!complex;
    pol.parentNode.hidden=pol.disabled=complex;
    fields.tiltDeg.parentNode.hidden=fields.tiltDeg.disabled=!complex&&pol.value!=='linear';
    maxTrack.parentNode.hidden=law.value!=='track';
    mountFrame.parentNode.hidden=!g.objects.get(owner.value)?.record;
    step.parentNode.hidden=slewEpoch.parentNode.hidden=!mechanism.update()&&!rate.valueAsNumber&&!acceleration.valueAsNumber;
    const sat=!!g.objects.get(owner.value)?.record;
    showContours.parentNode.hidden=!sat;
    mountNote.textContent=(sat&&mountFrame.value==='bus'?'Follows spacecraft +Z and +X including spacecraft slew limits.':sat?'Local +Z points to nadir. Azimuth runs from along track toward negative orbit normal.':
      g.objects.get(owner.value)?.point?.geometry?.kind==='route'?'Local +Z is deck-up. Azimuth runs from forward to right. Edit pose and phase center in the route properties.':
      'Local +Z points to zenith. Azimuth runs from north through east.')+
      (law.value==='track'?' The mount rotates toward the other endpoint when linked.':'')+' Tilt and then roll apply in this frame.';
  }
  form.oninput=e=>{
    if(e.target===cut)return repaintCut();
    if(e.target.type==='file')return;
    if(e.target===model&&model.value==='helical')pol.value='rhcp';
    visibility();save.disabled=true;last=null;clearTimeout(queued);queued=setTimeout(update,55);
  };
  const observer=new MutationObserver(()=>{
    if(w.shell.isConnected&&form.isConnected)return;
    observer.disconnect();clearTimeout(queued);renderer.dispose();
  });
  observer.observe(ctx.root,{childList:true});observer.observe(w.shell,{childList:true});
  visibility();update();title.select();return w;
}
