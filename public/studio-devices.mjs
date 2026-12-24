// An attached device owns a boresight, pointing constraint, line of sight
// and availability. Its interval output is usable by all report consumers.
import {gimbalOptions,mountSignals,scheduledDrive} from './gimbal.mjs';
import {gimbalEditor} from './gimbal-editor.mjs';
import {buildGraph,isEvent} from './lab-engine.mjs';
import {readFields,restoreFields} from './studio-workspace.mjs';
import {makeNode} from './studio-script.mjs';
import {newId} from './scenario-contract.mjs';
import {terrainHorizon,pathLimits,profileText} from './station-horizon.mjs';
import {fieldRadius,gainAt,pairedProfile} from './instrument-math.mjs';
import {operations} from './component-catalog.mjs';
import {materialize} from './studio-catalog.mjs';
import {attitudeEditor} from './attitude-editor.mjs';
import {phases} from './attitude-history.mjs';
export const deviceKinds={sensor:'Sensor',antenna:'Antenna',transmitter:'Transmitter',receiver:'Receiver'};
const laws={target:'Track target',nadir:'Nadir',velocity:'Along track',sun:'Sun tracking',inertial:'Inertial hold'};
const fieldDefault=operations.instrumentField.params.at(-1).default;
const gainDefault=operations.directionalGain.params.at(-1).default;
export function attachDevice(project,spec,insertId){
  const g=buildGraph(project),lab=structuredClone(g.lab);
  if(spec.command==='@mission'){
    if(!g.objects.get(spec.parent)?.record)throw new Error('Choose a spacecraft for bus pointing.');
    const node=makeNode('','missionPointing',{refs:{satellite:spec.parent}});
    const command=materialize(lab,{node},g);
    return attachDevice({...project,lab},{...spec,command},insertId);
  }
  const {parent,target,kind,name,law='target',availability='',mask=0,halfCone=30,maxRangeKm=0,frequencyMHz=2200,gainDb=3,txPowerW=5,noiseK=290}=spec;
  const {shape='circle',halfHeight=15,fieldProfile=fieldDefault,pattern='flat',beamwidthDeg=30,maxLossDb=40,gainProfile=gainDefault,
    tiltDeg=0,clockDeg=0,rollDeg=0,gimbalDeg=0,rateDegS=0,acceleration=0,limitFrame='body',stepSeconds=2,command='',reference='',horizon='',site=''}=spec;
  const base=g.objects.get(parent),other=g.objects.get(target);
  const rules=spec.pointingRules??[];
  if(!Array.isArray(rules))throw Error('Use an ordered array of pointing rules.');
  const id=spec.id??insertId??'instrument-'+newId().slice(0,12);
  if(insertId&&(spec.id||g.items.has(insertId)))throw Error('Choose a new device ID.');
  if(!Object.hasOwn(deviceKinds,kind)||!name?.trim())throw new Error('Choose a device class and name.');
  if(spec.id&&!g.items.get(id)?.device)throw new Error('The original device is missing.');
  const nadir=kind==='sensor'&&base?.record&&target==='earth';
  if(!nadir&&(!(base?.record||base?.point)||!(other?.record||other?.point)||parent===target||base.point&&other.point))
    throw new Error('Select distinct objects, including at least one spacecraft.');
  if(base.point?!['target','zenith'].includes(law):!Object.hasOwn(laws,law))throw new Error('Select a pointing law compatible with the parent.');
  if(availability&&(!isEvent(g.objects.get(availability))||g.walk(availability).has(id)))throw new Error('Choose an independent availability condition.');
  if(!Number.isFinite(maxRangeKm)||maxRangeKm<0||!Number.isFinite(mask)||mask<0||mask>=90||!Number.isFinite(halfCone)||halfCone<0||halfCone>180)
    throw new Error('Check the mask and half-cone angles.');
  if(!Number.isFinite(gainDb)||![frequencyMHz,txPowerW,noiseK].every(v=>Number.isFinite(v)&&v>0))
    throw new Error('Check the frequency, gain, power and noise temperature.');
  const independent=key=>g.objects.get(key)?.owner!==id&&!g.walk(key).has(id);
  for(const field of [command,reference])if(field&&(g.objects.get(field)?.type!=='vector'||!independent(field)))
    throw new Error('Choose an independent pointing vector.');
  if(rules.length&&spec.attitude&&spec.attitude.mode!=='law')
    throw Error('Use generated pointing or a direct mount for conditional directions. A shared or recorded attitude supplies its own command.');
  const gates=new Set();
  for(const [i,rule] of rules.entries()){
    const fail=why=>{throw Error('Pointing rule '+(i+1)+' · '+why);};
    if(!rule||typeof rule!=='object'||Object.keys(rule).some(k=>!['when','law','command'].includes(k)))
      fail('Use when with either law or command.');
    if(rule.when!=='@visible'&&(!isEvent(g.objects.get(rule.when))||!independent(rule.when)))
      fail('Choose @visible or an independent condition or interval.');
    if(gates.has(rule.when))fail('This condition is already handled by a higher rule.');
    gates.add(rule.when);
    if(rule.command!=null){
      if(rule.law!=null||g.objects.get(rule.command)?.type!=='vector'||!independent(rule.command))
        fail('Choose one independent Workbench vector or a pointing law.');
    }else if(base.point?!['target','zenith'].includes(rule.law):!Object.hasOwn(laws,rule.law))
      fail('Choose a compatible pointing law.');
  }
  if(!Number.isFinite(rateDegS)||rateDegS<0)throw new Error('Use a positive tracking rate, or 0 to disable the rate limit.');
  lab.nodes=lab.nodes.filter(n=>n.id!==id&&n.owner!==id);
  const root=name.trim().slice(0,64);
  function part(key,op,label,refs={},params={}){
    const node=makeNode(id+'-'+key,op,{name:root+' · '+label,refs,params});
    if(op==='access')node.inheritConstraints=true;
    node.owner=id;lab.nodes.push(node);return node.id;
  }
  const refs={from:parent,to:target};
  const ray=part('ray','vector',nadir?'Nadir direction to Earth center':'Line of sight',refs);
  function direction(key,law,label){
    return base.record?part(key,'pointing',label,{satellite:parent,target},{law}):
      law==='zenith'?part(key,'axis',label,{object:parent},{frame:'ENU',axis:'z'}):
      part(key,'unitVector',label,{vector:ray});
  }
  let primary=command||direction('command',law,rules.length?'Fallback direction':'Primary direction');
  // Select before applying motion limits. Geometric visibility is
  // independent of the eventual beam, settle state and availability.
  const geometric=id+(horizon.trim()?'-unobstructed':'-visible');
  for(let i=rules.length;i>0;i--){
    const rule=rules[i-1],when=rule.when==='@visible'?geometric:rule.when;
    const yes=rule.command||direction('rule-'+i,rule.law,'Rule '+i+' direction');
    primary=part('switch-'+i,'selectDirection','Rule '+i+' selection',{when,yes,no:primary});
  }
  if(rules.length)part('rule','directionRule','Selected rule · 0 fallback',{vector:primary});
  const guidance=g.objects.get(command);
  const guide=reference||(guidance?.op==='missionPointing'?
    part('guide','missionReference','Mission roll reference',{satellite:guidance.refs.satellite}):
    part('guide','axis','Roll reference',{object:parent},{frame:base.record?'LVLH':'ENU',axis:law==='velocity'?'z':'x'}));
  const mount={primary,reference:guide,direction:rules.length?primary:ray},angles={tiltDeg,clockDeg,rollDeg,gimbalDeg};
  let history;
  if(spec.attitude){
    if(!base.record||kind!=='sensor')throw Error('Attach a sensor to a spacecraft to use attitude histories.');
    if(spec.attitude.mode==='shared'){
      const source=g.objects.get(spec.attitude.source);
      if(source?.op!=='attitudePath'||source.refs.satellite!==parent||source.owner===id)
        throw Error('Share an independent history on this spacecraft.');
      history=source.id;
    }else history=part('history','attitudePath','Body attitude',{satellite:parent,primary,reference:guide},spec.attitude);
    mount.primary=history;
    mount.reference=part('body-x','attitudeX','Body +X',{history});
    part('tracking-error','trackingError','Tracking error',{history});
    part('tracking-rate','trackingRate','Body slew rate',{history});
    part('hinge','hingeAngle','Articulation angle',{history});
  }
  if(!Number.isFinite(acceleration)||acceleration<0)throw Error('Use a nonnegative mount acceleration.');
  const mechanism=gimbalOptions(spec),joint=mechanism.mountModel==='joints';
  const limited=joint||rateDegS>0||acceleration>0;
  const commanded=part(limited?'setpoint':'axis','mountAxis',limited?'Desired boresight':'Boresight',mount,{...angles,axis:'z'});
  const roll=part(limited?'desired-x':'horizontal','mountAxis',limited?'Desired +X':'Instrument +X',mount,{...angles,axis:'x'});
  const axis=limited?part('axis','mountMotion','Boresight',{object:parent,primary:commanded,reference:roll},
    {rateDegS,acceleration,limitFrame,stepSeconds,...mechanism}):commanded;
  const horizontal=limited?part('horizontal','mountX','Instrument +X',{vector:axis}):roll;
  if(limited){
    part('mount-rate','mountRate','Mount rate',{vector:axis});
    part('mount-error','mountError','Mount error',{vector:axis});
    if(acceleration||joint)part('mount-acceleration','mountAcceleration','Mount acceleration',{vector:axis});
    part('command-error','angle','Boresight tracking error',{a:axis,b:commanded});
  }
  if(joint){
    for(const [op,[label]] of Object.entries(mountSignals))
      part('joint-'+op.slice(5),op,label,{vector:axis});
    if(mechanism.obstructions)part('clearance','mountClearance','Body clearance',{vector:axis,direction:ray});
  }
  const inside=shape==='circle'?part('cone','inCone','Inside field',{boresight:axis,direction:ray},{halfCone}):
    part('cone','instrumentField','Inside field',{boresight:axis,reference:horizontal,direction:ray},
      {shape,halfCone:shape==='custom'?15:halfCone,halfHeight,profile:fieldProfile});
  let visible=nadir?part('visible','nadirAccess','Nadir surface visibility',{satellite:parent},{mask,maxRangeKm}):
    part('visible','access','Geometric visibility',refs,{mask,maxRangeKm});
  if(horizon.trim()){
    const station=base.point?parent:other.point?target:null;
    if(!station)throw new Error('A horizon mask requires a ground endpoint.');
    const direction={from:station,to:station===parent?target:parent};
    const azimuth=part('azimuth','azimuth','Azimuth',direction);
    const elevation=part('elevation','elevation','Elevation',direction);
    const limit=part('horizon','horizonElevation','Horizon elevation',{azimuth,station},{profile:horizon,site});
    const ok=part('clear','compare','Above horizon profile',{a:elevation,b:limit},{relation:'gte'});
    visible=part('unobstructed','and','Clear view',{a:visible,b:ok});
  }
  if(joint&&mechanism.obstructions){
    const clear=part('body-clear','mountClear','Clear of structure',{vector:axis,direction:ray});
    visible=part('clear-view','and','Visible past structure',{a:visible,b:clear});
  }
  const pointing=part('pointing','and','Pointed and visible',{a:inside,b:visible});
  let active=availability?part('active','and','Available and pointed',{a:pointing,b:availability}):pointing;
  if(joint){
    const service=part('drive-service','mountService','Settled drive service',{vector:axis});
    if(scheduledDrive(mechanism)){
      for(const [series,label] of Object.entries({prepare:'Drive preparation',settle:'Drive settling',missed:'Missed drive time',park:'Drive parked',assigned:'Drive assigned'}))
        part('drive-'+series,'mountService',label,{vector:axis},{series});
      active=part('on-task','and','Scheduled and pointed',{a:active,b:service});
    }
  }
  if(history){
    for(const [phase,label] of Object.entries(phases))part(phase,'pointingPhase',label,{history,boresight:axis},{phase});
    active=part('qualified','and','Ready and visible',{a:active,b:id+'-ready'});
  }
  const angle=part('angle','angle','Off-axis angle',{a:axis,b:ray});
  if(kind!=='sensor'){
    if(pattern==='flat')part('gain','constant','Antenna gain',{}, {value:gainDb,unit:'dBi'});
    else part('gain','directionalGain','Antenna gain',{angle},{pattern,peakDbi:gainDb,beamwidthDeg,maxLossDb,profile:gainProfile});
  }
  if(kind==='receiver'||kind==='transmitter'){
    const tx=kind==='transmitter',path=tx?refs:{from:target,to:parent};
    const frequency=part('carrier','constant','Carrier',{}, {value:frequencyMHz,unit:'MHz'});
    part('shift','doppler','Doppler shift',{...path,'parameter-frequencyMHz':frequency});
    if(tx)part('power','constant','Transmit power',{}, {value:txPowerW,unit:'W'});
    else part('noise','constant','Receiver noise temperature',{}, {value:noiseK,unit:'K'});
  }
  const obj=makeNode(id,'minDuration',{name,refs:{source:active},params:{seconds:0}});
  obj.device={parent,target,kind,law,availability,command,reference,...(history&&{history})};
  lab.nodes.push(obj);
  buildGraph({...project,lab});return {id,lab};
}
export function deviceOptions(graph,id){
  const n=graph.items.get(id);if(!n?.device)return null;
  const get=(k,field='value')=>graph.lab.nodes.find(n=>n.id===id+'-'+k)?.params[field];
  const mount=k=>get('desired-x',k)??get('horizontal',k);
  const history=n.device.history;
  const attitude=history&&(history===id+'-history'?graph.objects.get(history).params:{mode:'shared',source:history});
  // Reconstruct from owned graph edges so copies, recipes and remapped
  // object IDs never rely on a second, stale list of rule references.
  const pointingRules=[];
  for(let i=1;;i++){
    const branch=graph.objects.get(id+'-switch-'+i);
    if(branch?.owner!==id||branch.op!=='selectDirection')break;
    const {when,yes}=branch.refs;
    const gate=when===id+'-visible'||when===id+'-unobstructed'?'@visible':when;
    const target=graph.objects.get(yes);
    pointingRules.push({when:gate,...(target?.owner===id?
      {law:target.op==='axis'?'zenith':target.params.law??'target'}:{command:yes})});
  }
  return {...n.device,...(pointingRules.length&&{pointingRules}),...gimbalOptions(graph.objects.get(id+'-axis')?.params??{}),name:n.name,id,attitude,mask:get('visible','mask'),maxRangeKm:get('visible','maxRangeKm'),
    tiltDeg:mount('tiltDeg'),clockDeg:mount('clockDeg'),rollDeg:mount('rollDeg'),gimbalDeg:mount('gimbalDeg'),
    rateDegS:get('axis','rateDegS'),acceleration:get('axis','acceleration'),
    limitFrame:get('axis','limitFrame')??(get('axis','rateDegS')?'inertial':'body'),stepSeconds:get('axis','stepSeconds'),
    shape:get('cone','shape')??'circle',halfHeight:get('cone','halfHeight'),fieldProfile:get('cone','profile'),
    horizon:get('horizon','profile'),site:get('horizon','site'),pattern:get('gain','pattern')??'flat',
    beamwidthDeg:get('gain','beamwidthDeg'),maxLossDb:get('gain','maxLossDb'),gainProfile:get('gain','profile'),
    halfCone:get('cone','halfCone'),frequencyMHz:get('carrier'),gainDb:get('gain')??get('gain','peakDbi'),txPowerW:get('power'),noiseK:get('noise')};
}
export function childEditor(ctx,prior={},recovered){
  const {windowFor,el,btn,select,input,graph:g}=ctx;
  const w=windowFor('device',prior.id?'Device properties':'Insert child object','wide');
  w.propertyId=prior.id;
  const form=el(w.body,'form','','sd-access-layout');form.onsubmit=e=>e.preventDefault();
  const nodes=[...g.objects.values()],all=nodes.filter(n=>n.record||n.point);
  if(!all.some(n=>n.record)||all.length<2&&prior.kind&&prior.kind!=='sensor'){
    el(form,'p','Create a spacecraft and a second object to define the line of sight.');
    btn(form,'Insert object…',()=>{w.close();ctx.insert();});return;
  }
  const entries=nodes=>Object.fromEntries(nodes.map(n=>[n.id,n.name]));
  const editable=nodes.filter(n=>!prior.id||n.owner!==prior.id&&n.id!==prior.id);
  const left=el(form,'div'),right=el(form,'div','','sd-summary');
  const classes=select(left,'Class','kind',deviceKinds,prior.kind);
  const owner=select(left,'Attach to','parent',entries(all),prior.parent??ctx.selected);
  const name=input(left,'Name','name',prior.name??deviceKinds[classes.value]+' 1','text',{maxLength:100});
  const relative=select(left,'Access reference','target',{});
  const law=select(left,'Boresight','law',{});
  const referenceHint=el(left,'p','','sd-source');
  const behavior=el(left,'details');
  const heading=el(behavior,'summary','Pointing rules');
  el(behavior,'p','The first true condition selects a direction. Otherwise the default boresight applies. Visibility uses the access reference, mask, range and horizon before steering. Availability only gates service.','sd-source');
  const rulesHost=el(behavior,'div');
  const ruleButtons=el(behavior,'div','','sd-actions');
  const gates={'@visible':'Access reference is visible',...entries(editable.filter(isEvent))};
  const directions=Object.fromEntries(editable.filter(n=>n.type==='vector').map(n=>['vector:'+n.id,'Vector · '+n.name]));
  let rules=structuredClone(prior.pointingRules??[]);
  behavior.open=!!rules.length;
  function drawRules(){
    rulesHost.replaceChildren();
    const options=g.objects.get(owner.value)?.record?laws:{target:'Track target',zenith:'Local zenith'};
    const choices={...Object.fromEntries(Object.entries(options).map(([k,v])=>['law:'+k,v])),...directions};
    rules.forEach((rule,i)=>{
      const row=el(rulesHost,'div');
      const when=select(row,'Rule '+(i+1)+' · when','pointWhen'+i,gates,rule.when,true);
      const value=rule.command?'vector:'+rule.command:'law:'+rule.law;
      if(!Object.hasOwn(gates,rule.when))when.add(new Option('Missing condition · choose another',rule.when,true,true));
      const direction=select(row,'Point toward','pointDirection'+i,choices,value,true);
      if(!Object.hasOwn(choices,value))direction.add(new Option('Incompatible direction · choose another',value,true,true));
      const change=()=>{rules[i]={when:when.value,...(direction.value.startsWith('vector:')?
        {command:direction.value.slice(7)}:{law:direction.value.slice(4)})};};
      when.onchange=direction.onchange=change;
      const controls=el(row,'div','','sd-actions');
      if(i)btn(controls,'Move up',()=>{[rules[i-1],rules[i]]=[rules[i],rules[i-1]];changedRules();});
      if(i+1<rules.length)btn(controls,'Move down',()=>{[rules[i+1],rules[i]]=[rules[i],rules[i+1]];changedRules();});
      btn(controls,'Remove rule',()=>{rules.splice(i,1);changedRules();});
    });
    heading.textContent='Pointing rules'+(rules.length?' · '+rules.length:'');
    law.parentNode.firstChild.textContent=rules.length?'Fallback boresight':'Boresight';
    quick.hidden=!!rules.length||!g.objects.get(owner.value)?.record||relative.value==='earth';
  }
  function changedRules(){
    drawRules();
    form.dispatchEvent(new Event('input',{bubbles:true}));
  }
  const quick=btn(ruleButtons,'Track when visible, otherwise nadir',()=>{
    command.value='';law.value='nadir';
    rules=[{when:'@visible',law:'target'}];
    mounting.open=true;
    changedRules();
  });
  btn(ruleButtons,'Add rule',()=>{
    const when=Object.keys(gates).find(key=>!rules.some(r=>r.when===key));
    if(!when)throw Error('Create another independent condition or interval in the Workbench first.');
    rules.push({when,law:'target'});changedRules();
  });
  el(behavior,'p','Set angular speed, acceleration and the tracking step under Mount and tracking. Use a step shorter than brief events. The rule number reports the request. The beam shows the realized direction.','sd-source');
  const shape=select(left,'Field of view','shape',{circle:'Circular',rectangle:'Rectangular',ellipse:'Elliptical',custom:'Radial profile'},prior.shape);
  const fields={};
  const field=(host,key,label,value)=>fields[key]=input(host,label,key,prior[key]??value,'number');
  const pair=parent=>el(parent,'div','','sd-pair');
  const angles=pair(left);
  const half=field(angles,'halfCone','Half-cone · °',30);
  const height=field(angles,'halfHeight','Vertical half-angle · °',15);
  const profile=input(left,'Field azimuth, radius · °','fieldProfile',prior.fieldProfile??fieldDefault);
  const availability=select(left,'Availability','availability',{'':'Entire scenario',...entries(editable.filter(isEvent))},prior.availability);
  const limits=pair(left);
  const mask=field(limits,'mask','Ground mask · °',ctx.project.mask);
  field(limits,'maxRangeKm','Range · km (0 = off)',0);
  const effective=el(left,'p','','sd-source');
  const horizon=el(left,'details');el(horizon,'summary','Station horizon');
  el(horizon,'p','Optional azimuth, elevation pairs in degrees, separated by semicolons. Azimuth runs clockwise from north. The higher of this profile and the elevation mask applies.');
  const values=input(horizon,'Azimuth, elevation · °','horizon',prior.horizon??'','text',{required:false,placeholder:'0,5; 90,15; 180,12; 270,5'});
  let site=prior.site??'',previousStation;
  const terrainInfo=el(horizon,'p',site?'Using a saved terrain mask.':'');
  const station=()=>g.objects.get(owner.value).point??g.objects.get(relative.value)?.point;
  values.oninput=()=>{site='';terrainInfo.textContent='';};
  const terrain=btn(horizon,'Build from local terrain',async()=>{
    const point=station();
    if(!point)throw new Error('Select a ground endpoint first.');
    terrain.disabled=true;terrainInfo.textContent='Sampling local terrain…';
    try{
      const result=await terrainHorizon(point);
      if(station()!==point||!form.isConnected)return;
      values.value=result.text;site=result.source;
      updateDetails();
      terrainInfo.textContent='Saved terrain profile · highest obstruction '+result.peak.toFixed(2)+'° · observer height '+Math.round(result.height*1000)+' m';
    }catch(e){terrainInfo.textContent=e.message;}
    finally{terrain.disabled=false;}
  });
  btn(horizon,'Clear mask',()=>{values.value='';values.oninput();updateDetails();});
  el(horizon,'p','ETOPO 2022 terrain only · 1° bearings · 2–180 km · 32 m height steps. Uses the greater of the local surface or station height. No buildings, geoid correction or refraction. Rebuild after moving the station.');
  const path=el(right,'strong');
  const preview=el(right,'canvas');preview.width=720;preview.height=310;
  preview.style.cssText='display:block;width:100%;max-width:430px;margin:0 auto';
  preview.setAttribute('aria-label','Instrument angular field and antenna response');
  const caption=el(right,'p');
  const mounting=el(right,'details');el(mounting,'summary','Mount and tracking');
  if(rules.length)mounting.open=true;
  const vectors=entries(editable.filter(n=>n.type==='vector'));
  const command=select(mounting,'Primary direction','command',{'':'Use boresight law',...vectors},prior.command);
  const missionOption=new Option('Mission pointing · follow attached spacecraft','@mission');
  command.add(missionOption,1);
  const reference=select(mounting,'Roll reference','reference',{'':'Automatic · along track or local east',...vectors},prior.reference);
  const mount=pair(mounting);
  field(mount,'tiltDeg','Tilt · °',0);
  field(mount,'clockDeg','Tilt azimuth · °',0);
  field(mount,'rollDeg','Roll · °',0);
  field(mount,'gimbalDeg','Gimbal limit · °',0);
  const rate=field(mount,'rateDegS','Rate · °/s (0 = off)',0);
  const acceleration=field(mount,'acceleration','Acceleration · °/s² (0 = off)',0);
  const limitFrame=select(mounting,'Measure mount motion in','limitFrame',{body:'Parent body · mechanical',inertial:'Inertial · TEME'},prior.limitFrame??'body');
  const step=field(mount,'stepSeconds','Tracking step · s',2);
  el(mounting,'p','A fixed mount tilts away from +Z toward azimuth measured from +X toward +Y. The gimbal steers toward the target within that offset from the mount. Choose Mission pointing to mount on the spacecraft bus. Parent body limits measure motion relative to that bus or the local ground frame. Both limits apply to the full mount including roll.');
  const mechanism=gimbalEditor(ctx,mounting,prior,owner);
  const dynamics=attitudeEditor(ctx,right,prior,owner,classes);
  const rf=el(right,'div');el(rf,'h3','Radio');
  const pattern=select(rf,'Antenna pattern','pattern',{flat:'Constant',gaussian:'Gaussian with floor',table:'Relative gain table'},prior.pattern);
  const gains=pair(rf);
  field(gains,'gainDb','Peak gain · dBi',3);
  const carrier=field(gains,'frequencyMHz','Carrier · MHz',2200);
  const power=field(gains,'txPowerW','Power · W',5);
  const noise=field(gains,'noiseK','Noise · K',290);
  const beam=field(gains,'beamwidthDeg','Full 3 dB width · °',30);
  const floor=field(gains,'maxLossDb','Maximum loss · dB',40);
  const gainProfile=input(rf,'Off-axis °, relative dB','gainProfile',prior.gainProfile??gainDefault);
  el(rf,'p','A device reports geometric visibility and pointing. Use a radio chain to require a positive link margin across matched transmitters and receivers.');
  const actions=el(right,'div','','sd-actions');
  function update(){
    const base=g.objects.get(owner.value);
    missionOption.disabled=missionOption.hidden=!base.record;
    if(missionOption.disabled&&command.value==='@mission')command.value='';
    const candidates=all.filter(n=>n!==base&&(base.record||n.record));
    const target=relative.value||prior.target;
    const canUseEarth=base.record&&classes.value==='sensor';
    relative.replaceChildren(...candidates.map(n=>new Option(n.name,n.id)));
    if(canUseEarth)relative.add(new Option('Nadir surface point · no fixed target','earth'));
    if(candidates.some(n=>n.id===target)||canUseEarth&&target==='earth')relative.value=target;
    else if(canUseEarth)relative.value='earth';
    const options=base.record?laws:{target:'Track target',zenith:'Local zenith'};
    const before=law.value||prior.law;
    law.replaceChildren(...Object.entries(options).map(([key,value])=>new Option(value,key)));
    if(Object.hasOwn(options,before))law.value=before;
    else if(relative.value==='earth')law.value='nadir';
    const current=station();
    if(previousStation&&previousStation!==current){values.value='';values.oninput();}
    previousStation=current;
    horizon.hidden=!current;
    mask.parentNode.hidden=!current&&relative.value!=='earth';
    drawRules();
    updateDetails();
  }
  function updateDetails(){
    const pathSummary=pathLimits(ctx.project,[owner.value,relative.value],
      {mask:mask.valueAsNumber,maxRangeKm:fields.maxRangeKm.valueAsNumber});
    effective.textContent=relative.value==='earth'?'Nadir surface · device settings only. No named station.':
      'Effective limits · '+pathSummary.summary+(values.value.trim()?' · additional device profile · '+
        profileText({source:site?'ETOPO 2022':'Manual profile'}):'');
    terrain.disabled=!!station()?.geometry;
    path.textContent=g.objects.get(owner.value).name+' / '+name.value;
    const kind=classes.value;
    referenceHint.textContent=rules.length?'Rules take priority over the fallback. The same mount slews between directions.':relative.value==='earth'?
      'The timeline tests the surface directly below the spacecraft. Coverage tests each grid location using the same mount.':
      law.value==='target'&&!command.value?'The sensor or antenna tracks this object.':
      'The timeline checks this object against the beam. The boresight follows the selected pointing law.';
    law.disabled=!!command.value;
    reference.options[0].text=command.value==='@mission'||g.objects.get(command.value)?.op==='missionPointing'?
      'Automatic · mission roll reference':'Automatic · along track or local east';
    half.parentNode.firstChild.textContent=shape.value==='circle'?'Half-cone · °':'Horizontal half-angle · X · °';
    height.parentNode.firstChild.textContent='Vertical half-angle · Y · °';
    half.parentNode.hidden=shape.value==='custom';
    height.parentNode.hidden=!['rectangle','ellipse'].includes(shape.value);
    profile.parentNode.hidden=shape.value!=='custom';
    dynamics.update();
    const joint=mechanism.update();
    if(joint)limitFrame.value='body';
    limitFrame.disabled=joint;
    limitFrame.parentNode.hidden=step.parentNode.hidden=!joint&&!rate.valueAsNumber&&!acceleration.valueAsNumber;
    rf.hidden=kind==='sensor';
    beam.parentNode.hidden=floor.parentNode.hidden=pattern.value!=='gaussian';
    gainProfile.parentNode.hidden=pattern.value!=='table';
    carrier.parentNode.hidden=!['receiver','transmitter'].includes(kind);
    power.parentNode.hidden=kind!=='transmitter';noise.parentNode.hidden=kind!=='receiver';
    const d=preview.getContext('2d');
    d.setTransform(2,0,0,2,0,0);d.clearRect(0,0,360,155);
    try{
      const x=rf.hidden?180:85,y=74,r=59;
      const config={shape:shape.value,halfCone:half.valueAsNumber,halfHeight:height.valueAsNumber,pattern:pattern.value,
        beamwidthDeg:beam.valueAsNumber,maxLossDb:floor.valueAsNumber,peakDbi:fields.gainDb.valueAsNumber};
      const table=config.shape==='custom'?pairedProfile(profile.value,'field'):null;
      const boundary=Array.from({length:360},(_,i)=>fieldRadius(i,config,table));
      const max=Math.max(.01,...boundary);
      d.font='10px monospace';d.fillStyle='#a7bdcb';d.strokeStyle='#3d556b';d.lineWidth=.8;
      for(const fraction of [.5,1]){d.beginPath();d.arc(x,y,r*fraction,0,2*Math.PI);d.stroke();}
      d.beginPath();d.moveTo(x-r-4,y);d.lineTo(x+r+4,y);d.moveTo(x,y-r-4);d.lineTo(x,y+r+4);d.stroke();
      d.fillText('+X',x+r+5,y+3);d.fillText('+Y',x-6,9);d.fillText('Field · '+(+max.toFixed(2))+'°',x-40,151);
      d.beginPath();boundary.forEach((v,i)=>d.lineTo(x+r*v/max*Math.cos(i*Math.PI/180),y-r*v/max*Math.sin(i*Math.PI/180)));
      d.closePath();d.strokeStyle='#72e4ee';d.fillStyle='#72e4ee25';d.fill();d.stroke();
      if(!rf.hidden){
        const profile=config.pattern==='table'?pairedProfile(gainProfile.value,'gain'):null;
        const curve=Array.from({length:181},(_,i)=>gainAt(i,config,profile));
        const hi=Math.max(...curve),lo=Math.min(hi-1,...curve);
        d.fillStyle='#a7bdcb';d.strokeStyle='#3d556b';
        d.strokeRect(192,28,157,93);d.fillText(hi.toFixed(1)+' dBi',192,20);
        d.fillText(lo.toFixed(1)+' dBi',192,136);d.fillText('0° → 180°',270,151);
        d.beginPath();curve.forEach((value,i)=>d.lineTo(192+i*157/180,28+(hi-value)/(hi-lo)*93));
        d.strokeStyle='#ffc17d';d.lineWidth=1.5;d.stroke();
      }
      const aligned=!rules.length&&law.value==='nadir'&&!command.value&&!reference.value&&!fields.tiltDeg.valueAsNumber&&
        !fields.rollDeg.valueAsNumber&&!fields.gimbalDeg.valueAsNumber;
      caption.textContent=(aligned?'X is along track and Y is cross track. ':'Angular radius from boresight. ')+
        'Select the saved device to see its beam on the 3D globe.';
    }catch(e){caption.textContent=e.message;}
  }
  classes.onchange=()=>{if(!prior.id)name.value=deviceKinds[classes.value]+' 1';update();};
  owner.onchange=relative.onchange=update;form.oninput=updateDetails;update();
  restoreFields(form,recovered?.data.values);
  const checkpoint=ctx.recovery.track('device',()=> 'Device · '+name.value,form,()=>({
    prior:{...prior,kind:classes.value,parent:owner.value,pointingRules:rules},values:readFields(form)
  }),recovered);
  const insertId=prior.id?undefined:'instrument-'+newId().slice(0,12);
  function prepare(){
    if(g!==ctx.graph)throw new Error('Scenario changed. Reopen this device before applying edits.');
    const params=Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.valueAsNumber]));
    params.attitude=dynamics.read();
    Object.assign(params,mechanism.read());
    params.limitFrame=params.mountModel==='joints'?'body':limitFrame.value;
    const result=attachDevice(ctx.project,{...params,id:prior.id,name:name.value,kind:classes.value,parent:owner.value,target:relative.value,
      law:law.value,pointingRules:rules,availability:availability.value,command:command.value,reference:reference.value,shape:shape.value,
      fieldProfile:profile.value,pattern:pattern.value,gainProfile:gainProfile.value,horizon:values.value,site},insertId);
    return {project:{...ctx.snapshot(),lab:result.lab},id:result.id};
  }
  btn(actions,prior.id?'Apply changes':'Insert device',async()=>{
    const result=prepare();
    await ctx.change(result.project,result.id,'Device · '+name.value);
    checkpoint.clear();
    w.close();
  },'primary');
  btn(actions,'Show script',()=>ctx.reviewEdit(prepare().project,'Save device · '+name.value));
}
