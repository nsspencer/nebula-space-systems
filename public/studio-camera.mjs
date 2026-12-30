import * as THREE from 'three';
import {locationAt} from './geography.mjs';
import * as sat from '/assets/satellite.mjs';
import {satelliteRecord,stateAt,eventStateAt,earthGeodetic} from './astro.mjs';
import {temeToEarthFixed,meanSiderealRotation} from './forces.mjs';
import {EARTH_RADIUS_KM as R,globeRotation} from './orbit-camera.mjs';
import {activeWindow,withRideMotion,calculationDefaults,cameraAt,cameraTurns,markerQuantities,markerClasses,equipmentParent,geometryInView} from './workspace-view.mjs';
import {cloudReadout} from './orbit-imagery.mjs';
import {comparison,inspectStudioGuide} from './studio-scene.mjs';
import {createEvaluator} from './components.mjs';
import {memberSampler} from './studio-spatial.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import {evaluateMarker,graphicGeometry,geometryStyle,devicePrimitives} from './studio-settings.mjs';
import {antennaFootprints,antennaInspector} from './rf-antenna-layer.mjs';
import {antennaSettings} from './rf-paths.mjs';
import {chainResults,serviceWindows,serviceAt,routeId,windowTimeline} from './chain-model.mjs';
import {passIndex} from './studio-time.mjs';
import {pathEventCache,invalidateMapTrails} from './orbit-objects.mjs';
import {pathSolver,labWorker,getCompute} from './compute-settings.mjs';
const rad=Math.PI/180;
let nextTimeline=0;
export function cameras(ctx){
  const {el,btn,select,input,mark,root}=ctx;
  const status=el(root,'div','','sd-cam-status');
  const hint=el(status,'span'),age=el(status,'span');
  let evaluator,sampleMember;
  function viewEvaluator(){
    return evaluator??=createEvaluator({project,library:sat,astronomy,objects:ctx.graph.objects,
      eventStepSeconds:calculationDefaults(project).eventStep});
  }
  function field(id,key,t,role,member){
    if(key==='member')return equipmentParent(ctx.graph.items.get(id));
    if(key==='route'){
      const windows=routes.get(ctx.graph.items.get(id))?.windows;
      return windows?serviceAt(windows,t)?.path:undefined;
    }
    if(Object.hasOwn(markerClasses,id))return key==='title'?markerClasses[id]:null;
    if(Object.hasOwn(markerQuantities,id))return key==='title'?markerQuantities[id].label:key==='unit'?markerQuantities[id].unit:null;
    const node=ctx.graph.objects.get(id);
    if(key==='title')return ctx.graph.items.get(id)?.name;
    if(!node?.op)return null;
    if(key==='unit')return ctx.graph.unit(id)??'';
    viewEvaluator();
    if(role&&(member||typeof role==='object')){
      sampleMember??=memberSampler(ctx.graph,evaluator);
      return sampleMember(id,t,role,member);
    }
    return evaluator.at(id,t);
  }
  const geometryWarnings=new WeakSet();
  function equipmentStyle(spec,time){
    const t=Math.round(time);
    if(!spec.visible||spec.when&&field(spec.when,'value',t)!==true)return null;
    const style=geometryStyle(spec,project,t,field);
    return style.visible&&style.opacity>0?style:null;
  }
  let contours=new WeakMap(),routes=new WeakMap(),primitives=new WeakMap();
  let readers=new WeakMap();
  const checks=new Set();
  let serviceQueue=Promise.resolve();
  function resetInspection(){
    readers=new WeakMap();
    for(const cancel of checks)cancel();
  }
  function windowsFor(node,result){
    return {known:result.known,windows:node.chain?serviceWindows(result.yes,result.routes):result.yes};
  }
  // A draft may be the first reference to a chain. Only an explicit service
  // request launches a solve. This worker can be stopped independently of
  // other report jobs and releases the scenario copy on completion.
  function solveService(node,stepSeconds,signal){
    signal?.throwIfAborted();
    const revision=project;
    return new Promise((resolve,reject)=>{
      const worker=labWorker();
      const cancel=()=>finish(new DOMException('Service check canceled.','AbortError'));
      function finish(error,data){
        if(!checks.delete(cancel))return;
        signal?.removeEventListener('abort',cancel);worker.terminate();
        if(error)return reject(error);
        try{
          if(project!==revision)throw Error('Scenario changed during this service check.');
          const state=windowsFor(node,data);
          routes.set(node,state);resolve(state);
        }catch(e){reject(e);}
      }
      checks.add(cancel);signal?.addEventListener('abort',cancel,{once:true});
      worker.onerror=event=>finish(Error(event.message||'Service worker failed.'));
      worker.onmessage=({data})=>finish(data.error?Error(data.error):null,data.result);
      const request={mode:node.chain?'routes':'intervals',id:node.id,stepSeconds};
      try{worker.postMessage({serial:1,request,compute:getCompute(),project:{...revision,workspace:{...revision.workspace,desk:undefined}}});}
      catch(e){finish(e);}
    });
  }
  function drawEquipment(lines,spec,n,t,map){
    if(!spec.visible||spec.when&&field(spec.when,'value',t)!==true)return;
    if(n.op==='rfAntenna'){
      if(!map)return; // Globes use the full antenna mesh.
      if(!contours.has(n))contours.set(n,antennaFootprints(ctx,{...n,antenna:antennaSettings(n)}));
      lines.push(...contours.get(n)(t,spec));
      return;
    }
    if(!routes.has(n)){
      const state={pending:true},revision=project;
      routes.set(n,state);
      state.promise=chainResults(ctx,revision,n.id,calculationDefaults(revision).eventStep).then(result=>{
        if(routes.get(n)===state)Object.assign(state,windowsFor(n,result));
      }).catch(error=>{
        if(routes.get(n)!==state)return;
        state.error=error;ctx.notice('Relay display · '+error.message,true);
      }).finally(()=>{state.pending=false;delete state.promise;});
    }
    const {windows,pending,error}=routes.get(n);
    if(pending){lines.pending=true;return;}
    if(error){lines.error=error;return;}
    const w=serviceAt(windows,t);
    if(!w)return;
    const nodes=n.chain.paths[w.path].nodes;
    for(let i=1;i<nodes.length;i++){
      const link={...spec,when:'',kind:'distance',origin:nodes[i-1],source:nodes[i]};
      const segment=graphicGeometry(link,evaluator,t,ctx.graph,map)[0];
      if(segment){
        if(spec.label)segment.text=(spec.caption||n.name)+(spec.routeLabels?' · Route '+(w.path+1):'')+' · '+i+' · '+segment.text;
        lines.push(segment);
      }
    }
  }
  function geometry(specs,time,map=false,rideId=null,sky=false){
    if(!specs?.length)return [];
    viewEvaluator();
    const lines=[];
    for(const spec of specs){
      try{
        const obj=spec.kind==='device'&&ctx.graph.items.get(spec.origin);
        if(!geometryInView(spec,rideId,equipmentParent(obj)))continue;
        const first=lines.length;
        if(obj?.chain||obj?.op==='rfAntenna'){
          if(obj.op==='rfAntenna'&&!map&&!rideId&&!sky)continue;
          const style=geometryStyle(spec,project,Math.round(time),field);
          if(style.opacity>0)drawEquipment(lines,style,obj,Math.round(time),map||obj.op==='rfAntenna');
        }
        else{
          // Orbiting a paused view only changes projection. Retain one
          // sample per authored layer, never a time history or old graph.
          const t=Math.round(time);
          let sample=primitives.get(spec);
          if(!sample||sample.time!==t||sample.map!==map){
            const style=spec.visible?geometryStyle(spec,project,t,field):spec;
            sample={time:t,map,lines:graphicGeometry(style,evaluator,t,ctx.graph,map)};
            primitives.set(spec,sample);
          }
          for(const item of sample.lines)lines.push(item);
        }
        // Shared samples may also be drawn in an Earth pane this frame.
        if(rideId&&(spec.ride.mode==='diagram'||spec.ride.occlude))for(let i=first;i<lines.length;i++)
          lines[i]={...lines[i],...(spec.ride.occlude?{occlude:true}:{spanKm:spec.ride.spanKm})};
      }
      catch(error){
        lines.error=error;
        if(!geometryWarnings.has(spec)){
          geometryWarnings.add(spec);ctx.notice('Geometry · '+error.message,true);
        }
      }
    }
    return lines;
  }
  async function getWindows(node,stepSeconds,signal){
    signal?.throwIfAborted();
    const prior=routes.get(node);
    if(prior?.windows)return prior;
    // Serialize draft checks so a batch of requests cannot create a worker
    // per time sample. Reuse windows calculated while waiting in line.
    const generation=readers;
    const job=serviceQueue.then(async()=>{
      signal?.throwIfAborted();
      const current=routes.get(node);
      if(current?.pending)await current.promise;
      signal?.throwIfAborted();
      if(generation!==readers)throw new DOMException('Scenario changed.','AbortError');
      return current?.windows?current:solveService(node,stepSeconds,signal);
    });
    serviceQueue=job.then(()=>{},()=>{});
    return job;
  }
  geometry.inspectHistory=async(result,{history,historyToken,signal})=>{
    const id=history==='gate'?result.base.when:history==='service'&&result.equipment?.service?result.base.origin:null;
    if(!id)throw Error('Choose gate for a Show when condition or service for a sensor or relay.');
    const node=ctx.graph.items.get(id),stepSeconds=calculationDefaults(project).eventStep;
    // A scrub reuses the inspector's local series. Never solve automatically
    // against a different graph when a dialog outlives a scenario edit.
    if(historyToken!=null){
      if(routes.get(node)?.token===historyToken)result.historyToken=historyToken;
      return result;
    }
    const state=await getWindows(node,stepSeconds,signal);
    signal?.throwIfAborted();
    if(routes.get(node)!==state)throw new DOMException('Scenario changed.','AbortError');
    result.historyToken=state.token??=++nextTimeline;
    result.history={source:history,id,stepSeconds,...windowTimeline(project,state)};
    return result;
  };
  geometry.inspectEquipment=async(result,view,{service=false,signal,extentDeg,history,historyToken}={})=>{
    if(typeof service!=='boolean')throw TypeError('Use true or false for service.');
    signal?.throwIfAborted();
    const {style:spec,time:t,rideId}=result,node=ctx.graph.items.get(spec.origin);
    const map=view.camera?.view==='map',sky=view.camera?.view==='sky';
    const info=result.equipment={name:node.name};
    result.frame='ECEF';result.unit='km';
    if(node.op==='rfAntenna'){
      if(!readers.has(node))readers.set(node,antennaInspector(ctx,{...node,antenna:antennaSettings(node)}));
      Object.assign(info,readers.get(node)(t,extentDeg));
      info.orbital=!!ctx.graph.items.get(node.refs.parent)?.record;
      info.projection=map||rideId||sky?'contours':'pattern';
      return structuredClone(result);
    }
    viewEvaluator();
    const stepSeconds=calculationDefaults(project).eventStep;
    let state=routes.get(node);
    if(service||history==='service'&&historyToken==null){
      state=await getWindows(node,stepSeconds,signal);
      signal?.throwIfAborted();
      if(routes.get(node)!==state)throw new DOMException('Scenario changed.','AbortError');
    }
    const w=state?.windows&&serviceAt(state.windows,t);
    const known=state?.known&&serviceAt(state.known,t);
    info.service={stepSeconds,samples:Math.ceil((project.end-project.start)/(1000*stepSeconds))+1,
      state:!state?'unchecked':state.pending?'pending':state.error?'failed':w?'active':known?'inactive':'unknown',
      minimumSeconds:node.params.seconds??0,window:w??null,count:state?.windows?.length??null};
    if(state?.error)info.service.error=state.error.message;
    if(node.chain){
      info.kind='chain';info.mode=node.chain.mode;
      if(w&&spec.routeColors&&!result.contributors.color?.length)
        result.style={...spec,color:spec.routeColors[w.path%spec.routeColors.length]};
      info.routes=node.chain.paths.map(({nodes,legs},i)=>{
        const id=routeId(node.id,i),active=w?.path===i;
        const hops=legs.map((leg,j)=>{
          const key=id+'-hop'+(j+1)+'-',read=suffix=>evaluator.at(key+suffix,t)??null;
          const hop={from:nodes[j],to:nodes[j+1],geometry:read('geometry'),available:read('active')};
          if(leg.gate)Object.assign(hop,{gate:leg.gate,gateOpen:evaluator.at(leg.gate,t)??null});
          if(node.chain.mode!=='geometry')Object.assign(hop,{quality:read('pass'),
            marginDb:read(node.chain.mode==='radio'?'margin':'marginDb')});
          if(node.chain.mode==='radio')Object.assign(hop,{tuned:read('match'),
            transmitting:evaluator.at(leg.tx,t)??null,receiving:evaluator.at(leg.rx,t)??null});
          return hop;
        });
        return {hops,active,...(active&&{delayMs:evaluator.at(id+'-delay',t),
          ...(node.chain.mode!=='geometry'&&{marginDb:evaluator.at(id+'-margin',t)})})};
      });
      if(result.enabled&&w&&!result.diagnostic)result.primitives=geometry([result.base],t,map,rideId,sky);
      else result.primitives=[];
    }else{
      const lines=devicePrimitives(spec,evaluator,t,ctx.graph,map,info);
      if(rideId)for(const line of lines){
        if(spec.ride?.mode==='diagram')line.spanKm=spec.ride.spanKm;
        if(spec.ride?.occlude)line.occlude=true;
      }
      result.primitives=result.enabled&&!result.diagnostic?lines:[];
    }
    return structuredClone(result);
  };
  let tracks={},pathEvents;
  function appearance(id,base,t,view=activeWindow(project)){
    return evaluateMarker(project,view,id,base,t,field,markerPose);
  }
  let lastWeather=-Infinity,project,time,rows=new Map(),poses=new Map(),complete=false,tracking,books=[],currentView;
  // Tracking typically needs a pair. Sample the entire fleet only when
  // a comparison view requests a frame at its own lower refresh rate.
  // Bounded per-object cache. Reference-time samples must never replace
  // the live pose map while a comparison is iterating through it.
  function markerPose(id,epoch,angle,sky=false){
    const row=rows.get(id);
    if(!row)return;
    const slot=epoch===project.start?'initial':epoch===project.epoch?'reference':'latest';
    if(row[slot]?.time===epoch&&row[slot].sky===sky)return row[slot].value;
    const {point}=row;
    let fixed,longitude,latitude,altitude,speed,radial,velocity;
    if(row.source){
      const record=row.record??=satelliteRecord(row.source,sat);
      const state=(sky?eventStateAt:stateAt)(record,epoch,sat),pos=state?.position,v=state?.inertialVelocity??state?.velocity;
      if(!pos)return;
      ({position:fixed,velocity}=temeToEarthFixed(state,epoch,record.custom?.forces,sat,angle));
      const geo=earthGeodetic(fixed,sat);
      longitude=geo.longitude/rad;latitude=geo.latitude/rad;altitude=geo.height;
      if(v){
        speed=Math.hypot(v.x,v.y,v.z);
        radial=(pos.x*v.x+pos.y*v.y+pos.z*v.z)/Math.hypot(pos.x,pos.y,pos.z);
      }
    }else{
      const current=locationAt(point,epoch);
      if(!current)return;
      ({longitude,latitude}=current);altitude=current.heightKm??0;
      fixed=sat.geodeticToEcf({latitude:latitude*rad,longitude:longitude*rad,height:altitude});
    }
    const xyz=new THREE.Vector3(fixed.x,fixed.z,-fixed.y).multiplyScalar(1/R);
    const value={longitude,latitude,altitude,speed,radial,fixed,xyz,velocity};
    row[slot]={time:epoch,sky,value};
    return value;
  }
  // Local sky needs continuous rotation through narrow mask crossings.
  // Other projections keep the same samples as the Workbench providers.
  let skySamples=false;
  function positions(epoch,ids,sky=false){
    if(epoch!==time||sky!==skySamples){time=epoch;skySamples=sky;poses.clear();complete=false;}
    if(complete)return poses;
    const angle=sky?meanSiderealRotation(epoch):sat.gstime(epoch/86400000+2440587.5);
    for(const id of ids??rows.keys()){
      if(poses.has(id))continue;
      const pose=markerPose(id,epoch,angle,sky);
      if(pose)poses.set(id,pose);
    }
    if(!ids)complete=true;
    return poses;
  }
  // A plot may ask for hundreds of different epochs. Never clear or
  // overwrite the shared fleet pose map to look up one spacecraft.
  const plotPose=(id,t)=>markerPose(id,t);
  plotPose.subject=(id,t,sky)=>{
    const poseAt=epoch=>sky?markerPose(id,epoch,meanSiderealRotation(epoch),true):plotPose(id,epoch);
    const pose=poseAt(t),look=at=>at&&sky?.look(at.fixed,at.velocity,t);
    return {record:rows.get(id)?.source,readoutIdentity:id,
      focus:pose&&{...pose,position:pose.fixed,...look(pose)},
      sampleSelected(key,epoch){
        const point=poseAt(epoch);
        if(!point)return;
        return Object.hasOwn(point,key)?point[key]:sky?.look(point.fixed,point.velocity,epoch)?.[key];
      }};
  };
  const scenes=comparison(ctx,positions,appearance,compileTracks,field,geometry,plotPose);
  let keyframes=[],animate=false;
  function release(){tracking=null;animate=false;hint.textContent='';}
  const stop=btn(status,'Release',()=>{release();mark();});
  stop.hidden=true;
  function frame(data){
    if(root.hidden||!project)return;
    const {now,time:t,world,orbit,controls}=data;
    if(now-lastWeather>2000){
      const weather=ctx.flight().weather;
      const read=cloudReadout(weather,now,1);
      const offset=Math.abs(t-Date.now())>60000;
      age.textContent=activeWindow(project).layers.clouds?(offset?'Current clouds · ':'Clouds · ')+read.short:'';
      age.title=read.note+(offset?'\nLatest observations are independent of scenario time.':'');
      lastWeather=now;
    }
    scenes.frame(data);
    stop.hidden=!tracking&&!animate;
    if(animate){
      const pose=cameraAt(keyframes,t);
      if(!pose||pose.view!==(world?'map':'globe')){release();return;}
      hint.textContent='Camera sequence · '+keyframes.length+' keys';
      ctx.flight().applyCameraKey(pose);return;
    }
    if(!tracking)return;
    const {from,to,up}=tracking;
    const a=positions(t,[from,to]).get(from),b=poses.get(to);
    if(from&& !a||to!=='earth'&&!b){hint.textContent='Camera source unavailable';return;}
    hint.textContent=(from?ctx.graph.items.get(from)?.name+' → ':'Follow · ')+(ctx.graph.items.get(to)?.name??'Earth');
    if(world){if(b)world.center(b,world.pose.zoom);return;}
    if(!a){
      if(b)orbit.aim(globeRotation(b.longitude*rad+(controls.inertial?controls.sidereal:0),b.latitude*rad),true);
      return;
    }
    const position=a.xyz.clone();
    const radial=position.clone().normalize();
    if(from.startsWith('point:'))position.addScaledVector(radial,.15/R);
    const target=b?.xyz??new THREE.Vector3();
    const dir=target.clone().sub(position).normalize();
    const axis=up==='local'?radial:new THREE.Vector3(0,1,0);
    if(Math.abs(axis.dot(dir))>.99999)axis.set(0,1,0);
    if(Math.abs(axis.dot(dir))>.99999)axis.set(1,0,0);
    const rotation=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(position,target,axis));
    return {position,rotation};
  }
  function editor(){
    const flight=ctx.flight(),view=activeWindow(ctx.project);
    if(!flight||flight.riding)throw new Error('Open a 2D map or 3D Earth window for camera tools.');
    const w=ctx.windowFor('camera','Camera · '+view.name);
    const f=w.body;
    const native=Object.fromEntries([...rows.keys()].map(id=>[id,ctx.graph.items.get(id).name]));
    const map=view.camera.view==='map';
    const from=map?null:select(f,'View from','from',{'':'Free orbit',...native},tracking?.from,true);
    const to=select(f,'Look toward','to',{'earth':map?'World map':'Earth center',...native},tracking?.to??ctx.selected,true);
    const mode=select(f,'Camera mode','mode',{follow:'Follow with time',once:'Center once'},tracking?'follow':'once');
    const up=map?null:select(f,'Up reference','up',{north:'North axis',local:'Local vertical'},tracking?.up);
    const frame=map?null:select(f,'Reference frame','frame',{ecef:'Earth fixed',eci:'Inertial'},flight.camera.inertial?'eci':'ecef');
    if(from)from.onchange=()=>{if(from.value)mode.value='follow';};
    el(f,'p',map?'Equirectangular projection · drag to pan.':'A drag releases tracking and returns to free orbit. Ground cameras use a 150 m viewing offset. The globe may block the line of sight.');
    const row=el(f,'div','','sd-actions');
    btn(row,'Apply view',()=>{
      const source=from?.value??'';
      if(source&&source===to.value)throw new Error('Choose two different camera objects.');
      if(source&&mode.value==='once')throw new Error('Choose Follow for an attached viewpoint.');
      if(frame)flight.selectFrame(frame.value==='eci');
      release();
      if(mode.value==='follow'&&(source||to.value!=='earth'))tracking={from:source,to:to.value,up:up?.value??'north'};
      else if(to.value==='earth')flight.resetView();
      else {
        const dest=positions(ctx.time(),[to.value]).get(to.value);
        if(!dest)throw new Error('No position at the current epoch.');
        flight.focusLocation(dest);
      }
      w.close();mark();
    },'primary');
    btn(row,'Free orbit',()=>{release();mark();w.close();});
    btn(row,'Layers…',()=>{w.close();ctx.ui.views();});
    el(f,'h3','Camera sequence');
    el(f,'p','Capture two or more free views at different scenario times, then follow the clock. Drag to release. Use one projection and frame per sequence.');
    const actions=el(f,'div','','sd-actions');
    btn(actions,'Capture at clock',()=>{
      if(tracking||animate)throw Error('Choose Free orbit before recording a camera.');
      const camera=flight.camera,time=ctx.time(),base=keyframes[0]?.camera;
      if(base&&(base.view!==camera.view||!map&&base.inertial!==camera.inertial))throw Error('Match the first camera projection and frame or clear this sequence.');
      const previous=keyframes.find(k=>k.time===time);
      if(previous)previous.camera=camera;else keyframes.push({time,camera});
      keyframes.sort((a,b)=>a.time-b.time);mark();editor();
    });
    btn(actions,animate?'Stop sequence':'Follow clock',()=>{
      if(!animate&&keyframes[0]?.camera.view!==view.camera.view)throw Error('Open the projection used for this sequence.');
      const play=!animate;release();animate=play;mark();w.close();
    }).disabled=keyframes.length<2;
    if(keyframes.length)btn(actions,'Clear keys',()=>{keyframes=[];animate=false;mark();editor();});
    if(keyframes.length>=2)el(f,'p',keyframes[0].camera.view==='map'?
      'Extra turns add full wraps to the short route. Positive pans east, negative pans west.':
      'Add whole turns to the next key. Earth polar axis stays fixed in this frame. Other axes move with the camera.');
    for(const k of keyframes){
      const bar=el(f,'div','','sd-actions');
      btn(bar,new Date(k.time).toISOString()+' · '+(k.camera.view==='map'?'Map':k.camera.inertial?'ECI':'ECEF'),()=>{
        if(k.time<project.start||k.time>project.end)throw Error('This key is outside the scenario.');
        if(k.camera.view!==view.camera.view)throw Error('Open the projection used for this sequence.');
        release();ctx.seek(k.time);flight.applyCameraKey(k.camera);mark();
      });
      if(k!==keyframes.at(-1)){
        const transition=select(bar,'To next key','transition-'+k.time,{smooth:'Ease both ends',linear:'Linear',hold:'Hold, then cut','ease-in':'Ease in','ease-out':'Ease out'},k.transition??'smooth');
        const turns=input(bar,'Extra turns','turns-'+k.time,k.turns??0,'number');
        turns.step='1';
        const axis=k.camera.view==='globe'?select(bar,'Rotation axis','axis-'+k.time,cameraTurns,k.turnAxis??'north'):null;
        function sync(){
          turns.disabled=transition.value==='hold';
          transition.querySelector('option[value="hold"]').disabled=!!k.turns;
          if(axis)axis.parentElement.hidden=!k.turns;
        }
        transition.onchange=()=>{k.transition=transition.value;sync();mark();};
        turns.onchange=()=>{
          const value=turns.valueAsNumber;
          if(!Number.isSafeInteger(value)){
            ctx.notice('Enter a signed whole number of turns.',true);turns.value=k.turns??0;return;
          }
          if(value){k.turns=value;if(axis)k.turnAxis=axis.value;}
          else{delete k.turns;delete k.turnAxis;}
          sync();mark();
        };
        if(axis)axis.onchange=()=>{k.turnAxis=axis.value;mark();};
        sync();
      }
      btn(bar,'Remove key',()=>{keyframes=keyframes.filter(v=>v!==k);animate=false;mark();editor();});
    }
    el(f,'h3','Stored views');
    const name=input(f,'Name','name',view.name+' '+(books.length+1),'text',{maxLength:64});
    btn(f,'Store current view',()=>{
      if(!name.reportValidity())return;
      books.push({name:name.value,camera:flight.camera,tracking});mark();editor();
    });
    for(const [i,b] of books.entries()){
      if(b.camera.view!==view.camera.view)continue;
      const row=el(f,'div','','sd-actions');
      btn(row,b.name,async()=>{
        await flight.restore(flight.record,b.camera,ctx.project.mask);animate=false;tracking=b.tracking;
        mark();w.close();
      });
      btn(row,'×',()=>{books.splice(i,1);mark();editor();}).title='Remove stored view';
    }
  }
  function compileTracks(view){
    const result=structuredClone(view?.tracks??{}),graph=ctx.graph;
    const bands=new Map();
    function interval(id){
      if(!bands.has(id)){
        const band={pending:true};
        bands.set(id,band);
        ctx.compute({id,mode:'intervals',stepSeconds:calculationDefaults(ctx.project).eventStep}).then(r=>{
          band.spans=r.yes;
          band.includes=t=>passIndex(r.yes,t)>=0;
          band.pending=false;
        }).catch(e=>{
          band.pending=false;band.error=true;
          if(graph===ctx.graph)ctx.notice(e.message,true);
        });
      }
      return bands.get(id);
    }
    for(const spec of Object.values(result)){
      if(!spec.interval)continue;
      const band=interval(spec.interval);
      spec.band=band;
      spec.include=t=>band.includes?.(t)??false;
    }
    result.band=pathEvents;
    return result;
  }
  function changed(data){
    resetInspection();
    invalidateMapTrails(markerPose);
    project=ctx.project;time=null;lastWeather=-Infinity;
    pathEvents?.dispose();
    pathEvents=pathEventCache(pathSolver(project),calculationDefaults(project).eventStep,message=>ctx.notice('Orbit event · '+message,true));
    tracks=compileTracks(activeWindow(project));evaluator=sampleMember=null;contours=new WeakMap();routes=new WeakMap();primitives=new WeakMap();
    const next=activeWindow(project)?.id;
    if(currentView!==next)release();
    currentView=next;
    rows=new Map();
    for(const n of ctx.graph.objects.values())if(n.record||n.point)rows.set(n.id,{source:n.record,point:n.point});
    if(data){
      books=structuredClone(data.books??[]);tracking=data.tracking;
      keyframes=structuredClone(data.keyframes??[]);animate=!!data.animate&&keyframes.length>=2&&!tracking;
      scenes.restore(data.scenes);
    }else scenes.refresh();
    const pointAt=(id,t)=>positions(t,[id]).get(id);
    ctx.flight()?.setStudioView({statusHost:ctx.statusHost,frame,plotPose,cameraDriver:()=>animate?{keyframes}:tracking,cameraChoices:()=>[...books,...keyframes.map(k=>({name:'Key · '+new Date(k.time).toISOString(),camera:k.camera}))],release,appearance,field,markerPose,editBinding:id=>Object.hasOwn(markerClasses,id)||ctx.graph.items.get(id)?.type==='group'?ctx.command('graphics',id):ctx.properties(id,'Data graphics'),geometry,pointAt,mark,track:id=>tracks['sat:'+id],band:tracks.band,
      notice:message=>ctx.notice(message,true),
      async saveMotion(id,motion){
        const next=ctx.snapshot(),view=activeWindow(next),key='sat:'+id;
        const record=next.records.find(r=>r[0]===id);
        if(!record)throw Error('The spacecraft is no longer in the scenario.');
        const tracks=view.tracks??={},prior=tracks[key]??null;
        view.tracks=tracks;
        tracks[key]=withRideMotion(prior,record,motion);
        const edit=value=>({views:[{id:view.id,tracks:{[key]:value}}]});
        await ctx.change(next,key,'Object rotation',{rideDisplay:true,workspace:edit(tracks[key]),inverse:edit(prior)});
      },
      inspectGuide:(view,shape,t,rideId,options)=>inspectStudioGuide(project,view,shape,t,field,ctx.graph,geometry,rideId,options),
      error:e=>{release();scenes.clear();ctx.say('Comparison view · '+e.message,true);}});
  }
  function clear(){
    invalidateMapTrails(markerPose);
    pathEvents?.dispose();pathEvents=null;tracks={};
    resetInspection();ctx.flight()?.setStudioView(null);release();scenes.clear();books=[];project=null;age.textContent='';
    rows.clear();poses.clear();complete=false;evaluator=sampleMember=null;contours=new WeakMap();routes=new WeakMap();primitives=new WeakMap();
  }
  return {changed,clear,editor,field,equipmentStyle,markerPose,appearance,compare:scenes.editor,reset(){release();scenes.clear();},
    save:()=>({books,tracking,scenes:scenes.save(),keyframes,animate})};
}
