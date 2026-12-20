import {antennaPlacement,hardwareFields,normalizeHardware} from './pnt-hardware.mjs';
import {deckAntenna} from './rf-antenna.mjs';
import {installationNode} from './rf-installation.mjs';
import {antennaModels,antennaFields,modelFields,normalizeAntenna,prepareAntenna,parseAntennaCsv} from './rf-antenna.mjs';
import {parseAttitude} from './attitude-history.mjs';

const faces=[
  ['Zenith',0,0,[0,0,.16]],['Nadir',0,180,[0,0,-.16]],
  ['Side +X',0,90,[.16,0,0]],['Side −X',180,90,[-.16,0,0]],
  ['Side +Y',90,90,[0,.16,0]],['Side −Y',-90,90,[0,-.16,0]]
];
const layouts={zenith:[0],nadir:[1],side:[2],dual:[0,1],diversity:[0,1,2,3,4,5]};
const layoutNames={zenith:'Zenith',nadir:'Nadir',side:'Side +X',dual:'Dual ±Z',diversity:'Diversity ×6'};

// Only replace the aperture layout. Keep the shared receiver, outage schedule and bus geometry.
export function presetLayout(layout,hardware=normalizeHardware()){
  if(!Object.hasOwn(layouts,layout))throw Error('Unknown PNT antenna layout.');
  hardware.antennas=layouts[layout].map(i=>{
    const [name,mountAzDeg,mountOffDeg,mountM]=faces[i],a=normalizeHardware().antennas[0];
    Object.assign(a.pattern,{mountAzDeg,mountOffDeg});
    return {...a,name,mountM:[...mountM]};
  });
  hardware.enabled=true;
  return hardware;
}

const modes={studio:'Studio · platform attitude',lvlh:'LVLH · zenith',local:'Local · east, north, up',
  solar:'Solar · −Z to Sun',inertial:'Inertial hold',tumble:'Constant body rates',
  file:'PNT attitude · CSV',systems:'Spacecraft systems · CSV'};
const calibration={full:'Full · mount, PCO & delays',mount:'Mount lever arm only',none:'None · uncorrected'};
const uiByStudy=new WeakMap();
const axes=['X','Y','Z'];
const gold='#ffce8c',blue='#7fdaef',muted='#8aa8bd';

function svg(host,width,height,label){
  host.replaceChildren();
  const node=(parent,tag,attrs,text)=>{
    const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    if(text!=null)e.textContent=text;
    parent.append(e);return e;
  };
  const root=node(host,'svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':label});
  return (tag,attrs,text)=>node(root,tag,attrs,text);
}

// Orthographic view in the receiver body frame. Use actual offsets and blockers,
// with a fixed display length for boresights so even co-located feeds are visible.
function drawMounts(host,hardware,ui){
  const {antennas,boxes}=hardware;
  const draw=svg(host,300,226,'Receiver mounts and phase centers in body axes. Gold highlights '+antennas[ui.index].name+'.');
  const views={iso:([x,y,z])=>[.8*x+.6*y,.36*x-.48*y-.8*z],
    xy:([x,y])=>[x,-y],xz:([x,,z])=>[x,-z],yz:([,y,z])=>[y,-z]};
  const project=views[ui.view];
  const placements=antennas.map(antennaPlacement);
  const obstacles=boxes.slice(0,256).filter(b=>b.length===6&&b.every(x=>Number.isFinite(x)&&Math.abs(x)<=10000)).map(b=>
    Array.from({length:8},(_,i)=>axes.map((_,k)=>b[k+(i&(1<<k)?3:0)])));
  let radius=0;
  for(const v of [...obstacles.flat(),...antennas.map(a=>a.mountM),...placements.map(p=>p.offsetM)])
    if(v.every(Number.isFinite))radius=Math.max(radius,Math.hypot(...v));
  const scale=66/(radius>1e-10?radius:.16);
  const screen=v=>project(v).map((x,j)=>(j?113:150)+x*scale);
  function line([x1,y1],[x2,y2],stroke,width=1,dash=''){
    draw('line',{x1,y1,x2,y2,stroke,'stroke-width':width,'stroke-dasharray':dash});
  }
  for(const [i,k] of axes.entries()){
    const v=axes.map((_,j)=>i===j?1:0),[u,w]=project(v);
    if(!u&&!w)continue;
    const length=107/Math.hypot(u,w);
    line([150-u*86,113-w*86],[150+u*(length-10),113+w*(length-10)],'#446179',1,'3 3');
    draw('text',{x:150+u*length,y:117+w*length,fill:muted,'text-anchor':u?'start':'middle'},'+'+k);
  }
  const edges=[];
  for(const box of obstacles){
    const corners=box.map(screen);
    for(const [i,v] of corners.entries())for(const bit of [1,2,4])
      if(!(i&bit))edges.push('M'+v+'L'+corners[i|bit]);
  }
  if(edges.length)draw('path',{d:edges.join(''),stroke:'#ce837a','stroke-width':1.1,fill:'none'});
  draw('circle',{cx:150,cy:113,r:3,fill:'#c5d8e7'});
  const order=antennas.map((_,i)=>i).filter(i=>i!==ui.index).concat(ui.index);
  for(const i of order){
    const a=antennas[i],{offsetM,axes:basis}=placements[i];
    if(![...a.mountM,...offsetM,...basis.flat()].every(Number.isFinite))continue;
    const color=!a.enabled?'#6b8193':i===ui.index?gold:blue;
    const start=screen(a.mountM),[x,y]=screen(offsetM),[u,v]=project(basis[2]);
    const end=[x+31*u,y+31*v],angle=Math.atan2(v,u);
    line([150,113],start,color,1,'3 2');
    line(start,[x,y],color,1.5);
    draw('circle',{cx:start[0],cy:start[1],r:4,fill:'#0b1c2b',stroke:color,'stroke-width':1.6});
    draw('circle',{cx:x,cy:y,r:2.2,fill:color});
    if(Math.hypot(u,v)<.03)continue;
    line([x,y],end,color,i===ui.index?2.3:1.6);
    for(const t of [-.5,.5])line(end,[end[0]-6*Math.cos(angle+t),end[1]-6*Math.sin(angle+t)],color,1.8);
  }
  const span=10**Math.floor(Math.log10(65/scale));
  const meters=span*(span*5*scale<=65?5:span*2*scale<=65?2:1);
  line([10,214],[10+meters*scale,214],muted);
  for(const x of [10,10+meters*scale])line([x,211],[x,217],muted);
  draw('text',{x:10,y:206,fill:muted},Number(meters.toPrecision(3))+' m');
  draw('text',{x:290,y:217,'text-anchor':'end',fill:gold},'Body frame');
}

function drawGain(host,pattern,carrier){
  try{
    if(!(carrier>0))throw Error('Set a positive carrier frequency under GNSS.');
    const {read}=prepareAntenna(pattern);
    const cut=Array.from({length:361},(_,i)=>read(carrier,i<180?180:0,Math.abs(i-180)));
    const top=Math.ceil(Math.max(...cut)/5)*5;
    const draw=svg(host,600,131,'Installed gain in dBi through the antenna X–Z plane at '+carrier+' MHz.');
    for(let i=0;i<5;i++){
      const y=12+22*i,x=50+132*i;
      draw('text',{x:41,y:y+4,'text-anchor':'end',fill:muted},top-10*i);
      draw('text',{x,y:122,'text-anchor':'middle',fill:muted},(i-2)*90+'°');
      draw('path',{d:'M50 '+y+'H578 M'+x+' 12V100',stroke:'#284157'});
    }
    const points=cut.map((g,i)=>[50+528*i/360,12+2.2*Math.min(40,top-g)].join(',')).join(' ');
    draw('polyline',{points,stroke:blue,'stroke-width':1.6,fill:'none'});
  }catch(e){host.textContent=e.message;}
}

export function mountEditor({ctx,body,study,objects,edited,redraw,note}){
  const {el,btn,select,input}=ctx,{hardware:h,pose}=study;
  const ui=uiByStudy.get(study)??{index:0,view:'iso',open:new Set()};
  uiByStudy.set(study,ui);
  ui.index=Math.min(ui.index,h.antennas.length-1);
  const a=h.antennas[ui.index],p=a.pattern;
  const root=el(body,'div','','pnt-mount');
  const row=host=>el(host,'div','','rd-flex');
  const grid=(host,n=3)=>el(host,'div','','rd-grid'+(n===2?' rd-two':''));
  const hint=(host,text)=>el(host,'p',text,'rd-hint');
  const title=(host,text)=>el(host,'h3',text);
  let sketch,chart,undo,picker,boxKey,source,inside;
  const caption=(v,i)=>(i+1)+' · '+v.name+(v.enabled?'':' (off)');
  function update(name=''){
    if(sketch&&(!name||/^(antenna_|pattern_(mount|roll)|hardware_boxes)/.test(name))){
      drawMounts(sketch,h,ui);boxKey.hidden=!h.boxes.length;
      inside.hidden=!h.boxes.some(b=>b.length===6&&b.every(Number.isFinite)&&
        a.mountM.every((x,i)=>Number.isFinite(x)&&x>b[i]&&x<b[i+3]));
    }
    if(chart&&chart.closest('details').open&&(!name||/^pattern_(?!mount|roll|provenance)/.test(name)))
      drawGain(chart,p,study.gnss.carrierMHz);
  }
  function refresh(){
    const host=body.parentElement,scroll=host.scrollTop;
    const name=document.activeElement?.name;
    redraw();host.scrollTop=scroll;
    if(name)Array.from(body.querySelectorAll('[name]')).find(f=>f.name===name)?.focus({preventScroll:true});
  }
  function changed(rebuild=false,name=''){
    ui.undo=null;if(undo)undo.hidden=true;
    edited();
    if(rebuild)refresh();
    else {
      if(name==='antenna_name')picker.options[ui.index].textContent=caption(a,ui.index);
      update(name);
    }
  }
  function section(id,label,render){
    const d=el(root,'details');d.dataset.section=id;el(d,'summary',label);
    const content=el(d,'div','','pnt-mount-section');
    d.open=ui.open.has(id);
    if(d.open)render(content);
    d.ontoggle=()=>{
      if(!d.isConnected)return;
      if(d.open){
        ui.open.add(id);
        if(!content.childNodes.length)render(content);
        if(id==='pattern')update('pattern_model');
      }else ui.open.delete(id);
    };
  }
  function choose(host,label,name,obj,key,options,after){
    const f=select(host,label,name,options,obj[key]);
    f.onchange=()=>{obj[key]=f.value;after?.();changed(true);};
    return f;
  }
  function scalar(host,obj,key,name,label,min,max,integer=false,fallback=''){
    const f=input(host,label,name,obj[key]??fallback,'number',{min,max});
    if(integer)f.step='1';
    f.oninput=()=>{
      obj[key]=Number.isFinite(f.valueAsNumber)?f.valueAsNumber:'';
      if(name.startsWith('pattern_coupling_'))p.coupling=obj;
      changed(false,name);
    };
    return f;
  }
  function fieldList(host,obj,keys,map,prefix){
    for(const key of keys){
      const [label,def,min,max,integer]=map[key];
      scalar(host,obj,key,prefix+key,label,min,max,integer,def);
    }
  }
  function vector(host,key,label,limit){
    const parent=grid(host);
    axes.forEach((axis,i)=>scalar(parent,a[key],i,'antenna_'+key+'_'+i,label+' '+axis+' · m',-limit,limit));
  }
  function csv(host,obj,key,name,label,placeholder,info){
    const area=el(host,'div','','rd-area'),head=row(area);
    const l=el(head,'label',label),status=el(head,'small');
    const file=el(head,'input');file.type='file';file.name=name+'File';file.hidden=true;file.accept='.csv,.txt';
    btn(head,'Load CSV…',()=>file.click()).setAttribute('aria-label','Load '+label);
    const f=el(area,'textarea');f.id='pnt-'+name;l.htmlFor=f.id;f.name=name;f.spellcheck=false;
    const attitude=key==='csv',pattern=key==='samples';
    f.rows=attitude||pattern?5:2;f.placeholder=placeholder;
    f.value=attitude?obj[key]??'':obj[key]?.map(r=>r.join(',')).join('\n')??'';
    hint(area,info);
    function read(text){
      if(attitude)return text;
      const lines=text.trim().split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
      if(/^(?:frequency|mhz|az|off|start|x|col|angle|time|theta)/i.test(lines[0]))lines.shift();
      return lines.map(line=>line.split(',').map(s=>s.trim()&&Number.isFinite(+s)?+s:s.trim()));
    }
    const report=(text,bad=false)=>{status.textContent=text;status.classList.toggle('rd-warn',bad);};
    function verify(text,rows){
      if(attitude)return parseAttitude(text).rows.length;
      if(pattern)return parseAntennaCsv(text).length;
      if(obj===a)normalizeHardware({antennas:[{[key]:rows}]});
      else if(obj===h)normalizeHardware({[key]:rows});
      else if(key==='shadows')normalizeAntenna({shadows:rows});
      else if(key==='weights')normalizeAntenna({...p,weights:rows});
      return rows.length;
    }
    function validate(){
      try{
        const length=verify(f.value,obj[key]??[]);
        report(length?length+(length===1?' row':' rows'):'');
      }catch(e){report(e.message,true);}
    }
    f.oninput=()=>{
      obj[key]=read(f.value);report('');
      if(pattern&&p.provenance==='Illustrative RHCP patch')p.provenance=source.value='';
      changed(false,name);
    };
    f.onchange=validate;
    file.onchange=async()=>{
      const source=file.files[0];if(!source)return;
      file.value='';
      try{
        if(source.size>4000000)throw Error('Choose a CSV file up to 4 MB.');
        const text=await source.text();if(!f.isConnected)return;
        verify(text,read(text));
        f.value=text.trim();f.oninput();validate();note('Loaded '+label+' from CSV.');
      }catch(e){note(e.message,true);}
    };
    validate();
  }

  const receiver=objects.get(study.receiver);
  const top=grid(root);
  if(study.installationId){
    try{
      const node=installationNode(ctx.project,study.installationId,study.receiver);
      const antenna=normalizeHardware({antennas:[deckAntenna(node)]}).antennas[0];
      choose(top,'Solution corrections','calibration',study,'calibration',calibration);
      const plot=el(root,'div','','pnt-mount-sketch');
      drawMounts(plot,{...h,antennas:[antenna]},{index:0,view:ui.view});
      const phase=antennaPlacement(antenna).offsetM;
      hint(root,'Shared LVLH phase centre in deck axes · '+phase.map(v=>v.toFixed(5)).join(', ')+' m. Edit antenna geometry and clock in RF antenna properties.');
    }catch(e){hint(root,e.message);}
  }else{
  const mode=select(top,'GNSS receiver','hardware_mode',{geometry:'Geometry only',mounted:'Mounted antennas'},h.enabled?'mounted':'geometry');
  mode.onchange=()=>{h.enabled=mode.value==='mounted';changed(true);};
  const attitude=choose(top,'Platform attitude','pose_mode',pose,'mode',modes,()=>{
    if(['tumble','file','systems'].includes(pose.mode))ui.open.add('pose');
  });
  const corrections=choose(top,'Solution corrections','calibration',study,'calibration',calibration);
  attitude.disabled=corrections.disabled=!h.enabled;
  if(study.source==='off')el(root,'div','GNSS is off. Select navigation signals under GNSS to use these settings.','rd-check rd-warn');
  if(!h.enabled){
    hint(root,'Geometry only uses the GNSS elevation mask and Earth visibility. Choose Mounted antennas to model attitude, blockage, received power and phase centers. Your mount settings are retained.');
    return;
  }
  const lvlh=receiver.record?'+X along-track, +Y orbit normal, +Z radial zenith.':'+X east, +Y north, +Z up.';
  const frame={studio:receiver.record?'Body axes use Studio +X, −Y, −Z.':lvlh,
    lvlh,local:'+X east, +Y north, +Z up.',solar:'−Z toward the Sun. +X follows projected forward motion or east.',
    inertial:'Initial LVLH or local frame held in J2000.',tumble:'Initial LVLH or local frame rotates at the specified body rates.',
    file:'Active rotation from the PNT body to TEME.',systems:'Studio body to TEME with +Y and +Z reversed for PNT.'};
  hint(root,receiver.name+'  /  '+frame[pose.mode]+'  /  GNSS mask '+study.gnss.maskDeg+'° at '+study.gnss.carrierMHz+' MHz.');
  section('pose','Attitude biases'+(pose.mode==='tumble'?' & body rates':['systems','file'].includes(pose.mode)?' & quaternion history':''),host=>{
    const biases=grid(host);
    for(const [key,label] of [['yawDeg','Yaw Z'],['pitchDeg','Pitch Y'],['rollDeg','Roll X']])
      scalar(biases,pose,key,'pose_'+key,label+' · °',-360,360);
    hint(host,(pose.mode==='studio'&&receiver.record?'Studio follows the platform law or mission sequence. ':'')+
      'Intrinsic yaw, pitch and roll apply in that order to the selected attitude.');
    if(pose.mode==='tumble'){
      const rates=grid(host);
      for(const k of axes)scalar(rates,pose,'rate'+k+'DegS','pose_rate'+k+'DegS','Body rate '+k+' · °/s',-3600,3600);
      hint(host,'Set a constant rotation vector in body coordinates. Shorten the study step to resolve fast rotations.');
    }
    if(['file','systems'].includes(pose.mode))csv(host,pose,'csv','pose_csv','Elapsed seconds or UTC, qx, qy, qz, qw',
      'seconds,qx,qy,qz,qw\n0,0,0,0,1\n14400,0,0,0,1',
      'Cover the full run with increasing seconds from study start or ISO timestamps ending in Z. Use unit quaternions with the scalar last.');
  });

  const bar=row(root);
  el(bar,'small','Replace layout');
  for(const [key,label] of Object.entries(layoutNames)){
    const button=btn(bar,label,()=>{
      ui.undo={antennas:h.antennas,index:ui.index};
      presetLayout(key,h);ui.index=0;
      edited();refresh();
      note('Installed '+layoutNames[key]+' at 0.16 m. Adjust offsets for your platform.');
    });
    button.dataset.layout=key;
    button.title='Replace antennas with '+layouts[key].map(i=>faces[i][0]).join(', ')+' · 0.16 m from the origin';
  }
  undo=btn(bar,'Undo layout',()=>{h.antennas=ui.undo.antennas;ui.index=ui.undo.index;changed(true);note('Previous antenna layout restored.');});
  undo.hidden=!ui.undo;
  const panel=el(root,'div','','pnt-mount-panel');
  const figure=el(panel,'div','','pnt-mount-view');
  const views=row(figure);
  for(const [value,label] of Object.entries({iso:'3D',xy:'XY',xz:'XZ',yz:'YZ'})){
    const b=btn(views,label,()=>{
      ui.view=value;
      for(const v of views.children)v.setAttribute('aria-pressed',String(v===b));
      drawMounts(sketch,h,ui);
    });
    b.setAttribute('aria-pressed',String(value===ui.view));
  }
  sketch=el(figure,'div','','pnt-mount-sketch');
  const legend=el(figure,'div','','pnt-mount-key');
  el(legend,'span','○ Mount');el(legend,'span','• Phase center');el(legend,'span','→ Boresight');
  boxKey=el(legend,'span','□ Blocker','pnt-box-key');
  const editor=el(panel,'div');
  const list=row(editor);
  picker=select(list,'Antenna','antenna_index',Object.fromEntries(h.antennas.map((v,i)=>[i,caption(v,i)])),ui.index);
  picker.parentNode.classList.add('pnt-grow');
  picker.onchange=()=>{ui.index=Number(picker.value);refresh();};
  function add(copy){
    const v=copy?structuredClone(a):presetLayout('zenith').antennas[0];
    const base=v.name.trim().slice(0,56)||'Antenna';
    let n=2;
    while(h.antennas.some(x=>x.name.trim()===v.name.trim()))v.name=base+' '+n++;
    ui.index=h.antennas.push(v)-1;changed(true);
  }
  btn(list,'Add',()=>add(false));
  btn(list,'Duplicate',()=>add(true));
  if(h.antennas.length>16)note(h.antennas.length+' mounts. Each enabled mount adds one pattern and visibility check per transmitter and epoch.');
  const remove=btn(list,'Remove',()=>{
    if(remove.textContent==='Remove'){remove.textContent='Confirm';return;}
    h.antennas.splice(ui.index,1);changed(true);
  });
  remove.disabled=h.antennas.length===1;
  const identification=row(editor);
  const name=input(identification,'Name','antenna_name',a.name,'text',{maxLength:64});
  name.parentNode.classList.add('pnt-grow');
  name.oninput=()=>{a.name=name.value;changed(false,name.name);};
  const check=el(identification,'label'),enabled=el(check,'input');
  enabled.type='checkbox';enabled.name='antenna_enabled';enabled.checked=a.enabled;check.append('Enabled');
  enabled.onchange=()=>{a.enabled=enabled.checked;changed(true);};
  if(!h.antennas.some(x=>x.enabled))el(editor,'div','All antennas are off. No signals will be tracked.','rd-warn');
  fieldList(grid(editor),p,['mountAzDeg','mountOffDeg','rollDeg'],antennaFields,'pattern_');
  vector(editor,'mountM','Body',10000);vector(editor,'pcoM','PCO',100);
  inside=el(editor,'div','This mount is inside a structural box. All directions are blocked.','rd-warn');
  hint(editor,'Tilt from +Z, azimuth from +X toward +Y, roll about boresight. Locate the mount in body axes and the phase center offset (PCO) in antenna axes.');
  section('pattern','Gain pattern & polarization · '+antennaModels[p.model],host=>{
    const models=grid(host);
    choose(models,'Gain model','pattern_model',p,'model',antennaModels,()=>{
      if(p.model==='measured'&&!p.samples){
        const patch=normalizeHardware().antennas[0].pattern;
        p.samples=patch.samples;p.provenance=patch.provenance;
      }else if(p.provenance==='Illustrative RHCP patch')delete p.provenance;
    });
    choose(models,'Polarization','pattern_polarization',p,'polarization',{rhcp:'Right circular',lhcp:'Left circular',linear:'Linear'});
    scalar(models,a,'lossDb','antenna_lossDb','Feed loss · dB',0,100);
    fieldList(grid(host),p,['frequencyMHz','tiltDeg',...modelFields[p.model]],antennaFields,'pattern_');
    source=input(host,'Pattern source or calibration reference','pattern_provenance',p.provenance??'','text',{required:false,maxLength:240});
    source.oninput=()=>{p.provenance=source.value;changed(false,source.name);};
    const available=Array.from(ctx.graph.objects.values()).filter(n=>n.op==='rfAntenna');
    if(available.length){
      const line=row(host);
      const choice=select(line,'Studio RF antenna','studio_pattern',Object.fromEntries(available.map(n=>
        [n.id,n.name+' · '+(objects.get(n.refs.parent)?.name??n.refs.parent)])),available[0].id,true);
      choice.parentNode.classList.add('pnt-grow');
      btn(line,'Copy pattern',()=>{
        try{
          const selected=ctx.graph.objects.get(choice.value);
          a.pattern=normalizeAntenna({...selected.antenna,...selected.params,law:'local',mountHistory:[],
            mountAzDeg:p.mountAzDeg,mountOffDeg:p.mountOffDeg,rollDeg:p.rollDeg});
          changed(true);note('Copied '+selected.name+' as an independent pattern. The PNT mount is unchanged.');
        }catch(e){note(e.message,true);}
      });
      hint(host,'Copy gain, polarization and installed losses from Studio. The PNT mount stays fixed to the body.');
    }
    if(p.model==='measured')csv(host,p,'samples','pattern_samples','MHz, azimuth °, off-axis °, gain dBi or fields',
      '1575.42,0,0,4\n1575.42,0,90,-8\n1575.42,0,180,-27',
      'Use one cut for symmetry or matching grids at all frequencies. Include 0° and 180° off-axis. For complex fields replace dBi with Re X, Im X, Re Y, Im Y in √(linear gain). These fields define polarization.');
    if(p.model==='array'){
      const q=grid(host,2),coupling=p.coupling??[0,0];
      scalar(q,coupling,0,'pattern_coupling_0','Adjacent coupling · amplitude',0,1);
      scalar(q,coupling,1,'pattern_coupling_1','Coupling phase · °',-360,360);
      csv(host,p,'weights','pattern_weights','Element X, Y, amplitude, phase °','0,0,0.8,15\n1,0,1,-12',
        'Indices start at zero. Unlisted elements have unit amplitude and zero phase. Use up to 1,024 elements with custom excitation or coupling.');
    }
    chart=el(host,'div','','pnt-mount-chart');
    hint(host,'Installed gain · dBi at '+study.gnss.carrierMHz+' MHz. The X–Z cut runs from azimuth 180° through boresight to azimuth 0°. The plot shows the top 40 dB and includes sector losses.');
  });
  section('masks','Antenna masks, sector losses & phase calibration',host=>{
    const line=grid(host,2);
    scalar(line,a,'maskDeg','antenna_maskDeg','Minimum local elevation · °',-90,90);
    hint(host,'Antenna elevation is 90° minus off-axis angle. The stricter local limit applies in addition to the GNSS elevation mask.');
    csv(host,a,'mask','antenna_mask','Antenna azimuth °, minimum elevation °','0,5\n80,5\n90,40\n100,5',
      'Enter increasing azimuths from 0° to below 360°. Interpolation wraps through 0° at antenna +X.');
    csv(host,p,'shadows','pattern_shadows','Azimuth start / end °, off-axis start / end °, loss dB','350,10,10,90,20',
      'Azimuth sectors may cross 0°. Overlapping losses add. Use 0,360 to cover all azimuths.');
    title(host,'Directional phase center and code corrections');
    hint(host,'Include 0° and 180° with increasing off-axis angles. Leave either table blank for zero bias. Full solution corrections account for both effects.');
    csv(host,a,'pcvMm','antenna_pcvMm','Carrier PCV · off-axis °, mm','0,0\n90,2\n180,4',
      'The rate of phase center variation contributes to Doppler range rate.');
    csv(host,a,'codeBiasMm','antenna_codeBiasMm','Code delay · off-axis °, mm','0,0\n90,30\n180,100',
      'Positive delay increases the measured code range.');
  });
  }
  section('structure','Structural blockage · all antennas',host=>{
    hint(host,'Define opaque boxes in body coordinates. The solver uses only these boxes for structural blockage. The spacecraft display mesh is excluded.');
    csv(host,h,'boxes','hardware_boxes','X min, Y min, Z min, X max, Y max, Z max · m','-0.1,-0.05,-0.15,0.1,0.05,0.15',
      'One box per row, up to 256. Place mounts on or outside the surfaces. A ray from a mount is blocked if it crosses a box interior.');
  });
  section('receiver','Receiver sensitivity, acquisition & outages',host=>{
    fieldList(grid(host),h,['noiseTempK','lossDb','xpdDb','acquireDbHz','trackDbHz','acquireS','switchDb','referenceDbHz'],hardwareFields,'hardware_');
    hint(host,'The acquisition threshold must be at least the tracking threshold. Lock is evaluated at study samples. The switch margin limits handoffs between feeds tracking the same satellite. The noise reference sets the C/N₀ for the GNSS tracking uncertainties.');
    csv(host,h,'outages','hardware_outages','Receiver outage start, end · s from study start','120,180\n600,615',
      'Every outage clears all channels, even between samples. The start is included and the end is excluded. GNSS outages on the GNSS tab also apply.');
  });
  section('transmitter','Transmitter EIRP & beam limits',host=>{
    fieldList(grid(host,2),h,['txEirpDbw','txLimitDeg'],hardwareFields,'hardware_');
    csv(host,h,'txPattern','hardware_txPattern','Off-nadir °, relative power dB','0,0\n180,0',
      'The transmitter radiates right circular polarization. Add these gains to the reference EIRP within the TX limit. Include 0° and 180° in increasing order. The default curve is illustrative.');
  });
  update();
}
