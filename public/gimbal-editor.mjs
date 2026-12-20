import {gimbalFields,gimbalOptions,joints,jointNames,driveRequests,driveQueue,driveSources} from './gimbal.mjs';
export function gimbalEditor(ctx,host,prior,owner){
  const {el,input,select}=ctx;
  const mode=select(host,'Drive mechanism','mountModel',{free:'Free rotation',joints:'Mechanical · azimuth, tilt, roll'},prior.mountModel??'free');
  const panel=el(host,'div','','sd-gimbal');
  el(panel,'p','Azimuth turns about parent +Z. Tilt turns about the rotated +Y. Roll turns about the optical axis. Equal stops lock a joint. Zero speed, acceleration or jerk disables that bound.');
  const items={};
  function field(container,[key,label,initial,min,max]){
    items[key]=input(container,label,key,prior[key]??initial,'number',{...(min!=null&&{min}),...(max!=null&&{max})});
  }
  field(panel,gimbalFields[0]);
  for(const [i,k] of joints.entries()){
    const group=el(panel,'details');
    const title=el(group,'summary'),row=el(group,'div','','sd-pair');
    const update=()=>{title.textContent=jointNames[i]+' · '+items[k+'MinDeg'].value+'° to '+items[k+'MaxDeg'].value+'°';};
    for(const f of gimbalFields.slice(1+i*5,6+i*5))field(row,f);
    group.oninput=update;group.onchange=update;update();
  }
  const blocks=input(panel,'Obstruction spheres · X, Y, Z, radius (m)','obstructions',prior.obstructions??'','text',{required:false});
  blocks.placeholder='0, 0.8, 0.4, 0.12';
  el(panel,'p','Centers are relative to the aperture in the parent frame. Separate spheres with semicolons. A blocked ray loses access. Use the minimum and maximum travel fields for hard stops.');
  const tasks=el(panel,'details','','sd-drive-tasks');
  const title=el(tasks,'summary');
  const schedule=select(tasks,'Schedule source','driveSource',driveSources,prior.driveSource??'calendar');
  const rule=select(tasks,'Pointing rule','driveRule',{'0':'All assigned rules'},'0');
  const linkedHelp=el(tasks,'p');
  let parent;
  const manual=el(tasks,'div');
  el(manual,'p','An empty schedule tracks continuously. Adding a task starts the drive at zero, clamped to the joint stops. Higher priority interrupts lower priority. List order breaks ties. Service resumes only after settling.');
  const limits=el(tasks,'div','','sd-pair');
  tasks.insertBefore(limits,manual);
  for(const f of gimbalFields.slice(16))field(limits,f);
  tasks.insertBefore(el(tasks,'p','Use −1 for automatic preparation, 0 to disable it, or a positive lead limit.'),manual);
  el(manual,'p','A parked task reserves the mount without granting service. Fixed angles are absolute joint positions.');
  const controls=el(manual,'div','','sd-pair');
  function draft(label,k,d){
    return input(controls,label,'driveDraft_'+k,d,'text',{required:false});
  }
  const name=draft('Task name','name','');
  const kind=select(controls,'Command','driveDraft_kind',{track:'Follow pointing law',fixed:'Fixed joint angles',park:'Park / unavailable'},'track');
  const start=draft('Start · seconds or UTC','start','0'),end=draft('Stop · seconds or UTC','end','60');
  const priority=draft('Priority','priority','1'),angles=draft('Az, tilt, roll · °','angles','0, 0, 0');
  const actions=el(manual,'div','','sd-actions');
  const source=el(manual,'details');el(source,'summary','Edit or paste CSV');
  el(source,'p','Start, stop, priority, command, azimuth, tilt, roll, name. Use seconds from drive initialization or ISO UTC ending in Z. Leave angles blank for track and park.');
  const csv=el(source,'textarea');csv.name='driveWindows';csv.rows=5;csv.value=prior.driveWindows??'';
  csv.style.cssText='width:100%;box-sizing:border-box;resize:vertical';
  csv.setAttribute('aria-label','Drive task CSV');
  const message=el(manual,'p'),chart=el(manual,'div'),list=el(manual,'div'),summary=el(manual,'p');
  const fields=[name,kind,start,end,priority,angles,csv];
  let editing=-1,priorValue;
  function refresh(){
    const linked=schedule.value!=='calendar';
    manual.hidden=linked;rule.parentElement.hidden=linkedHelp.hidden=!linked;
    rule.disabled=!linked||panel.hidden;schedule.disabled=panel.hidden;
    for(const field of fields)field.disabled=linked||panel.hidden;
    if(parent!==owner.value){
      const desired=parent==null?prior.driveRule??0:0;
      parent=owner.value;
      const rules=ctx.graph.objects.get(parent)?.record?.[16]?.attitudeProgram?.rules??[];
      rule.replaceChildren(new Option('All assigned rules','0'));
      for(const [i,r] of rules.entries())rule.add(new Option((r.name||r.target||r.kind)+' · ID '+(r.uid??i+1),String(r.uid??i+1)));
      rule.value=String(desired);
      if(rule.selectedIndex<0)rule.add(new Option('Missing rule · '+desired,String(desired),true,true));
    }
    if(linked){
      priorValue=null;title.textContent='Drive schedule · '+driveSources[schedule.value];
      const program=ctx.graph.objects.get(parent)?.record?.[16]?.attitudeProgram;
      linkedHelp.textContent=!program?.schedule?'Choose a spacecraft with a timed pointing program.':
        schedule.value==='tracked'&&!program.schedule.assess?'Enable Tracking check in the spacecraft program.':
        schedule.value==='executed'&&!program.dynamics?'Enable closed-loop dynamics in the spacecraft program.':
        'Uses resolved spacecraft windows on every run. The mount follows its own pointing law, then qualifies service using its own motion and settling limits.';
      return;
    }
    angles.parentElement.hidden=kind.value!=='fixed';angles.disabled=panel.hidden||kind.value!=='fixed';
    if(priorValue===csv.value)return;
    priorValue=csv.value;message.textContent='';summary.textContent='';list.replaceChildren();chart.replaceChildren();
    try{
      const requests=driveRequests(csv.value,ctx.project.start);
      title.textContent=requests.length?'Drive schedule · '+requests.length+' task'+(requests.length===1?'':'s'):'Drive schedule · continuous';
      const rows=csv.value.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!/^start(?:_utc)?,/i.test(s));
      const queue=driveQueue(requests);
      const allocated=new Map();
      if(queue.length){
        const a=queue[0].start,span=queue.at(-1).end-a;
        chart.style.cssText='position:relative;height:16px;margin:10px 0;background:#122c42;border-radius:3px;overflow:hidden';
        for(const w of queue){
          allocated.set(w.id,(allocated.get(w.id)??0)+w.end-w.start);
          const bar=el(chart,'span');
          bar.style.cssText='position:absolute;height:100%;left:'+100*(w.start-a)/span+'%;width:'+100*(w.end-w.start)/span+'%;background:'+({park:'#f2ae69',fixed:'#96bdff',track:'#64e3cf'}[w.kind]);
          bar.title=w.name+' · '+new Date(w.start).toISOString()+' – '+new Date(w.end).toISOString();
        }
      }else chart.style.cssText='';
      for(const [i,r] of requests.entries()){
        const line=el(list,'div','','sd-actions'),cells=rows[i].split(',').map(s=>s.trim());
        const span=allocated.get(r.id)??0;
        el(line,'span',r.name+' · '+r.kind+' · '+span/1000+' / '+(r.end-r.start)/1000+' s');
        ctx.btn(line,'Edit',()=>{
          editing=i;save.textContent='Update task';
          name.value=cells[7]??'';kind.value=r.kind;start.value=cells[0];end.value=cells[1];priority.value=r.priority;
          angles.value=(r.q??[0,0,0]).join(', ');refresh();name.focus();
        });
        ctx.btn(line,'Remove',()=>{rows.splice(i,1);write(rows);});
      }
      if(requests.length)summary.textContent='Allocated before motion and settling. Use Mount history for actual readiness. The drive checks pointing error at each integration step and task boundary.';
    }catch(e){message.textContent=e.message;title.textContent='Drive schedule · check CSV';}
  }
  function write(rows){
    editing=-1;save.textContent='Add task';csv.value=rows.join('\n');
    refresh();csv.dispatchEvent(new Event('input',{bubbles:true}));
  }
  const save=ctx.btn(actions,'Add task',()=>{
    try{
      if(name.value.includes(','))throw Error('Use a task name without commas.');
      const q=kind.value==='fixed'?angles.value.trim().split(/[ ,]+/):['','',''];
      if(q.length!==3)throw Error('Enter three joint angles.');
      const rows=csv.value.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!/^start(?:_utc)?,/i.test(s));
      rows[editing<0?rows.length:editing]=[start.value,end.value,priority.value,kind.value,...q,name.value.trim()].join(',');
      driveRequests(rows.join('\n'),ctx.project.start);write(rows);message.textContent='Task saved in this draft.';
    }catch(e){message.textContent=e.message;}
  });
  csv.oninput=()=>{editing=-1;save.textContent='Add task';refresh();};
  kind.onchange=schedule.onchange=refresh;
  function update(){
    panel.hidden=mode.value!=='joints';
    for(const f of [...Object.values(items),blocks,...fields])f.disabled=panel.hidden;
    refresh();
    return !panel.hidden;
  }
  mode.onchange=update;update();
  return {update,read:()=>mode.value==='joints'?gimbalOptions({mountModel:mode.value,obstructions:blocks.value,driveSource:schedule.value,driveRule:Number(rule.value),
    driveWindows:schedule.value==='calendar'?csv.value.trim():'',
    ...Object.fromEntries(Object.entries(items).map(([k,n])=>[k,n.valueAsNumber]))}):{}};
}
