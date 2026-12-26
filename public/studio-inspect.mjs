import {scheduledDrive} from './gimbal.mjs';
import {antennaSettings} from './rf-paths.mjs';
import {antennaModels} from './rf-antenna.mjs';
import {hardware} from './rf-equipment.mjs';
import {isEvent} from './lab-engine.mjs';
import {reviewCommands} from './script-editor.mjs';
import {inspectorPages} from './studio-registry.mjs';
import {spatialEditor,reuseReport} from './studio-study.mjs';

// Render the selected graph item with the same commands as the tree and menus.
// The desk owns selection, window state and the active timeline.
export function selectionInspector(ctx,time){
  const {el,btn,properties,manager}=ctx;
  function inspectorNavigation(host,n){
    const nav=el(host,'nav','','sd-inspect-nav');
    nav.setAttribute('aria-label','Inspect '+n.name);
    const count=ctx.multiple().length;
    const caption=n.hardware?'Equipment':n.op==='rfAntenna'?'Antenna':n.chain?'Chain':n.device?'Device':'';
    const edit=btn(nav,caption?caption+' properties…':'Properties…',()=>properties(n.id),'sd-inspect-edit');
    edit.title='Edit '+n.name+' · Alt+Enter';
    const actions=btn(nav,count>1?'Actions ('+count+') ▾':'Actions ▾',()=>{
      const {left,bottom}=actions.getBoundingClientRect();
      ctx.contextMenu(left,bottom,actions);
    });
    actions.setAttribute('aria-haspopup','menu');
    actions.title=count>1?'Selection actions for '+count+' objects. The active object is '+n.name:'Analysis, graphics and object commands';
    const jump=el(nav,'select');
    jump.setAttribute('aria-label','Go to a property or tool');
    jump.add(new Option('Go to a property or tool…',''));
    const routes=new Map();
    function group(label,items){
      if(!items.length)return;
      const list=el(jump,'optgroup');list.label=label;
      for(const [key,name,fn] of items){
        routes.set(key,fn);
        list.append(new Option(name,key));
      }
    }
    group('Properties',inspectorPages(n,ctx.graph).map(name=>['page:'+name,name,()=>properties(n.id,name)]));
    const at=(name,fn)=>[name,name,fn];
    group('Analysis',[
      at('Quantity explorer',()=>ctx.command('explore')),
      ...(n.op?[at('Inspect value…',()=>ctx.command('inspectValue'))]:[]),
      ...ctx.quantityTools(n).map(([label,go])=>at(label,go)),
      at('Analysis Workbench',()=>ctx.command('workbench')),
      at('Reports & Graphs',()=>ctx.command(n.point||n.record?'fields':'report')),
      at('Connections',()=>ctx.command('users')),
      at('Dependency diagram',()=>ctx.dependencies())
    ]);
    if(n.record||n.point){
      group('Object and view',[
        at('Add equipment…',()=>ctx.command('child')),
        at('Graphics manager',()=>ctx.command('graphics',true)),
        at('View settings',()=>ctx.command('settings'))
      ]);
    }
    group('Scripting',[
      ...(n.channels||n.type==='grid'||n.op?[at('Run analysis in a script…',()=>{
        const step=n.op?host.querySelector('[name=stepSeconds]'):null;
        if(step&&!step.reportValidity())return;
        const request={id:n.id,time:ctx.time(),...(step&&{stepSeconds:step.valueAsNumber})};
        reviewCommands(ctx,{version:1,commands:[{action:'inspect',id:n.id}],request},
          'Run · '+n.name,'Use the console to compute this result with the current project inputs. Check validates the program without computing the full report.');
      })]:[]),
      at('Inspect object in a script…',()=>reviewCommands(ctx,{version:1,commands:[{action:'inspect',id:n.id},{action:'impact',id:n.id}]},
        'Inspect · '+n.name,'Run these read-only commands in the console to see properties, editable fields and dependencies for this exact object.')),
      at('Script console',()=>ctx.command('console'))
    ]);
    jump.onchange=async()=>{
      const go=routes.get(jump.value);jump.value='';
      try{await go?.();}catch(err){ctx.say(err.message,true);}
    };
    if(count>1)el(host,'p',count+' selected · Properties, Rename and Duplicate use '+n.name+'. Show, Hide and Delete apply to the selection.','sd-selection-note');
  }
  function actions(host,n){
    const links=el(host,'div','','sd-object-links');
    const explore=btn(links,'Quantity explorer…',()=>ctx.command('explore'),'qe-launch');
    explore.title='Inspect available values for '+n.name;
    const exportButton=btn(links,'Export properties…',()=>ctx.dataTools('properties',[n.id]),'dt-property');
    exportButton.title='Review and export the applied settings for '+n.name;
    if(['vehicleBus','vehicleValue','vehicleAxis'].includes(n.op))btn(host,'Spacecraft systems…',()=>ctx.command('vehicleSystems'),'wide primary');
    if(n.hardware){
      const spec=hardware[n.op];
      el(host,'p',spec.label+' · '+n.params[spec.axis]+' '+spec.unit);
      const used=[...ctx.graph.walk(n.id,ctx.graph.users)].map(k=>ctx.graph.objects.get(k)).filter(o=>o?.op==='downlinkRate');
      el(host,'p',used.length+' dependent RF path'+(used.length===1?'':'s'));
      btn(host,'New RF link…',()=>ctx.command('rfLink'),'wide');
      btn(host,'Show dependencies',()=>ctx.command('users'),'wide');
      btn(host,'Parameter study…',()=>ctx.trade(),'wide');
      if(used.length)btn(host,'Receiver operations…',()=>ctx.command('rfOperations'),'wide');
      return;
    }
    if(n.op==='rfAntenna'){
      const ant=antennaSettings(n);
      el(host,'p',antennaModels[ant.model]+' · '+ant.frequencyMHz+' MHz · '+ant.polarization);
      el(host,'p',ctx.graph.items.get(n.refs.parent).name+' · '+(ant.law==='local'?'Local vertical':'Track RF partner'));
      btn(host,'New RF link…',()=>ctx.command('rfLink'),'wide');
      btn(host,'Show dependencies',()=>ctx.command('users'),'wide');
      btn(host,'Parameter study…',()=>ctx.trade(),'wide');
      el(host,'p','Reference gain is evaluated on the antenna axis at the design frequency. Use a link for gain toward a partner.','sd-source');
      return;
    }
    if(n.channels)btn(host,'Reuse a column…',()=>reuseReport(ctx,n),'wide');
    if(n.definition)btn(host,'Add Workbench figure…',()=>spatialEditor(ctx,n.definition),'wide');
    if(n.type==='group')btn(host,'Reduce over members…',()=>spatialEditor(ctx,null,null,n),'wide');
    if(n.figure){
      const f=n.figure;
      el(host,'p',ctx.graph.items.get('coverage:'+n.coverageId).name+' / '+f.name+'\n'+f.metric+' · '+f.statistic+' '+f.unit);
      btn(host,'Figure properties…',()=>properties(n.id,'Metric'),'wide');
      btn(host,'Map figure…',()=>ctx.ui.outputForm('map',n.coverageId,null,f.id),'wide primary');
      btn(host,'Results by location…',()=>ctx.ui.outputForm('table',n.coverageId),'wide');
      return;
    }
    if(n.op==='behavior'){
      if(n.params.engine==='python'){
        const active=n.pythonTrace&&n.pythonTrace.key===n.controllerKey;
        el(host,'p',active?'Python · '+n.pythonTrace.count.toLocaleString()+' saved ticks · playback only':
          (n.pythonTrace?'Inputs changed. ':'')+'Open the controller and run Python to generate its commands.','sd-source');
      }
      const row=el(host,'div','','sd-actions');
      const outputs=[...ctx.graph.objects.values()].filter(o=>o.refs?.controller===n.id);
      btn(row,'Edit controller…',()=>ctx.properties(n.id),'primary');
      btn(row,'Controller history…',()=>manager('reports',{owner:n.id,domain:'',
        title:(n.name+' · Controller history').slice(0,100),
        channels:[n.id,...outputs.filter(o=>o.op==='behaviorValue').map(o=>o.id)],
        stepSeconds:Math.max(.1,Math.min(86400,n.params.stepSeconds))}));
      const modes=outputs.filter(o=>o.op==='behaviorMode').map(o=>o.id);
      if(modes.length)btn(row,'Show mode timeline',()=>time.pin(modes,{focus:true}));
      el(host,'p','Use modes as eligibility conditions, direction outputs as pointing commands and scalar channels in formulas.','sd-source');
    }
    if(n.record||n.point||n.type==='body'){
      const row=el(host,'div','','sd-actions');
      btn(row,'Browse data',()=>manager('reports',{owner:n.id}),'primary').id='sd-browse';
      if(n.record||n.point)btn(row,'Access…',()=>manager('access',{owner:n.id})).id='sd-open-access';
      if(n.record||n.point)btn(row,'Navigation & timing…',()=>ctx.command('pnt')).id='sd-pnt-open';
      if(n.record||n.point&&(!n.point.geometry||n.point.geometry.kind==='route'))
        btn(row,'Mission engineering…',()=>ctx.command('engineering')).id='sd-engineering-open';
      if(n.record)btn(row,'Spacecraft systems…',()=>ctx.command('vehicleSystems')).id='sd-open-vehicle-systems';
      if(n.record)btn(row,'Radiation…',()=>ctx.command('radiation')).id='sd-radiation-open';
    }else if(n.channels||isEvent(n)){
      const row=el(host,'div','','sd-actions');
      if(n.device?.kind==='sensor'&&ctx.graph.objects.get(n.device.parent)?.record)
        btn(row,'Create coverage…',()=>ctx.ui.coverage(null,n.id)).id='sd-sensor-coverage';
      if(n.device&&ctx.graph.objects.get(n.id+'-rule')?.owner===n.id){
        btn(row,'Pointing history…',()=>manager('reports',{owner:n.device.parent,domain:'',
          title:(n.name+' · Pointing history').slice(0,100),
          channels:['unobstructed','visible','rule','mount-rate','mount-acceleration','command-error','angle']
            .map(k=>n.id+'-'+k).filter(id=>ctx.graph.objects.get(id)?.owner===n.id).concat(n.id)
        }));
        el(host,'p','Rule 0 uses the fallback. Compare the selected rule and tracking error with actual access during each slew.','sd-source');
      }
      if(n.device&&ctx.graph.objects.get(n.id+'-axis')?.params?.mountModel==='joints'){
        btn(row,'Mount history…',()=>manager('reports',{owner:n.device.parent,domain:'',
          title:(n.name+' · Mount history').slice(0,100),
          channels:['joint-Azimuth','joint-Tilt','joint-Roll','mount-rate','mount-error','joint-Travel','joint-StopError','clearance',
            ...(scheduledDrive(ctx.graph.objects.get(n.id+'-axis').params)?['joint-Task','joint-Phase','joint-Ready','joint-Shortfall']:[])]
            .map(k=>n.id+'-'+k).filter(id=>ctx.graph.objects.has(id))
        }));
        if(ctx.graph.objects.has(n.id+'-drive-assigned')){
          btn(row,'Show drive timeline',()=>{
            time.pin([...['assigned','prepare','settle','park','missed','service'].map(series=>n.id+'-drive-'+series),n.id],{focus:true});
          });
          el(host,'p','Drive service begins after settling. Compare it with device access for visibility, obstructions and field limits.','sd-source');
        }
        el(host,'p','The joint angles follow the timeline. Coral arcs mark body obstructions. Mount history includes joint travel and tracking error.','sd-source');
      }
      if(n.device?.history){
        btn(row,'Show pointing timeline',()=>{
          const p=ctx.graph.objects.get(n.device.history).params;
          const phases=['ready','settle','slew'];
          if(p.sunKeepoutDeg)phases.push('sun');
          if(p.earthKeepoutDeg)phases.push('earth');
          if(p.mode!=='law')phases.push('missing');
          for(const phase of phases)time.pin(n.id+'-'+phase);
          time.pin(n.id);
        }).id='sd-pointing-time';
        el(host,'p','Red beam · observation blocked. The pointing timeline shows slews, settling, exclusions and any missing attitude samples.','sd-source');
      }
      if(n.chain?.mode==='adaptive'){
        btn(row,'Spectrum analyzer…',async()=> (await import('./rf-spectrum-panel.mjs')).openSpectrum(ctx,n.id+'-path1-hop1-rate'));
        btn(row,'RF coverage & trades…',async()=> (await import('./rf-studio.mjs')).openRFStudy(ctx,n.id));
        btn(row,'RF equipment…',()=>ctx.command('rfEquipment'));
        btn(row,'Receiver operations…',()=>ctx.command('rfOperations'));
        el(host,'p','The first route supplies the antenna overlays. Select a route in the analyzer to compare alternatives.','sd-source');
      }
      if(n.device||n.chain)el(host,'p',n.device?
        'Selected beam · cyan inside the field, amber outside. Display ends at target distance, Earth or the range limit. Check the timeline for access.':
        'The 3D globe shows the first available route during service. Open chain properties for handovers and per-route results.','sd-source');
      if(n.relationship)btn(row,'Edit access…',()=>manager('access',{id:n.id}),'primary');
      if(isEvent(n))btn(row,'Pin on timeline',()=>time.pin(n.id));
      btn(row,'Reports & Graphs…',()=>manager('reports',n.channels?{reportId:n.id}:{domain:n.id}));
    }
  }
  return {inspectorNavigation,actions};
}

const iso=t=>new Date(t).toISOString().slice(0,-1);
function format(v,unit=''){
  if(v==null)return 'No data';
  if(typeof v==='boolean')return v?'True':'False';
  const numbers=x=>Array.isArray(x)?x.map(numbers).join('  '):Number.isFinite(x)?String(+x.toPrecision(9)):'No data';
  return numbers(v)+(unit&&unit!=='1'?' '+unit:'');
}
export function openInspector(ctx){
  const {el,btn,input,select}=ctx,w=ctx.windowFor('explain','Inspect value','wide');
  const fields=[...ctx.graph.objects.values()].filter(n=>n.op);
  if(!fields.length){
    el(w.body,'p','Create or choose a calculation to see its inputs and operating limits.');
    btn(w.body,'Analysis Workbench',()=>ctx.manager('workbench'),'primary');return;
  }
  const form=el(w.body,'div','','sd-pair');
  const field=select(form,'Quantity','quantity',Object.fromEntries(fields.map(n=>[n.id,n.name])),ctx.selected);
  const clock=input(form,'Instant · UTC','instant',iso(ctx.time()),'datetime-local',{step:'.001',min:iso(ctx.project.start),max:iso(ctx.project.end)});
  const actions=el(w.body,'div','','sd-actions');
  btn(actions,'Evaluate',refresh,'primary');
  btn(actions,'Use timeline time',()=>{clock.value=iso(ctx.time());return refresh();});
  btn(actions,'Go to instant',()=>ctx.seek(instant()));
  btn(actions,'Properties…',()=>ctx.properties(field.value));
  btn(actions,'Show script',()=>{
    const id=field.value,time=instant();
    reviewCommands(ctx,{version:1,commands:[{action:'inspect',id}],request:{id,mode:'explain',time}},
      'Inspect value · '+ctx.graph.items.get(id).name,
      'Evaluate this quantity and its inputs at '+iso(time)+'Z on this project. These commands are read only.');
  });
  const tools=el(w.body,'div','','sd-actions');
  const output=el(w.body,'div','','sd-trace');
  const instant=()=>{
    const t=Date.parse(clock.value+'Z');
    if(!Number.isSafeInteger(t)||t<ctx.project.start||t>ctx.project.end)throw Error('Choose a UTC instant within the scenario.');
    return t;
  };
  let serial=0;
  function render(data){
    output.replaceChildren();
    const result=data.rows[0];
    el(output,'small',(result.operation+(data.rows.length>1?' · '+(data.rows.length-1)+' inputs':'')).toUpperCase(),'st-type');
    el(output,'h2',format(result.value,result.unit),'sd-sample');
    for(const row of data.rows){
      const block=el(output,'section');
      const title=el(block,'div');
      const name=btn(title,row.name,()=>ctx.properties(row.id));name.title='Open properties · '+row.id;
      el(title,'strong',format(row.value,row.unit),row.value==null?'missing':'');
      el(block,'small',[row.operation,row.formula,row.source,
        Number.isFinite(row.epoch)?'Epoch '+iso(row.epoch)+'Z':''].filter(Boolean).join(' · '),'sd-source');
      if(row.transition)el(block,'p','Across ±1 s   '+format(row.transition.before)+' → '+format(row.transition.after),'sd-sample');
      if(row.gap){
        const g=row.gap;
        el(block,'p',g.label+' · '+iso(g.start)+'Z to '+iso(g.end)+'Z');
        if(g.missing)el(block,'p','Some of the coverage window lacks ephemeris data.');
        for(const [edge,t,names] of [['Start',g.start,g.before],['End',g.end,g.after]])
          btn(block,edge+' · '+(names.join(', ')||'window boundary'),()=>{clock.value=iso(t);ctx.seek(t);return refresh();});
      }
      if(!row.details?.length)continue;
      const details=el(block,'details');details.open=row.details.length<9;
      el(details,'summary','Contributors and limits · '+row.details.length+(row.details.length===101?' shown':''));
      for(const d of row.details){
        const line=el(details,'div');
        el(line,'span',d.label);
        el(line,'strong',format(d.value,d.unit),d.value==null?'missing':'');
      }
    }
    w.notice.textContent='UTC '+iso(data.time)+'Z · Inputs '+data.revision+' · No data means unavailable. Negative margins exclude access.';
  }
  async function refresh(){
    const ticket=++serial;
    tools.replaceChildren();
    const node=ctx.graph.items.get(field.value);
    if(!node){output.replaceChildren();w.notice.textContent='This quantity was removed. Reopen Inspect value.';return;}
    for(const [label,open] of ctx.quantityTools(node))btn(tools,label,open);
    output.replaceChildren();w.notice.textContent='Evaluating inputs…';
    try{
      const data=await ctx.compute({id:field.value,mode:'explain',time:instant()});
      if(ticket===serial&&output.isConnected)render(data);
    }catch(e){if(ticket===serial)w.notice.textContent=e.message;}
  }
  field.onchange=clock.onchange=refresh;
  return refresh();
}
