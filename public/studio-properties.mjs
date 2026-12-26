import {propertyTarget,graphicPages} from './studio-registry.mjs';
export {propertyTarget,inspectorPages} from './studio-registry.mjs';
import {solarReferences} from './forces.mjs';
import {programEditor,historyPanel} from './attitude-program-editor.mjs';
import {bodyProfiles} from './mission-sequence.mjs';
import {choices} from './design.mjs';
import {readFields,restoreFields} from './studio-workspace.mjs';
import {createVehicle} from './vehicles.mjs';
import {PRECISE_FORCES} from './forces.mjs';
import {activeWindow,markerSettings,calculationDefaults,inputFrames} from './workspace-view.mjs';
import {setEndpointLimits} from './studio-catalog.mjs';
import {stationHorizon,terrainHorizon} from './station-horizon.mjs';
import {operations} from './component-catalog.mjs';
import * as satellite from '/assets/satellite.mjs';
import {paramUnit,paramRef,canBind,nativeParameters,parseMeasurements} from './studio-data.mjs';
import {setInputs} from './analysis-api.mjs';
import {subject,renameObject} from './object-edits.mjs';
import {editMarker} from './property-edits.mjs';
import {providerChannel,describeProvider} from './analysis-providers.mjs';
import {makeNode} from './studio-script.mjs';
import {newId} from './scenario-contract.mjs';
import {childEditor,deviceOptions} from './studio-devices.mjs';
import {propertyProgram,propertyWorkspaceEdit} from './script-program.mjs';
import {reviewCommands} from './script-editor.mjs';
import {chainEditor} from './studio-chains.mjs';
import {figurePages,spatialEditor} from './studio-study.mjs';
import {bindingPage} from './studio-settings.mjs';
import {coordinateContext,unitInfo} from './studio-units.mjs';
import {scaleFromUtc,utcFromScale} from './orbit-exchange.mjs';
import {geoFields,environmentFields} from './geography-editor.mjs';
import {geoAnchor,geoKinds} from './geography.mjs';

export function importMeasurements(ctx){
  const {windowFor,el,btn,input,select}=ctx;
  const w=windowFor('import','Import time series');
  const host=w.body;
  const name=input(host,'Quantity name','name','');
  const source=input(host,'Source and version','source','Local CSV');
  const pair=el(host,'div','','sd-pair');
  const unit=input(pair,'Units','unit','','text',{placeholder:'W, km/s, °, 1…'});
  const frame=input(pair,'Reference context','frame','Scalar');
  const review=el(host,'p','','sd-source');
  const describe=()=>{
    const context=coordinateContext(frame.value);
    const note=context?'Coordinate in '+context+'. Conversion of units preserves these axes.':
      frame.value.trim().toLowerCase()==='scalar'?'Scalar declares a measurement independent of axes.':
      'Custom context. Review the axes and reference object before combining this measurement.';
    let units='Enter units, or 1 for a dimensionless ratio.';
    if(unit.value.trim())try{unitInfo(unit.value);units='Compatible with checked formulas.';}
    catch{units='Unknown units. Review or use manual formulas.';}
    review.textContent=note+' '+units;
  };
  frame.oninput=unit.oninput=describe;describe();
  const method=select(pair,'Interpolation','interpolation',operations.measurements.params.find(f=>f.key==='interpolation').options);
  const outside=select(pair,'Outside time span','outside',{missing:'Missing',hold:'Hold endpoints'});
  const gap=input(host,'Maximum gap · seconds (0 for unlimited)','gap',0,'number',{min:0});
  const file=el(host,'input');file.type='file';file.accept='.csv,.txt,.tsv';
  el(host,'p','One UTC time and one numeric value per row. Use a comma, tab or semicolon. A header is optional. Missing time spans are never filled with zero.');
  const csv=el(host,'textarea');
  csv.placeholder=utc(ctx.project.start)+'Z, 1.5\n'+utc(ctx.project.start+10000)+'Z, 2.5';
  file.onchange=async()=>{
    const f=file.files[0];if(!f)return;
    csv.value=await f.text();source.value=f.name+' · '+new Date(f.lastModified).toISOString();
    if(!name.value)name.value=f.name.split('.')[0];
  };
  const row=el(host,'div','','sd-actions');
  btn(row,'Validate',()=>{
    const rows=parseMeasurements(csv.value);
    ctx.notice(rows.length+' samples · '+utc(rows[0][0])+' – '+utc(rows.at(-1)[0])+' UTC');
  });
  btn(row,'Import as scalar',()=>{
    if(!name.reportValidity()||!unit.reportValidity()||!source.reportValidity()||!frame.reportValidity())return;
    const lab=structuredClone(ctx.project.lab),id='data-'+newId().slice(0,10);
    lab.nodes.push(makeNode(id,'measurements',{name:name.value,params:{unit:unit.value,frame:frame.value,source:source.value,
      interpolation:method.value,gapSeconds:gap.valueAsNumber,outside:outside.value,csv:csv.value}}));
    ctx.apply(lab,id);w.close();
  },'primary');
}

function linkedInput(ctx,form,n,field,control){
  const {el,select,input,btn,graph:g}=ctx;
  const ref=paramRef(field.key),units=paramUnit(n,field.key,g.unit);
  const choices={'':'Fixed value','@new':'Create shared variable…'},props=new Map();
  for(const node of g.objects.values()){
    if(node.type==='scalar'&&(!units||units===g.unit(node.id))&&!g.walk(node.id).has(n.id))
      choices[node.id]=node.name+' · '+(g.unit(node.id)||'unitless');
    for(const property of nativeParameters(node))if(!units||units===property.unit){
      const key='@'+props.size;choices[key]=property.label;props.set(key,property);
    }
  }
  const wrap=el(form,'div','','sd-link');
  const mode=select(wrap,'Input source'+(units?' · '+units:''),'link-'+field.key,choices,n.refs[ref]);
  mode.title='Choose an independent scalar'+(units?' in '+units:'')+'. Convert units first if needed. A field cannot depend on itself.';
  if(units&&!form.querySelector('.sd-binding-help'))el(form,'small','Only independent scalars with matching units can drive inputs. Use Convert units for a different scale.','sd-source sd-binding-help');
  const name=input(wrap,'Variable name','name-'+field.key,n.name+' · '+field.label);
  const once=btn(wrap,'Use once',async()=>{
    const value=props.has(mode.value)?props.get(mode.value).value:
      (await ctx.compute({id:mode.value,mode:'at',time:ctx.time()})).value;
    if(!Number.isFinite(value))throw new Error('No valid value at this time.');
    mode.value='';toggle();control.value=value;control.dispatchEvent(new Event('input',{bubbles:true}));
  });
  function toggle(){
    const linked=!!mode.value&&mode.value!=='@new';
    name.parentNode.hidden=mode.value!=='@new';name.disabled=name.parentNode.hidden;
    once.hidden=!linked;control.disabled=linked;
  }
  mode.onchange=toggle;toggle();
  let draftId;
  return next=>{
    const row=subject(next,n.id);
    const key=mode.value;
    if(!key){delete row.refs[ref];return;}
    let id=key;
    if(key==='@new'||props.has(key)){
      const field=props.get(key);
      id=draftId??='variable-'+newId().slice(0,12);
      next.lab.nodes.push(field?makeNode(id,'property',{name:field.label.slice(0,100),refs:{object:field.node},params:{key:field.key}}):
        makeNode(id,'constant',{name:name.value,params:{value:control.valueAsNumber,unit:units}}));
    }
    row.refs[ref]=id;
  };
}

const utc=t=>new Date(t).toISOString().slice(0,-1);
const readDate=v=>Date.parse(v+'Z');
const digits={latitude:'Latitude · °',longitude:'Longitude · °',heightKm:'Ellipsoid height · km',
  semiMajorAxisKm:'Semi-major axis · km',eccentricity:'Eccentricity',inclination:'Inclination · °',
  raan:'RAAN · °',argument:'Argument of perigee · °',anomaly:'Anomaly · °',perigeeKm:'Perigee · km',apogeeKm:'Apogee · km'};
export function propertyEditor(ctx){
  const {el,btn,input,select,windowFor}=ctx;
  const remembered=new Map();
  return function open(id,preferred,recovered){
    const n=ctx.graph.items.get(id);
    if(id&&!n)throw new Error('The object was removed.');
    if(n?.op==='behavior')return import('./behavior-editor.mjs').then(m=>m.openBehavior(ctx,id));
    const target=propertyTarget(n,ctx.graph);
    if(!recovered&&ctx.resumeProperties?.(n?target.id:id,preferred,target.tool))return;
    switch(target.tool){
      case 'access':return ctx.manager('access',{id});
      case 'chain':return chainEditor(ctx,target.id);
      case 'antenna':return import('./rf-studio.mjs').then(m=>m.editRFAntenna(ctx,id)).catch(e=>ctx.say(e.message,true));
      case 'vehicle-systems':return import('./vehicle-systems.mjs').then(m=>m.openVehicleSystems(ctx,id)).catch(e=>ctx.say(e.message,true));
      case 'rf-equipment':return import('./rf-equipment-editor.mjs').then(m=>m.openEquipment(ctx,id)).catch(e=>ctx.say(e.message,true));
      case 'device':return childEditor(ctx,deviceOptions(ctx.graph,id));
      case 'spatial':return spatialEditor(ctx,ctx.graph.items.get('coverage:'+n.coverageId).definition,n);
    }
    const p=ctx.project,kind=n?.type??'scenario',space=n?.record,point=n?.point,custom=space?.[16],view=activeWindow(p);
    const title=[p.name,ctx.graph.items.get(n?.owner??'coverage:'+n?.coverageId)?.name,n?.name].filter(Boolean).join(' / ');
    const w=windowFor('properties','Properties　·　'+title,'wide');
    w.propertyId=id;
    const layout=el(w.body,'div','','sd-props'),pages=el(layout,'nav'),area=el(layout,'div');
    const footer=el(w.body,'div','','sd-actions sd-generate');
    const editors=new Map();
    let current;
    function show(page){
      current=page;remembered.set(kind,page);area.scrollTop=0;
      for(const [label,ed] of editors){ed.panel.hidden=label!==page;ed.b.setAttribute('aria-pressed',String(label===page));}
    }
    function add(page,draw){
      const b=btn(pages,page,()=>show(page));
      const panel=el(area,'div','','sd-page');
      const ed={panel,b,reset(){
        panel.replaceChildren();
        el(panel,'h3',page);
        const form=el(panel,'form');form.onsubmit=e=>e.preventDefault();ed.form=form;
        ed.write=draw(form);ed.dirty=false;
        form.oninput=form.onchange=()=>{ed.dirty=true;b.classList.add('sd-edited');};
        b.classList.remove('sd-edited');
      }};
      ed.reset();editors.set(page,ed);
    }
    const message=(f,s)=>el(f,'p',s);
    const number=(f,key,value,label=digits[key],extra={})=>input(f,label,key,value,'number',extra);
    const date=(f,key,label,t)=>input(f,label+' · UTC',key,utc(t),'datetime-local',{step:.001});
    const check=(f,title,v)=>{
      const row=el(f,'label','','sd-check'),b=el(row,'input');b.type='checkbox';b.checked=v;el(row,'span',title);return b;
    };
    add('Basic',f=>{
      const value=input(f,'Name','name',n?.name??p.name,'text',{maxLength:n?100:120});
      value.disabled=n?.type==='body';
      message(f,kind+'　·　'+(n?.id??p.id));
      if(n?.op)message(f,operations[n.op].label+' · '+(ctx.graph.unit(id)||'unitless'));
      if(n?.channels)btn(f,'Configure report…',()=>ctx.manager('reports',{reportId:id}));
      if(n?.definition)btn(f,'Edit coverage…',()=>ctx.ui.coverage(n.definition.id));
      if(n?.output)btn(f,'Configure output…',()=>ctx.ui.outputForm(n.output.kind,n.output.coverageId,n.output));
      if(n?.type==='grid'||n?.type==='group')btn(f,'Edit '+kind+'…',()=>{w.close();ctx.form(kind,n);});
      return next=>renameObject(next,n?.id,value.value);
    });
    if(n?.figure)figurePages(ctx,n,add,subject);
    if(!n){
      let draftTime,refreshEpoch=()=>{};
      function epochText(){
        if(!draftTime)return 'Complete the epoch and period on the Time page.';
        const {epoch,scale}=draftTime;
        return 'Epoch '+utc(scaleFromUtc(epoch,scale))+' '+scale+(scale==='UTC'?'':' = '+utc(epoch)+' UTC');
      }
      add('Time',f=>{
        const clock=select(f,'Scenario input time scale','timeScale',{
          UTC:'UTC · Coordinated Universal Time',GPS:'GPS · GPS time',TAI:'TAI · International Atomic Time',TT:'TT · Terrestrial Time',
        },p.workspace.timeScale);
        const fields=Object.entries({epoch:'Epoch',start:'Start',end:'Stop'}).map(([key,label])=>({key,label,control:date(f,key,label,p[key])}));
        const summary=el(f,'div','','sd-source');
        const warning=el(f,'p','','sd-warning');
        let active='UTC';
        const read=()=>Object.fromEntries(fields.map(({key,control})=>[key,utcFromScale(readDate(control.value),active)]));
        function preview(){
          warning.textContent='';
          try{
            draftTime={...read(),scale:active};
            const span=draftTime.end-draftTime.start;
            if(span<60000)warning.textContent='Choose a stop time at least one minute after the start.';
            summary.textContent=epochText()+(active==='UTC'?'':' · Period '+utc(draftTime.start)+' to '+utc(draftTime.end)+' UTC')+
              (span>=86400000?' · '+Number((span/86400000).toFixed(4)).toLocaleString(undefined,{maximumFractionDigits:4})+' d':'');
          }catch(e){draftTime=null;summary.textContent='';warning.textContent=e.message;}
          warning.hidden=!warning.textContent;
          refreshEpoch();
        }
        function convert(){
          // Convert all three fields together or retain all previous values.
          try{
            const instants=read();
            const next=fields.map(({key})=>utc(scaleFromUtc(instants[key],clock.value)));
            active=clock.value;
            fields.forEach(({control,label},i)=>{
              control.value=next[i];control.parentNode.firstChild.textContent=label+' · '+active;
            });
            preview();
          }catch(e){
            clock.value=active;preview();
            warning.hidden=false;warning.textContent=e.message+' Kept '+active+' values.';
          }
        }
        for(const {control} of fields)control.oninput=preview;
        clock.onchange=convert;convert();
        message(f,'Changing scales converts all three times. Studio stores UTC milliseconds. The timeline and spacecraft element epochs stay in UTC. For long scenarios, check fixed orbit durations, ephemerides and pinned environment dates.');
        return next=>{
          Object.assign(next,read());next.workspace.timeScale=active;
          next.extended=next.end-next.start>604800000;
          next.time=Math.min(next.end,Math.max(next.start,next.time));
        };
      });
      add('Calculation defaults',f=>{
        const defaults=calculationDefaults(p);
        const pair=el(f,'div','','sd-pair');
        const sample=number(pair,'stepSeconds',defaults.stepSeconds,'Report sample · s',{min:.1,max:86400});
        const search=number(pair,'eventStep',defaults.eventStep,'Event search · s',{min:.1,max:86400});
        const tolerance=number(f,'boundaryTolerance',defaults.boundaryTolerance??.001,'Allowed event boundary shift · s',{min:.001,max:86400,step:.001});
        message(f,'Accuracy & convergence checks this limit when the event search step is halved. It does not change the computed times.');
        const estimate=el(f,'div','','sd-source');
        function update(){
          const duration=p.end-p.start,step=Math.round(sample.valueAsNumber*1000),span=Math.round(search.valueAsNumber*1000);
          const count=Math.ceil(duration/step)+1,brackets=Math.ceil(duration/span);
          const valid=sample.validity.valid&&search.validity.valid;
          estimate.className=valid&&(count>200001||brackets>250000)?'sd-warning':'sd-source';
          estimate.textContent=valid?count.toLocaleString()+' regular samples · '+brackets.toLocaleString()+' search brackets per condition'+
            (count>200001?' · Full period exceeds 200,001 samples.':'')+
            (brackets>250000?' · Event search will run in batches and may take longer.':''):'Choose steps from 0.1 to 86,400 seconds.';
        }
        sample.oninput=search.oninput=update;update();
        message(f,'New reports copy these values. Saved reports keep their own steps. Access, timeline lanes and orbit highlights use the event search step. Short events can fall between brackets. Detected transitions are refined to 1 ms.');
        if(!p.workspace.calculation)message(f,'Until you set a preference here, new reports for individual passes start at 5 s.');
        const frame=select(f,'New Cartesian inputs','inputFrame',inputFrames,defaults.inputFrame);
        const models=p.records.filter(r=>r[16]?.propagator==='advanced');
        const environment=select(f,'Environment for new Advanced designs','environmentId',
          {'':'Standard precision settings'},'');
        environment.required=false;
        for(const row of models)environment.add(new Option('Copy from '+row[1],row[0]));
        environment.value=defaults.environmentId??'';
        message(f,models.length?'New Advanced designs can copy gravity, force switches, weather, Earth orientation and integration settings. Check pinned dates and enter vehicle mass and areas separately. Existing designs retain their settings.':
          'Add an Advanced spacecraft to reuse its environment and Earth orientation for new designs.');
        el(f,'h3','Time and Earth orientation');
        const clock=message(f,'');
        refreshEpoch=()=>{clock.textContent='UTC · millisecond resolution · Earth-centered TEME · '+epochText();};
        refreshEpoch();
        const details=el(f,'details');
        el(details,'summary','Review Earth orientation by spacecraft');
        details.ontoggle=async()=>{
          if(!details.open||details.children.length>1)return;
          const body=el(details,'div','Checking inputs…','sd-summary');
          try{
            const {precisionAssumptions}=await import('./studio-precision.mjs');
            const {common,rows,warnings}=precisionAssumptions(p);
            body.textContent=common;
            for(const warning of warnings)el(body,'p',warning,'sd-warning');
            for(const row of rows)el(body,'p',row.name+' · '+row.orientation);
          }catch(e){body.textContent=e.message;}
        };
        return next=>next.workspace.calculation={stepSeconds:sample.valueAsNumber,eventStep:search.valueAsNumber,inputFrame:frame.value,
          boundaryTolerance:tolerance.valueAsNumber,
          ...(environment.value&&{environmentId:environment.value})};
      });
      add('Units',f=>{
        const u=p.workspace.units;
        const distance=select(f,'Distance','distance',{km:'km',m:'m',mi:'mi'},u?.distance);
        const speed=select(f,'Speed','speed',{'km/s':'km/s','m/s':'m/s','km/h':'km/h'},u?.speed);
        const angle=select(f,'Angles','angle',{'°':'Degrees',rad:'Radians'},u?.angle);
        message(f,'Defaults for new display columns. Existing styles retain their units. Physical definitions use the units next to each field.');
        return next=>next.workspace.units={distance:distance.value,speed:speed.value,angle:angle.value};
      });
    }
    if(space){
      add('Orbit',f=>{
        const definition=structuredClone(custom?.definition);
        const editable=definition&&!custom.samples;
        message(f,(definition?.sourceType??custom?.kind??'Catalog snapshot')+' · '+(definition?.frame??'TEME')+' · Earth center');
        const epoch=date(f,'elementEpoch','Element epoch',space[2]);epoch.disabled=!editable;
        if(!editable){
          message(f,custom?'Use the spacecraft designer to replace a trajectory with supplied samples.':'This catalog snapshot preserves the source elements. Create a separate editable spacecraft to replace them.');
          btn(f,custom?'Spacecraft designer…':'Design editable copy…',()=>{
            w.close();ctx.pick(id);
            if(custom)return ctx.ui.vehicle(space);
            ctx.get('clone-vehicle')?.click();
          });
          return;
        }
        const controls=el(f,'div','','sd-pair'),fields=[];
        for(const [key,value] of Object.entries(definition)){
          if(key==='apogeeKm'&&definition.sourceType==='circular')continue;
          if(typeof value==='number'){
            const b=number(controls,key,value,key==='perigeeKm'&&definition.sourceType==='circular'?'Altitude · km':digits[key]);
            fields.push(()=>definition[key]=b.valueAsNumber);
          }
          if(Array.isArray(value))value.forEach((v,i)=>{
            const b=number(controls,key+i,v,'XYZ'[i]+(key==='positionKm'?' · km':' · km/s'));
            fields.push(()=>definition[key][i]=b.valueAsNumber);
          });
        }
        if(definition.anomalyType){
          const a=select(f,'Anomaly convention','anomalyType',{mean:'Mean',true:'True'},definition.anomalyType);
          fields.push(()=>definition.anomalyType=a.value);
        }
        return next=>{
          fields.forEach(set=>set());
          const r=subject(next,id);
          const record=createVehicle({...r[16],id:r[0],name:r[1],epoch:readDate(epoch.value),definition},satellite);
          next.records[next.records.indexOf(r)]=record;
        };
      });
      add('Propagator',f=>{
        message(f,(custom?.provider??'SGP4 · pinned elements')+' · TEME / UTC');
        if(custom?.kind!=='ideal'||custom.samples)return;
        const types={'two-body':'Two-body','j2':'J2','j3':'J2 + J3',advanced:'Advanced forces'};
        const selectType=select(f,'Propagation model','propagator',types,custom.propagator);
        btn(f,'Force model settings…',()=>{w.close();ctx.ui.vehicle(space);});
        return next=>{
          const r=subject(next,id),spec=r[16];
          spec.propagator=selectType.value;delete spec.provider;
          if(spec.propagator!=='advanced')delete spec.forces;
          else if(!spec.forces&&spec.sequence)spec.forces={...PRECISE_FORCES,massKg:spec.sequence.massKg};
          next.records[next.records.indexOf(r)]=createVehicle({...spec,id:r[0],name:r[1],epoch:r[2]},satellite);
        };
      });
      if(custom?.propagator==='advanced'&&!custom.samples)add('Force inputs',f=>{
        message(f,'These values drive propagation, linked calculations and studies. Use Force model settings on the Propagator page to change enabled effects and data sources.');
        const fields=nativeParameters(n).filter(field=>field.force);
        const controls=el(f,'div','','sd-pair');
        const edits=[];
        for(const field of fields.filter(field=>!field.inactive)){
          const control=number(controls,field.key,field.value,field.title+' · '+field.unit,{min:field.min,max:field.max});
          control.title=[field.frame,field.min+' – '+field.max,field.constraint].filter(Boolean).join(' · ');
          edits.push([field,control]);
        }
        for(const text of new Set(fields.map(field=>field.constraint).filter(Boolean)))message(f,text);
        const disabled=fields.filter(field=>field.inactive);
        if(disabled.length){
          const details=el(f,'details');
          el(details,'summary','Inactive settings ('+disabled.length+')');
          for(const field of disabled)message(details,field.title+' · '+field.value+' '+field.unit+' — '+field.inactive);
        }
        return next=>{
          const r=subject(next,id),spec=r[16];
          if(spec.propagator!=='advanced')throw Error('Keep Advanced forces enabled or reset the Force inputs page.');
          setInputs(next,{...n,record:r},Object.fromEntries(edits.map(([field,control])=>[field.key,control.valueAsNumber])),satellite);
        };
      });
      if(custom?.kind==='ideal')add('Mission sequence',f=>{
        const plan=custom.sequence;
        if(plan){
          message(f,plan.massKg+' kg initial mass · '+plan.propellantKg+' kg propellant · '+plan.ispSeconds+' s specific impulse');
          plan.segments.forEach((s,i)=>message(f,(i+1)+' · '+s.name+' · '+(s.seconds!=null?s.seconds+' s':s.stop??s.type)));
          message(f,'Mass, propellant, cumulative Δv, thrust and segment number are available in Analysis Workbench.');
        } else message(f,'Start at the orbit epoch. Add coasts, event stops, impulsive and finite burns, or solve for an opposite apsis.');
        btn(f,plan?'Edit sequence…':'Design mission sequence…',async()=>{
          w.close();await ctx.ui.vehicle(space);
          const box=document.querySelector('#vehicle-sequence [data-sequence]');
          if(box&&!box.checked)box.click();
          box?.scrollIntoView({block:'center'});
        });
      });
      add('Attitude',f=>{
        if(!custom){message(f,'Automatic catalog attitude. Use an editable copy for a different pointing mode.');return;}
        const law=select(f,'Body pointing','attitude',{auto:'Automatic',...bodyProfiles},custom.attitude);
        const sight=select(f,'Sun reference','solarReference',solarReferences,custom.solarReference??'geometric');
        message(f,'Apparent sunlight accounts for light travel time and spacecraft motion. This changes solar pointing only. Illumination, orbit forces and GPS or Galileo turn models retain their original geometry.');
        const guide=message(f,'Engineering profiles use the array, body dimensions and radiator selected in Pointing program → Engineering pointing.');
        const hint=()=>{if(guide)guide.hidden=!['minDrag','maxPower','thermalSafe'].includes(law.value);};
        law.addEventListener('change',hint);hint();
        const model=select(f,'Spacecraft model','model',choices,custom.model);
        const rate=number(f,'busRateDegS',custom.busRateDegS??0,'Maximum rate · °/s',{min:0});
        const acceleration=number(f,'busAcceleration',custom.busAcceleration??0,'Maximum acceleration · °/s²',{min:0});
        const step=number(f,'busStepSeconds',custom.busStepSeconds??1,'Integration step · s',{min:.001});
        message(f,'Zero disables each limit. The bus starts at rest, aligned with its first command. Mission segments can override the profile. Choose Mission pointing on a device to follow the realized bus.');
        return next=>Object.assign(subject(next,id)[16],{attitude:law.value,model:model.value,solarReference:sight.value,
          busRateDegS:rate.valueAsNumber,busAcceleration:acceleration.valueAsNumber,busStepSeconds:step.valueAsNumber,
          busEpoch:custom.busEpoch??next.start});
      });
      if(custom)add('Pointing program',f=>{
        const read=programEditor(ctx,f,custom,satellite,id);
        return next=>{
          const spec=subject(next,id)[16],data=read();
          if(data)spec.attitudeProgram=data;
          else delete spec.attitudeProgram;
        };
      });
      if(custom)add('Attitude history',f=>historyPanel(ctx,f,space,satellite));
    }
    if(point)add('Environment',f=>{
      const write=environmentFields(ctx,f,point);
      return next=>write(subject(next,id));
    });
    if(point)add('Position',f=>{
      if(point.geometry){
        message(f,geoKinds[point.geometry.kind]);
        const read=geoFields(ctx,f,point.geometry);
        return next=>{
          const geometry=read();
          Object.assign(subject(next,id),geoAnchor(geometry),{geometry});
        };
      }
      message(f,'WGS84 · Geodetic latitude, east-positive longitude and height above the ellipsoid.');
      const fields=['latitude','longitude','heightKm'].map(k=>number(f,k,point[k]??0));
      return next=>{for(const c of fields)subject(next,id)[c.name]=c.valueAsNumber;};
    });
    if(!n||space||point){
      add('Constraints',f=>{
        const fixed=p.workspace.constraints?.[id];
        const mask=!space&&number(f,'mask',n?fixed?.mask??0:p.mask,n?'Minimum elevation · °':'Default minimum elevation · °',{min:0,max:89.999});
        const distance=n&&number(f,'maxRangeKm',fixed?.maxRangeKm??0,'Range limit · km (0 = off)',{min:0});
        let horizon;
        if(point&&!point.geometry){
          const saved=fixed?.horizon;
          const profile=input(f,'Station horizon · azimuth, elevation (°)','stationHorizon',saved?.profile??'','text',
            {required:false,maxLength:8192,placeholder:'0,5; 90,15; 180,12; 270,5'});
          const site=input(f,'','terrainSite',saved?.site??'','hidden',{required:false});
          const built=input(f,'','terrainBuilt',saved?.builtUTC??'','hidden',{required:false});
          site.parentElement.hidden=built.parentElement.hidden=true;
          const lift=number(f,'liftDeg',saved?.liftDeg??0,'Measured apparent lift · °',{min:0,max:90});
          const info=el(f,'p',saved?.site?'ETOPO 2022 · built '+saved.builtUTC:'');
          const bar=el(f,'div','','sd-actions');
          profile.oninput=()=>{site.value=built.value=info.textContent='';};
          const build=btn(bar,'Build from local terrain',async()=>{
            build.disabled=true;profile.readOnly=true;info.textContent='Sampling terrain…';
            try{
              const result=await terrainHorizon(point);
              if(!f.isConnected)return;
              profile.value=result.text;site.value=result.source;built.value=new Date().toISOString();
              info.textContent='ETOPO 2022 · built '+built.value+' · peak '+result.peak.toFixed(2)+'°';
              f.dispatchEvent(new Event('input',{bubbles:true}));
            }catch(err){info.textContent=err.message+' Existing settings retained.';}
            finally{build.disabled=false;profile.readOnly=false;}
          });
          btn(bar,'Clear profile',()=>{
            if(build.disabled)return;
            profile.value='';lift.value='0';profile.dispatchEvent(new Event('input',{bubbles:true}));
          });
          message(f,'Clockwise from north. Terrain samples span 2–180 km at 1° bearings. Buildings are excluded. Save any coordinate changes before building. Optional constant lift reduces the profile only. The geometric floor still applies.');
          horizon=()=>{
            if(build.disabled)throw Error('Wait for the terrain samples before applying.');
            if(!profile.value.trim()){
              if(lift.valueAsNumber)throw Error('Set a profile before applying a lift correction.');
              return {};
            }
            return {horizon:stationHorizon(point,{profile:profile.value,site:site.value,builtUTC:built.value,liftDeg:lift.valueAsNumber}).settings};
          };
        }
        message(f,n?'Managed access, devices and relay chains apply these limits together with their own.'+
          (point?' To reuse them in coverage, set Station limits to Inherit for targets.':''):'Initial mask for new access relationships.');
        return next=>{
          if(!n){next.mask=mask.valueAsNumber;return;}
          setEndpointLimits(next,id,{mask:mask?mask.valueAsNumber:0,maxRangeKm:distance.valueAsNumber,...horizon?.()});
        };
      });
      for(const [i,mode] of ['map','globe'].entries())add(graphicPages[i],f=>{
        const local=view.camera.view===mode;
        const scope=select(f,'Edit scope','scope',!n?{scenario:'Scenario defaults'}:
          {object:'Object in all '+(i?'3D':'2D')+' views',...(local?{window:'Only in '+view.name}:{})});
        const controls=el(f,'div');let write;
        function refresh(){
          controls.replaceChildren();
          const single=scope.value==='window';
          const v=local?view:{camera:{view:mode}};
          const source=single?view.graphics?.[id]:!n?p.workspace.defaults?.[mode]:p.workspace.graphics[id]?.[mode];
          const inherited=n?markerSettings(p,id,v,single?'object':'base'):{color:'#82e1fc',visible:true,label:true,size:7};
          const state={...inherited,...source};
          const override=check(controls,source?'Use local settings':'Override inherited settings',!!source);
          const group=el(controls,'fieldset');
          const enabled=check(group,'Visible',state.visible),label=check(group,'Show name',state.label);
          const color=input(group,'Marker color','color',state.color,'color');
          const size=number(group,'size',state.size,'Marker size · px',{min:1,max:48});
          function toggle(){group.disabled=!override.checked;}
          override.onchange=toggle;toggle();
          message(controls,'Inherited · '+inherited.color+' · '+inherited.size+' px · '+(inherited.visible?'visible':'hidden'));
          btn(controls,'Reset to inherited',()=>{override.checked=false;override.dispatchEvent(new Event('change',{bubbles:true}));});
          write=next=>{
            const values={visible:enabled.checked,label:label.checked,color:color.value,size:size.valueAsNumber};
            const patch=Object.fromEntries(Object.entries(values).filter(([k,v])=>source?.[k]!=null||v!==inherited[k]));
            editMarker(next,n?id:'@scenario',{scope:scope.value,projection:mode,
              ...(single&&{view:view.id}),style:override.checked&&Object.keys(patch).length?patch:null});
          };
        }
        scope.onchange=refresh;refresh();return next=>write(next);
      });
    }
    if(space||point)bindingPage(ctx,n,add);
    if(n?.live){
      add('Definition',f=>{
        const link=n.live;
        message(f,'Live result · recomputes when source inputs change.');
        for(const k of [link.source,link.group,link.role].filter(Boolean)){
          const parent=ctx.graph.items.get(k);
          btn(f,'Open '+parent.name,()=>{w.close();ctx.properties(k);},'wide');
        }
        if(link.site)message(f,'Location · '+link.site.latitude+'°, '+link.site.longitude+'°');
        if(!link.group)return;
        const c=select(f,'Reduce members','reduction',n.type==='interval'?{any:'Any',all:'All'}:{min:'Minimum',max:'Maximum',sum:'Sum',mean:'Mean'},link.reduction);
        return p=>subject(p,id).live.reduction=c.value;
      });
    }else if(n?.external){
      add('External provider',f=>{
        const data=describeProvider(n);
        const source=input(f,'Source','origin',data.source,'text',{maxLength:100});
        const revision=input(f,'Revision','revision',data.revision,'text',{maxLength:50});
        const unit=input(f,'Output unit','unit',data.unit,'text',{maxLength:24});
        const frame=input(f,'Frame or Scalar','frame',data.frame);
        const from=date(f,'from','Valid from',data.from),until=date(f,'until','Valid until',data.until);
        message(f,'Validity includes both endpoints. Values outside it remain missing. Changing the declared frame does not transform the data.');
        let detail;
        if(data.kind==='formula'){
          const formula=input(f,'Checked expression','formula',data.formula,'text');
          for(const [key,ref] of Object.entries(data.refs))message(f,key+' · '+ctx.graph.items.get(ref).name+' · '+ctx.graph.unit(ref));
          btn(f,'Edit inputs in Workbench…',()=>{w.close();ctx.builder({edit:id});});
          detail=()=>({formula:formula.value});
        }else{
          const interpolation=select(f,'Interpolation','interpolation',operations.measurements.params.find(s=>s.key==='interpolation').options,data.interpolation);
          const gap=number(f,'gapSeconds',data.gapSeconds,'Maximum gap · s (0 unlimited)',{min:0});
          message(f,'Samples · UTC, value');
          const csv=el(f,'textarea');csv.name='csv';csv.value=n.params.csv;
          detail=()=>({samples:parseMeasurements(csv.value),interpolation:interpolation.value,gapSeconds:gap.valueAsNumber});
        }
        return next=>{
          const target=subject(next,id);
          Object.assign(target,providerChannel({...data,name:target.name,...detail(),source:source.value,revision:revision.value,
            frame:frame.value,unit:unit.value,from:readDate(from.value),until:readDate(until.value)}));
        };
      });
    }else if(n?.op){
      add('Definition',f=>{
        const links=[];
        const params=operations[n.op].params.map(s=>{
          const v=n.params[s.key]??s.default;
          if(s.key==='csv'){
            const area=el(f,'textarea');area.value=v;area.name=s.key;return area;
          }
          const c=s.options?select(f,s.label,s.key,s.options,v):s.type==='number'?number(f,s.key,v,s.label,{min:s.min??'',max:s.max??''}):input(f,s.label,s.key,v,'text',{required:s.key!=='unit'});
          if(canBind(n,s))links.push(linkedInput(ctx,f,n,s,c));
          return c;
        });
        btn(f,'Edit inputs in Workbench…',()=>{w.close();ctx.builder({edit:id});});
        return next=>{
          for(const c of params)subject(next,id).params[c.name]=c.type==='number'?c.valueAsNumber:c.value;
          for(const save of links)save(next);
        };
      });
    }
    add('Data',f=>{
      if(space)message(f,'Earth center · TEME · UTC · '+(custom?.provider??'SGP4')+' · '+utc(space[2]));
      if(n)btn(f,'Browse data…',()=>ctx.manager('reports',{owner:id,reportId:id}));
      for(const [title,links] of [['Inputs',ctx.graph.inputs],['Used by',ctx.graph.users]]){
        el(f,'h3',title);
        for(const ref of links.get(id)??[])btn(f,ctx.graph.items.get(ref).name,()=>ctx.pick(ref),'wide');
        if(!links.get(id)?.length)message(f,'None');
      }
    });
    if(recovered)for(const [page,fields] of recovered.data.pages){
      const ed=editors.get(page);
      if(ed)restoreFields(ed.form,fields);
    }
    const draft=ctx.recovery.track('properties','Properties · '+(n?.name??p.name),area,()=>({
      id,current,pages:[...editors].filter(([,ed])=>ed.dirty&&ed.write).map(([page,ed])=>[page,readFields(ed.form)])
    }),recovered);
    function prepare(){
      const dirty=[...editors.values()].filter(e=>e.dirty&&e.write);
      if(!dirty.length)return null;
      if(ctx.project.id!==p.id||id&&JSON.stringify(subject(p,id))!==JSON.stringify(subject(ctx.project,id)))
        throw new Error('This object changed while the editor was open. Reopen its properties.');
      const before=ctx.snapshot(),next=structuredClone(before);
      for(const [page,ed] of editors)if(ed.dirty&&ed.write){
        if(!ed.form.checkValidity()){show(page);ed.form.reportValidity();return;}
        try{ed.write(next);}catch(err){show(page);throw err;}
      }
      return {before,next};
    }
    function preview(){
      const pending=prepare();
      if(pending===undefined)return;
      if(!pending){w.notice.textContent='Edit a value first to preview the project changes.';return;}
      const program=propertyProgram(pending.before,pending.next,id);
      if(!program.commands.length){w.notice.textContent='No changes to the applied values.';return;}
      reviewCommands(ctx,program,'Properties · '+(n?.name??p.name));
    }
    async function apply(close){
      const pending=prepare();
      if(pending===undefined)return;
      if(!pending){if(close)w.close();return;}
      const {before,next}=pending;
      const spec=propertyWorkspaceEdit(before.workspace,next.workspace,id);
      await ctx.change(next,id,'Properties · '+title,{workspace:spec});
      draft.clear();
      if(close){
        w.close();
        // A commit replaces the inspector. Return to its new action instead
        // of a previous text field, where Ctrl+Z would undo a search.
        const target=ctx.get('inspect').querySelector('.sd-inspect-edit')??ctx.get('inspect-toggle');
        target?.focus({preventScroll:true});
      }else open(id,current);
    }
    btn(footer,'Reset page',()=>{editors.get(current).reset();if([...editors.values()].some(ed=>ed.dirty))draft.touch();else draft.clear();});
    btn(footer,'Show script',preview).title='Preview pending project edits without applying them.';
    btn(footer,'Export properties…',()=>ctx.dataTools(n?'properties':'project',n?[n.id]:[])).title='Export applied settings. Apply changes first to include them.';
    btn(footer,'Cancel',()=>{draft.clear();w.close();});btn(footer,'Apply',()=>apply(false));btn(footer,'OK',()=>apply(true),'primary');
    w.showTarget=page=>{
      if(!editors.has(page))return;
      show(page);
      editors.get(page).b.focus();
    };
    show([preferred,remembered.get(kind),'Basic'].find(k=>editors.has(k)));
  };
}
