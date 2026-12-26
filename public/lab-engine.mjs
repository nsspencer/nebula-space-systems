import {nativeObjects,normalizeLab,gridLayout} from './lab-model.mjs';
import {bindControllers} from './behavior-trace.mjs';
import {operations,createEvaluator,validateComponent,componentUnit} from './components.mjs';
import {validateTimeSelection,sampleSchedule,clipIntervals,peakTimes,eventGroups} from './studio-time.mjs';
import {parseMeasurements} from './measurement-data.mjs';
import {routeId} from './chain-model.mjs';
import {spatialRun,validateSpatial,figureId,accessLimits,memberSampler} from './studio-spatial.mjs';
import {bindLinks} from './studio-links.mjs';
import {coverageMembers} from './definitions.mjs';
import {accessBoundaries,accessSpec} from './access-boundaries.mjs';
import {captureRun,revisionKey} from './run-manifest.mjs';
import {specialistInputs,checkSpecialists} from './specialist-state.mjs';
import {bindScienceLinks,guardScienceInputs} from './science-links.mjs';

import {geometryFrames,vectorChoices,markerQuantities,pathQuantities,markerInputs,readoutSources,readoutUnits,checkTrendUnits,equipmentParent,supportsGeometryEffect,guideRotationEffect} from './workspace-view.mjs';
import {conversionFactor as graphicsFactor} from './unit-catalog.mjs';
import {attitudeLinks} from './attitude-program.mjs';
const busOperations=new Set(['assignmentWindow','busClearance','slewRateCommand','slewAcceleration','slewJerk','protectionRule','pointingRule','pointingRemaining','pointingElapsed','missionPointing','missionReference','commandedPointing','commandedReference','estimatedPointing','estimatedReference','missionEngineDirection','missionThrustError','ramArea','panelIncidence','panelCollection','radiatorSun','radiatorEarth','navigationYaw','navigationTurn','navigationApproximate','busAngularVelocity','busRate','busError','estimateError','vehicleBus','mountMotion']);
function usesBus(n){
  if(n.op==='vehicleBus')return n.params?.law==='mission'||n.params?.law==='tumble';
  if(n.op==='mountMotion')return n.params?.limitFrame!=='inertial';
  return busOperations.has(n.op);
}
// Only serialize the upstream closure. A position reference to the vehicle is
// legitimate, whereas a reference to a pose computed by this program is not.
export function bindAttitudeInputs(project,graph,objects=graph?.objects){
  for(const rec of project.records){
    const spec=rec[16];
    if(!spec?.attitudeProgram)continue;
    delete spec.attitudeInputs;
    const ids=new Set();
    let controller,geometry;
    for(const [id,type] of attitudeLinks(spec.attitudeProgram)){
      const node=objects?.get(id);
      if(type==='geometry'){
        if(node?.op!=='vehicleBus'||node.refs.satellite!=='sat:'+rec[0])
          throw Error(rec[1]+' needs a spacecraft systems geometry model on this vehicle. Reassign the geometry before removing it.');
        geometry={id:node.id,params:node.params};
        continue;
      }
      if(type==='dynamics'){
        if(node?.op!=='vehicleBus'||node.refs.satellite!=='sat:'+rec[0]||!['mission','tumble'].includes(node.params.law))
          throw Error(rec[1]+' needs a spacecraft systems model on this vehicle with Mission bus or Tumble reference.');
        controller=node;
        for(const key of ['payloadGate','payloadSource'])if(node.refs[key])graph.walk(node.refs[key],graph.inputs,ids);
        continue;
      }
      if(!node?.op||!(type==='condition or interval'?isEvent(node):type==='named frame'?node.op==='namedFrame':node.type===type))
        throw Error(rec[1]+' needs a Workbench '+type+' for '+id+'. Reassign the pointing input before deleting it.');
      graph.walk(id,graph.inputs,ids);
    }
    if(!ids.size&&!controller&&!geometry)continue;
    const nodes=[],constraints={},units={};
    for(const id of ids){
      const node=objects.get(id);
      if(!node||node.live||node.specialist||node.scienceLink||node.sampleSource||node.linkReader)
        throw Error('Pointing input '+id+' requires an external result. Use a recorded series or independent calculation.');
      if(usesBus(node))
        throw Error('Attitude feedback through '+node.name+'. Select a source independent of bus pointing.');
      if(node.type==='scalar')units[id]=componentUnit(id,objects)??'';
      if(node.record){
        const record=node.record.slice();
        if(record[16]){
          const {attitudeProgram,attitudeBindings,attitudeInputs,...orbit}=record[16];
          record[16]=orbit;
        }
        nodes.push({...node,record});
      }else nodes.push(node);
      if(graph.endpointLimits?.[id])constraints[id]=graph.endpointLimits[id];
    }
    spec.attitudeInputs={start:project.start,end:project.end,epoch:project.epoch,workspace:{constraints},nodes,units,...(controller&&{controller}),...(geometry&&{geometry})};
  }
}
export const isEvent=n=>n?.type==='condition'||n?.type==='interval';
function validateReadoutPlots(v,objects){
  for(const {panel:p,subject} of v?.display?.blocks??[]){
    if(subject&&subject!=='@selected'&&!objects.get(subject)?.record)throw Error('Choose an existing readout spacecraft in '+v.name+'.');
    if(!p||!['trend','gauge'].includes(p.kind))continue;
    if(p.series){
      for(const row of p.series)if(row.subject&&row.subject!=='@selected'&&!objects.get(row.subject)?.record)
        throw Error('Choose an existing spacecraft for every plot line in '+v.name+'.');
      checkTrendUnits(p,source=>{
        if(source.startsWith('value:')){
          const id=source.slice(6),node=objects.get(id);
          if(!node?.op||node.type!=='scalar')throw Error('Choose an existing scalar for the plot in '+v.name+'.');
          return componentUnit(id,objects)??'';
        }
        if(['azimuth','elevation','range','rangeRate'].includes(source)&&v.camera?.view!=='sky')
          throw Error('Local look angles and ranges require a sky comparison or a Workbench scalar.');
        return readoutUnits[source];
      });
      continue;
    }
    if(p.source.startsWith('value:')){
      if(!p.unit&&(p.kind==='gauge'||p.sampling==='playback'))continue;
      const id=p.source.slice(6),node=objects.get(id);
      if(!node?.op||node.type!=='scalar')throw Error('Choose an existing scalar for the plot in '+v.name+'.');
      if(p.unit){
        const native=componentUnit(id,objects)??'';
        if(native!==p.unit)graphicsFactor(native,p.unit);
      }
    }else if(p.kind==='trend'&&p.sampling!=='playback'&&['azimuth','elevation','range','rangeRate'].includes(p.source)&&v.camera?.view!=='sky'){
      throw Error('Local look angles and ranges require a sky comparison or a Workbench scalar.');
    }
  }
}
function validateGraphicMaps(v,objects,items){
  function verify(map,inputs,target){
    for(const [id,to] of Object.entries(map)){
      const role=inputs.get(id);
      if(!role)throw Error('Choose a referenced calculation input for '+id+' in '+v.name+'.');
      if(to==='@member'){
        const compatible=key=>objects.get(key)?.type===role.type;
        const ok=target==='@satellites'?!!role.record:target==='@locations'?!!role.point:
          items.get(target)?.type==='group'?items.get(target).members.some(compatible):compatible(target);
        if(!ok)throw Error('Choose a member with the same type as '+role.name+' in '+v.name+'.');
      }else if(objects.get(to)?.type!==role.type)throw Error('Choose an existing replacement of the same type for '+role.name+' in '+v.name+'.');
    }
  }
  function verifyEffect(s,target){
    if(s.inputMap)verify(s.inputMap,markerInputs(objects,s.id,s.whenMap?null:s.when),target);
    if(s.whenMap)verify(s.whenMap,markerInputs(objects,s.when),target);
  }
  for(const [target,b] of Object.entries(v.bindings??{}))for(const s of [b,...b.also??[]])
    verifyEffect(s,target);
  for(const p of v.display?.paths??[]){
    if(p.inputMap)verify(p.inputMap,markerInputs(objects,p.quantity),'@satellites');
    if(p.highlightMap)verify(p.highlightMap,markerInputs(objects,p.highlight),'@satellites');
    for(const s of p.effects??[]){
      if(s.inputMap)verify(s.inputMap,markerInputs(objects,s.id),'@satellites');
      if(s.whenMap)verify(s.whenMap,markerInputs(objects,s.when),'@satellites');
    }
  }
  for(const shape of v.display?.geometry??[])for(const s of shape.effects??[])
    verifyEffect(s,shape.kind==='device'?equipmentParent(items.get(shape.origin)):shape.origin);
  for(const b of v.display?.blocks??[])if(b.inputMap||b.whenMap||b.conditionMap||b.panel?.series){
    const subject=b.subject||b.panel?.object;
    const target=subject&&subject!=='@selected'?subject:'@satellites';
    if(b.inputMap)verify(b.inputMap,markerInputs(objects,...readoutSources(b,true)),target);
    if(b.whenMap)verify(b.whenMap,markerInputs(objects,b.when),target);
    if(b.conditionMap)verify(b.conditionMap,markerInputs(objects,b.panel?.condition),target);
    for(const row of b.panel?.series??[])if(row.inputMap)
      verify(row.inputMap,markerInputs(objects,row.source.slice(6)),row.subject==='@selected'?'@satellites':row.subject||target);
  }
}
export function validateViewGraphics(v,{objects,items}){
  validateGraphicMaps(v,objects,items);
  validateReadoutPlots(v,objects);
  for(const [target,binding] of Object.entries(v.bindings??{}))for(const spec of [binding,...binding.also??[]]){
    if(spec.memberInput){
      const role=markerInputs(objects,spec.id,spec.whenMap?null:spec.when).get(spec.memberInput);
      if(!role)throw Error('Choose an input of the driver or condition to vary in '+v.name+'.');
      const compatible=id=>objects.get(id)?.type===role.type;
      const ok=target==='@satellites'?!!role.record:target==='@locations'?!!role.point:
        items.get(target)?.type==='group'?items.get(target).members.some(compatible):compatible(target);
      if(!ok)throw Error('The member input must match the type of an object styled in '+v.name+'.');
    }
    const field=objects.get(spec.id),native=Object.hasOwn(markerQuantities,spec.id)?markerQuantities[spec.id]:null;
    if(['highlight','visible','pulse'].includes(spec.effect)?!isEvent(field):!native&&field?.type!=='scalar')
      throw new Error('Update the marker binding in '+v.name+' before changing or removing this field.');
    if(spec.when&&!isEvent(objects.get(spec.when)))throw Error('Choose a condition or interval to limit this effect in '+v.name+'.');
    if(spec.unit)graphicsFactor(native?.unit??componentUnit(spec.id,objects)??'',spec.unit);
  }
  for(const path of v.display?.paths??[]){
    for(const s of path.effects??[]){
      const native=Object.hasOwn(pathQuantities,s.id)&&pathQuantities[s.id];
      if(native?.sky&&v.camera?.view!=='sky')throw Error('Observer path effects require a sky view in '+v.name+'.');
      const source=objects.get(s.id);
      if(s.effect==='visible'?!isEvent(source):!native&&(!source?.op||source.type!=='scalar'))
        throw Error('Replace the path effect source in '+v.name+' before changing or removing it.');
      if(s.when&&!isEvent(objects.get(s.when)))throw Error('Replace the path effect condition in '+v.name+'.');
      if(s.unit)graphicsFactor(native?.unit??componentUnit(s.id,objects)??'',s.unit);
    }
    if(pathQuantities[path.quantity]?.sky&&v.camera?.view!=='sky')throw Error('Observer path colors require a sky view in '+v.name+'.');
    if(path.quantity&&!path.quantity.startsWith('@')){
      const field=objects.get(path.quantity);
      if(!field?.op||field.type!=='scalar')throw Error('Replace the path scalar in '+v.name+' before changing or removing it.');
      if(path.memberInput&&!markerInputs(objects,path.quantity).get(path.memberInput)?.record)
        throw Error('Choose a spacecraft input of the path scalar in '+v.name+'.');
      if(path.unit)graphicsFactor(componentUnit(path.quantity,objects)??'',path.unit);
    }
    if(path.highlightInput&&!markerInputs(objects,path.highlight).get(path.highlightInput)?.record)
      throw Error('Choose a spacecraft input of the path event in '+v.name+'.');
    if(path.highlight&&!isEvent(objects.get(path.highlight)))throw Error('Replace the path highlight in '+v.name+' before removing the event.');
  }
  for(const {interval} of Object.values(v.tracks??{}))
    if(interval&&!isEvent(objects.get(interval)))throw new Error('Update the track interval in '+v.name+' before removing that field.');
  for(const shape of v.display?.geometry??[]){
    const obj=items.get(shape.origin);
    const fail=message=>{throw Error(v.name+' · '+message);};
    if(shape.ride?.mode==='diagram'&&!(shape.kind==='device'?items.get(equipmentParent(obj)):obj)?.record)
      fail('Choose a spacecraft or its instrument as the diagram origin. Use scene projection for other objects.');
    if(shape.when&&!isEvent(objects.get(shape.when)))fail('Select an existing geometry condition.');
    for(const s of shape.effects??[]){
      if(!supportsGeometryEffect(shape.kind,s.effect,obj)||obj?.op==='rfAntenna'&&s.missing==='muted')
        fail('Antenna patterns keep their gain colors. Choose visibility, opacity or pulse and use hide or keep for unavailable values.');
      const node=objects.get(s.id);
      if(!node?.op||(['visible','highlight','pulse'].includes(s.effect)?!isEvent(node):node.type!=='scalar'))
        fail('Choose a valid Workbench driver for the geometry effect '+s.effect+'.');
      if(s.when&&!isEvent(objects.get(s.when)))fail('Select an existing geometry effect condition.');
      if(s.unit)graphicsFactor(componentUnit(s.id,objects)??'',s.unit);
    }
    if(shape.kind==='device'){
      if(!obj?.device&&!obj?.chain&&obj?.op!=='rfAntenna')fail('Choose a sensor, antenna or chain for the pinned layer.');
      if((shape.routeColors||shape.routeLabels)&&!obj?.chain)fail('Choose a relay chain to style routes.');
      continue;
    }
    if(!obj?.record&&!obj?.point&&obj?.id!=='earth')fail('Select a geometry origin.');
    if(shape.kind==='zone'){
      const zones=obj.record?.[16]?.attitudeProgram?.schedule?.slew?.zones;
      if(!zones?.length||shape.zoneId&&!zones.some((z,i)=>String(z.uid??i+1)===shape.zoneId))
        fail('Choose a spacecraft with a matching scheduled keep-in or keep-out constraint.');
      continue;
    }
    if(shape.kind==='distance'){
      const other=items.get(shape.source);
      if(!(other?.record||other?.point||other?.id==='earth')||other.id===obj.id)fail('Select two distinct link endpoints.');
      continue;
    }
    if(!Object.hasOwn(geometryFrames,shape.frame)&&!(shape.frame.startsWith('named:')&&objects.get(shape.frame.slice(6))?.op==='namedFrame'))fail('Choose an existing coordinate frame.');
    const refs=['axes','polyline','range'].includes(shape.kind)?[]:shape.kind==='angle'?[shape.source,shape.secondary]:[shape.source];
    for(const key of refs)if(!Object.hasOwn(vectorChoices,key)&&objects.get(key)?.type!=='vector')fail('Choose an existing direction vector.');
    if(shape.kind==='axes'||shape.kind==='polyline'||shape.rotation||shape.secondaryRotation||shape.effects?.some(s=>guideRotationEffect(s.effect))||refs.some(k=>['@x','@y','@z'].includes(k))){
      if(['body','VNB','RIC','LVLH'].includes(shape.frame)&&!obj.record)fail('Use an orbital or body frame at a spacecraft.');
      if(['FRD','ENU'].includes(shape.frame)&&!obj.point)fail('Use a local frame at a surface object.');
    }
  }
}
export function buildGraph(project) {
  const lab=normalizeLab(project,project.lab);
  const all=nativeObjects(project), objects=new Map(all.map(n=>[n.id,n]));
  for (const n of lab.nodes) {
    if (!Object.hasOwn(operations,n.op)) throw new Error('Unknown operation '+n.op+'.');
    const resolved={...n,type:operations[n.op].type};
    if(n.op==='constant'&&n.origin?.domain==='table'){
      // A selected scalar component still belongs to the source axes.
      const frame=lab.publications?.[n.origin.revision]?.settings?.frame;
      if(frame)resolved.frame=frame;
    }
    if(n.op==='access'&&n.inheritConstraints){
      // Keep authored values in lab. Expose the effective mask and range
      // to both evaluation and the cache signature on every rebuild.
      resolved.params=accessLimits(n.params,n.refs,project.workspace?.constraints);
    }
    if(n.op==='access'&&n.limitOwner){
      const fixed=project.workspace?.constraints?.[n.limitOwner];
      if(![n.refs.from,n.refs.to].includes(n.limitOwner))throw Error('Invalid access endpoint.');
      resolved.params={mask:fixed?.mask??0,maxRangeKm:fixed?.maxRangeKm??0};
    }
    objects.set(n.id,resolved);
  }
  for(const v of project.workspace?.explorations??[]){
    for(const id of [v.y,v.x].filter(Boolean))if(objects.get(id)?.type!=='scalar')
      throw Error('Replace the quantity in the saved analysis “'+v.name+'” before removing it.');
    if(v.interval&&!isEvent(objects.get(v.interval)))throw Error('Change the interval in “'+v.name+'” before removing it.');
  }
  const items=new Map(objects);
  for (const [key,type] of [['reports','report'],['groups','group'],['grids','grid']]) for (const n of lab[key]) items.set(n.id,{...n,type});
  for (const d of project.coverageDefinitions??[]) items.set('coverage:'+d.id,{id:'coverage:'+d.id,type:'coverage',name:d.name,definition:d});
  for(const d of project.coverageDefinitions??[])for(const f of d.figures){
    const id=figureId(d.id,f.id);
    items.set(id,{id,type:'figure',name:f.name,figure:f,coverageId:d.id});
  }
  for(const o of project.workspace?.outputs??[])items.set('output:'+o.id,{...o,id:'output:'+o.id,type:'output',output:o});
  for(const v of project.workspace?.views??[])validateViewGraphics(v,{objects,items});
  for(const scene of project.workspace?.desk?.cameras?.scenes??[])validateViewGraphics(scene.view,{objects,items});
  const inputs=new Map(), users=new Map();
  for (const n of items.values()) {
    let links=Object.values(n.refs??{});
    const reference=n.record?.[16]?.sequence?.targeting?.referenceId;
    if(reference){
      const id='sat:'+reference;
      if(!items.get(id)?.record||id===n.id)throw Error('Choose a different reference spacecraft for '+n.name+' before continuing.');
      links.push(id);
    }
    if(n.live)links.push(n.live.source,...[n.live.group,n.live.role].filter(Boolean));
    if(n.specialist)links.push(...specialistInputs(n,items,lab));
    if(n.sampleSource){
      const parent=items.get(n.sampleSource);
      if(n.op!=='measurements'||!['output','grid','coverage','figure','report'].includes(parent?.type))
        throw new Error('Update the spatial source of '+n.name+' before removing it.');
      links.push(n.sampleSource);
    }
    if (n.type==='report') {
      if (n.channels.some(k=>!objects.get(k)?.op)) throw new Error('Reports require computed channels.');
      validateTimeSelection(project,n.selection,objects);
      if(n.chart?.x) {
        if(!n.channels.includes(n.chart.x)||objects.get(n.chart.x)?.type!=='scalar'||n.channels.length<2)
          throw new Error('Select a scalar X field and at least one other channel.');
      }
      links=[...n.channels,...['intervalId','timeId','peakId','groupId'].map(k=>n.selection?.[k]).filter(Boolean)];
    }
    if (n.type==='group') links=n.members;
    if (n.type==='output') links=['coverage:'+n.coverageId,...(n.figureId?[figureId(n.coverageId,n.figureId)]:[])];
    if (n.figure)links=['coverage:'+n.coverageId];
    if (n.type==='grid') {
      const signal=objects.get(n.component);
      if (signal.type!=='scalar'&&!isEvent(signal)) throw new Error('Map a scalar or a condition.');
      if (n.stat!=='instant' && isEvent(signal)!==['coverage','duration','longestGap','count'].includes(n.stat))
        throw new Error('Choose a statistic compatible with the signal.');
      links=[n.component,n.pointId];
      if(n.gate)links.push(n.gate);
      if(n.coverageId)links.push('coverage:'+n.coverageId);
      if(n.coverageId&&n.assets!=='single')links.push(n.assetId);
    }
    if (n.type==='coverage') {
      const d=n.definition;
      n.members=coverageMembers(project,d);
      n.capacity=new Set(n.members.map(m=>m.key)).size;
      const included=new Set(n.members.map(m=>m.recordId));
      links=all.filter(o=>(o.record && included.has(o.record[0])) ||
        (o.point && (!d.targetIds || d.targetIds.includes(o.point.id)||d.settings.grid?.regionId===o.point.id||d.settings.delivery?.stations?.includes(o.point.id)))).map(o=>o.id);
      if(d.settings.assets){
        if(d.settings.requiredCount>n.capacity)throw Error(d.name+' has only '+n.capacity+' distinct contributors. Lower the required count or add assets.');
        for(const a of d.settings.assets)links.push(a.id);
        for(const m of n.members){
          if(m.chainId)links.push(m.chainId);
          if(m.sensorId&&objects.has(m.sensorId+'-horizontal'))links.push(m.sensorId+'-horizontal');
        }
      }
      if(d.settings.sensorId){
        const sensor=objects.get(d.settings.sensorId);
        const assets=links.filter(k=>objects.get(k).record);
        if(sensor?.device?.kind!=='sensor'||assets.length!==1||sensor.device.parent!==assets[0])
          throw Error('Change the sensor on '+d.name+' before removing or moving its spacecraft or sensor.');
        links.push(sensor.id);
        if(objects.has(sensor.id+'-horizontal'))links.push(sensor.id+'-horizontal');
      }
      for(const link of d.settings.delivery?.links??[])links.push('sat:'+link.satId);
    }
    if(usesBus(n)||n.op==='mountAxis'||n.op==='vehicleBus'){
      for(const k of [...links]){
        const bound=items.get(k)?.record?.[16]?.attitudeBindings;
        if(bound)links.push(...Object.keys(bound));
        if(usesBus(n))for(const [id] of attitudeLinks(items.get(k)?.record?.[16]?.attitudeProgram))if(id!==n.id)links.push(id);
      }
    }
    inputs.set(n.id,[...new Set(links)]);
    for (const k of inputs.get(n.id)) {
      if (!users.has(k)) users.set(k,[]);
      users.get(k).push(n.id);
    }
  }
  function walk(id,map=inputs,seen=new Set()) {
    if (!seen.has(id)) {
      seen.add(id);
      for (const k of map.get(id)??[]) walk(k,map,seen);
    }
    return seen;
  }
  bindLinks(project,{items,objects,walk,inputs,newEngine,lab,endpointLimits:project.workspace?.constraints});
  for(const n of lab.nodes)validateComponent(objects.get(n.id),objects);
  for(const n of lab.nodes)if(n.sampleSource&&walk(n.sampleSource).has(n.id))throw new Error('A spatial result cannot depend on its own snapshot.');
  for (const n of lab.grids) if (!walk(n.component).has(n.pointId)) throw new Error(n.name+' must use the target being varied.');
  const unit=id=>componentUnit(id,objects)??'';
  for(const n of lab.grids)if(n.coverageId)validateSpatial(n,{objects,items,walk});
  // Exact keys include all upstream parameters and orbit samples. Titles and
  // camera/selection changes have no influence on numerical results.
  function signature(id,extra) {
    return JSON.stringify([project.start,project.end,extra,[...walk(id)].map(k=>{
      const n=items.get(k);
      if(n.type==='report'&&k!==id)return [n.id,n.channels,n.stepSeconds,n.selection];
      if(n.type==='group')return [n,n.members.map(key=>project.workspace?.constraints?.[key])];
      if(n.op==='access'&&(n.inheritConstraints||n.limitOwner))
        return [n.id,n.op,n.refs,n.params,lab.nodes.find(source=>source.id===n.id)?.params,
          (n.limitOwner?[n.limitOwner]:[n.refs.from,n.refs.to]).map(key=>project.workspace?.constraints?.[key])];
      if(n.definition?.settings.inheritStationConstraints)
        return [n,(inputs.get(k)??[]).filter(x=>objects.get(x)?.point).map(x=>[x,project.workspace?.constraints?.[x]])];
      // Preserve authored specialist settings in the manifest. Measurement rows
      // are derived from params.csv and must not be stored twice.
      if(n.op){
        const {name,samples,...calculation}=n;
        if(n.scienceLink){
          // Review receipts affect authorization, never the sampled values.
          const {review,failedDependencies,...binding}=n.scienceLink;
          calculation.scienceLink=binding;
        }
        return calculation;
      }
      return n.record??n.point??n;
    }),project.epoch]);
  }
  const graph={lab,items,objects,inputs,users,walk,signature,unit,endpointLimits:project.workspace?.constraints??{}};
  if(lab.nodes.some(n=>n.specialist))checkSpecialists(project,graph);
  if(lab.nodes.some(n=>Object.hasOwn(n,'scienceLink')))bindScienceLinks(project,graph);
  if(lab.nodes.some(n=>n.params?.engine==='python'))bindControllers(graph,project);
  return graph;
}

// One immutable scenario per worker session. Return only the intervals needed
// for drawing, without cloning the project or the report provenance per arc.
export function pathEventSession(project,library,astronomy){
  const graph=buildGraph(project),{objects}=graph;
  const sample=memberSampler(graph,createEvaluator({project,objects,library,astronomy}));
  const roles=new Map();
  return ({queries,stepSeconds})=>{
    if(!Number.isFinite(stepSeconds)||stepSeconds<.1||stepSeconds>86400)throw Error('Invalid event interval.');
    return queries.map(({id,role,member})=>{
      try{
        const node=objects.get(id);
        if(!isEvent(node))throw Error('Choose a Workbench condition or interval.');
        if(role){
          if(!roles.has(id))roles.set(id,markerInputs(objects,id));
          for(const [from,to] of typeof role==='string'?[[role,'@member']]:Object.entries(role)){
            const source=roles.get(id).get(from);
            if(!source||(to==='@member'?!source.record||!objects.get(member)?.record:source.type!==objects.get(to)?.type))
              throw Error('Choose a compatible input of this event and an existing replacement.');
          }
        }
        const step=node.selection?.eventStep??(node.selection?10:Math.round(stepSeconds*1000)/1000);
        const {yes,known}=sample.intervalSets(id,step,role,member);
        const pack=rows=>{
          const bounds=new Float64Array(2*rows.length);
          for(let i=0;i<rows.length;i++){bounds[2*i]=rows[i].start;bounds[2*i+1]=rows[i].end;}
          return bounds;
        };
        return {bounds:pack(yes),known:pack(known)};
      }catch(error){return {error:error.message};}
    });
  };
}

export function newEngine(library,astronomy,limit=36*1024*1024) {
  const cache=new Map();
  let size=0,preview;
  function cached(key,calc,stats) {
    let entry=cache.get(key);
    if (entry) { stats.reused++; cache.delete(key); cache.set(key,entry); return structuredClone(entry.result); }
    const result=calc();
    stats.calculated++;
    // A fine field can exceed the entire cache in scalar values alone.
    // Do not allocate an equally large JSON string merely to decline caching.
    if(!limit||8*(Array.isArray(result)?result.length:result.values?.length??0)>limit)return result;
    let bytes;
    try {bytes=2*(key.length+JSON.stringify(result).length);}
    catch(error){
      if(error instanceof RangeError)return result;
      throw error;
    }
    if (bytes<=limit) {
      while(size+bytes>limit) {
        const oldest=cache.keys().next().value;
        size-=cache.get(oldest).bytes; cache.delete(oldest);
      }
      cache.set(key,{bytes,result:structuredClone(result)}); size+=bytes;
    }
    return result;
  }
  function run(project,request) {
    const EXCLUDED=Symbol('excluded');
    const graph=buildGraph(project);
    const {items,objects,signature,unit}=graph;
    const {start,end}=project;
    const time=Math.round(request.time??project.time);
    if (!Number.isSafeInteger(time)||time<start||time>end) throw new Error('Select a time inside the scenario.');
    const item=items.get(request.id);
    if (!item) throw new Error('Unknown workbench item '+request.id+'.');
    guardScienceInputs(graph,request);
    const contextFrame=dependency=>{
      if(dependency.op!=='measurements'&&!dependency.origin&&!dependency.external)return;
      const value=dependency.external?.frame??dependency.params?.frame??
        graph.lab.publications?.[dependency.origin?.revision]?.settings?.frame;
      return value&&value!=='Scalar'?value:undefined;
    };
    const stats={reused:0,calculated:0};
    // Repeated cursor previews of a live field should not redo an entire
    // coverage study. Retain at most one evaluator and invalidate on edits.
    const timedDevice=item.device?.history?item:item.owner&&items.get(item.owner)?.device?.history?items.get(item.owner):null;
    const previewKey=timedDevice?signature(timedDevice.id,'attitude'):
      request.mode==='at'&&item.live?signature(item.id,'preview'):null;
    const e=previewKey&&preview?.key===previewKey?preview.e:createEvaluator({project,library,astronomy,objects});
    if(previewKey)preview={key:previewKey,e};
    if(request.mode==='explain'){
      if(!objects.has(item.id))throw Error('Select a Workbench value.');
      // Fingerprint the same graph as the result cache. This is a change
      // indicator, never a proof of integrity or a credential.
      const key=signature(item.id,0);
      let hash=2166136261;
      for(let i=0;i<key.length;i++)hash=Math.imul(hash^key.charCodeAt(i),16777619);
      const rows=[],seen=new Set();
      function visit(id,depth){
        if(seen.has(id))return;
        seen.add(id);
        const n=items.get(id),calculable=objects.has(id);
        const row={id,depth,name:n.name,type:n.type,operation:n.op?operations[n.op].label:n.type};
        if(calculable){
          row.value=e.at(id,time,EXCLUDED);row.unit=n.op?unit(id):'km';
          if(row.value===EXCLUDED){row.value=null;row.quality='excluded';}
          const frame=contextFrame(n);
          if(frame)row.frame=frame;
          if(isEvent(n)&&time>start&&time<end){
            const before=e.at(id,Math.max(start,time-1000)),after=e.at(id,Math.min(end,time+1000));
            if(before!==after)row.transition={before,after};
          }
          row.details=e.explain(id,time);
          if(n.live)row.gap=e.gap(id);
          if(n.record)row.epoch=n.record[2];
          if(n.params?.formula)row.formula=n.params.formula;
          if(n.params?.source)row.source=n.params.source;
          if(n.external){
            row.source=n.external.source+' · '+n.external.revision;
            row.frame=n.external.frame;
            row.validity={from:n.external.from,until:n.external.until};
          }
        }
        rows.push(row);
        // A captured series has no live upstream computation. Linked
        // reductions report the actual bound cases via reader.explain().
        if(n.sampleSource||n.live){
          row.source??=items.get(n.sampleSource??n.live.source)?.name;
          return;
        }
        for(const input of graph.inputs.get(id)??[])visit(input,depth+1);
      }
      visit(item.id,0);
      return {kind:'explain',time,id:item.id,rows,revision:(hash>>>0).toString(16).padStart(8,'0')};
    }
    if(request.mode==='at'){
      const value=e.at(item.id,time,EXCLUDED);
      const frames=new Set();
      if(item.op)for(const k of graph.walk(item.id)){
        const frame=contextFrame(items.get(k));
        if(frame)frames.add(frame);
      }
      return {kind:'value',time,id:item.id,unit:item.op?unit(item.id):'km',
        ...(frames.size===1?{frame:[...frames][0]}:{}),
        ...(value===EXCLUDED?{value:null,quality:'excluded'}:{value})};
    }
    const stepSeconds=request.stepSeconds??item.stepSeconds??Math.max(1,Math.ceil((end-start)/2000000));
    if (!(stepSeconds>=0.1 && stepSeconds<=86400)) throw new Error('Invalid sample interval.');
    const step=Math.round(stepSeconds*1000);
    if (item.type==='grid') {
      if(item.coverageId)return spatialRun({project,graph,item,library,astronomy,time,step,request,cached,stats});
      const sites=gridLayout(item);
      const values=cached(signature(item.id,item.stat==='instant'?time:step),()=>item.stat==='instant'?
        e.grid(item.component,item.pointId,sites,time):
        e.spatial(item.component,item.pointId,sites,start,end,step/1000,item.stat),stats);
      const units={duration:'s',longestGap:'s',coverage:'%',count:'events'};
      return {kind:'grid',id:item.id,start,end,time,unit:units[item.stat]??unit(item.component),stats,
        sites:sites.map((p,i)=>{p.value=values[i]==null?null:+values[i];return p;})};
    }
    const channels=item.channels??[item.id];
    const selection=request.selection??item.selection;
    validateTimeSelection(project,selection,objects);
    const eventStep=selection?.eventStep??(selection?10:step/1000);
    const intervalId=selection?.intervalId;
    if(request.mode==='routes'&&item.chain){
      const {yes,known}=e.intervalSets(item.id,eventStep);
      const routes=item.chain.paths.map((_,i)=>e.intervalSets(routeId(item.id,i),eventStep).yes);
      return {kind:'routes',id:item.id,yes,known,routes};
    }
    if(request.mode==='intervals'){
      if(!isEvent(item))throw new Error('Choose a condition or interval list.');
      const result={id:item.id,kind:'intervals',start,end,...e.intervalSets(item.id,eventStep)};
      if(item.relationship){
        result.boundaries=accessBoundaries(result,item,graph,e,eventStep);
        if(request.includeRun)result.run=captureRun(project,graph,item.id,{
          access:accessSpec(project,graph,item.id),eventStep,boundaryMs:1
        });
      }
      return result;
    }
    const domainKey=intervalId?signature(intervalId,['domain',eventStep]):null;
    const sets=intervalId?cached(domainKey,()=>e.intervalSets(intervalId,eventStep),stats):null;
    const timeId=selection?.timeId,peakId=selection?.peakId;
    const vectors=channels.reduce((count,id)=>count+Number(objects.get(id)?.type==='vector'),0);
    let schedule=sampleSchedule(project,timeId?{...selection,instants:parseMeasurements(objects.get(timeId).params.csv).map(row=>row[0])}:selection,sets,step,channels.length,vectors,selection?.extrema?undefined:request.block);
    if(selection?.extrema){
      const instants=peakTimes(schedule,t=>e.at(peakId,t),selection.extrema);
      schedule=sampleSchedule(project,{...selection,instants},sets,step,channels.length,vectors,request.block);
    }
    const {times}=schedule;
    const sampleKey=selection?[step,selection,domainKey,...[timeId,peakId].filter(Boolean).map(k=>signature(k,0))]:step;
    const plan=channels.map(id=>{
      const n=objects.get(id);
      if (!n?.op) throw new Error('Choose an analysis component or a report.');
      return {id,n,key:signature(id,request.block?[sampleKey,request.block]:sampleKey)};
    });
    // The evaluator caches physical states at each instant. Sample the
    // missing channels together so delay, factor and shift (or any other
    // scalar/vector channels) share one propagation per spacecraft/epoch.
    // Event channels retain their own boundary refinement and cache keys.
    const missing=plan.filter(({key,n})=>!cache.has(key)&&!isEvent(n));
    if(missing.length>1) {
      for(const entry of missing)entry.values=new Array(times.length);
      for(let i=0;i<times.length;i++)for(const entry of missing)entry.values[i]=e.at(entry.id,times[i],EXCLUDED);
    }
    // Compress masks before caching. Numeric rows remain nullable and no
    // extra evaluator pass is needed for a large sparse report.
    function mask(values,always=false){
      const excluded=[];
      for(let i=values.indexOf(EXCLUDED);i>=0;i=values.indexOf(EXCLUDED,i+1)){
        values[i]=null;
        const previous=excluded.at(-1);
        if(previous&&previous[1]===i)previous[1]++;
        else excluded.push([i,i+1]);
      }
      return always||excluded.length?{values,excluded}:{values};
    }
    const series=plan.map(({id,n,key,values:samples})=>{
      const data=cached(key,()=>{
        if (isEvent(n)) {
          const {yes:intervals,known}=e.intervalSets(id,eventStep);
          let p=0,q=0;
          const values=times.map(t=>{
            if(n.type==='condition') {
              const value=e.at(id,t,EXCLUDED);
              return value==null||value===EXCLUDED?value:+value;
            }
            while(p<intervals.length && t>=intervals[p].end) p++;
            while(q<known.length && t>=known[q].end) q++;
            if (t<end && (q>=known.length || t<known[q].start)) return null;
            return +(p<intervals.length && intervals[p].start<=t);
          });
          const restrict=rows=>{
            if(!selection)return rows;
            let k=0;
            return rows.flatMap(row=>{
              while(k<schedule.passes.length&&schedule.passes[k].end<=row.start)k++;
              const matches=[];
              for(let i=k;i<schedule.passes.length&&schedule.passes[i].start<row.end;i++){
                const pass=schedule.passes[i];
                matches.push(...clipIntervals([row],pass.start,pass.end));
              }
              return matches;
            });
          };
          return {intervals:restrict(intervals),known:restrict(known),...mask(values)};
        }
        return mask(samples??times.map(t=>e.at(id,t,EXCLUDED)),n.op==='restrict');
      },stats);
      const origins=new Set(),orbits=new Set(),bodies=new Set(),frames=new Set();
      for(const k of graph.walk(id)){
        const dependency=items.get(k),origin=dependency.origin;
        const frame=contextFrame(dependency);
        if(frame)frames.add(frame);
        if(dependency.type==='satellite'){bodies.add(k);orbits.add('Scenario trajectories');}
        if(origin){
          origins.add(origin.revision);
          orbits.add(graph.lab.publications?.[origin.revision]?.settings?.referenceOrbit??'Published samples');
        }else if(dependency.op==='measurements')orbits.add('Imported samples');
      }
      let valid=0;
      for(const v of data.values)if(v!=null)valid++;
      const excluded=data.excluded?.reduce((n,[a,b])=>n+b-a,0)??0;
      const provenance={revision:revisionKey(key),parents:[...origins],objects:[...bodies],
        referenceOrbit:[...orbits].join(' + ')||'No trajectory input',start:times[0],end:times.at(-1),
        domain:items.get(intervalId)?.name??'Report period',timeScale:'UTC',valid,excluded,missing:times.length-valid-excluded};
      return {id,type:n.type,name:n.name,unit:unit(id),...data,provenance,...(frames.size===1?{frame:[...frames][0]}:{}),
        ...(n.op==='measurements'?{interpolation:n.params.interpolation}:{})};
    });
    if(selection?.groupId){
      const starts=e.intervalSets(selection.groupId,eventStep).yes.map(r=>r.start);
      schedule.groups=eventGroups(schedule,starts,series);
      schedule.groupName=items.get(selection.groupId).name;
    }
    return {kind:'report',id:item.id,...schedule,stepSeconds:step/1000,series,stats,
      ...(selection?{selection,domainName:items.get(intervalId)?.name??'Report period',eventStep}:{})};
  }
  return {run,clear(){cache.clear();size=0;preview=null;}};
}

// Iteration keeps one sample block at a time and uses the same event
// searches, time conventions and cache signatures as the Studio worker.
export function* reportBlocks(engine,project,request,{count=10000,offset=0,signal}={}){
  if(request.mode&&request.mode!=='run')throw Error('Choose a sampled report.');
  if(!Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid report block.');
  for(;;){
    signal?.throwIfAborted();
    const result=engine.run(project,{...request,mode:'run',block:{offset,count}});
    if(!result.block)throw Error('Choose a calculation or report with sample times.');
    yield result;
    offset+=result.times.length;
    if(offset>=result.block.total)return;
    if(!result.times.length)throw Error('The sample schedule changed.');
  }
}

export function reportRows(result,events=false,order=null) {
  const iso=t=>new Date(t).toISOString();
  const table=[];
  if (result.kind==='grid') {
    table.push(['latitude_deg','longitude_deg','height_km',result.id+' '+result.unit]);
    for (const p of result.sites) table.push([p.latitude,p.longitude,p.heightKm,p.value]);
    if(result.coverageBasis){
      table[0].push('coverage_basis');
      for(let i=1;i<table.length;i++)table[i].push(result.coverageBasis);
    }
  } else if(events) {
    table.push(['Channel','Start UTC','End UTC','Duration s']);
    for(const c of result.series) for(const v of c.intervals??[]) table.push([c.name,iso(v.start),iso(v.end),(v.end-v.start)/1000]);
  } else {
    const domain=result.selection?['Time selection','Pass','Start UTC','End UTC']:[];
    table.push(['UTC',...domain,...result.series.flatMap(c=>(c.type==='vector'?[' X',' Y',' Z']:['']).map(a=>c.name+a+' '+c.unit))]);
    let pass=0;
    const ordered=order?[]:table;
    result.times.forEach((time,i)=>{
      while(result.passes?.[pass]?.after<=i)pass++;
      const row=result.passes?.[pass];
      ordered.push([iso(time),...(result.selection?[result.domainName,pass+1,iso(row.start),iso(row.end)]:[]),
        ...result.series.flatMap(c=>c.type==='vector'?c.values[i]??[null,null,null]:[c.values[i]])]);
    });
    if(order)for(const i of order)table.push(ordered[i]);
  }
  return table;
}

export function reportCSV(result,events=false,order=null) {
  function quote(value) {
    if (typeof value!=='string') return value??'';
    const safe=/^[\s]*[=+@-]/.test(value)?"'"+value:value;
    return '"'+safe.replaceAll('"','""')+'"';
  }
  return reportRows(result,events,order).map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n';
}
