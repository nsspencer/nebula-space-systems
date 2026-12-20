// Studio controls for slew profiles and pointing constraints.
import {dot,unit,cross,compose,rotate,scale} from './component-math.mjs';
import {quaternionAxes,slerp} from './attitude-history.mjs';
import {slewModes,zoneSources,zoneMargin,legPose} from './attitude-transition.mjs';
const triple=n=>n.value.trim().split(/[ ,]+/).map(Number);
export function transitionEditor(ctx,box,s={},notify){
  const {el,input,select,btn}=ctx;
  const pair=parent=>el(parent,'div','','sd-pair');
  const sources={...zoneSources};
  for(const [id,n] of ctx.graph.objects)if(n.type==='vector')sources['workbench:'+id]='Workbench · '+n.name;
  const mode=select(box,'Between assignments','slewMode',{off:'Mission default & manual preparation',...slewModes},s.mode??'off');
  const panel=el(box,'div','','ap-motion'),primary=pair(panel),limits=pair(panel);
  const n=(host,key,label,initial,min=0)=>input(host,label,'slew_'+key,s[key]??initial,'number',{min});
  const t=(host,key,label,initial)=>input(host,label,'slew_'+key,s[key]??initial,'text');
  const rate=n(primary,'rate','Maximum rate · °/s',3,.000001);
  const seconds=n(primary,'seconds','Total duration · s',60,.001);
  const acceleration=n(primary,'acceleration','Max acceleration · °/s²',1);
  const jerk=n(limits,'jerk','Maximum jerk · °/s³',.5);
  const settle=n(limits,'settle','Settle before entry · s',0);
  const late=select(limits,'If time is short','slew_late',{trim:'Start late if dwell fits',skip:'Skip this assignment'},s.allowLate===false?'skip':'trim');
  const handoff=select(panel,'Moving observations','slew_handoff',{match:'Match rate and acceleration',rest:'Match orientation only'},s.handoff??(s.mode?'rest':'match'));
  const optimize=select(panel,'Contact selection','slew_optimize',{on:'Compare feasible sequences',off:'Select first, then check turns'},s.optimize??!s.mode?'on':'off');
  const join=pair(panel);
  const minRamp=n(join,'minRamp','Minimum ramp · s',.25,.001);
  const handoffStep=n(join,'handoffStep','Derivative spacing · s',.125,.001);
  const help=el(panel,'p','Match the target before counting dwell. Settling uses the beginning of the tracking window. Release braking starts at the end. The first observation at plan start is already tracking. Fixed duration applies to the middle rotation. Reduce derivative spacing for fast targets.');
  const extra=el(panel,'details');el(extra,'summary','Body-axis bounds');
  el(extra,'p','Enter X, Y, Z limits. Zero leaves an axis unrestricted. Global limits still apply.');
  const axis=pair(extra);
  const rateAxes=t(axis,'rateAxes','Rate · °/s','0,0,0');
  const accelerationAxes=t(axis,'accelerationAxes','Acceleration · °/s²','0,0,0');
  const jerkAxes=t(axis,'jerkAxes','Jerk · °/s³','0,0,0');
  const motor=el(panel,'div');
  el(motor,'p','Use principal body axes. Enter net torque available after disturbance allowance. This conservative spline accounts for gyroscopic torque.');
  const drive=pair(motor),inertia=t(drive,'inertia','Inertia · kg·m² · XYZ','8,9,6'),torque=t(drive,'torque','Torque · N·m · XYZ','0.03,0.03,0.03');
  const search=select(panel,'Route search','slew_search',{avoid:'Try direct, then detours',direct:'Direct rotation only'},s.search??'avoid');
  const checks=pair(panel);
  const step=n(checks,'step','Check every · s',1,.001),reserve=n(checks,'reserve','Clearance reserve · °',0);
  el(panel,'p','The bus holds still in TEME between rotations. Fixed cones are checked continuously on planned rotations. Tracking, moving directions and realized motion use the check interval. Reduce it for short events.');
  const count=el(panel,'input');Object.assign(count,{type:'hidden',name:'zoneCount',value:0});
  const list=el(panel,'div'),rows=[];
  let next=s.nextZone??1;
  for(const [i,z] of (s.zones??[]).entries())next=Math.max(next,(z.uid??i+1)+1);
  const visible=(n,on)=>{n.disabled=!on;n.parentElement.hidden=!on;};
  function add(z={}){
    const card=el(list,'details'),title=el(card,'summary'),first=pair(card),second=pair(card);
    const uid=el(card,'input');
    Object.assign(uid,{type:'hidden',name:'zone_uid',value:z.uid??(s.zones?.[rows.length]===z?rows.length+1:next++)});
    const name=input(first,'Constraint name','zone_name',z.name??'Constraint '+(rows.length+1),'text',{required:false});
    const kind=select(first,'Keep direction','zone_mode',{exclude:'Outside cone',contain:'Inside cone'},z.mode??'exclude');
    const body=input(second,'Body axis · XYZ','zone_body',z.body??'0,0,1','text');
    const angle=input(second,'Cone half-angle · °','zone_angle',z.angle??25,'number',{min:0,max:180});
    const source=select(card,'Direction in space','zone_source',sources,z.source??'sun',true);
    const direction=input(card,'TEME vector · XYZ','zone_direction',z.direction??'1,0,0','text');
    const note=el(card,'p');
    function refresh(){
      title.textContent=(name.value||sources[source.value])+' · '+kind.selectedOptions[0]?.textContent+' · '+angle.value+'°';
      visible(direction,source.value==='inertial'&&!panel.hidden);
      note.hidden=source.value!=='earth';
      note.textContent=kind.value==='exclude'?'Clearance is measured from the apparent limb, using Earth radius 6,378.137 km.':'The entire apparent Earth disk must fit inside this cone.';
    }
    const row={card,refresh,read:()=>({uid:Number(uid.value),name:name.value,mode:kind.value,body:triple(body),
      angle:angle.valueAsNumber,source:source.value,...(source.value==='inertial'&&{direction:triple(direction)})})};
    btn(card,'Remove constraint',()=>{rows.splice(rows.indexOf(row),1);card.remove();count.value=rows.length;notify();});
    card.oninput=card.onchange=refresh;
    rows.push(row);count.value=rows.length;refresh();return card;
  }
  for(const z of s.zones??[])add(z);
  count.onchange=()=>{const n=Number(count.value);while(rows.length<n)add();while(rows.length>n)rows.pop().card.remove();};
  btn(panel,'Add pointing constraint',()=>{const card=add();card.open=true;card.scrollIntoView({block:'nearest'});notify();});
  const enabled=()=>mode.value!=='off'&&!mode.disabled;
  function update(on,weighted){
    mode.disabled=!on;
    panel.hidden=!enabled();
    for(const n of panel.querySelectorAll('input,select'))n.disabled=panel.hidden;
    const ramp=enabled()&&mode.value!=='rate',smooth=ramp&&mode.value!=='trapezoid';
    visible(handoff,ramp);
    const matching=ramp&&handoff.value==='match';
    visible(optimize,matching&&weighted);
    join.hidden=help.hidden=!matching;
    visible(minRamp,matching);visible(handoffStep,matching);
    visible(seconds,enabled()&&mode.value==='time');
    visible(acceleration,ramp);visible(accelerationAxes,ramp);
    visible(jerk,smooth);visible(jerkAxes,smooth);
    motor.hidden=mode.value!=='torque';
    inertia.disabled=torque.disabled=panel.hidden||motor.hidden;
    for(const r of rows)r.refresh();
  }
  function read(){
    if(!enabled())return {};
    const slew={mode:mode.value,rate:rate.valueAsNumber,rateAxes:triple(rateAxes),step:step.valueAsNumber,settle:settle.valueAsNumber,
      reserve:reserve.valueAsNumber,search:search.value,allowLate:late.value==='trim',zones:rows.map(r=>r.read()),nextZone:next};
    if(!handoff.disabled)slew.handoff=handoff.value;
    if(!optimize.disabled)slew.optimize=optimize.value==='on';
    if(!minRamp.disabled)Object.assign(slew,{minRamp:minRamp.valueAsNumber,handoffStep:handoffStep.valueAsNumber});
    if(!seconds.disabled)slew.seconds=seconds.valueAsNumber;
    if(!acceleration.disabled)Object.assign(slew,{acceleration:acceleration.valueAsNumber,accelerationAxes:triple(accelerationAxes)});
    if(!jerk.disabled)Object.assign(slew,{jerk:jerk.valueAsNumber,jerkAxes:triple(jerkAxes)});
    if(!torque.disabled)Object.assign(slew,{torque:triple(torque),inertia:triple(inertia)});
    return {slew};
  }
  return {read,mode,handoff,optimize,update,enabled};
}

const basis=[[1,0,0],[0,1,0],[0,0,1]];
const point=(q,b)=>unit(compose(quaternionAxes(q),b));
const samples=(n,fn)=>Array.from({length:n+1},(_,k)=>fn(k/n));
const trace=(q,r,b)=>samples(96,u=>point(slerp(q,r,u),b));
const timeLabel=t=>new Date(t).toISOString().slice(11,23);
// Orthographic projection onto a unit sphere. Rotation is entirely local.
// Scrubbing requests just one pose at a time from the resolved draft worker.
export function transitionPreview(ctx,host,plan,s,worker,lanes,detail){
  const {el,btn}=ctx,zones=s.zones??[],rows=plan.transitions;
  const box=el(host,'details','','ap-turn');
  el(box,'summary','Inspect slew in 3D');
  for(const name of ['input','change'])box.addEventListener(name,e=>e.stopPropagation());
  function pick(label,names){
    const field=el(box,'label',label),list=el(field,'select');
    for(const [i,name] of names.entries())el(list,'option',name).value=i;
    return list;
  }
  const turn=pick('Transition',rows.map((w,i)=>(i+1)+' · '+plan.labels[w.rule]+' · '+w.reason+' · '+timeLabel(w.start)));
  const choice=pick('Direction',zones.map(z=>z.name||z.source).concat(['Body X','Body Y','Body Z']));
  const canvas=el(box,'canvas'),g=canvas.getContext('2d');
  Object.assign(canvas,{width:800,height:570,tabIndex:0});
  canvas.setAttribute('aria-label','TEME pointing sphere. Drag or use arrow keys to rotate.');
  const legend=el(box,'div','','ap-key');
  const key=(name,color)=>{el(legend,'span',name).style.color=color;};
  const teal='#64e3cf',amber='#ffbd69',rose='#ff8d91',blue='#96bdff';
  key('━ Plan',teal);key('┄ Direct','#c0c7d9');key('● Actual',amber);key('◇ Estimate',blue);
  const range=el(box,'input');
  range.type='range';range.step=1;range.setAttribute('aria-label','Slew UTC');
  const metric=el(box,'div','','ap-detail');
  btn(box,'Center view',()=>{center();draw();});
  const note=el(box,'p','Drag the sphere to rotate. Faint lines are on the far side. The dashed arc is the direct rotation.');
  const cursors=[...lanes.querySelectorAll('.ap-bar')].map(bar=>el(bar,'span','','ap-cursor'));
  let w,zone,body,actualPath,straight,view,pose,pending,waiting=false;
  function center(){
    const front=straight[48],right=unit(cross(Math.abs(front[2])<.95?basis[2]:basis[1],front));
    view=[right,cross(front,right),front];
  }
  function update(t){
    w=rows[turn.selectedIndex];
    zone=zones[choice.selectedIndex];
    body=unit(zone?.body??basis[choice.selectedIndex-zones.length]);
    straight=trace(w.legs[0].a,w.legs.at(-1).b,body);
    actualPath=w.legs.flatMap(l=>l.ramp?samples(96,u=>unit(compose(legPose(l,l.start+u*(l.end-l.start)).axes,body))):trace(l.a,l.b,body));
    range.min=w.start;range.max=w.end-1;
    range.value=t??Math.round((w.start+w.end)/2);
    center();request();
  }
  function send(){
    if(waiting||!pending||!box.open)return;
    waiting=true;
    worker.postMessage({inspect:pending});pending=null;
  }
  function request(){
    pending={index:choice.selectedIndex,t:range.valueAsNumber};
    send();
  }
  worker.onmessage=({data})=>{
    waiting=false;
    if(data.error){metric.textContent=data.error;return;}
    if(!pending&&data.pose&&box.open){pose=data.pose;draw();}
    send();
  };
  function draw(){
    if(!pose||!box.open||pose.index!==choice.selectedIndex||pose.t!==range.valueAsNumber)return;
    const {t,command,actual,estimate,reference,rate}=pose;
    for(const c of cursors)c.style.left=100*(t-plan.start)/(plan.end-plan.start)+'%';
    detail.textContent=plan.labels[w.rule]+' · '+timeLabel(t)+' UTC · '+w.reason;
    const project=p=>[dot(p,view[0])*118,-dot(p,view[1])*118,dot(p,view[2])];
    const line=(points,color,width=1,dash=[])=>{
      const path=points.map(project);
      for(const far of [true,false]){
        g.beginPath();g.setLineDash(dash);g.globalAlpha=far?.24:1;
        let last=path[0],pen=false;
        for(const p of path.slice(1)){
          if((p[2]+last[2]<0)===far){
            if(!pen)g.moveTo(...last.slice(0,2));
            g.lineTo(...p.slice(0,2));pen=true;
          }else pen=false;
          last=p;
        }
        g.strokeStyle=color;g.lineWidth=width;g.stroke();
      }
      g.globalAlpha=1;g.setLineDash([]);
    };
    g.setTransform(2,0,0,2,400,285);g.clearRect(-200,-143,400,286);
    const shade=g.createRadialGradient(-36,-60,0,0,0,118);
    shade.addColorStop(0,'#17344a');shade.addColorStop(1,'#081727');
    g.fillStyle=shade;g.beginPath();g.arc(0,0,118,0,Math.PI*2);g.fill();
    g.strokeStyle='#487089';g.lineWidth=.8;g.stroke();
    for(let i=0;i<180;i+=30)line(samples(90,k=>rotate(rotate(basis[0],basis[1],360*k),basis[2],i)),'#34536a',.55);
    for(const lat of [-60,-30,0,30,60])line(samples(90,k=>rotate(rotate(basis[0],basis[1],lat),basis[2],360*k)),'#34536a',.55);
    const mark=(v,color,r,kind='circle')=>{
      const [x,y,d]=project(v);
      g.save();g.translate(x,y);g.globalAlpha=d<0?.6:1;
      g.beginPath();g.lineWidth=1.7;
      if(kind==='diamond'){g.rotate(Math.PI/4);g.rect(-r,-r,2*r,2*r);}
      else g.arc(0,0,r,0,Math.PI*2);
      g.fillStyle=g.strokeStyle=color;
      if(kind==='circle')g.fill();else g.stroke();
      g.restore();
    };
    const ref=reference&&unit(reference.direction),inside=zone?.mode==='contain';
    if(ref){
      const r=zone.angle+(inside?-1:1)*((reference.radius??0)+(s.reserve??0));
      const n=unit(cross(ref,Math.abs(ref[2])<.95?basis[2]:basis[1]));
      if(r>=0&&r<=180)line(samples(120,k=>rotate(rotate(ref,n,r),ref,360*k)),inside?blue:rose,2);
      mark(ref,inside?blue:rose,2);
    }
    line(straight,'#c0c7d9',1.4,[4,4]);line(actualPath,teal,2);
    for(const l of w.legs)mark(point(l.b,body),teal,3,'ring');
    mark(straight[0],teal,3,'ring');
    if(command){
      g.save();g.translate(-148,83);
      for(const [i,axis] of command.entries()){
        const [x,y]=project(scale(axis,.31));
        const tint=[rose,teal,blue][i];
        line([[0,0,0],scale(axis,.25)],tint,1.6);
        g.fillStyle=tint;g.font='bold 11px monospace';g.textAlign='center';g.fillText('XYZ'[i],Math.hypot(x,y)<10?x+9:x,y+4);
      }
      g.restore();
      mark(unit(compose(command,body)),teal,7,'ring');
    }
    if(estimate)mark(unit(compose(estimate,body)),blue,5,'diamond');
    if(actual)mark(unit(compose(actual,body)),amber,3.5);
    const margin=zone&&zoneMargin(zone,actual,reference);
    metric.textContent=timeLabel(t)+' UTC · '+(rate==null?'Rate unavailable':rate.toFixed(2)+'°/s')+
      (pose.error==null?' · No actual pose':' · Error '+pose.error.toFixed(3)+'°')+
      (pose.navigation?' · Yaw '+pose.navigation.yaw.toFixed(2)+'° · β '+pose.navigation.beta.toFixed(2)+'°'+
        (pose.navigation.side?' · '+pose.navigation.side+' turn':''):'')+
      (zone?(margin==null?' · Clearance unknown':' · Clearance '+margin.toFixed(3)+'°'):'');
    metric.style.color=margin!=null&&margin<=(s.reserve??0)?amber:'';
    note.textContent=(zone?(inside?'Blue · stay inside. ':'Coral · stay outside. ')+'Cone includes reserve. ':'')+
      'Drag to rotate. Faint lines are on the far side. Dashed shows direct rotation. '+pose.source+'.'+(pose.reason?' '+pose.reason:'');
  }
  function orbit(dx,dy){
    view=view.map(x=>rotate(x,view[1],-dx));
    view=view.map(x=>rotate(x,view[0],-dy));
    draw();
  }
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);};
  canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId))orbit(e.movementX*.55,e.movementY*.55);};
  canvas.onkeydown=e=>{
    const d={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,-5],ArrowDown:[0,5]}[e.key];
    if(d){e.preventDefault();orbit(...d);}
  };
  range.oninput=request;
  turn.onchange=()=>update();choice.onchange=()=>update(range.valueAsNumber);
  box.ontoggle=()=>{
    for(const c of cursors)c.hidden=!box.open;
    if(box.open){if(!w)update();else request();}
  };
  for(const c of cursors)c.hidden=true;
  return (idx,t)=>{turn.selectedIndex=idx;box.open=true;update(t);box.scrollIntoView({block:'nearest'});};
}
