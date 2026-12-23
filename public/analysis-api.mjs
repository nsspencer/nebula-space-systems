// Browser, Node and local Python share the same data-only object commands.
// Edits never mutate a caller's scenario. A failed document has no commit.
import {applyRecorded,expandScript} from './script-program.mjs';
import {applyTemplate,listTemplates} from './object-templates.mjs';
import {configureStudy} from './specialist-config.mjs';
import {snapshot,validateScenario,importScenario} from './scenarios.mjs';
import {buildGraph,isEvent,validateViewGraphics} from './lab-engine.mjs';
import {makeNode} from './studio-script.mjs';
import {operations} from './component-catalog.mjs';
import {fieldsFor,defineAccess,setEndpointLimits,materialize} from './studio-catalog.mjs';
import {attachDevice} from './studio-devices.mjs';
import {makeAntenna} from './rf-paths.mjs';
import {hardware,hardwareNode,sourceKeys} from './rf-equipment.mjs';
import {chainDefaults} from './chain-model.mjs';
import {defineChain} from './studio-chains.mjs';
import {linkField} from './studio-links.mjs';
import {providerChannel,describeProvider} from './analysis-providers.mjs';
import {nativeParameters,assignNative} from './studio-data.mjs';
import {coverageDefinition} from './definitions.mjs';
import {createVehicle} from './vehicles.mjs';
import {shellRecords} from './trades.mjs';
import {satelliteRecord,stateAt,rideState} from './astro.mjs';
import {overlayResults} from './studio-chart.mjs';
import {trajectoryBounds} from './trajectory.mjs';
import {samplesInTeme,selectedArc,orbitFileLines,fromTeme} from './orbit-exchange.mjs';
import {frameProvenance,frameSummary,exchangeRecord,stationFile,importStation,orbitExportMetadata} from './frame-metadata.mjs';
import {normalizeForces} from './forces.mjs';
import {estimateTracking} from './tracking-estimation.mjs';
import {fitPriorForces} from './force-calibration.mjs';
import {archivedStudy,solveLabTrade} from './lab-trade.mjs';
import {calculationDefaults,configureWorkspace,workspaceInfo} from './workspace-view.mjs';
import {registry} from './studio-registry.mjs';
import {duplicateObject,renameObject} from './object-edits.mjs';
import {applyPropertyPatch,propertySheet} from './property-edits.mjs';
import {analysisRecipe,assembleRecipe} from './analysis-recipe.mjs';
import {conversionFactor,coordinateContext,checkCoordinateInputs} from './studio-units.mjs';

function check(ok,message){if(!ok)throw Error(message);}
function object(o){check(o&&Object.getPrototypeOf(o)===Object.prototype,'Expected an object.');}
function only(o,allowed){
  object(o);
  for(const key of Object.keys(o))check(allowed.includes(key),'Unknown field '+key+'.');
}
const collections={report:'reports',group:'groups',grid:'grids'};
function kindOf(n){
  if(n.record)return 'vehicle';
  if(n.external)return 'provider';
  if(n.op==='rfAntenna')return 'rfAntenna';
  if(n.op==='vehicleBus')return 'vehicleBus';
  if(n.hardware&&Object.hasOwn(hardware,n.op))return 'rfEquipment';
  if(n.chain)return n.chain.mode==='adaptive'&&n.chain.paths.length===1&&n.chain.paths[0].legs.length===1?'rfLink':'chain';
  if(n.device)return 'device';
  if(n.relationship)return 'access';
  if(n.live)return 'reduction';
  if(n.op)return 'component';
  return n.type;
}
function requireId(id,prefix=''){
  check(typeof id==='string'&&id.startsWith(prefix)&&id.length>prefix.length,'Supply an ID starting with '+prefix+'.');
  return id.slice(prefix.length);
}
function store(list,entry,key=n=>n.id){
  const i=list.findIndex(n=>key(n)===key(entry));
  if(i<0)list.push(entry);
  else list[i]=entry;
}
function describe(g,n,partner){
  const {id,name,type,op}=n;
  const info={id,name,type,kind:kindOf(n),op,unit:op?g.unit(id):'',inputs:g.inputs.get(id),users:g.users.get(id)??[]};
  if(n.external)info.provider=describeProvider(n);
  if(n.record||n.point)info.properties=nativeParameters(n);
  if(n.record||n.point||type==='body'){
    if(partner)check(g.objects.has(partner),'Unknown partner '+partner+'.');
    info.fields=fieldsFor(g,id,partner).map(({key,group,unit,node,description})=>({key,group,unit,name:node.name,description}));
  }
  return info;
}

// The native Properties editor uses this same path after gathering edits.
export function setInputs(project,node,values,library){
  object(values);
  const entries=Object.entries(values);
  check(entries.length,'Specify at least one property.');
  const fields=nativeParameters(node);
  const record=node.record,custom=record?.[16];
  for(const [key,value] of entries){
    const field=fields.find(f=>f.key===key);
    check(field,'Unknown property '+key+'.');
    check(!field.readOnly,field.inactive??'This property is read-only.');
    check(Number.isFinite(value)&&value>=(field.min??-Infinity)&&value<=(field.max??Infinity),
      'Check the value for '+field.title+' in '+field.unit+'.');
    if(record)assignNative(custom.definition,key,value,custom);
    else node.point[key]=value;
  }
  if(record)store(project.records,createVehicle({...custom,id:record[0],name:record[1],epoch:record[2]},library),r=>r[0]);
}
function remove(p,n,g){
  const users=(g.users.get(n.id)??[]).filter(id=>{
    const user=g.items.get(id);
    return user?.owner!==n.id&&!(user?.figure&&n.type==='coverage');
  });
  check(!users.length,'Update references in '+users.join(', ')+' before removing '+n.name+'.');
  if(n.record){
    p.records.splice(p.records.indexOf(n.record),1);
    if(p.selectedId===n.record[0])p.selectedId=null;
  }else if(n.point){
    const i=p.targets.indexOf(n.point);
    p.targets.splice(i,1);
    if(i<p.targetIndex||p.targetIndex>=p.targets.length)p.targetIndex--;
  }else if(n.type==='output'){
    p.workspace.outputs=p.workspace.outputs.filter(d=>'output:'+d.id!==n.id);
  }else if(n.type==='coverage'){
    p.coverageDefinitions=p.coverageDefinitions.filter(d=>'coverage:'+d.id!==n.id);
    if(p.activeCoverageId===n.definition.id)p.activeCoverageId=p.coverageDefinitions[0]?.id;
    if(!p.coverageDefinitions.length)delete p.coverageDefinitions;
  }else{
    const key=collections[n.type]??'nodes';
    check(n.op||key!=='nodes','This object must be removed with its parent.');
    p.lab[key]=p.lab[key].filter(v=>v.id!==n.id&&v.owner!==n.id);
  }
}
function write(p,{action,kind,id,spec},library,progress){
  object(spec);
  check(!Object.hasOwn(spec,'id'),'Specify id beside spec.');
  const insert=action==='insert';
  switch(kind){
    case 'constellation':{
      check(insert,'Edit the group or its spacecraft to modify an existing constellation.');
      only(spec,['name','epoch','planes','perPlane','phase','altitudeKm','inclination','propagator','span','raan','anomaly','color','model','attitude']);
      check(typeof spec.name==='string'&&spec.name.trim(),'Enter a constellation name.');
      check(Number.isFinite(spec.altitudeKm)&&spec.altitudeKm>0&&Number.isFinite(spec.inclination),'Enter altitude and inclination.');
      const epoch=spec.epoch??p.epoch??p.start;
      check(Number.isSafeInteger(epoch),'Use UTC milliseconds for the element epoch.');
      const records=shellRecords(spec,epoch,library,new Set(p.records.map(r=>r[0])),undefined,progress);
      p.records=p.records.concat(records);
      p.selectedId=records[0][0];
      p.lab.groups.push({id,name:spec.name.trim(),members:records.map(r=>'sat:'+r[0])});
      return;
    }
    case 'point': {
      if(Object.hasOwn(spec,'station')){
        only(spec,['station']);
        spec=importStation(spec.station);
      }
      only(spec,['label','latitude','longitude','heightKm','timeZone','geometry','environment']);
      store(p.targets,{...spec,id:requireId(id,'point:')});
      if(p.targetIndex<0)p.targetIndex=0;
      return;
    }
    case 'vehicle':case 'ephemeris':{
      let data=spec,exchange;
      if(kind==='ephemeris'){
        only(spec,['text','index','name','forces']);
        const arc=selectedArc(spec.text,spec.index);
        const forces=spec.forces?normalizeForces(spec.forces):undefined;
        const samples=samplesInTeme(arc,forces,library);
        exchange=exchangeRecord(arc,forces,arc.objectId??arc.name);
        data={kind:'ephemeris',name:spec.name??arc.name,source:JSON.stringify(samples)};
      }
      const vehicle=createVehicle({...data,id:requireId(id,'sat:')},library);
      if(exchange)vehicle[16].exchange=exchange;
      store(p.records,vehicle,r=>r[0]);return;
    }
    case 'output':{
      only(spec,['name','kind','coverageId','figureId']);
      p.workspace??={};
      store(p.workspace.outputs??=[],{...spec,id:requireId(id,'output:'),coverageId:requireId(spec.coverageId,'coverage:')});
      return;
    }
    case 'coverage':{
      const d=coverageDefinition({...spec,id:requireId(id,'coverage:')});
      store(p.coverageDefinitions??=[],d);
      p.activeCoverageId??=d.id;return;
    }
    case 'rfAntenna':{
      only(spec,['name','parent','antenna']);
      store(p.lab.nodes,makeAntenna(id,spec));return;
    }
    case 'rfEquipment':{
      only(spec,['name','op','parent','device','mount','sources','profile']);
      const {op,name,profile={},sources=[]}=spec;
      check(Object.hasOwn(hardware,op),'Select a supported RF equipment type.');
      check(typeof name==='string'&&name.trim(),'Name this equipment.');
      object(profile);
      if(!insert)check(p.lab.nodes.find(n=>n.id===id)?.op===op,'Keep the existing equipment type.');
      const refs={};
      if(op==='rfEnvironment'){
        check(!spec.parent&&!spec.device&&!spec.mount,'An environment has signal sources, not a parent device.');
        check(Array.isArray(sources)&&sources.length<=sourceKeys.length,'Use up to '+sourceKeys.length+' distinct signals.');
        sources.forEach((source,i)=>{refs[sourceKeys[i]]=requireId(source)});
      }else{
        check(Array.isArray(sources)&&!sources.length,'Sources are only available for environments.');
        refs.parent=requireId(spec.parent);
        if(hardware[op].parent)refs.device=requireId(spec.device);
        else check(!spec.device,'This equipment mounts directly on the platform.');
        if(spec.mount){
          check(['rfFrontEnd','rfTransmitter'].includes(op),'Choose a mount for a front end or transmitter.');
          refs.mount=requireId(spec.mount);
        }
      }
      store(p.lab.nodes,hardwareNode(id,name,op,refs,profile));return;
    }
    case 'chain':{
      only(spec,['name','paths',...Object.keys(chainDefaults)]);
      check(Array.isArray(spec.paths),'Supply relay paths.');
      for(const path of spec.paths){
        only(path,['nodes','legs']);
        check(Array.isArray(path.legs),'Supply one leg per hop.');
        for(const leg of path.legs)only(leg,['gate',...(spec.mode==='radio'?['tx','rx']:spec.mode==='adaptive'?['profile']:[])]);
      }
      p.lab=insert?defineChain(p,spec,id).lab:defineChain(p,{...spec,id}).lab;
      return;
    }
    case 'rfLink':{
      only(spec,['name','from','to','profile','gate','mask','maxRangeKm','seconds']);
      const {from,to,gate,profile,...rest}=spec;
      const chain={...rest,mode:'adaptive',paths:[{nodes:[from,to],legs:[{profile,gate}]}]};
      p.lab=insert?defineChain(p,chain,id).lab:defineChain(p,{...chain,id}).lab;
      return;
    }
    case 'access':case 'device':{
      const build=kind==='access'?defineAccess:attachDevice;
      p.lab=insert?build(p,spec,id).lab:build(p,{...spec,id}).lab;
      return;
    }
    case 'report':case 'grid':case 'group':
      store(p.lab[collections[kind]],{...spec,id});return;
    case 'provider':
      store(p.lab.nodes,providerChannel({...spec,id}));return;
    case 'vehicleBus':{
      only(spec,['name','params','refs']);
      only(spec.refs,['satellite','payloadGate','payloadSource']);
      if(spec.params!=null)only(spec.params,operations.vehicleBus.params.map(f=>f.key));
      store(p.lab.nodes,makeNode(id,'vehicleBus',spec));return;
    }
    case 'component':{
      only(spec,['op','name','params','refs']);
      check(!operations[spec.op]?.internal,'Use a dedicated command for internal operations.');
      store(p.lab.nodes,makeNode(id,spec.op,spec));return;
    }
    case 'reduction':{
      only(spec,['name','live','event']);
      object(spec.live);
      store(p.lab.nodes,linkField(id,spec.name,spec.live,spec.event));return;
    }
    default:throw Error('Unsupported object kind '+kind+'.');
  }
}

// Match flight.focusLocation / scene.locate and world.centerSatellite at one
// explicit scenario epoch. Saving a resolved pose avoids touching any live window.
function focusPose(n,camera,time,aspect=1,library){
  const map=camera.view==='map';
  const {rotation,...rest}=camera;
  let point=n.point;
  if(n.record){
    const span=trajectoryBounds(n.record);
    check(time>=span.analysisStart&&time<=span.end,'Seek inside the spacecraft trajectory before focusing.');
    check(library,'A satellite propagation library is needed for spacecraft focus.');
    point=rideState(satelliteRecord(n.record,library),{latitude:0,longitude:0},time,library,null,()=>null);
    check(point,'No valid satellite position at this epoch.');
  }
  if(map)return {...rest,map:{x:point.longitude/360+.5,y:.5-point.latitude/180,
    zoom:n.record?Math.max(2,1.25/aspect):4}};
  const sidereal=camera.inertial?library.gstime(time/86400000+2440587.5):0;
  if(!n.record)return {...rest,yaw:point.longitude*Math.PI/180+sidereal,pitch:point.latitude*Math.PI/180,zoom:-1.25};
  const {x,y,z}=point.position,r=Math.hypot(x,y,z);
  return {...rest,yaw:Math.atan2(y,x)+sidereal,pitch:Math.asin(z/r),zoom:Math.min(3.62,Math.max(0,Math.log(r/6378.137/1.15)))};
}

function checkOverlay(definitions,g){
  // Run the native chart's X/Y conversions on empty channel metadata. Never
  // evaluate a report or allocate its sample schedule merely to preview an edit.
  overlayResults(definitions.map(definition=>({definition,raw:{times:[],passes:[],start:0,end:0,
    series:definition.channels.map(id=>({id,name:g.items.get(id).name,type:g.items.get(id).type,unit:g.unit(id),values:[]}))}})),{validateOnly:true});
}

export function applyActions(source,document,library,progress,studyOutputs=[]){
  const doc=snapshot(expandScript(document));
  only(doc,['version','commands','request']);
  check(doc.version===1&&Array.isArray(doc.commands),'Expected version 1 and a command array.');
  let project=validateScenario({...source,lab:source.lab??{}}),selected=null,changed=false;
  const responses=[];
  for(const [i,c] of doc.commands.entries()){
    try{
      object(c);
      const {action,id,kind}=c;
      const g=buildGraph(project),n=g.items.get(id);
      if(action==='scenario'){
        only(c,['action','spec']);
        only(c.spec,['name','epoch','start','end','time','mask']);
        check(Object.keys(c.spec).length,'Specify one or more scenario settings.');
        const next={...project,...c.spec};
        if(c.spec.time==null)next.time=Math.max(next.start,Math.min(next.time,next.end));
        project=validateScenario(next);changed=true;
        const {name,start,end,epoch,time,mask}=project;
        responses.push({name,start,end,epoch,time,mask});
        continue;
      }
      if(action==='workspace'){
        only(c,['action']);
        responses.push(workspaceInfo(project));
        continue;
      }
      if(action==='configureWorkspace'){
        only(c,['action','spec']);
        only(c.spec,['time','views','activeView','removeViews','graphics','appearance','markerTheme','lanes','visible','open','layout','height','active','second','cameras','defaults','units','calculation','timeScale','task','controls']);
        if(!project.workspace)project=validateScenario({...project,workspace:{}});
        project=validateScenario(configureWorkspace(project,g,c.spec,{isEvent,checkOverlay,focusPose:(...args)=>focusPose(...args,library)}));
        if(c.spec.cameras?.scenes)for(const scene of project.workspace.desk.cameras.scenes)validateViewGraphics(scene.view,g);
        if(c.spec.task?.mode==='restore')selected=project.workspace.desk.selected??null;
        else selected=c.spec.controls?.findLast(control=>'focus'===control.action)?.id??selected;
        responses.push(workspaceInfo(project));changed=true;continue;
      }
      if(action==='configureStudy'){
        const result=configureStudy(project,g,c);
        project=validateScenario(project);selected=result.selected;changed=true;
        responses.push(result.response);continue;
      }
      if(action==='templates'){
        only(c,['action','id']);
        responses.push(listTemplates(project,g,id));
        continue;
      }
      if(action==='template'){
        const result=applyTemplate(project,g,c,{library,setInputs,setEndpointLimits});
        project=validateScenario(project);
        responses.push(result);changed=true;selected=c.ids?.[0]??id??selected;
        continue;
      }
      if(action==='replayEdit'){
        only(c,['action','changes']);
        const result=applyRecorded(project,c);
        project=validateScenario(result.project);selected=result.selected;changed=true;
        responses.push({action,...result.summary});
        continue;
      }
      if(action==='recipe'){
        only(c,['action','id','clock']);
        responses.push(analysisRecipe(project,id,{clock:c.clock}));
        continue;
      }
      if(action==='assemble'){
        only(c,['action','id','spec']);
        const result=assembleRecipe(project,id,c.spec);
        project=result.project;selected=result.selected;changed=true;
        responses.push({action,id,...result.summary});
        continue;
      }
      if(action==='providers'){
        only(c,['action','query','owner','partner']);
        check(c.query==null||typeof c.query==='string','Supply a text query.');
        responses.push(registry(project,g,studyOutputs).catalog(c.query??'',c.owner,c.partner));
        continue;
      }
      if(action==='bindQuantity'){
        only(c,['action','id','owner','partner','key','name']);
        requireId(id);
        check(!n,'Duplicate object ID '+id+'.');
        const candidate=studyOutputs.find(f=>f.key===c.key);
        if(candidate){
          check(c.owner==null||c.owner===candidate.owner,'Choose the study owner shown in the provider catalog.');
          check(!c.partner,'A frozen study already includes its original partners.');
        }
        const f=candidate??registry(project,g).available(c.owner,c.partner).find(f=>f.key===c.key);
        check(f,'Unknown provider key for this object.');
        check(!f.node.id,'Use existing calculation '+f.node.id+' directly.');
        const prior=project.lab.nodes.length;
        const generated=materialize(project.lab,f,g);
        const node=project.lab.nodes.at(-1);
        check(project.lab.nodes.length>prior&&node.id===generated,'Use existing calculation '+generated+' directly.');
        node.id=id;
        if(c.name)node.name=c.name;
        project=validateScenario(project);
        responses.push({action,id});changed=true;selected=id;
        continue;
      }
      if(action==='impact'||action==='inspect'){
        only(c,['action','id']);
        const index=registry(project,g);
        if(action==='impact')responses.push(index.impact(id));
        else{
          const item=index.describe(id);
          item.editor=propertySheet(project,g,index.items.get(id),item.revision);
          responses.push(item);
        }
        continue;
      }
      if(action==='editProperties'){
        const index=registry(project,g);
        const receipt=applyPropertyPatch(project,g,index,c,{library,setInputs,write,configureStudy});
        project=validateScenario(project);
        const next=registry(project);
        receipt.revision=propertySheet(project,next.graph,next.items.get(id),next.revision(id)).revision;
        changed=true;selected=id.startsWith('@')?null:id;
        responses.push(receipt);
        continue;
      }
      if(action==='list'){
        only(c,['action']);
        responses.push([...g.items.values()].map(item=>({id:item.id,kind:kindOf(item),name:item.name})));
        continue;
      }
      requireId(id);
      if(action==='rename'||action==='duplicate'){
        only(c,action==='rename'?['action','id','name']:['action','id','newId','name','attached']);
        const edit=action==='rename'?renameObject(project,id,c.name):duplicateObject(project,registry(project,g),c);
        project=validateScenario(project);
        responses.push(edit);changed=true;
        selected=edit.id.startsWith('@')?null:edit.id;
        continue;
      }
      if(action==='insert')check(!n,'Duplicate object ID '+id+'.');
      else check(n,'Unknown object '+id+'.');
      if(action==='describe'){
        only(c,['action','id','partner']);
        responses.push(describe(g,n,c.partner));continue;
      }
      if(action==='requireInput'){
        only(c,['action','id','unit','frame']);
        check(n.type==='scalar','Use a scalar provider input for '+id+'.');
        conversionFactor(g.unit(id),c.unit);
        check(c.frame==='Scalar'||coordinateContext(c.frame),'Use a recognized frame.');
        checkCoordinateInputs({external:{frame:c.frame},refs:{value:id}},g.objects);
        responses.push({action,id,unit:g.unit(id)});continue;
      }
      if(action==='fitPriorForces'){
        only(c,['action','id','arc','kind','hours','daily','lagHours','sigmaM','priorPct','fraction']);
        check(n.record,'Choose a spacecraft to calibrate.');
        responses.push(fitPriorForces({...c,record:n.record},library,progress));continue;
      }
      if(action==='tracking'){
        only(c,['action','id','cutoff','product','options','mapping']);
        check(n.record,'Choose the prediction orbit.');
        responses.push(estimateTracking({...c,trial:n.record,stations:project.targets},library));continue;
      }
      if(action==='frames'){
        only(c,['action','id','frame','epoch']);
        if(n.point){
          check(!c.frame||c.frame==='ITRF','Use ITRF for a fixed station.');
          responses.push(stationFile(n.point,c.epoch??project.epoch??project.start));
        }else{
          check(n.record,'Choose an orbit or a station.');
          const frame=c.frame??'TEME',bounds=trajectoryBounds(n.record);
          check(['TEME','GCRF','EME2000','ITRF','ECEF'].includes(frame),'Unknown axes.');
          const start=c.epoch??Math.max(project.start,bounds.analysisStart),end=c.epoch??Math.min(project.end,bounds.end);
          check(Number.isSafeInteger(start)&&start<=end&&start>=bounds.analysisStart&&end<=bounds.end,'Choose a valid epoch inside the orbit.');
          responses.push({source:n.record[16]?.exchange??null,
            output:frameProvenance({start,end,frame},n.record[16]?.forces,true)});
        }
        continue;
      }
      check(!n?.owner,'Edit '+n?.owner+' to change an owned field.');
      if(action==='constraints'){
        only(c,['action','id','values']);
        only(c.values,['mask','maxRangeKm','horizon']);
        setEndpointLimits(project,id,c.values);
      }else if(action==='set'){
        only(c,['action','id','values']);
        setInputs(project,n,c.values,library);
      }else if(action==='remove'){
        only(c,['action','id']);
        remove(project,n,g);
      }else{
        only(c,['action','kind','id','spec']);
        check(action==='insert'||action==='replace','Unknown object command '+action+'.');
        check(!n||kind==='chain'&&n.chain||kindOf(n)===(kind==='ephemeris'?'vehicle':kind),'Replacement must preserve the object kind.');
        check(!n?.chain||kind==='chain'||kind==='rfLink'&&kindOf(n)==='rfLink','Replace a relay with a chain specification.');
        write(project,c,library,progress);
      }
      project=validateScenario(project);
      responses.push({action,id});
      changed=true;selected=action==='remove'?null:id;
    }catch(error){throw Error('Command '+(i+1)+' · '+error.message);}
  }
  const {request}=doc;
  if(request){
    only(request,['id','mode','time','stepSeconds','includeRun','block']);
    if(request.block)check(Number.isSafeInteger(request.block.offset)&&request.block.offset>=0&&Number.isSafeInteger(request.block.count)&&request.block.count>0,'Invalid report block.');
    const n=buildGraph(project).items.get(request.id);
    check(n&&[undefined,'run','at','explain','intervals','routes'].includes(request.mode),'Select a valid object and request mode.');
    if(request.mode==='routes'){
      check(n.chain,'Choose a relay chain or direct RF link.');
      request.stepSeconds??=calculationDefaults(project).eventStep;
    }
    if(request.mode==='intervals'){
      check(isEvent(n),'Choose a condition or interval list.');
      request.stepSeconds??=calculationDefaults(project).eventStep;
    }
    if(Object.hasOwn(request,'includeRun'))check(request.includeRun===true&&request.mode==='intervals'&&n.relationship,
      'Run metadata requires an access interval request.');
    if(request.mode==='intervals'&&n.relationship)request.includeRun=true;
    check(n.op||(['report','grid'].includes(n.type)?!request.mode||request.mode==='run':['at','explain'].includes(request.mode)&&!!(n.point||n.record||n.type==='body')),
      'Choose a computed field, report or grid. Use at or explain for a position.');
    if(request.time!=null)check(Number.isSafeInteger(request.time)&&request.time>=project.start&&request.time<=project.end,'Request time outside scenario.');
    if(request.stepSeconds!=null)check(Number.isFinite(request.stepSeconds)&&request.stepSeconds>=.1&&request.stepSeconds<=86400,'Invalid sample step.');
    selected=request.id;
  }
  return {project,selected,changed,responses,request};
}

// Normalized KVN ephemeris. Reject unavailable epochs instead of joining gaps.
export function orbitOem(project,id,options,library){
  return Array.from(orbitExportBlocks(project,id,{maxSamples:50001,...options},library,'OEM')).join('');
}
export function orbitCzml(project,id,options,library){
  return Array.from(orbitExportBlocks(project,id,{maxSamples:50001,...options},library,'CZML')).join('');
}

// The legacy synchronous wrappers honor a caller's string memory budget.
// The worker consumes bounded blocks and never materializes all samples.
export function orbitExportPlan(project,id,options={},format='OEM'){
  const record=project.records.find(r=>'sat:'+r[0]===id);
  check(record,'Choose an existing satellite.');
  check(['OEM','CZML'].includes(format),'Choose OEM or CZML.');
  const bounds=trajectoryBounds(record);
  const {start=Math.max(bounds.analysisStart,project.start),end=Math.min(bounds.end,project.end),
    stepSeconds=60,objectId,created,maxSamples=null}=options;
  const frame=format==='CZML'?'ITRF':options.frame??'TEME';
  check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<end&&start>=project.start&&end<=project.end&&
    start>=bounds.analysisStart&&end<=bounds.end,'Select an available interval within the scenario.');
  const stepMs=Math.round(1000*stepSeconds);
  check(Number.isFinite(stepSeconds)&&stepSeconds>=.001&&Number.isSafeInteger(stepMs),'Choose a positive step in seconds.');
  const steps=Math.ceil((end-start)/stepMs);
  check(Number.isSafeInteger(end-start)&&Number.isSafeInteger(steps+1),'UTC span exceeds exact millisecond arithmetic.');
  check(maxSamples===null||Number.isSafeInteger(maxSamples)&&maxSamples>=2,'Provide a sample budget or null to allow the complete export.');
  check(maxSamples===null||steps<maxSamples,'This export needs '+(steps+1)+' samples. Raise maxSamples or use null to exceed the default 50,000 steps.');
  check(['TEME','GCRF','EME2000','ITRF','ECEF'].includes(frame),'Choose a supported export frame.');
  return {start,end,stepSeconds,stepMs,steps,samples:steps+1,frame,format,objectId,created};
}
export function* orbitExportBlocks(project,id,options,library,format='OEM'){
  const plan=orbitExportPlan(project,id,options,format);
  const {start,end,stepSeconds,steps,samples,objectId,created,frame}=plan;
  const record=project.records.find(r=>'sat:'+r[0]===id);
  const forces=options.forces?normalizeForces(options.forces):record[16]?.forces;
  const metadata=orbitExportMetadata(project,record,{start,end,frame,stepSeconds,objectId},forces,format);
  options.onMetadata?.(metadata);
  const orbit=satelliteRecord(record,library);
  function* states(){
    // Equivalent to rounding i * duration / steps, without the large product
    // losing integer precision on long spans. Both endpoints are included.
    const base=Math.floor((end-start)/steps),extra=(end-start)%steps;
    let time=start,carry=Math.floor(steps/2);
    for(let i=0;i<=steps;i++){
      const {position:p,velocity:v}=stateAt(orbit,time,library)??{};
      check(p&&v,'No state at '+new Date(time).toISOString()+'. Shorten the requested interval.');
      const row=fromTeme([time,p.x,p.y,p.z,v.x,v.y,v.z],frame,forces,library);
      check(row.every(Number.isFinite),'Nonfinite state at '+new Date(time).toISOString()+'.');
      if(i%2048===0)options.onProgress?.(i,samples);
      yield row;
      if(carry>=steps-extra){time+=base+1;carry-=steps-extra;}
      else{time+=base;carry+=extra;}
    }
  }
  if(format==='CZML'){
    const first=new Date(start).toISOString(),interval=first+'/'+new Date(end).toISOString();
    const document=JSON.stringify([{id:'document',version:'1.0',name:record[1],
      clock:{interval,currentTime:first,multiplier:1,range:'CLAMPED',step:'SYSTEM_CLOCK_MULTIPLIER'}},
      {id,name:record[1],availability:interval,properties:{orbitalField:JSON.stringify(metadata)},
        position:{referenceFrame:'FIXED',interpolationAlgorithm:'HERMITE',interpolationDegree:3,cartesianVelocity:[]},
        point:{pixelSize:8,color:{rgba:[104,220,247,255]}},
        path:{show:true,width:2,material:{solidColor:{color:{rgba:[104,220,247,180]}}}}}]);
    const marker='"cartesianVelocity":[',split=document.indexOf(marker)+marker.length;
    yield document.slice(0,split);
    let rows=[],separator='';
    for(const row of states()){
      // Absolute UTC labels survive leap boundaries. Numeric CZML offsets
      // measure SI seconds, whereas our civil UTC clock omits leap seconds.
      rows.push(new Date(row[0]).toISOString(),...row.slice(1).map(v=>v*1000));
      if(rows.length===7*1024){
        yield separator+JSON.stringify(rows).slice(1,-1);rows=[];separator=',';
      }
    }
    if(rows.length)yield separator+JSON.stringify(rows).slice(1,-1);
    yield document.slice(split);
    return;
  }
  const lines=orbitFileLines([{type:'OEM',name:record[1],frame,start,end,rows:states()}],{created,objectId,comments:[
    'Nebula Space Systems revision '+metadata.run.revision,'Scenario epoch UTC '+new Date(metadata.run.epoch).toISOString(),
    'Trajectory epoch UTC '+new Date(record[2]).toISOString()+'; maximum step '+stepSeconds+' s; samples '+samples,
    'Source record SHA-256 '+JSON.parse(metadata.run.inputs).recordSha256,...frameSummary(metadata.output).split(' · ')]});
  let rows=[];
  for(const line of lines){
    rows.push(line);
    if(rows.length===1024){yield rows.join('\n')+'\n';rows=[];}
  }
  if(rows.length)yield rows.join('\n')+'\n';
}

// Re-evaluate a packaged GUI study. Compare the primitive archived cells and
// ranks derived from them. No stored summaries are fed into the new solver.
export function replayStudy(text,library,astronomy){
  let study;
  const project=importScenario(text,{onStudy:data=>{study=snapshot(data);}});
  check(study,'Open a complete scenario with a packaged study.');
  const saved=archivedStudy(project,study);
  const actual=solveLabTrade(project,study.recipe,library,astronomy);
  return compareStudy(saved,actual);
}
export function compareStudy(saved,actual){
  const differences=[];
  let peakError=0,comparisons=0;
  function compare(key,a,b){
    comparisons++;
    if(Number.isFinite(a)&&Number.isFinite(b)){
      const error=Math.abs(a-b);
      peakError=Math.max(peakError,error);
      if(key==='start'||key==='end'?a===b:error<=1e-9+1e-10*Math.max(Math.abs(a),Math.abs(b)))return;
    }else if(a===b)return;
    differences.push({key,expected:a,computed:b});
  }
  compare('start',saved.start,actual.start);compare('end',saved.end,actual.end);
  compare('cases',saved.rows.length,actual.rows.length);
  const computed=[actual.baseline,...actual.rows];
  for(const a of [saved.baseline,...saved.rows]){
    const b=computed.find(row=>row.index===a.index),key='case '+a.index+' · ';
    if(!b){differences.push({key,expected:'present',computed:'missing'});continue;}
    saved.recipe.dimensions.forEach((_,i)=>compare(key+'p'+i,a.parameters['p'+i],b.parameters['p'+i]));
    saved.recipe.metrics.forEach((_,i)=>compare(key+'m'+i,a['m'+i],b['m'+i]));
    for(const k of ['partial','feasible','pareto','rank','front','converged'])compare(key+k,a[k],b[k]);
  }
  return {matches:!differences.length,comparisons,peakError,differences,baseline:actual.baseline,rows:actual.rows,titles:actual.titles};
}
