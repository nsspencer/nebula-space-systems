import {graphicsThemes,themeSections,acceptsThemeInput,applyGraphicsTheme,supportsStudioLayer,graphicsRoles,geometryInView,markerInheritance,markerConflictIds,markerConflicts} from './workspace-view.mjs';
import {zoneMargin} from './attitude-transition.mjs';
import {propertyWorkspaceEdit} from './script-program.mjs';
import {reviewCommands} from './script-editor.mjs';
import {surfacePath,surveyText,measureSurface,groundRanges,surveyUnits} from './surface-geodesy.mjs';
import {frameAxes,RAD,dot,spin,LIGHT_SPEED_KM_S} from './component-math.mjs';
import {frameBasis} from './studio-frames.mjs';
import {bodyVectors,sunlightFraction} from './forces.mjs';
import {liveDrivers,liveVehicle,noradKey,angularDomain,applyGuideTurn,guideRotationEffect,geometrySettings,validateLiveGeometry} from './workspace-view.mjs';
import {satelliteRecord,stateAt} from './astro.mjs';
import {geodeticWGS84} from './geography.mjs';
import {add,sub,scale,unit,norm,angle,cross,rotate,resolve,compose,attitudeAxes} from './component-math.mjs';
import {beamEndpoint,beamFrame,beamCurves,pairedProfile} from './instrument-math.mjs';
import {compatibleUnits,conversionFactor} from './unit-catalog.mjs';
import {rampFraction,rampColor,effectRange,markerOutput,activeWindow,markerSettings,markerBindings,markerClasses,markerQuantities,markerInputs,layerEnabled,viewDefaults} from './workspace-view.mjs';

// Shared by the marker, path color and path event editors. Defer destination
// lookup until expansion. Only a page of matches is mounted for large fleets.
export function graphicInputEditor(host,objects,initial,title,prefix,accepts,memberLabel='Each matching member',share){
  const doc=host.ownerDocument;
  if(!doc)return {update(){},read:()=>initial}; // Non-DOM command previews.
  function add(parent,tag,text){
    const n=doc.createElement(tag);
    if(text)n.textContent=text;
    parent.append(n);return n;
  }
  const details=add(host,'details'),summary=add(details,'summary'),body=add(details,'div');
  details.className='of-graphic-inputs';
  const current=new Map(Object.entries(initial??{}));
  const parked=new Map();
  let candidates=new Map(),primary='',heading=title;
  function caption(){
    summary.textContent=heading+(current.size?' · '+current.size+' changed':'');
  }
  function draw(){
    body.replaceChildren();
    if(!details.open)return;
    add(body,'small','These choices affect only this graphic. Replacements use the original inputs, even when swapping two objects.');
    const byType=new Map();
    for(const [id,n] of candidates){
      if(id===primary)continue;
      if(!byType.has(n.type))byType.set(n.type,[...objects.values()].filter(x=>x.type===n.type&&(x.record||x.point)));
      const options=byType.get(n.type),row=add(body,'div');
      const label=add(row,'label',n.name+' · '+id),choose=add(label,'select');
      choose.name=prefix+'-'+id;
      const large=options.length>100;
      let offset=0,matches=options,nav,query;
      if(large){
        query=add(row,'input');query.type='search';query.placeholder='Filter by name or ID';
        query.setAttribute('aria-label','Find a replacement for '+n.name);
        nav=add(row,'div');
        query.oninput=()=>{
          const q=query.value.toLowerCase().trim();
          matches=options.filter(x=>(x.name+' '+x.id).toLowerCase().includes(q));
          offset=0;fill();
        };
      }
      function fill(){
        const selected=current.get(id)??'';
        choose.replaceChildren();
        function option(value,name){add(choose,'option',name).value=value;}
        option('','Keep '+n.name);
        if(accepts(n))option('@member',memberLabel);
        const page=large?matches.slice(offset,offset+30):matches;
        if(selected&&selected!=='@member'&&!page.some(x=>x.id===selected))option(selected,(objects.get(selected)?.name??'Missing')+' · '+selected);
        for(const x of page)if(x.id!==id||id===selected)option(x.id,x.name+' · '+x.id);
        choose.value=selected;
        if(!large)return;
        nav.replaceChildren();
        function move(change,text){
          const b=add(nav,'button',text);b.type='button';
          b.disabled=offset+change<0||offset+change>=matches.length;
          b.onclick=()=>{offset+=change;fill();};
        }
        move(-30,'Previous');
        add(nav,'small',matches.length?(offset+1)+'–'+(offset+page.length)+' / '+matches.length:'No matches');
        move(30,'Next');
      }
      choose.onchange=()=>{if(choose.value)current.set(id,choose.value);else current.delete(id);caption();};
      fill();
      if(share){
        const copy=add(row,'button','Use for matching effects');copy.type='button';
        copy.onclick=()=>{
          const count=share(id,choose.value);
          copy.textContent=count?'Updated '+count+' other '+(count===1?'effect':'effects'):'No other matching inputs';
        };
        choose.addEventListener('change',()=>{copy.textContent='Use for matching effects';});
      }
    }
  }
  details.ontoggle=draw;
  return {
    update(roles,member,detached=[],name=title){
      candidates=roles;primary=member;heading=name;
      // Keep gate-only choices while the user tries separate inputs. Hidden
      // substitutions must never be returned by read() or affect the preview.
      for(const [id,value] of parked){
        if(roles.has(id))current.set(id,value);
        if(roles.has(id)||!detached.some(map=>map?.has(id)))parked.delete(id);
      }
      for(const [id,value] of current)if(!roles.has(id)||id===member){
        if(!roles.has(id)&&detached.some(map=>map?.has(id)))parked.set(id,value);
        current.delete(id);
      }
      details.hidden=!roles.size||roles.size===1&&roles.has(member);
      caption();draw();
    },
    assign(id,value){
      if(!candidates.has(id)||id===primary)return false;
      if(value)current.set(id,value);else current.delete(id);
      caption();draw();return true;
    },
    read:()=>current.size?Object.fromEntries(current):undefined
  };
}
// Missing map = inherit the driver's substitutions. An explicit empty
// map means the condition keeps all authored inputs, even on a group.
export function graphicConditionEditor(host,objects,initial,label,prefix,accepts,memberLabel,shared,refresh){
  const doc=host.ownerDocument;
  if(!doc)return {update:()=>initial!==undefined,detached:()=>null,read:()=>initial};
  const area=doc.createElement('div'),toggle=doc.createElement('input'),caption=doc.createElement('label');
  const choices=doc.createElement('div');
  toggle.type='checkbox';toggle.name=prefix+'-separate';toggle.checked=initial!==undefined;
  caption.append(toggle,'Separate '+label.toLowerCase()+' inputs');
  area.className='of-condition-inputs';
  area.append(caption,choices);host.append(area);
  const editor=graphicInputEditor(choices,objects,initial,label+' inputs',prefix,accepts,memberLabel);
  let active=false,available,seeded=toggle.checked;
  toggle.oninput=()=>{
    if(toggle.checked&&!seeded){
      const snapshot=shared();
      for(const id of available.keys())if(snapshot?.[id])editor.assign(id,snapshot[id]);
      seeded=true;
    }
    refresh();
    if(active)choices.querySelector('details').open=true;
  };
  return {
    update(gate){
      available=markerInputs(objects,gate);
      area.hidden=!gate||!available.size;
      active=!!gate&&toggle.checked;
      choices.hidden=!active;
      editor.update(available,'');
      return active;
    },
    detached:()=>active?available:null,
    read:()=>active?editor.read()??{}:undefined
  };
}
export function bindingPage(ctx,node,add,view=activeWindow(ctx.project)){
  const {el,select,input,graph:g}=ctx;
  if(node.record)add('Track & model',f=>{
    const spec=view.tracks?.[node.id]??{};
    const choices=Object.fromEntries([...g.objects.values()].filter(n=>['condition','interval'].includes(n.type)).map(n=>[n.id,n.name]));
    el(f,'p','Selected orbit in '+view.name+'. Only conditions and intervals can clip the path. Apply a threshold to turn a scalar into a condition.');
    const mask=select(f,'Draw path during','interval',{'':'Complete orbit',...choices},spec.interval);
    mask.required=false;
    const color=input(f,'Path color','trailColor',spec.color??node.record[16]?.color??'#ffca7d','color');
    const scale=input(f,'Ride model scale','scale',spec.scale??1,'number',{min:.25,max:2});
    const angles=['roll','pitch','yaw'].map(k=>input(f,'Display '+k+' · °',k,spec[k]??0,'number',{min:-360,max:360}));
    el(f,'p','The visual offset is applied after attitude and panel tracking. It does not change the physical pointing model.');
    el(f,'p','Rotation · '+(spec.motion?.mode??'auto')+'. Fly alongside and choose Object rotation next to End ride to edit this object’s motion in this window.');
    return next=>{
      const dest=next.workspace.views.find(v=>v.id===view.id);
      dest.tracks??={};
      dest.tracks[node.id]={interval:mask.value,color:color.value,scale:scale.valueAsNumber,...Object.fromEntries(angles.map(a=>[a.name,a.valueAsNumber])),...(spec.motion&&{motion:spec.motion})};
    };
  });
  add('Data graphics',f=>{
    const init=view.bindings?.[node.id],fields=[...g.objects.values()].filter(n=>n.op&&['scalar','condition','interval'].includes(n.type));
    el(f,'p',view.name+' · Effects run in order. Visibility conditions must all pass. Later settings override the same property. These are display changes only.');
    const stack=el(f,'div');let serial=0;
    const signal=()=>stack.dispatchEvent(new Event('change',{bubbles:true}));
    const local=Object.fromEntries(Object.entries(markerQuantities).filter(([key])=>
      !((node.point||node.id==='@locations')&&['@speed','@radial'].includes(key)&&
        ![init,...init?.also??[]].some(s=>s?.id===key))).map(([key,q])=>[key,'Each object · '+q.label+' · '+q.unit]));
    const gates=Object.fromEntries(fields.filter(n=>n.type!=='scalar').map(n=>[n.id,n.name]));
    const unitOf=id=>Object.hasOwn(markerQuantities,id)?markerQuantities[id].unit:id?g.unit(id)??'':'';
    function create(source){
      const card=el(stack,'fieldset'),num=serial++;
      const row=el(card,'div','','sd-tools');
      el(row,'strong','Effect');
      ctx.btn(row,'Earlier',()=>{if(card.previousElementSibling)stack.insertBefore(card,card.previousElementSibling);signal();});
      ctx.btn(row,'Later',()=>{if(card.nextElementSibling)stack.insertBefore(card.nextElementSibling,card);signal();});
      ctx.btn(row,'Remove',()=>{card.remove();stack.dispatchEvent(new Event('change',{bubbles:true}));});
      card.read=editor(card,source,num);
    }
    function editor(f,source,num){
      const field=select(f,'Drive with','driver',{'':'Static appearance',...local,...Object.fromEntries(fields.map(n=>[n.id,n.name+(g.unit(n.id)?' · '+g.unit(n.id):'')]))},source?.id,true);
      field.required=false;
      const help=el(f,'p','','sd-source');
      help.id=(f.closest?.('.gm-edit')?'gm':'sd')+'-driver-help';help.setAttribute('role','status');
      field.setAttribute('aria-describedby',help.id);
      const body=el(f,'div');
      const effect=select(body,'Effect','effect',{});
      effect.setAttribute('aria-describedby',help.id);
      const time=select(body,'Time','timeMode',{clock:'Scenario clock',epoch:'Scenario epoch',start:'Scenario start'},source?.time);
      const when=select(body,'Apply at viewer time','effectGate',{'':'Always',...gates},source?.when,true);
      when.required=false;
      const sense=select(body,'Apply while','gateSense',{inside:'True / inside interval',outside:'False / outside interval'},source?.invert?'outside':'inside');
      const role=select(body,'Replace with each member','memberInput',{'':'Keep named inputs'},'',true);
      role.required=false;
      const explanation=el(body,'p','','sd-source');
      const group=g.items.get(node.id);
      const accepts=n=>node.id==='@satellites'?!!n.record:node.id==='@locations'?!!n.point:
        group?.type==='group'?group.members.some(id=>g.objects.get(id)?.type===n.type):group?.type===n.type;
      const extra=graphicInputEditor(body,g.objects,source?.inputMap,'Calculation and condition inputs','effect-input-'+num,accepts,undefined,(id,value)=>{
        let count=0;
        for(const other of stack.children)if(other!==f&&other.assignInput?.(id,value))count++;
        if(count)signal();
        return count;
      });
      f.assignInput=extra.assign;
      const condition=graphicConditionEditor(body,g.objects,source?.whenMap,'Condition','effect-gate-'+num,accepts,undefined,
        ()=>({...extra.read(),...(role.value&&{[role.value]:'@member'})}),inputs);
      let initialRole=source?.memberInput;
      function inputs(){
        const separate=condition.update(when.value);
        const candidates=markerInputs(g.objects,field.value,separate?null:when.value);
        const previous=role.value||initialRole;
        initialRole=previous&&!candidates.has(previous)&&condition.detached()?.has(previous)?previous:null;
        role.replaceChildren(new Option('Keep named inputs',''));
        for(const [id,n] of candidates)if(accepts(n))
          role.add(new Option(n.name+' · '+(n.record?'spacecraft':'location'),id));
        role.value=previous&&candidates.has(previous)&&accepts(candidates.get(previous))?previous:'';
        role.parentNode.hidden=role.options.length===1;
        role.onchange=()=>{
          extra.update(candidates,role.value,[condition.detached()],when.value&&!separate?'Calculation and condition inputs':'Calculation inputs');
          explanation.hidden=role.parentNode.hidden;
          explanation.textContent=role.value?
            'Each matching member replaces '+candidates.get(role.value).name+' in the calculation'+(when.value&&!separate?' and its condition':'')+'. Incompatible members use the unavailable setting.':
            'Choose an input above to calculate separately for each member, or set individual replacements below.';
        };
        role.onchange();
      }
      when.onchange=()=>{sense.parentNode.hidden=!when.value;inputs();};
      when.onchange();
      const missing=select(body,'When unavailable','missing',{base:'Use inherited style',hide:'Hide marker',muted:'Muted gray'},source?.missing);
      const pair=el(body,'div','','sd-pair');
      const low=input(pair,'Lower bound','low',source?.low??0,'number');
      const high=input(pair,'Upper bound','high',source?.high??1,'number');
      const colors=el(body,'div','','sd-pair');
      const from=input(colors,'Low color','from',source?.from??'#62d8ed','color');
      const to=input(colors,'High color','to',source?.to??'#ff965a','color');
      const interpolate=select(body,'Interpolation','ramp',{linear:'Linear',smooth:'Smooth',steps:'Discrete bands',threshold:'Two colors / values'},source?.ramp);
      const levels=input(body,'Number of bands','bands',source?.bands??5,'number',{min:2});levels.step='1';
      const output=el(body,'div','','sd-pair');
      const min=input(output,'Minimum','outputMin',0,'number'),max=input(output,'Maximum','outputMax',100,'number');
      const unit=select(body,'Display and input limits in','driverUnit',{});
      const precision=input(body,'Significant figures','digits',source?.digits??5,'number',{min:1,max:15});precision.step='1';
      const seconds=input(body,'Pulse period · s','period',source?.period??2,'number',{min:.001});
      const note=el(body,'p');
      let previous;
      function configure(){
        body.hidden=!field.value;
        inputs();
        const localField=Object.hasOwn(markerQuantities,field.value)?markerQuantities[field.value]:null;
        const scalar=!!localField||g.objects.get(field.value)?.type==='scalar';
        const bounds=localField??angularDomain(g.objects.get(field.value));
        if(bounds&&field.value!==source?.id){low.value=bounds.low;high.value=bounds.high;}
        help.textContent=!field.value?'Choose a scalar, condition or interval. Each object reads its own state. Workbench quantities use their named inputs.'+
          ' For a vector, use a component or magnitude.':localField?
          'Each member uses its own '+localField.label.toLowerCase()+'. The unavailable setting applies outside the trajectory or when a location lacks orbital velocity.':scalar?
          'Scalar values drive color, size or labels. For visibility, apply a threshold in Workbench.':
          'Conditions and intervals switch visibility or highlighting. Choose a scalar to vary size or color continuously.';
        const effects=scalar?{color:'Marker color',size:'Marker size · px',opacity:'Opacity · %',angle:'Direction on screen · degrees clockwise from up',label:'Show value in label'}:
          {highlight:'Highlight when true',visible:'Only show when true',pulse:'Pulse when true'};
        const native=unitOf(field.value);
        unit.replaceChildren(new Option('Native · '+(native||'unitless'),''));
        if(native)for(const u of compatibleUnits(native))if(u&&u!==native)unit.add(new Option(u,u));
        unit.value=field.value===source?.id?source.unit??'':'';
        let priorUnit=unit.value||native;
        unit.onchange=()=>{
          const next=unit.value||native;
          const factor=conversionFactor(priorUnit,next);
          for(const limit of [low,high])if(Number.isFinite(limit.valueAsNumber))
            limit.value=Number((limit.valueAsNumber*factor).toPrecision(14));
          priorUnit=next;
          effect.onchange();
        };
        unit.required=false;unit.parentNode.hidden=!scalar||unit.options.length<2;
        const value=effect.value||source?.effect;
        effect.replaceChildren(...Object.entries(effects).map(([k,v])=>new Option(v,k)));
        if(Object.hasOwn(effects,value))effect.value=value;
        effect.onchange=()=>{
          colors.hidden=!['color','highlight'].includes(effect.value);
          const key=effect.value;
          pair.hidden=!['color','size','opacity','angle'].includes(key);
          interpolate.parentNode.hidden=pair.hidden;
          interpolate.onchange=()=>{levels.parentNode.hidden=pair.hidden||interpolate.value!=='steps';};
          interpolate.onchange();
          precision.parentNode.hidden=key!=='label';seconds.parentNode.hidden=key!=='pulse';
          output.hidden=!['size','opacity','angle'].includes(key);
          if(previous!==key){
            const [a,b]=effectRange(key);
            min.value=source?.effect===key?source.min??a:a;
            max.value=source?.effect===key?source.max??b:b;
            previous=key;
          }
          from.parentNode.hidden=effect.value==='highlight';
          note.textContent=scalar?(pair.hidden?'':'Values outside the range use the endpoint style. ')+'Units · '+(unit.value||native||'unitless'):
            'A missing value follows the unavailable setting, independent of false.';
        };
        effect.onchange();
      }
      field.onchange=configure;configure();
      const read=()=>!field.value?null:{
        id:field.value,effect:effect.value,low:low.valueAsNumber,high:high.valueAsNumber,
        from:from.value,to:to.value,time:time.value,missing:missing.value,
        ...(when.value&&{when:when.value,...(sense.value==='outside'&&{invert:true})}),
        ...(role.value&&{memberInput:role.value}),
        ...(extra.read()&&{inputMap:extra.read()}),
        ...(condition.read()&&{whenMap:condition.read()}),
        ...(unit.value&&{unit:unit.value}),...(!output.hidden&&{min:min.valueAsNumber,max:max.valueAsNumber}),
        ...(effect.value==='label'&&{digits:precision.valueAsNumber}),...(effect.value==='pulse'&&{period:seconds.valueAsNumber}),
        ...(!pair.hidden&&{ramp:interpolate.value,...(interpolate.value==='steps'&&{bands:levels.valueAsNumber})})};
      if(num){
        help.id+='-'+num;
        field.setAttribute('aria-describedby',help.id);effect.setAttribute('aria-describedby',help.id);
        for(const n of f.querySelectorAll('[name]'))n.name+='-'+num;
      }
      return read;
  
    }
    create(init);
    for(const s of init?.also??[])create(s);
    ctx.btn(f,'＋ Add effect',()=>{create();stack.lastChild.querySelector('select').focus();});
    const copies=Object.entries(view.bindings??{}).filter(([id])=>id!==node.id&&(g.items.has(id)||Object.hasOwn(markerClasses,id)));
    if(copies.length){
      const copy=select(f,'Append effects from','copyEffects',{'':'Pick an object…',...Object.fromEntries(copies.map(([id])=>[id,markerClasses[id]??g.items.get(id).name]))},'',true);
      copy.required=false;copy.onchange=()=>{
        const b=view.bindings[copy.value];if(b)for(const row of [b,...b.also??[]])create(row);
        copy.value='';signal();
      };
    }
    return next=>{
      const dest=next.workspace.views.find(v=>v.id===view.id);
      dest.bindings={...dest.bindings};
      const [head,...also]=Array.from(stack.children,card=>card.read()).filter(Boolean);
      if(!head){delete dest.bindings[node.id];return;}
      dest.bindings[node.id]={...head,...(also.length&&{also})};
    };
  });
}
// Resolve a stack in class, group and object order. A gate is tested at
// the displayed clock even if the driver is pinned to a reference epoch.
export function evaluateMarker(project,view,id,base,t,field,pose,audit){
  return resolveEffects(project,view,id,base,t,field,pose,audit,null);
}
function resolveEffects(project,view,id,base,t,field,pose,audit,effects){
  let style=base;
  function apply(spec,stack,index){
    const epoch=!spec.time||spec.time==='clock'?t:project[spec.time];
    const role=graphicsRoles(spec);
    const row=audit&&{target:audit.targets.get(stack),index,driver:spec.id,effect:spec.effect,time:epoch,
      memberInput:spec.memberInput,when:spec.when,invert:!!spec.invert,writes:[],status:'unavailable',initialSize:style.size};
    if(row){
      if(effects){
        if(row.memberInput===undefined)delete row.memberInput;
        if(row.when===undefined)delete row.when;
      }
      if(role)row.inputs=typeof role==='string'?{[role]:id}:Object.fromEntries(Object.entries(role).map(([from,to])=>[from,to==='@member'?id:to]));
      audit.steps.push(row);
    }
    try{
      if(spec.when){
        const conditionRole=spec.whenMap??role;
        if(row&&spec.whenMap)row.whenInputs=Object.fromEntries(Object.entries(spec.whenMap).map(([from,to])=>[from,to==='@member'?id:to]));
        const enabled=field(spec.when,'value',t,conditionRole,id);
        if(row)row.gate=typeof enabled==='boolean'?enabled:null;
        if(typeof enabled!=='boolean'){style=drivenStyle(style,spec,null,'',t);return;}
        if(enabled===!!spec.invert){if(row)row.status='outside gate';return;}
      }
      const native=Object.hasOwn(markerQuantities,spec.id)?markerQuantities[spec.id]:null;
      const value=native?pose(id,epoch)?.[spec.id.slice(1)]:field(spec.id,'value',epoch,role,id);
      const unit=native?.unit??field(spec.id,'unit');
      style=drivenStyle(style,spec,value,unit,t);
      if(row&&(Number.isFinite(value)||typeof value==='boolean')){
        row.value=spec.unit&&spec.unit!==unit?value*conversionFactor(unit,spec.unit):value;
        row.unit=spec.unit||unit||'';
        if(guideRotationEffect(spec.effect)||spec.effect==='aperture'){
          row.outputDegrees=markerOutput(spec,rampFraction(spec,row.value));
          if(spec.axis)row.axis=spec.axis;
        }
        row.status='applied';
      }
    }catch(e){if(row)row.error=e.message;style=drivenStyle(style,spec,null,'',t);}
    finally{
      if(row){
        const put=key=>{
          const i=audit.steps.length-1;
          row.writes.push(key);audit.sources[key]=i;
          // Preserve intermediate results, including values overwritten later.
          if(effects)(row.output??={})[key]=key==='opacity'?style.opacity*100:style[key]??null;
          const add=key==='suffix'||key==='visible'||key==='rotation'||key==='secondaryRotation'||spec.effect==='pulse'&&key==='opacity';
          if(!add||!audit.contributors[key])audit.contributors[key]=[];
          audit.contributors[key].push(i);
        };
        if(row.status==='unavailable'){
          row.fallback=spec.missing??'base';
          if(row.fallback==='hide')put('visible');
          if(row.fallback==='muted')put('color');
        }else if(row.status==='applied'){
          if(spec.effect==='highlight'){
            if(row.value){put('color');if(row.initialSize<11)put('size');}
          }else if(spec.effect==='pulse'){if(row.value)put('opacity');}
          else if(spec.effect==='visible'){if(!row.value)put('visible');}
          else if(guideRotationEffect(spec.effect)){
            if(row.outputDegrees%360)put(spec.effect==='turn'?'rotation':'secondaryRotation');
          }
          else if(spec.effect==='aperture')put('degrees');
          else put(spec.effect==='label'?'suffix':spec.effect==='length'?'km':spec.effect);
          if(!row.writes.length)row.status='unchanged';
        }
        delete row.initialSize;
      }
    }
  }
  if(effects){
    for(let i=0;i<effects.length;i++)apply(effects[i],effects,i);
    return style;
  }
  for(const stack of markerBindings(project,view,id)){
    apply(stack,stack,0);
    if(stack.also)for(let i=0;i<stack.also.length;i++)apply(stack.also[i],stack,i+1);
  }
  return style;
}
// Geometry stores percentages. The common effect evaluator multiplies
// normalized opacity, so convert only at the boundaries of the whole stack.
export function geometryStyle(spec,project,t,field,audit){
  if(spec.routeColors){
    const path=field(spec.origin,'route',t);
    if(Number.isInteger(path))spec={...spec,color:spec.routeColors[path%spec.routeColors.length]};
  }
  if(!spec.effects?.length)return spec;
  const base={...spec,opacity:spec.opacity/100};
  if(spec.kind==='axes')base.color=null; // fall back to the per-axis palette
  const member=spec.kind==='device'?field(spec.origin,'member'):spec.origin;
  const style=resolveEffects(project,null,member,base,t,field,null,audit,spec.effects);
  return {...style,opacity:style.opacity*100};
}
export function explainGeometry(project,view,index,time,field,rideId=null){
  const spec=Number.isInteger(index)&&view.display?.geometry?.[index];
  if(!spec)throw Error('Choose a layer by its zero-based geometry index.');
  if(!Number.isFinite(time)||time<project.start||time>project.end)throw Error('Choose a time inside the scenario.');
  const t=Math.round(time);
  const audit={steps:[],sources:{},targets:new Map([[spec.effects,spec.origin]]),contributors:{}};
  const style=geometryStyle(spec,project,t,field,audit);
  const condition=spec.when?field(spec.when,'value',t):true;
  const gate=condition===true;
  const layer=geometryInView(spec,rideId,spec.kind==='device'&&field(spec.origin,'member'));
  return structuredClone({index,view:view.id,time:t,base:spec,style,gate,gateAvailable:typeof condition==='boolean',layer,rideId,
    ...(spec.geodesic&&{survey:measureSurface(spec)}),
    enabled:layer&&gate&&style.visible&&style.opacity>0,labelEnabled:layer&&gate&&style.visible&&style.opacity>0&&style.label,
    sources:audit.sources,contributors:audit.contributors,steps:audit.steps});
}
// Only an explicit inspection builds a trace. Never retain it on a marker
// or populate it for the entire fleet during animation.
export function explainMarker(project,view,id,time,field,pose){
  const record=project.records.find(r=>'sat:'+r[0]===id);
  if(!record&&!project.targets.some(p=>'point:'+p.id===id))throw Error('Choose a scenario spacecraft or location.');
  if(!Number.isFinite(time)||time<project.start||time>project.end)throw Error('Choose a time inside the scenario.');
  const {sources:inherited,style:base,chains,conflicts}=markerInheritance(project,id,view,record??null);
  const audit={steps:[],sources:{...inherited},targets:new Map(),contributors:{}};
  const track=key=>{if(view.bindings?.[key])audit.targets.set(view.bindings[key],key);};
  track(id);track(record?'@satellites':'@locations');
  for(const g of project.lab?.groups??[])track(g.id);
  const style=evaluateMarker(project,view,id,base,time,field,pose,audit);
  const layer=layerEnabled(view.layers,record?'satellites':'locations');
  const enabled=layer&&style.visible&&style.opacity!==0;
  return {id,view:view.id,time,inherited,base,chains,conflicts,style,layer,enabled,labelEnabled:enabled&&style.label&&layerEnabled(view.layers,'labels'),
    sources:audit.sources,contributors:audit.contributors,steps:audit.steps};
}
export function drivenStyle(base,spec,value,unit,time=0){
  if(value==null||typeof value==='number'&&!Number.isFinite(value))return spec.missing==='hide'?{...base,visible:false}:spec.missing==='muted'?{...base,color:'#6f7e95'}:base;
  if(spec.unit&&spec.unit!==unit){value*=conversionFactor(unit,spec.unit);unit=spec.unit;}
  const a=rampFraction(spec,value);
  const out=markerOutput(spec,a);
  switch(spec.effect){
    case 'pulse':return value?{...base,opacity:(base.opacity??1)*(.66+.34*Math.cos(time/1000*2*Math.PI/(spec.period??2)))}:base;
    case 'opacity':return {...base,opacity:out/100};
    case 'angle':return {...base,angle:out};
    case 'highlight':return !value?base:base.size==null?{...base,color:spec.to}:{...base,color:spec.to,size:Math.max(11,base.size)};
    case 'width':return {...base,width:out};
    case 'length':return {...base,km:out};
    case 'turn':case 'turnSecondary':return applyGuideTurn(base,spec.effect==='turn'?'rotation':'secondaryRotation',spec.axis,out);
    case 'aperture':return {...base,degrees:out};
    case 'visible':return {...base,visible:!!value&&base.visible};
    case 'label':return {...base,suffix:(base.suffix??'')+' · '+Number(value.toPrecision(spec.digits??5))+(unit?' '+unit:'')};
    case 'size':return {...base,size:out};
    case 'color':{
      return {...base,color:rampColor(spec.from,spec.to,a)};
    }
    default:return base;
  }
}

// One isolated draft for all tabs. Never send preview changes through the solver.
// Keep draft imports inside the same transaction as manual Graphics manager
// edits. The file is parsed as data and the destination provides all drivers.
function themePage(ctx,host,draft,view,picks,targets,state,replace){
  const {el,input,select,btn,graph}=ctx,ws=draft.workspace;
  const controls=el(host,'div','','sd-tools');
  const file=el(controls,'input');file.type='file';file.accept='.json,application/json';file.hidden=true;
  btn(controls,'Open theme…',()=>file.click());
  if(state.source)btn(controls,'Back to export',()=>{state.source=null;replace(null);});
  const status=el(host,'p','','gm-notice');status.setAttribute('role','status');
  const body=el(host,'div','','gm-theme');
  function say(message,error=false){status.textContent=message;status.classList.toggle('gm-error',error);}
  function parts(keys,change){
    const group=el(body,'div','','gm-layers'),chosen=new Map();
    for(const key of keys){
      const tag=el(group,'label'),box=el(tag,'input');
      box.type='checkbox';box.name='theme-'+key;box.checked=true;
      el(tag,'span',themeSections[key]);chosen.set(key,box);
      box.onchange=change;
    }
    return ()=>[...chosen].filter(([,box])=>box.checked).map(([k])=>k);
  }
  function describe(t){
    let effects=0,objects=Object.keys(t.graphics??{}).length;
    for(const v of t.views){
      objects+=Object.keys(v.graphics??{}).length;
      for(const b of Object.values(v.bindings??{}))effects+=1+(b.also?.length??0);
    }
    return [t.appearance?.presets.length??0,t.appearance?.rules.length??0,objects,effects].map((n,i)=>
      n+' '+['preset','rule','override','effect'][i]+(n===1?'':'s')).join(' · ');
  }
  function capture(){
    el(body,'p','Share marker styling across projects. A theme can include names and IDs. It references existing Workbench calculations and leaves orbit data and results in the source project.');
    const name=input(body,'Theme name','themeName',state.name??(draft.name??'Scenario')+' markers');
    name.oninput=()=>state.name=name.value;
    const windows=select(body,'Window-specific styles','themeWindow',{all:'All windows',one:view.name},'all');
    const scope=select(body,'Include targets','themeTargets',{'*':'All targets','+':'Checked objects ('+picks.size+')',...targets},'*',true);
    const sections=parts(Object.keys(themeSections),update);
    const counts=el(body,'p');
    function build(){
      const options={sections:sections()};
      if(windows.value==='one')options.views=[view.id];
      if(scope.value==='+'){
        if(!picks.size)throw Error('Check one or more objects on the left.');
        options.targets=[...picks];
      }else if(scope.value!=='*')options.targets=[scope.value];
      return graphicsThemes.create(draft,name.value,options,graph);
    }
    function update(){
      try{counts.textContent=describe(build());}
      catch(e){counts.textContent=e.message;}
    }
    windows.onchange=scope.onchange=name.onchange=update;update();
    btn(body,'Export theme JSON',()=>{
      try{
        const theme=build(),url=URL.createObjectURL(new Blob([JSON.stringify(theme,null,2)],{type:'application/json'}));
        const a=el(body,'a');a.download=theme.name.replace(/[^a-zA-Z0-9_. -]/g,'-')+'.markers.json';
        a.href=url;a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
        say('Exported '+theme.name+'.');
      }catch(e){say(e.message,true);}
    });
    el(body,'p','Selecting a target exports its direct assignments. Include All targets for inherited class and group styles. Use Display presets in View settings to transfer paths, layers and panels.');
  }
  function match(source){
    el(body,'strong',source.name);
    const checked=parts(source.sections,()=>{state.start=0;review();});
    for(const box of body.querySelectorAll('input[type=checkbox]'))box.checked=state.sections.includes(box.name.slice(6));
    const policy=select(body,'Matching rules and effects','themePolicy',{replace:'Replace matched stacks',append:'Append after existing stacks'},state.policy);
    policy.onchange=()=>state.policy=policy.value;
    el(body,'p','Replace affects matching targets in the same scope or window. Other properties merge.');
    const area=el(body,'div');
    const candidates=new Map();
    function optionsFor(role){
      if(candidates.has(role))return candidates.get(role);
      const items=new Map(),names=new Map();
      function add(id,name){
        items.set(id,name);
        names.set(name,names.has(name)?null:id);
      }
      if(role==='window')for(const v of ws.views)add(v.id,v.name);
      else for(const [id,n] of graph.items)if(acceptsThemeInput(role,graph.objects.get(id)??n))add(id,n.name??id);
      const result={items,names};candidates.set(role,result);return result;
    }
    function review(){
      area.replaceChildren();say('');
      state.sections=checked();
      if(!state.sections.length){say('Choose at least one section.',true);return;}
      const part=graphicsThemes.parse(source,state.sections);
      el(area,'small',describe(part));
      const rows=[...part.views.map(v=>({...v,role:'window'})),...graphicsThemes.inputs(part)];
      function mapFor(role){return role==='window'?state.windows:state.ids;}
      for(const {role,id,name} of rows){
        const mapping=mapFor(role);
        if(mapping.has(id))continue;
        const {items,names}=optionsFor(role);
        // IDs may have been recycled between scenarios. Prefer an exact
        // name and ID, then a unique named match. Review all substitutions.
        mapping.set(id,items.has(id)&&(items.get(id)===name||name===id)?id:names.get(name)??'');
      }
      const notice=el(area,'small'),list=el(area,'div','','gm-references'),nav=el(area,'div','','sd-tools');
      notice.setAttribute('role','status');
      const shown=new Map(),key=(r,id)=>(r.role==='window'?'window:':'object:')+id;
      const assigned=r=>mapFor(r.role).get(r.id),used=new Map();
      let missing=0,conflicts=0;
      function update(r,value,delta){
        if(!value){missing+=delta;return;}
        const k=key(r,value),prev=used.get(k)??0,n=prev+delta;
        if(n)used.set(k,n);else used.delete(k);
        conflicts+=Number(n>1)-Number(prev>1);
      }
      for(const r of rows)update(r,assigned(r),1);
      const duplicate=r=>used.get(key(r,assigned(r)))>1;
      const pageSize=6;
      function count(){
        notice.textContent=missing||conflicts?[
          missing&&('Unmatched · '+missing),conflicts&&('Shared destinations · '+conflicts)
        ].filter(Boolean).join('   /   '):rows.length?'Review the '+rows.length+' destinations before loading.':'No replacements needed.';
        for(const [r,hint] of shown){
          const {names}=optionsFor(r.role),pick=assigned(r);
          hint.textContent=duplicate(r)?'Already used. Choose a different destination.':
            !pick&&names.get(r.name)===null?'Several matches. Check the object IDs.':
            !pick?'Choose a destination.':pick!==r.id?'Mapped to '+pick:'';
          hint.classList.toggle('gm-error',!pick||duplicate(r));
          hint.hidden=!hint.textContent;
        }
      }
      function page(){
        list.replaceChildren();nav.replaceChildren();shown.clear();
        state.start=Math.min(state.start,Math.max(0,Math.floor((rows.length-1)/pageSize)*pageSize));
        for(const r of rows.slice(state.start,state.start+pageSize)){
          const {role,id,name}=r;
          const {items}=optionsFor(role),mapping=mapFor(role),cur=mapping.get(id);
          const title=role+' · '+name+(name===id?'':' · '+id),field='theme-'+role+'-'+id;
          const set=value=>{update(r,assigned(r),-1);mapping.set(id,value);update(r,value,1);count();say('');};
          if(items.size<=100){
            const options=Object.fromEntries([...items].map(([key,label])=>[key,label+' · '+key]));
            const n=select(list,title,field,{'':'Choose destination…',...options},cur,true);
            n.title=id;n.onchange=()=>set(n.value);
          }else{
            const q=input(list,title,field,cur,'search',{required:false,placeholder:'Name or exact ID',autocomplete:'off'});
            const choices=el(list,'select');choices.setAttribute('aria-label','Matches for '+title);
            const summary=el(list,'small',items.get(cur)),pages=el(list,'div','','sd-tools');choices.hidden=true;
            let matches=[],offset=0;
            function find(){
              const text=q.value.trim().toLowerCase();
              matches=[];offset=0;
              for(const [key,label] of items)if((label+' '+key).toLowerCase().includes(text))matches.push(key);
              showMatches();
            }
            function showMatches(){
              pages.replaceChildren();
              choices.replaceChildren(new Option('Choose a match…',''));
              for(const key of matches.slice(offset,offset+30))choices.add(new Option(items.get(key)+' · '+key,key));
              choices.hidden=!matches.length;
              if(matches.length>30){
                btn(pages,'Previous matches',()=>{offset-=30;showMatches();}).disabled=offset===0;
                el(pages,'small',(offset+1)+'–'+Math.min(offset+30,matches.length)+' / '+matches.length);
                btn(pages,'Next matches',()=>{offset+=30;showMatches();}).disabled=offset+30>=matches.length;
              }else if(!matches.length)el(pages,'small','No matches');
            }
            q.onfocus=find;
            q.oninput=()=>{const id=q.value.trim();set(items.has(id)?id:'');summary.textContent=items.get(id)??'';find();};
            choices.onchange=()=>{if(choices.value){q.value=choices.value;set(q.value);summary.textContent=items.get(q.value);choices.hidden=true;pages.replaceChildren();matches=[];}};
          }
          shown.set(r,el(list,'small'));
        }
        count();
        if(rows.length>pageSize){
          btn(nav,'Back',()=>{state.start-=pageSize;page();}).disabled=!state.start;
          el(nav,'small',(state.start+1)+'–'+Math.min(state.start+pageSize,rows.length)+' of '+rows.length);
          btn(nav,'More',()=>{state.start+=pageSize;page();}).disabled=state.start+pageSize>=rows.length;
          btn(nav,'Find unresolved',()=>{const i=rows.findIndex(r=>!assigned(r)||duplicate(r));if(i>=0){state.start=i-i%pageSize;page();}});
        }
      }
      page();
      btn(area,'Load into draft',async()=>{
        try{
          const {validateViewGraphics}=await import('./lab-engine.mjs');
          if(!list.isConnected||state.source!==source)return;
          if(ctx.graph!==state.graph)throw Error('Scenario inputs changed. Reopen Graphics manager to review the current destinations.');
          const remap=Object.create(null),windows=Object.create(null);
          for(const {id,role,name} of rows){
            const to=mapFor(role).get(id);
            if(!to)throw Error('Choose a destination for '+name+'.');
            if(to!==id)(role==='window'?windows:remap)[id]=to;
          }
          const next=applyGraphicsTheme(ws,graph,{theme:part,windows,remap,append:policy.value==='append'});
          for(const v of next.views)validateViewGraphics(v,graph);
          replace(next,part);
        }catch(e){say(e.message,true);}
      });
    }
    review();
  }
  function draw(){
    body.replaceChildren();say('');
    if(state.source)match(state.source);else capture();
  }
  file.onchange=async()=>{
    const entry=file.files[0];if(!entry)return;
    try{
      const source=graphicsThemes.parse(await entry.text());
      if(!host.contains(body))return;
      Object.assign(state,{source,sections:source.sections,start:0,ids:new Map(),windows:new Map(),policy:'replace'});
      replace(null);
    }catch(e){say(e.message,true);}finally{file.value='';}
  };
  draw();
  if(state.message){say(state.message);state.message='';}
}

// Comparisons share the scenario's inherited appearance. Only copy the two
// editable maps, without cloning ephemerides, charts or other open windows.
export function comparisonMarkers(ctx,host,source,clock,layers){
  const graph=ctx.graph,project=ctx.project;
  const view={...source,graphics:structuredClone(source.graphics??{}),bindings:structuredClone(source.bindings??{})};
  const draft={...project,workspace:{...project.workspace,activeView:view.id,views:[view]}};
  const local={body:host,draft,clock,layers};
  const repaint=graphicsManager(ctx,null,null,local);
  return {repaint,read(){
    if(ctx.graph!==graph)throw Error('Scenario inputs changed. Reopen comparison settings to review the new objects.');
    const patch={};
    for(const key of ['graphics','bindings']){
      const edits={};
      for(const id of Object.keys(source[key]??{}))if(!Object.hasOwn(view[key],id))edits[id]=null;
      for(const [id,value] of Object.entries(view[key]))if(JSON.stringify(value)!==JSON.stringify(source[key]?.[id]))edits[id]=value;
      if(Object.keys(edits).length)patch[key]=edits;
    }
    return patch;
  }};
}
export function graphicsManager(ctx,change,initialTarget,local){
  const {el,btn,select,input}=ctx,w=local??ctx.windowFor('graphics','Graphics manager','wide');
  const draft=local?.draft??ctx.snapshot(),ws=draft.workspace,groups=draft.lab?.groups??[];
  const sky=local&&activeWindow(draft).camera.view==='sky';
  const fingerprint=p=>JSON.stringify([p.id,p.workspace.defaults,p.workspace.appearance,p.workspace.graphics,
    p.workspace.views.map(v=>[v.id,v.camera.view,v.layers,v.graphics,v.bindings]),p.lab?.groups,
    p.records.map(r=>r[0]),p.targets.map(t=>t.id)]);
  const original=!local&&fingerprint(draft);
  ws.appearance??={presets:[],rules:[]};
  let {presets,rules}=ws.appearance;
  const themeState={graph:ctx.graph};
  const rows=[...draft.records.map(r=>({id:'sat:'+r[0],name:r[1],record:r})),
    ...(sky?[]:draft.targets.map(t=>({id:'point:'+t.id,name:t.label,record:null})))];
  const index=new Map(rows.map(r=>[r.id,r]));
  const picks=new Set((Array.isArray(initialTarget)?initialTarget:index.has(initialTarget)?[initialTarget]:[...ctx.multiple(),ctx.selected]).filter(id=>index.has(id)));
  const names=Object.fromEntries([['@satellites','All spacecraft'],['@locations','All locations'],...groups.map(g=>[g.id,g.name])]);
  const membership=new Map(groups.map(g=>[g.id,new Set(g.members)]));
  if(sky){
    delete names['@locations'];
    for(const g of groups)if(!g.members.some(id=>index.has(id)))delete names[g.id];
  }
  for(const g of groups)for(const id of g.members){
    const r=index.get(id);
    if(r)(r.groups??=[]).push(g.name);
  }
  for(const r of rows)r.search=[r.id,r.name,...r.groups??[]].join(' ').toLowerCase();
  const viewerTime=()=>Math.round(local?.clock()??ctx.time?.()??draft.time);
  const groupTarget=typeof initialTarget==='string'&&Object.hasOwn(names,initialTarget);
  let dataTarget=groupTarget?initialTarget:groups.find(g=>Object.hasOwn(names,g.id))?.id??'@satellites',previewTime=viewerTime();
  let view=activeWindow(draft),tab=groupTarget?'effects':'objects',scope='window',start=0,focus=index.get([...picks][0])??rows[0],
    ruleIndex=0,presetId=presets[0]?.id,ruleTarget=groups[0]?.id??'@satellites',ruleScope='all';
  const head=el(w.body,'div','','sd-pair');
  const choose=!local&&select(head,'Preview window','graphicWindow',Object.fromEntries(ws.views.map(v=>[v.id,(v.camera.view==='map'?'2D':'3D')+' · '+v.name])),view.id);
  if(local)el(head,'small','Changes apply to this comparison only. Check rows to edit together. Click a name to inspect its marker.');
  const search=input(head,'Find object, ID or group','graphicSearch','','search',{required:false,autocomplete:'off'});
  const grid=el(w.body,'div','','gm-grid'),left=el(grid,'div'),right=el(grid,'div');
  const filters=el(left,'div','','sd-pair');
  const filter=select(filters,'Show','graphicFilter',{'*':'All objects','+':'Selected objects',...names},'*');
  const review=select(filters,'Review','graphicReview',{all:'All styles',conflicts:'Competing rules',
    window:'Window overrides',projection:'Projection overrides',object:'Object defaults',effects:'Data effects'},'all');
  let historyOpen=index.has(initialTarget),historyField='',reviewCache;
  if(historyOpen||Array.isArray(initialTarget)){scope='object';filter.value='+';}
  const buttons=el(left,'div','','sd-tools gm-selection');
  btn(buttons,'Select matches',()=>{for(const r of matches())picks.add(r.id);refresh();});
  btn(buttons,'Clear',()=>{picks.clear();refresh();});
  const counter=el(buttons,'small'),outside=el(left,'div','','gm-outside');
  const caution=el(outside,'span');
  btn(outside,'Select only matches',()=>{
    const found=matches();picks.clear();
    for(const r of found)picks.add(r.id);
    refresh();
  });
  const list=el(left,'div','','gm-list');
  let exportJob=null;
  const conflictExport=btn(buttons,'Export conflicts CSV',async()=>{
    if(exportJob){exportJob.canceled=true;return;}
    const job=exportJob={canceled:false},ids=new Set(matches().map(r=>r.id));
    conflictExport.textContent='Cancel CSV';
    try{
      const {csvTable}=await import('./figures.mjs');
      const parts=[],rows=[['window','projection','object_id','object_name','property','tier','rule','target',
        'source','preset_id','value','wins_tier','overridden_later','static_value','static_source']];
      let count=0;
      for(const issue of markerConflicts(draft,view,ids)){
        if(job.canceled||!buttons.isConnected)return;
        for(const c of issue.candidates){
          count++;
          rows.push([issue.windowName,issue.projection,issue.id,issue.name,issue.property,issue.tier,c.ruleIndex+1,
            c.target,c.source,c.preset,c.value,c.ruleIndex===issue.winner,issue.superseded,issue.staticValue,issue.staticSource]);
          if(rows.length>=256){
            parts.push(new Blob([csvTable(rows)]));rows.length=0;
            conflictExport.textContent='Cancel CSV · '+count.toLocaleString()+' rows';
            await new Promise(resolve=>setTimeout(resolve,0));
            if(job.canceled||!buttons.isConnected)return;
          }
        }
      }
      if(job.canceled||!buttons.isConnected)return;
      if(rows.length)parts.push(csvTable(rows));
      const url=URL.createObjectURL(new Blob(parts,{type:'text/csv;charset=utf-8'}));
      const a=el(buttons,'a');a.href=url;a.download='Marker-conflicts.csv';a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),5000);
    }finally{exportJob=null;conflictExport.textContent='Export conflicts CSV';}
  });
  conflictExport.title='Export all matching objects across pages, using the current draft. Editing cancels the export.';
  const pager=el(left,'div','','sd-tools'),pageSize=32;
  const back=btn(pager,'Previous',()=>{start-=pageSize;preview();}),range=el(pager,'small'),
    forward=btn(pager,'Next',()=>{start+=pageSize;preview();});
  const tabs=el(right,'div','','sd-families'),edit=el(right,'div','','gm-edit'),detail=el(left,'div','','gm-detail');
  const sections=local?{objects:'Objects',effects:'Data effects'}:{objects:'Objects',groups:'Rules',effects:'Data effects',presets:'Presets',layers:'Layers',themes:'Themes'};
  for(const [id,name] of Object.entries(sections)){
    const b=btn(tabs,name,()=>{tab=id;refresh();});
    b.dataset.tab=id;
  }
  if(!local){
    const foot=el(w.shell,'div','','gm-footer sd-tools');
    el(foot,'small','Draft preview · Apply to update viewers');
    btn(foot,'Cancel',w.close);
    function graphicsDraft(){
      const next=ctx.snapshot();
      if(ctx.graph!==themeState.graph||fingerprint(next)!==original)throw Error('The objects or graphics changed elsewhere. Reopen Graphics manager before applying.');
      for(const [id,s] of Object.entries(ws.graphics))if(!Object.keys(s).length)delete ws.graphics[id];
      for(const [i,r] of rules.entries())if(!r.preset&&!Object.keys(r.style??{}).length)throw Error('Rule '+(i+1)+' has no properties. Add a setting or remove the rule.');
      for(const p of presets)if(!p.name.trim()||!Object.keys(p.style).length)throw Error('Give each preset a name and at least one setting.');
      for(const key of ['defaults','graphics','appearance'])if(ws[key])next.workspace[key]=ws[key];
      for(const v of ws.views){
        const out=next.workspace.views.find(t=>t.id===v.id);
        out.layers=v.layers;
        if(v.graphics)out.graphics=v.graphics;
        if(v.bindings)out.bindings=v.bindings;
      }
      return next;
    }
    btn(foot,'Show script',()=>{
      const next=graphicsDraft();
      const spec=propertyWorkspaceEdit(ctx.project.workspace,next.workspace,'@graphics');
      if(!spec){w.notice.textContent='Change a setting to preview the script.';return;}
      reviewCommands(ctx,{version:1,commands:[{action:'configureWorkspace',spec}]},'Graphics manager');
    });
    const apply=btn(foot,'Apply graphics',async()=>{
      const next=graphicsDraft();
      apply.disabled=true;
      try{await change(next,ctx.selected,'Updated graphics',{graphics:true});w.close();}
      finally{apply.disabled=false;}
    },'primary');
  }
  function changedRules(){
    // Only edits to the rule library require a new membership index.
    ws.appearance={presets,rules};
    reviewCache=null;
  }
  function relevant(r){
    switch(review.value){
      case 'conflicts':{
        if(reviewCache?.view!==view)reviewCache={view,ids:markerConflictIds(draft,view)};
        return reviewCache.ids.has(r.id);
      }
      case 'effects':return markerBindings(draft,view,r.id).length>0;
      case 'window':return fields.some(k=>view.graphics?.[r.id]?.[k]!=null);
      case 'projection':return fields.some(k=>ws.graphics[r.id]?.[view.camera.view]?.[k]!=null);
      case 'object':return fields.some(k=>ws.graphics[r.id]?.[k]!=null);
      default:return true;
    }
  }
  function matches(){
    const q=search.value.toLowerCase().trim(),k=filter.value;
    return rows.filter(r=>(k==='*'||(k==='+'?picks.has(r.id):k==='@satellites'?r.record:k==='@locations'?!r.record:membership.get(k)?.has(r.id)))&&r.search.includes(q)&&relevant(r));
  }
  function inspect(r,sources){
    let style=markerSettings(draft,r.id,view,'window',r.record,sources);
    if((tab==='effects'||tab==='themes')&&ctx.camera?.field&&ctx.camera.markerPose)
      style=evaluateMarker(draft,view,r.id,style,previewTime,ctx.camera.field,ctx.camera.markerPose);
    const layer=layerEnabled(view.layers,r.record?'satellites':'locations');
    return {...style,shown:layer&&style.visible&&style.opacity!==0,layer};
  }
  function previewGlyph(dot,s,hidden){
    dot.style.opacity=s.shown?s.opacity??1:hidden;
    if(s.angle!=null){
      dot.style.clipPath='polygon(50% 0,100% 100%,50% 75%,0% 100%)';
      dot.style.borderRadius='0';dot.style.transform='rotate('+s.angle+'deg)';
    }
  }
  function preview(){
    // Search and page changes reuse the current appearance index.
    if(exportJob)exportJob.canceled=true;
    if(local)view.layers={...view.layers,...local.layers()};
    const found=matches(),scroll=list.scrollTop;
    start=Math.max(0,Math.min(start,Math.floor((found.length-1)/pageSize)*pageSize));
    if(!found.includes(focus))focus=found[0];
    list.replaceChildren();
    counter.textContent=picks.size+' selected · '+found.length+' matched';
    const excluded=picks.size-found.reduce((n,r)=>n+Number(picks.has(r.id)),0);
    outside.hidden=!excluded;
    if(excluded)caution.textContent=excluded+' checked outside this filter. Bulk edits include them.';
    conflictExport.hidden=review.value!=='conflicts'||!found.length;
    pager.hidden=found.length<=pageSize;
    back.disabled=!start;forward.disabled=start+pageSize>=found.length;
    range.textContent=(start+1)+'–'+Math.min(start+pageSize,found.length)+' / '+found.length;
    for(const r of found.slice(start,start+pageSize)){
      const s=inspect(r),row=el(list,'div','','gm-row');
      row.classList.toggle('current',focus===r);
      const check=el(row,'input');check.type='checkbox';check.checked=picks.has(r.id);
      check.setAttribute('aria-label','Select '+r.name);
      check.onchange=()=>{if(check.checked)picks.add(r.id);else picks.delete(r.id);focus=r;refresh();};
      const item=btn(row,'',()=>{focus=r;preview();});
      item.title=r.id+' · Inspect resolved style';
      const dot=el(item,'i');
      dot.style.background=s.color;dot.style.width=dot.style.height=Math.min(20,s.size)+'px';
      previewGlyph(dot,s,.18);
      el(item,'span',r.name);
      el(item,'small',s.shown?Number(s.size.toFixed(2))+' px'+(s.label&&view.layers.labels?'':' · no label'):'Hidden');
    }
    if(!found.length)el(list,'p',review.value==='conflicts'?'No competing rules for these objects in this window.':'No matching objects.');
    list.scrollTop=scroll;
    detail.replaceChildren();
    if(!focus)return;
    const audit=(tab==='effects'||tab==='themes')&&ctx.camera?.field&&ctx.camera.markerPose?
      explainMarker(draft,view,focus.id,previewTime,ctx.camera.field,ctx.camera.markerPose):null;
    const inheritance=audit??markerInheritance(draft,focus.id,view,focus.record);
    const sources=inheritance.sources,s=audit?{...audit.style,shown:audit.enabled,layer:audit.layer}:inspect(focus);
    const title=id=>names[id]??index.get(id)?.name??markerQuantities[id]?.label??ctx.graph.items.get(id)?.name??id;
    function go(target,number){
      tab='effects';dataTarget=target;refresh();
      const card=edit.querySelectorAll('.gm-effects fieldset')[number??0];
      if(card){card.scrollIntoView({block:'nearest'});card.querySelector('select')?.focus({preventScroll:true});}
    }
    const line=el(detail,'div','','gm-sample');
    const dot=el(line,'i');dot.style.width=dot.style.height=s.size+'px';dot.style.background=s.color;
    previewGlyph(dot,s,.2);
    const label=el(line,'strong',focus.name+(s.label&&view.layers.labels?s.suffix??'':''));if(s.shown&&s.label&&view.layers.labels)label.style.color=s.color;
    el(line,'small',!s.layer?'Layer off':!s.visible?'Hidden':s.opacity===0?'Transparent':!s.label||!view.layers.labels?'Label off':'');
    for(const k of ['color','size','visible','label','opacity','angle','suffix']){
      if(s[k]==null)continue;
      const x=el(detail,'div','','gm-source');
      const src=sources[k],contributors=audit?.contributors[k];
      const value=typeof s[k]==='boolean'?s[k]?'On':'Off':k==='opacity'?+(100*s[k]).toFixed(2)+'%':
        k==='angle'?+s[k].toFixed(2)+'°':k==='size'?Number(s[k].toFixed(2)):s[k];
      el(x,'span',k==='suffix'?'Values':k);el(x,'b',String(value).replace(/^ · /,''));
      el(x,'span',contributors?contributors.map(i=>{const step=audit.steps[i];return title(step.target)+' · '+title(step.driver);}).join(' + '):src);
    }
    propertyHistory(inheritance);
    const effects=markerBindings(draft,view,focus.id);
    if(audit?.steps.length){
      const box=el(detail,'div','','gm-trace');
      el(box,'small','Effects in order · '+new Date(previewTime).toISOString().slice(11,23)+' UTC');
      for(const step of audit.steps){
        const b=btn(box,'',()=>go(step.target,step.index));
        el(b,'span',title(step.target)+' · '+step.effect);
        const value=step.value==null?'':(typeof step.value==='number'?Number(step.value.toPrecision(6)):step.value)+' '+step.unit;
        el(b,'small',title(step.driver)+' '+value+' · '+step.status+(step.fallback?' → '+step.fallback:''));
        if(step.when)el(b,'small',(step.invert?'Outside ':'During ')+title(step.when)+' · '+(step.gate??'unavailable'));
        if(step.whenInputs)el(b,'small','Condition · '+(Object.entries(step.whenInputs).map(([a,z])=>title(a)+' → '+title(z)).join(', ')||'Original inputs'));
        for(const [from,to] of Object.entries(step.inputs??{}))if(from!==to)el(b,'small',title(from)+' → '+title(to));
        b.title='Edit effect · '+new Date(step.time).toISOString()+(step.error?' · '+step.error:'');
      }
    }else if(effects.length){
      el(detail,'small','Static preview · Open Data effects to inspect driven values.');
    }
    btn(detail,'Edit object effects',()=>go(focus.id));
  }
  function propertyHistory({chains,conflicts}){
    const panel=el(detail,'details','','gm-history');
    const summary=el(panel,'summary','Style history'+(conflicts.length?' · '+conflicts.length+' competing '+(conflicts.length===1?'rule set':'rule sets'):''));
    if(conflicts.length)summary.classList.add('gm-warning');
    panel.open=historyOpen;
    function render(){
      if(panel.childElementCount>1)return;
      const labels={color:'Color',size:'Size',visible:'Visibility',label:'Name'};
      const key=historyField||conflicts[0]?.property||fields.find(k=>chains[k].length>1)||'color';
      const pick=select(panel,'Property','graphicProperty',Object.fromEntries(fields.map(k=>[k,labels[k]+
        (conflicts.some(c=>c.property===k)?' · competing rules':'')])),key);
      const log=el(panel,'div','','gm-history-list');
      function show(){
        log.replaceChildren();
        const property=pick.value,chain=chains[property];
        for(const c of conflicts)if(c.property===property)
          el(log,'p','Rules '+c.rules.map(i=>i+1).join(', ')+' disagree. Rule '+(c.winner+1)+' wins at this level.'+
            (c.superseded?' A later setting overrides it.':''),'gm-warning');
        el(log,'small','Static assignments in order. Data effects and layer switches apply afterward.');
        for(const [i,step] of chain.entries()){
          const winner=i===chain.length-1;
          const row=el(log,'div','',winner?'gm-assignment gm-winner':'gm-assignment');
          const label=el(row,'span',(step.scope==='rule'?'Rule '+(step.ruleIndex+1)+' · ':'')+step.source);
          if(step.competing)label.classList.add('gm-warning');
          const value=el(row,'b',typeof step.value==='boolean'?step.value?'On':'Off':step.value+(property==='size'?' px':''));
          if(property==='color')value.style.setProperty('--swatch',step.value);
          el(row,'small',winner?'Effective':step.overridden?'Overridden in rule':'Replaced');
          if(step.scope==='model'||local&&step.scope!=='window')continue;
          const object=step.scope!=='rule'&&step.scope!=='scenario';
          function jumpTo(preset){
            if(preset){tab='presets';presetId=step.preset;}
            else if(step.scope==='rule'){tab='groups';ruleIndex=step.ruleIndex;}
            else{
              tab='objects';scope=step.scope;
              if(object){picks.clear();picks.add(focus.id);}
            }
            review.value='all';
            refresh();
            const control=edit.querySelector('[name="'+property+'Mode"]');
            control?.scrollIntoView({block:'nearest'});control?.focus({preventScroll:true});
          }
          const actions=el(row,'div','','gm-jumps');
          if(step.preset)btn(actions,'Edit preset',()=>jumpTo(true));
          const jump=btn(actions,step.scope==='rule'?'Edit rule '+(step.ruleIndex+1):
            object?'Edit this object':'Edit defaults',()=>jumpTo(false));
          if(object)jump.title='Select only '+focus.name+' and edit this scope.';
        }
      }
      pick.onchange=()=>{historyField=pick.value;show();};
      show();
    }
    if(panel.open)render();
    panel.ontoggle=()=>{if(panel.isConnected){historyOpen=panel.open;if(historyOpen)render();}};
  }
  function refresh(){
    for(const b of tabs.children)b.setAttribute('aria-pressed',b.dataset.tab===tab);
    edit.replaceChildren();
    if(tab==='objects')objects();
    if(tab==='groups')groupEditor();
    if(tab==='effects')dataEffects();
    if(tab==='presets')library();
    if(tab==='layers')layers();
    if(tab==='themes')themePage(ctx,edit,draft,view,picks,names,themeState,(next,part)=>{
      if(next){
        Object.assign(ws,next);
        ({presets,rules}=ws.appearance);
        view=ws.views.find(v=>v.id===view.id);
        ruleIndex=0;presetId=presets[0]?.id;
        themeState.source=null;
        themeState.message='Loaded '+part.name+' into the draft. Review the preview, then Apply graphics or Cancel.';
      }
      refresh();
      w.body.scrollTop=0;
    });
    preview();
  }
  function patch(style,delta){
    for(const [k,v] of Object.entries(delta))if(v===null)delete style[k];else style[k]=v;
  }
  const fields=['color','size','visible','label'];
  function styleEditor(styles,update,reset){
    const controls=el(edit,'div','','gm-fields');
    for(const k of fields){
      const common=styles[0]?.[k],mixed=styles.some(s=>s?.[k]!==common);
      const bool=k==='visible'||k==='label',row=el(controls,'div');
      const mode=select(row,{visible:'Visibility',label:'Name',size:'Size · px',color:'Marker color'}[k],k+'Mode',
        {...(mixed?{mixed:'Mixed'}:{}),inherit:'Inherit',...(bool?{yes:'Show',no:'Hide'}:{set:'Set'})},
        mixed?'mixed':common==null?'inherit':bool?common?'yes':'no':'set');
      const fallback=focus&&inspect(focus);
      const value=bool?null:input(row,'Value',k,common??fallback?.[k]??(k==='size'?7:'#82e1fc'),k==='size'?'number':'color',k==='size'?{min:1,max:48}:{});
      function write(){
        if(mode.value==='mixed')return;
        if(value&&mode.value==='set'&&!value.checkValidity()){value.reportValidity();return;}
        const v=mode.value==='inherit'?null:bool?mode.value==='yes':k==='size'?value.valueAsNumber:value.value;
        update({[k]:v});if(tab==='groups'||tab==='presets')changedRules();preview();
        if(value)value.disabled=mode.value!=='set';
        mode.querySelector('[value=mixed]')?.remove();
      }
      mode.onchange=write;
      if(value){
        value.disabled=mode.value!=='set';value.oninput=write;
        value.onchange=()=>{if(!value.checkValidity())refresh();};
      }
    }
    if(reset)btn(edit,'Reset to inherited',()=>{reset();if(tab==='groups')changedRules();refresh();});
  }
  function objects(){
    if(!local){
      const mode=select(edit,'Apply changes to','graphicScope',{window:'Selected · this window',projection:'Selected · all '+(view.camera.view==='map'?'2D':'3D')+' windows',object:'Selected · every window',scenario:'Scenario defaults · '+view.camera.view},scope);
      mode.onchange=()=>{scope=mode.value;refresh();};
    }
    if(scope!=='scenario'&&!picks.size){el(edit,'p','Check objects to edit them together. Click a name to inspect its style.');return;}
    const kind=view.camera.view;
    const entries=scope==='scenario'?[[ws.defaults??={},kind]]:[...picks].map(id=>scope==='window'?[view.graphics??={},id]:
      scope==='object'?[ws.graphics,id]:[ws.graphics[id]??{},kind,id]);
    function update(delta){
      for(const [dest,key,id] of entries){
        if(id)ws.graphics[id]=dest;
        const style=dest[key]??={};
        patch(style,delta);
        if(!Object.keys(style).length)delete dest[key];
      }
    }
    if(presets.length){
      const copy=select(edit,'Copy preset values','graphicCopy',{'':'Choose preset…',...Object.fromEntries(presets.map(s=>[s.id,s.name]))},'');
      copy.required=false;
      copy.onchange=()=>{if(copy.value)update(presets.find(s=>s.id===copy.value).style);refresh();};
    }
    styleEditor(entries.map(([d,k])=>d[k]),update,()=>update(Object.fromEntries(fields.map(k=>[k,null]))));
  }
  function dataEffects(){
    const individual=index.get(dataTarget);
    const target=select(edit,'Drive markers for','graphicDataTarget',individual?{...names,[dataTarget]:individual.name}:names,dataTarget,true);
    const count=individual?1:dataTarget==='@satellites'?draft.records.length:dataTarget==='@locations'?draft.targets.length:
      groups.find(g=>g.id===dataTarget)?.members.filter(id=>index.has(id)).length??0;
    el(edit,'small',count+(count===1?' object in ':' objects in ')+view.name+'. Class effects run first, then groups in scenario order, then individual object effects. A hidden object stays hidden.');
    const toolbar=el(edit,'div','','sd-tools');
    const members=()=>{const object=index.get(dataTarget);filter.value=object?'*':dataTarget;search.value=object?object.id:'';start=0;preview();};
    target.onchange=()=>{dataTarget=target.value;members();refresh();};
    btn(toolbar,individual?'Show object':'Show members',members);
    btn(toolbar,'Reset effects',()=>{
      view.bindings={...view.bindings};delete view.bindings[dataTarget];refresh();
    });
    const clock=input(edit,'Preview at UTC','effectPreview',new Date(previewTime).toISOString().slice(0,-1),'datetime-local',{step:.001});
    clock.onchange=()=>{
      const t=Date.parse(clock.value+'Z');
      if(!(t>=draft.start&&t<=draft.end)){clock.value=new Date(previewTime).toISOString().slice(0,-1);ctx.say('Choose a preview time inside the scenario.',true);return;}
      previewTime=t;preview();
    };
    btn(toolbar,'Use viewer time',()=>{previewTime=viewerTime();clock.value=new Date(previewTime).toISOString().slice(0,-1);preview();});
    const form=el(edit,'div','','gm-effects');
    bindingPage(ctx,{id:dataTarget,point:individual&&!individual.record},(name,build)=>{
      const save=build(form);
      const sync=()=>{save(draft);preview();};
      form.addEventListener('change',sync);
      form.addEventListener('input',event=>{
        if(event.target.tagName==='INPUT'&&event.target.validity.valid)sync();
      });
    },view);
  }
  function groupEditor(){
    const tools=el(edit,'div','','sd-pair');
    const target=select(tools,'New rule for','graphicTarget',names,ruleTarget);
    const mode=select(tools,'Scope','ruleScope',{all:'Every window',globe:'All 3D',map:'All 2D',window:'Preview window only'},ruleScope);
    target.onchange=()=>ruleTarget=target.value;mode.onchange=()=>ruleScope=mode.value;
    btn(edit,'Add rule',()=>{
      rules.push({target:ruleTarget,...(ruleScope==='window'?{view:view.id}:ruleScope==='all'?{}:{projection:ruleScope}),style:{color:'#82e1fc'}});
      ruleIndex=rules.length-1;filter.value=ruleTarget;start=0;search.value='';changedRules();refresh();
    });
    if(!rules.length){el(edit,'p','Link a preset to a group to update current and future members together.');return;}
    el(edit,'p','Later rules win within a scope. Groups override classes. Window rules override projection styles. This window’s object edits win last.');
    const order=select(edit,'Rule order','graphicRule',Object.fromEntries(rules.map((r,i)=>[i,(i+1)+' · '+names[r.target]+' / '+(r.view?ws.views.find(v=>v.id===r.view).name:r.projection??'all')])),String(ruleIndex));
    order.onchange=()=>{ruleIndex=+order.value;refresh();};
    const rule=rules[ruleIndex],row=el(edit,'div','','sd-actions');
    function move(d){rules.splice(ruleIndex,1);ruleIndex+=d;rules.splice(ruleIndex,0,rule);changedRules();refresh();}
    btn(row,'Earlier',()=>move(-1)).disabled=ruleIndex===0;
    btn(row,'Later',()=>move(1)).disabled=ruleIndex===rules.length-1;
    btn(row,'Show members',()=>{filter.value=rule.target;search.value='';start=0;preview();});
    btn(row,'Remove rule',()=>{rules.splice(ruleIndex,1);ruleIndex=Math.max(0,ruleIndex-1);changedRules();refresh();});
    const link=select(edit,'Linked preset','graphicLink',{'':'Individual settings',...Object.fromEntries(presets.map(s=>[s.id,s.name]))},rule.preset??'');
    link.onchange=()=>{
      if(link.value){rule.preset=link.value;delete rule.style;}
      else{rule.style={...presets.find(s=>s.id===rule.preset)?.style,...rule.style};delete rule.preset;}
      changedRules();refresh();
    };
    if(rule.preset)el(edit,'small','Changing the linked preset resets the overrides below.');
    styleEditor([rule.style],delta=>patch(rule.style??={},delta),rule.preset?()=>delete rule.style:null);
  }
  function library(){
    btn(edit,'New preset from preview',()=>{
      const id='style-'+crypto.getRandomValues(new Uint32Array(1))[0];
      const {color,size,label,visible}=focus?inspect(focus):{color:'#82e1fc',size:7,label:true,visible:true};
      presets.push({id,name:'Preset '+(presets.length+1),style:{color,size,label,visible}});
      presetId=id;refresh();edit.querySelector('[name=presetName]').select();
    });
    if(!presets.length){el(edit,'p','Capture the previewed marker, then edit its properties and link it under Rules.');return;}
    const choose=select(edit,'Preset','graphicPreset',Object.fromEntries(presets.map(s=>[s.id,s.name])),presetId);
    choose.onchange=()=>{presetId=choose.value;refresh();};
    const preset=presets.find(s=>s.id===presetId),name=input(edit,'Name','presetName',preset.name,'text',{maxLength:100});
    name.oninput=()=>{preset.name=name.value;choose.selectedOptions[0].textContent=name.value;changedRules();preview();};
    const n=rules.filter(r=>r.preset===presetId).length;
    el(edit,'small',n+' linked rule'+(n===1?'':'s')+' · Inherit leaves that property untouched.');
    styleEditor([preset.style],delta=>patch(preset.style,delta));
    btn(edit,n?'Delete preset and keep linked values':'Delete preset',()=>{
      for(const r of rules)if(r.preset===preset.id){r.style={...preset.style,...r.style};delete r.preset;}
      presets.splice(presets.indexOf(preset),1);presetId=presets[0]?.id;changedRules();refresh();
    });
  }
  function layers(){
    const q=input(edit,'Find layer','layerSearch','','search',{required:false});
    const entries=el(edit,'div','','gm-layers');
    const labels={trails:'Motion trails',track:'Selected orbit',satellites:'Spacecraft',locations:'Ground objects',night:'Day and night',states:'State lines',grid:'Grid',labels:'Names',coasts:'Coastlines'};
    for(const key of Object.keys(viewDefaults)){
      if(!supportsStudioLayer(view.camera.view,key))continue;
      const name=labels[key]??key[0].toUpperCase()+key.slice(1);
      const row=el(entries,'label'),box=el(row,'input');box.type='checkbox';box.name=key;
      box.checked=layerEnabled(view.layers,key);el(row,'span',name);
      box.onchange=()=>{view.layers[key]=box.checked;preview();};
    }
    q.oninput=()=>{for(const row of entries.children)row.hidden=!row.textContent.toLowerCase().includes(q.value.trim().toLowerCase());};
    btn(edit,'Restore default layers',()=>{
      for(const [key,value] of Object.entries(viewDefaults))if(supportsStudioLayer(view.camera.view,key))view.layers[key]=value;
      refresh();
    });
  }
  if(choose)choose.onchange=()=>{view=ws.views.find(v=>v.id===choose.value);refresh();};
  if(tab==='effects')filter.value=dataTarget;
  search.oninput=filter.onchange=review.onchange=()=>{start=0;list.scrollTop=0;preview();};
  if(!local)w.showTarget=id=>{
    if(Array.isArray(id)){
      if(!id.length||id.some(k=>!index.has(k)))throw Error('Selection changed. Reopen Graphics manager to include new objects.');
      start=0;search.value='';review.value='all';tab='objects';scope='object';filter.value='+';
      historyOpen=false;historyField='';picks.clear();
      for(const key of id)picks.add(key);
      focus=index.get(ctx.selected)??index.get(id[0]);
      refresh();w.body.scrollTop=0;return;
    }
    if(!index.has(id)&&!Object.hasOwn(names,id))throw Error('This target is outside the open graphics draft.');
    start=0;search.value='';review.value='all';
    if(index.has(id)){
      tab='objects';scope='object';historyOpen=true;historyField='';
      picks.clear();picks.add(id);focus=index.get(id);filter.value='+';
    }else{
      tab='effects';dataTarget=id;filter.value=id;
    }
    refresh();w.body.scrollTop=0;
  };
  refresh();
  return (syncTime=false)=>{
    if(syncTime){
      previewTime=viewerTime();
      const field=edit.querySelector('[name=effectPreview]');
      if(field)field.value=new Date(previewTime).toISOString().slice(0,-1);
    }
    preview();
  };
}

// Return ECEF coordinates in km. Only arrows and guide shapes use the
// requested display length. Readouts always use the original vector.
export function devicePrimitives(spec,e,t,graph,map,audit){
  const id=spec.origin,node=graph?.items.get(id);
  if(!node?.device)return [];
  const {parent,history}=node.device;
  const isOrbital=!!graph.items.get(parent)?.record;
  if(audit)Object.assign(audit,{kind:node.device.kind,parent,target:node.device.target,law:node.device.law,positionAvailable:false});
  if(audit&&graph.items.get(id+'-rule')?.owner===id){
    const rule=e.at(id+'-rule',t);
    const source=rule===0?node.device.command||id+'-command':graph.items.get(id+'-switch-'+rule)?.refs?.yes;
    const goal=graph.items.get(source);
    Object.assign(audit,{rule,command:source??null,fallbackLaw:node.device.law,
      law:!goal?null:goal.owner!==id?'vector':goal.op==='axis'?'zenith':goal.params.law??'target'});
  }
  const supported=isOrbital||!map&&spec.beamMode!=='footprint';
  if(!supported&&!audit)return [];
  const basis=e.axes(parent,'ECEF',t),p=e.at(parent,t);
  if(!basis||!p)return [];
  const fixed=v=>resolve(basis,v),origin=fixed(p);
  const field=graph.items.get(id+'-cone'),limit=graph.items.get(id+'-visible');
  const frame=beamFrame(e,id,field,t,graph.items.has(id+'-horizontal'));
  if(!frame)return [];
  const {config}=frame,axes=frame.axes.map(fixed);
  const profile=config.shape==='custom'?pairedProfile(config.profile,'field'):null;
  const param=key=>limit.refs?.['parameter-'+key]?e.at(limit.refs['parameter-'+key],t):limit.params[key]??0;
  const range=param('maxRangeKm'),mask=param('mask');
  if(!Number.isFinite(range)||!Number.isFinite(mask)||!Number.isFinite(config.halfCone)||
    config.shape==='rectangle'&&!Number.isFinite(config.halfHeight))return [];
  const mechanism=graph.items.get(id+'-axis')?.params;
  const joint=mechanism?.mountModel==='joints',mount=joint&&e.mountSample(id+'-axis',t);
  if(joint&&!mount)return [];
  const ground=isOrbital&&(map||spec.beamMode!=='volume'),volume=!map&&spec.beamMode!=='footprint';
  const curves=beamCurves({origin,axes,config,profile,range,mask,ground,volume,
    guide:spec.km,body:mount?.frame?.map(fixed),blockers:mount?.blockers,obstacles:spec.obstructions});
  const phase=history?e.pointingStatus(id+'-ready',t):null;
  const blocked=(history&&phase!=='ready')||
    joint&&(!mount.ready||mount.blockers?.length&&e.at(id+'-body-clear',t)===false);
  const inside=e.at(field.id,t);
  const status=blocked?'Blocked':inside===false?'Outside field':'';
  const tint=spec.statusTint&&status?(blocked?'#ff8068':'#f5b266'):spec.color;
  if(audit){
    const target=e.at(node.device.target,t);
    const ray=target&&unit(sub(target,p));
    Object.assign(audit,{positionAvailable:true,originKm:origin,boresight:axes[2],interceptKm:isOrbital?beamEndpoint(origin,axes[2]):null,
      shape:config.shape??'circle',halfConeDeg:config.shape==='custom'?null:config.halfCone,
      halfHeightDeg:config.shape==='rectangle'?config.halfHeight:null,maskDeg:mask,rangeLimitKm:range||null,
      inside:inside??null,lineOfSight:e.at(limit.id,t)??null,pointing:e.at(id+'-pointing',t)??null,
      targetOffsetDeg:ray?angle(axes[2],fixed(ray)):null,blocked:!!blocked,phase,
      tint,supported,volume,ground,curves:curves.reduce((out,c)=>{out[c.role]=(out[c.role]??0)+1;return out;},{})});
    if(mount)Object.assign(audit,{driveReady:mount.ready,jointsDeg:mount.joints?.q,clearanceDeg:mount.clearance});
    if(!supported)return [];
  }
  let caption=spec.label?(spec.caption||node.name)+(spec.statusTint&&status?' · '+status:'')+(spec.suffix??''):'';
  return curves.map(c=>{
    const {role}=c;
    const text=role==='obstruction'||role==='ray'?'':caption;
    if(text)caption='';
    return {...c,text,arrow:role==='axis',color:role==='obstruction'?'#ff8068':tint,
      width:spec.width,opacity:spec.opacity*(role==='ray'?.45:1)};
  });
}
// Live and Studio feed the same primitive builder. Cache by record identity,
// so a same-ID TLE replacement automatically gets a new orbit.
export function liveGeometryRenderer(lib){
  const orbits=new WeakMap(),displayed=new WeakMap();
  const xyz=v=>[v.x,v.y,v.z];
  function frameAt(record,observer,time,projection,pose,pins,historical=false){
    const lines=[];
    const t=Math.round(time),ride=projection==='ride';
    const gmst=lib.gstime(t/864e5+2440587.5);
    const fixed=frameAxes('ECEF',null,gmst);
    const model=ride&&record&&pose?.id===record[0]&&Math.round(pose.time)===t?pose:null;
    const states=new Map(),bases=new Map(),drivers=new Map();
    const row=id=>id==='@selected'?record:noradKey(id)?pins?.get(id.slice(6)):null;
    let sky,ground;
    const site=observer&&{latitude:observer.latitude*RAD,longitude:observer.longitude*RAD,height:observer.heightKm??0};
    let values,subject;
    function field(id,key){
      if(key==='unit')return liveDrivers[id]?.unit??'';
      if(values.has(id))return values.get(id);
      const s=sample(subject,t);
      if(!s)return;
      const p=s.p;
      if(id==='@live:speed')values.set(id,norm(s.v));
      else if(['@live:altitude','@live:latitude','@live:longitude'].includes(id)){
        const {height,latitude,longitude}=lib.eciToGeodetic({x:p[0],y:p[1],z:p[2]},gmst);
        values.set('@live:altitude',height);values.set('@live:latitude',latitude/RAD);values.set('@live:longitude',longitude/RAD);
      }else if(['@live:sunlit','@live:eclipse','@live:sunlight'].includes(id)){
        const fraction=sunlightFraction(...p,...sub(evaluator.at('sun'),p));
        if(Number.isFinite(fraction)){
          values.set('@live:sunlight',fraction);values.set('@live:sunlit',fraction>0);values.set('@live:eclipse',fraction===0);
        }
      }else if(site){
        const q=evaluator.at('@observer'),relative=sub(p,q),range=norm(relative);
        if(!(range>0))return;
        const [e,n,u]=resolve(evaluator.axes('@observer','ENU'),relative);
        const rate=dot(relative,sub(s.v,spin(q)))/range;
        values.set('@live:range',range);values.set('@live:delay',range/LIGHT_SPEED_KM_S);
        values.set('@live:rangeRate',rate);values.set('@live:approaching',rate<0);
        values.set('@live:elevation',Math.atan2(u,Math.hypot(e,n))/RAD);
        if(Math.hypot(e,n)>1e-10)values.set('@live:azimuth',(Math.atan2(e,n)/RAD+360)%360);
        values.set('@live:visible',u>=0);
      }
      return values.get(id);
    }
    function sample(target,at){
      if(!target)return null;
      const current=!historical&&at===t;
      if(current&&displayed.get(target)?.time===at)return displayed.get(target).state;
      if(!orbits.has(target))orbits.set(target,satelliteRecord(target,lib));
      if(!states.has(target))states.set(target,new Map());
      const samples=states.get(target);
      if(!samples.has(at)){
        const s=stateAt(orbits.get(target),at,lib);
        const state=s?.position&&s.velocity?{p:xyz(s.position),v:xyz(s.inertialVelocity??s.velocity)}:null;
        samples.set(at,state?.p.every(Number.isFinite)&&state.v.every(Number.isFinite)?state:null);
        if(current)displayed.set(target,{time:at,state:samples.get(at)});
      }
      return samples.get(at);
    }
    const evaluator={
      at(id){
        if(Object.hasOwn(liveDrivers,id))return field(id,'value');
        if(liveVehicle(id))return model&&row(id)?.[0]===model.id?compose(fixed,model.position):sample(row(id),t)?.p;
        if(id==='@observer')return site&&(ground??=compose(fixed,xyz(geodeticWGS84(site))));
        if(id==='earth')return [0,0,0];
        if(id==='moon'||id==='sun'){
          sky??=bodyVectors(t);
          return id==='sun'?sky.slice(0,3):sky.slice(3);
        }
      },
      graphicsState(id,at){
        const s=sample(row(id),at);
        return s&&{velocity:s.v};
      },
      axes(id,frame){
        if(frame==='ECEF')return fixed;
        if(frame==='model')return model?.axes.map(v=>compose(fixed,v));
        const key=['RIC','LVLH','VNB'].includes(frame)?id+'/'+frame:frame;
        if(!bases.has(key))bases.set(key,['GCRF','EME2000'].includes(frame)?frameBasis(frame,t):
          frameAxes(frame,liveVehicle(id)?sample(row(id),t):{site},gmst));
        return bases.get(key);
      }
    };
    function bind(target){
      subject=target;
      if(!drivers.has(subject))drivers.set(subject,new Map());
      values=drivers.get(subject);
    }
    function draw(specs,audit){
      for(const spec of specs){
        if(!audit&&(!spec.visible||!ride&&spec.ride?.only))continue;
        bind(liveVehicle(spec.origin)?row(spec.origin):spec.kind==='distance'&&liveVehicle(spec.source)?row(spec.source):record);
        if(audit)audit.subject=subject?.[0]??null;
        const style=geometryStyle(spec,null,t,field,audit);
        if(audit){
          audit.style=style;
          const condition=spec.when?field(spec.when,'value'):true;
          audit.gate=condition===true;
          audit.gateAvailable=typeof condition==='boolean';
        }
        if(!ride&&spec.ride?.only)continue;
        const parts=graphicGeometry(style,evaluator,t,null,projection==='map');
        if(ride&&spec.ride?.mode==='diagram')for(const p of parts)p.spanKm=spec.ride.spanKm;
        if(ride&&spec.ride?.occlude)for(const p of parts)p.occlude=true;
        lines.push(...parts);
      }
      return lines;
    }
    return {draw,row,t,
      value(target,id){bind(target);return field(id,'value');},
      position(target){
        const state=sample(target,t);
        if(!state)return;
        const [x,y,z]=resolve(fixed,state.p);
        return {x,y,z};
      }
    };
  }
  function render(specs,record,observer,time,projection,pose,audit,pins){
    if(!specs?.length)return [];
    return frameAt(record,observer,time,projection,pose,pins,!!audit).draw(specs,audit);
  }
  // Keep the displayed epoch and just one other sample. Historical grid
  // retention and sharing belong to the viewer's bounded trend scheduler.
  render.readouts=(record,observer,time,pins)=>{
    const rows=new Map(),station=[observer?.latitude,observer?.longitude,observer?.heightKm??0];
    let current,other;
    function at(t){
      if(Math.round(t)===Math.round(time))return current??=frameAt(record,observer,time,null,null,pins);
      if(other?.t!==Math.round(t))other=frameAt(record,observer,t,null,null,pins,true);
      return other;
    }
    return function readSubject(id='@selected'){
      if(rows.has(id))return rows.get(id);
      const target=at(time).row(id);
      const value=(key,t=time)=>at(t).value(target,'@live:'+key);
      const focus=target&&{position:at(time).position(target)};
      if(focus)for(const key of ['altitude','speed','latitude','longitude','elevation','azimuth','range','rangeRate'])
        focus[key]=value(key);
      const info={record:target,focus,sampleSelected:value,live:true,
        readoutIdentity:JSON.stringify([id,station,target?.slice(0,13)]),
        lookup(key,kind,t=time){
          const q=liveDrivers[key];
          if(!q)return;
          if(kind==='title')return q.label;
          if(kind==='unit')return q.unit??'';
          return at(t).value(target,key);
        }};
      rows.set(id,info);
      return info;
    };
  };
  return render;
}
export function explainLiveGeometry(render,specs,record,observer,projection,index,time,pose,pins){
  const draft=!!index&&typeof index==='object'&&!Array.isArray(index);
  const spec=draft?geometrySettings(index):Number.isInteger(index)&&specs?.[index];
  if(draft)validateLiveGeometry([spec],projection);
  if(!spec)throw Error('Choose a layer by its zero-based geometry index.');
  if(!Number.isFinite(time)||!Number.isFinite(new Date(time).getTime()))throw Error('Choose a valid UTC time.');
  const t=Math.round(time),layer=spec.visible&&(projection==='ride'||!spec.ride?.only);
  if(spec.frame==='model'&&(!pose||Math.round(pose.time)!==t||pose.id!==record?.[0]))
    throw Error('Rendered model axes are available at the displayed ride frame only. Omit time to inspect it.');
  const audit={steps:[],sources:{},targets:new Map([[spec.effects,spec.origin]]),contributors:{}};
  const primitives=render([spec],record,observer,t,projection,pose,audit,pins);
  const enabled=primitives.length>0;
  let diagnostic;
  if(audit.subject==null&&(audit.steps.some(r=>r.status==='unavailable')||!audit.gateAvailable)){
    const id=liveVehicle(spec.origin)?spec.origin:spec.kind==='distance'?spec.source:null;
    diagnostic=noradKey(id)?'NORAD '+id.slice(6)+' is unavailable. Check the pinned catalog object.':
      'No spacecraft selected. Select a spacecraft or use a pinned spacecraft as the data source.';
  }
  return structuredClone({index:draft?null:index,...(draft&&{draft:true}),view:projection,time:t,base:spec,style:audit.style,layer,
    ...(spec.geodesic&&{survey:measureSurface(spec)}),
    gate:audit.gate,gateAvailable:audit.gateAvailable,enabled,...(diagnostic&&{diagnostic}),
    labelEnabled:enabled&&spec.label,steps:audit.steps,sources:audit.sources,contributors:audit.contributors,recordId:audit.subject,
    rideId:projection==='ride'&&record?'sat:'+record[0]:null,frame:'ECEF',unit:'km',primitives:inspectionPrimitives(primitives)});
}
export function inspectionPrimitives(lines){
  // A Set does not survive JSON export. Preserve the indices where a
  // polar crossing starts a fresh map stroke, without mutating the cache.
  return lines.map(line=>line.breaks?{...line,breaks:Array.from(line.breaks)}:line);
}
export function graphicGeometry(spec,e,time,graph,map=false){
  const t=Math.round(time),{origin:id,frame,source,km,kind}=spec;
  if(!spec.visible||spec.opacity===0||spec.when&&e.at(spec.when,t)!==true)return [];
  if(kind==='device')return devicePrimitives(spec,e,t,graph,map);
  const p=e.at(id,t),basis=p&&e.axes(id,'ECEF',t);
  if(!basis)return [];
  const fixed=v=>resolve(basis,v),origin=fixed(p);
  let localAxes;
  const axes=()=>localAxes??=(frame==='body'?e.graphicsBody(id,t):frame.startsWith('named:')?e.namedAxes(frame.slice(6),t):e.axes(id,frame,t));
  function oriented(v,turn){
    if(!v)return;
    if(!turn)return unit(fixed(v));
    const frameAxes=axes();
    if(!frameAxes)return;
    const local=rotate(resolve(frameAxes,v),turn.axis,turn.degrees);
    return local&&unit(fixed(compose(frameAxes,local)));
  }
  const primitives=[];
  function emit(points,text='',arrow=false,color=spec.color){
    if(spec.suffix&&(text||kind==='polyline'))text=text?text+spec.suffix:spec.suffix.replace(/^ · /,'');
    if(points.length&&points.every(a=>a?.length===3&&a.every(Number.isFinite)))primitives.push({points,text:spec.label?text:'',arrow,color,width:spec.width,opacity:spec.opacity});
  }
  function vector(key){
    if(key==='@nadir')return scale(p,-1);
    if(key==='@sun'||key==='@moon'){const q=e.at(key.slice(1),t);return q&&sub(q,p);}
    if(['@x','@y','@z'].includes(key))return axes()?.['xyz'.indexOf(key[1])];
    if(key==='@velocity'||key==='@momentum'){
      const v=e.graphicsState(id,t)?.velocity;
      return v&&(key==='@momentum'?cross(p,v):v);
    }
    if(key==='@acceleration'){
      const a=e.graphicsState(id,t-500),b=e.graphicsState(id,t+500);
      if(a?.velocity&&b?.velocity)return sub(b.velocity,a.velocity);
      // At a coverage edge the two-point difference describes t ± 250 ms.
      // Differentiate the quadratic through the available half-second at t
      // instead. Never reach farther across a trajectory gap for the fit.
      const now=e.graphicsState(id,t)?.velocity;
      if(!now)return null;
      const sign=b?.velocity?1:-1,far=(sign>0?b:a)?.velocity;
      if(!far)return null;
      const mid=e.graphicsState(id,t+sign*250)?.velocity;
      if(!mid)return null;
      return now.map((v,i)=>sign*2*(4*(mid[i]-v)-(far[i]-v)));
    }
    return e.at(key,t);
  }
  if(kind==='zone'){
    const slew=graph?.items.get(id)?.record?.[16]?.attitudeProgram?.schedule?.slew;
    const reserve=slew?.reserve??0;
    const tip=direction=>add(origin,scale(fixed(direction),km));
    for(const [index,z] of (slew?.zones??[]).entries()){
      if(spec.zoneId&&String(z.uid??index+1)!==spec.zoneId)continue;
      const pose=e.graphicsZone(id,t,index);
      if(!pose?.reference||!pose.actual)continue;
      const center=unit(pose.reference.direction),protectedAxis=unit(compose(pose.actual,z.body));
      const margin=zoneMargin(z,pose.actual,pose.reference);
      if(!center||!protectedAxis||!Number.isFinite(margin))continue;
      const contain=z.mode==='contain',radius=z.angle+(contain?-1:1)*((pose.reference.radius??0)+reserve);
      const clearance=margin-reserve,ink=clearance<=0?spec.alarmColor:spec.color;
      const name=spec.caption||z.name||z.source;
      const label=name+' · '+(contain?'Keep in':'Keep out')+' · '+(clearance>0?'+':'')+clearance.toFixed(2)+'°';
      if(radius>=0&&radius<=180){
        const normal=unit(cross(center,protectedAxis))??unit(cross(center,Math.abs(center[2])<.9?[0,0,1]:[0,1,0]));
        const near=rotate(center,normal,radius);
        emit(Array.from({length:121},(_,j)=>tip(rotate(near,center,j*3))),'',false,ink);
        const span=angle(center,protectedAxis)-radius;
        emit(Array.from({length:25},(_,j)=>tip(rotate(near,normal,span*j/24))),'',false,ink);
      }
      emit([origin,tip(center)],'',false,ink);
      emit([origin,tip(protectedAxis)],label,true,ink);
    }
  }else if(kind==='axes'){
    const xyz=axes();
    if(xyz)xyz.forEach((v,i)=>emit([origin,add(origin,scale(spec.rotation?oriented(v,spec.rotation):fixed(v),km))],'XYZ'[i]+(spec.rotation?'′':''),true,
      spec.effects?.length&&spec.color?spec.color:['#ff967b','#8fefbf','#87bcff'][i]));
  }else if(kind==='range'){
    const {unit,digits}=spec.range;
    for(const {points,breaks,radiusKm,center,bearingDeg} of groundRanges(origin,km,spec.range)){
      const text=radiusKm==null?'':(radiusKm===km&&spec.caption?spec.caption+' · ':'')+
        (radiusKm*surveyUnits[unit]).toFixed(digits)+' '+unit;
      const before=primitives.length;
      emit(points,text);
      if(primitives.length>before)Object.assign(primitives[before],{surface:true,geodesic:true,breaks,center,
        ...(radiusKm==null?{bearingDeg}:{radiusKm})});
    }
  }else if(kind==='polyline'&&spec.surface&&spec.geodesic){
    // Earth-centered ECEF points are already in the renderer's frame.
    const {points,breaks,report}=surfacePath(spec.vertices,spec.closed);
    emit(points,[spec.caption,surveyText(report,spec)].filter(Boolean).join(' · '));
    if(primitives.length)Object.assign(primitives[0],{surface:true,geodesic:true,breaks});
  }else if(kind==='polyline'){
    const frameAxes=axes();
    if(!frameAxes)return [];
    const local=frameAxes.map(fixed);
    const path=spec.vertices.map(v=>v.reduce((q,x,i)=>add(q,scale(local[i],x)),origin));
    if(spec.closed)path.push(path[0]);
    emit(path,spec.caption);
    if(spec.surface&&primitives.length)primitives[0].surface=true;
  }else if(kind==='distance'){
    const other=e.at(source,t);
    if(other)emit([origin,fixed(other)],norm(sub(other,p)).toFixed(2)+' km');
  }else{
    const a=oriented(vector(source),spec.rotation);
    if(!a)return [];
    const tip=v=>add(origin,scale(v,km));
    if(kind==='vector')emit([origin,tip(a)],(source.startsWith('@')?source.slice(1):source)+(spec.rotation?' · offset':''),true);
    if(kind==='angle'){
      const b=oriented(vector(spec.secondary),spec.secondaryRotation);
      if(!b)return [];
      const degrees=angle(a,b),axis=unit(cross(a,b))??attitudeAxes(a,Math.abs(a[2])<.9?[0,0,1]:[1,0,0])[0];
      emit([tip(a),origin,tip(b)]);
      emit(Array.from({length:33},(_,i)=>add(origin,scale(rotate(a,axis,degrees*i/32),km*.72))),degrees.toFixed(2)+'°'+(spec.rotation||spec.secondaryRotation?' · offset':''));
    }
    if(kind==='cone'||kind==='plane'){
      const u=attitudeAxes(a,Math.abs(a[2])<.9?[0,0,1]:[1,0,0])[0],curve=[];
      const ray=kind==='plane'?u:rotate(a,u,spec.degrees);
      for(let i=0;i<=96;i++){
        const r=rotate(ray,a,i*360/96);
        const q=kind==='plane'?tip(r):beamEndpoint(origin,r,km);
        if(i<96&&i%8===0)emit([origin,q]);
        curve.push(q);
      }
      const aperture=spec.effects?.some(s=>s.effect==='aperture')?Number(spec.degrees.toPrecision(5)):spec.degrees;
      emit(curve,(kind==='plane'?'Plane':aperture+'°')+(spec.rotation?' · offset':''));
      if(kind==='cone'&&primitives.at(-1)?.points===curve)primitives.at(-1).role='edge';
    }
  }
  return primitives;
}
