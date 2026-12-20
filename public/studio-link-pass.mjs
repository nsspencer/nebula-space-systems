import {busPointing,satelliteRecord,stateAt,busDriveTasks} from './astro.mjs';
import {preciseEarthFixed} from './forces.mjs';
import {solveMaskIntervals} from './orbit-analysis.mjs';
import {limbClearance} from './component-math.mjs';
import {normalizeLink,linkCalculator,signalWidth} from './studio-link-budget.mjs';
import {movingStation,routeWindows} from './geography.mjs';
import {radioEdges} from './rf-timing.mjs';
import {mountSignals} from './gimbal.mjs';
import {antennaDrive,hasDrive,phaseCenterM} from './rf-antenna.mjs';

const deg=180/Math.PI,c=299792.458;
const v=({x,y,z})=>[x,y,z],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit=a=>{const n=Math.hypot(...a);return a.map(x=>x/n);};
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
// Rigid LVLH offset. Include the instantaneous angular rate h/r². A
// changing orbit normal from perturbations is a second-order approximation.
export function installedState(state,offsetM){
  if(!offsetM||!state?.velocity)return state;
  const position=v(state.position),velocity=v(state.inertialVelocity??state.velocity);
  const h=cross(position,velocity),r2=dot(position,position);
  const radial=unit(position),normal=unit(h),along=cross(normal,radial);
  const delta=along.map((x,i)=>(x*offsetM[0]-normal[i]*offsetM[1]-radial[i]*offsetM[2])*.001);
  const dv=cross(h,delta).map(x=>x/r2);
  const shift=(a,d)=>({x:a.x+d[0],y:a.y+d[1],z:a.z+d[2]});
  return {...state,position:shift(state.position,delta),velocity:shift(state.velocity,dv),
    ...(state.inertialVelocity&&{inertialVelocity:shift(state.inertialVelocity,dv)})};
}

// Both spacecraft and station axes use the same inertial ray. Local 0° is
// along-track for a spacecraft and north for a station. Azimuth increases
// toward negative orbit normal or east, respectively.
function satelliteAngles(position,velocity,ray){
  const radial=unit(position),normal=unit(cross(radial,velocity)),along=cross(normal,radial);
  const az=Math.atan2(-dot(normal,ray),dot(along,ray))*deg;
  const off=Math.acos(Math.max(-1,Math.min(1,-dot(radial,ray))))*deg;
  return [az,off];
}
const axes=(a,b)=>({txAz:a[0],txOff:a[1],rxAz:b[0],rxOff:b[1]});
// A coverage grid changes station geometry at every center. Compile the
// antenna tables and receiver filters once for all sites using that model.
export function compileRadio(raw){
  const profile=normalizeLink(raw);
  return {profile,budget:linkCalculator(profile)};
}
export function downlinkReader(raw,context,clock,compiled){
  const {record,station,lib,orbit=satelliteRecord(record,lib),uplink=false,peer}=context;
  const {profile:p,budget}=compiled??compileRadio(raw);
  clock??=p.clock;
  const receive=clock==='receive',delayed=clock!=='simultaneous';
  const second=peer&&(context.peerOrbit??satelliteRecord(peer,lib));
  const primary=peer||!uplink?p.txAntenna:p.rxAntenna;
  const satelliteOffset=primary?.installation?phaseCenterM(primary):null;
  const peerOffset=peer&&p.rxAntenna?.installation?phaseCenterM(p.rxAntenna):null;
  if(!peer&&(uplink?p.txAntenna:p.rxAntenna)?.installation)throw Error('Use spacecraft LVLH installations only on spacecraft endpoints.');
  const others=context.interferers?.map(path=>({path,read:downlinkReader(path.profile,{...path,lib},'receive')}));
  const previous=context.upstream&&p.electronics?.relay?.mode&&p.electronics.relay.mode!=='none'&&
    downlinkReader(context.upstream.profile,{...context.upstream,lib},'receive');
  const mobile=station?.geometry?.kind==='route';
  const iterative=mobile&&delayed;
  const continuous=iterative?{...station,geometry:{...station.geometry,gaps:undefined}}:null;
  const origin=peer?null:{latitude:station.latitude/deg,longitude:station.longitude/deg,height:station.heightKm??0};
  const anchor=mobile||peer?null:v(lib.geodeticToEcf(origin));
  function orientation(config,vehicle,state,t,ray,fixedTime,position,velocity){
    if(config?.mountFrame!=='bus')return satelliteAngles(position,velocity,ray);
    const pose=busPointing(vehicle,t,lib,state);
    if(!pose)return null;
    const transform=([x,y,z])=>fixedTime==null?[x,y,z]:
      v(preciseEarthFixed({position:{x,y,z}},fixedTime,vehicle.custom?.forces).position);
    const x=transform(pose.reference),z=transform(pose.primary),y=cross(z,x);
    return [Math.atan2(dot(y,ray),dot(x,ray))*deg,Math.acos(Math.max(-1,Math.min(1,dot(z,ray))))*deg];
  }
  function drive(side){
    const ant=p[side+'Antenna'];
    if(!hasDrive(ant))return null;
    const start=Math.max(ant.slewEpoch??context.start??record[2],orbit.bounds?.analysisStart??-Infinity,
      second?.bounds?.analysisStart??-Infinity,mobile?station.geometry.vertices[0][3]:-Infinity);
    return antennaDrive(ant,start,Infinity,t=>{
      const result=read(t,'directions',side==='tx'?'transmit':'receive');
      return result&&[result[side+'Az'],result[side+'Off']];
    },busDriveTasks((side==='tx')===(!!peer||!uplink)?orbit:second,lib,ant));
  }
  const txDrive=drive('tx'),rxDrive=drive('rx');
  const read=(time,geometryOnly=false,basis=clock)=>{
    const receive=basis==='receive';
    let tx=time,rx=time,rangeKm,state,other,base,otherBase,ecf,d,site=origin,fixed=anchor,rate=[0,0,0],body;
    const satIsTx=peer||!uplink;
    for(let i=0;i<(delayed?3:1);i++){
      const satTime=satIsTx?tx:rx,groundTime=uplink?tx:rx;
      if(!i||receive===!!satIsTx){
        base=stateAt(orbit,satTime,lib);
        state=installedState(base,satelliteOffset);
      }
      if(!state?.velocity)return null;
      if(peer){
        if(!i||!receive){
          otherBase=stateAt(second,rx,lib);
          other=installedState(otherBase,peerOffset);
        }
        if(!other?.velocity)return null;
        fixed=v(other.position);
        d=v(state.position).map((x,j)=>x-fixed[j]);
      }else{
        if(mobile){
          // Intermediate light-time guesses can fall in a gap even though
          // the physical transmit/receive endpoint lies outside it.
          let motion=movingStation(station,groundTime,lib,true);
          if(!motion&&continuous&&receive===!!uplink&&i<2){
            const {vertices,attitude}=continuous.geometry;
            const valid=attitude?.length>1?attitude:null;
            const estimated=Math.max(vertices[0][3],valid?.[0][0]??-Infinity,
              Math.min(groundTime,vertices.at(-1)[3],valid?.at(-1)[0]??Infinity));
            motion=movingStation(continuous,estimated,lib,true);
          }
          if(!motion)return null;
          site=motion.site;fixed=v(motion.fixed);rate=motion.rate;body=motion.body;
        }
        // The two endpoint positions must use one orientation at the time
        // the signal leaves (uplink) or reaches (downlink) the ground.
        ecf=preciseEarthFixed(state,groundTime,record[16]?.forces);
        d=v(ecf.position).map((x,j)=>x-fixed[j]);
      }
      rangeKm=Math.hypot(...d);
      if(!Number.isFinite(rangeKm)||rangeKm<1e-9)return null;
      if(delayed){
        if(receive)tx=time-1000*rangeKm/c;
        else rx=time+1000*rangeKm/c;
      }
    }
    const stamp=p.clock==='transmit'?tx:p.clock==='receive'?rx:time;
    let look;
    if(!peer){
      let endpoint=ecf.position;
      if(mobile&&station.geometry.mountM){
        const ref=lib.geodeticToEcf(site);
        endpoint={x:ref.x+d[0],y:ref.y+d[1],z:ref.z+d[2]};
      }
      look=lib.ecfToLookAngles(site,endpoint);
    }
    const elevation=peer?null:look.elevation*deg;
    const clearanceKm=peer?limbClearance(v(state.position),fixed):null;
    if(geometryOnly===true)return peer?clearanceKm:elevation;
    const towardB=d.map(x=>-x/rangeKm);
    let angle,radialKmS,sourceProjectionKmS;
    if(peer){
      const a=orientation(p.txAntenna,orbit,base,tx,towardB,null,v(base.position),v(base.inertialVelocity??base.velocity));
      const b=orientation(p.rxAntenna,second,otherBase,rx,towardB.map(x=>-x),null,v(otherBase.position),v(otherBase.inertialVelocity??otherBase.velocity));
      if(!a||!b)return null;
      angle=axes(a,b);
      const relative=v(state.velocity).map((x,i)=>x-v(other.velocity)[i]);
      radialKmS=dot(d,relative)/rangeKm;
      sourceProjectionKmS=dot(towardB,v(state.velocity));
    }else{
      const vel=v(preciseEarthFixed({position:base.inertialVelocity??base.velocity},uplink?tx:rx,record[16]?.forces).position);
      const ref=satelliteOffset?preciseEarthFixed(base,uplink?tx:rx,record[16]?.forces):ecf;
      const sat=orientation(primary,orbit,base,uplink?rx:tx,towardB,uplink?tx:rx,v(ref.position),vel);
      if(!sat)return null;
      // Terrain and weather stay in geodetic local axes. Only the antenna
      // follows deck motion, with zero tilt along the deck normal.
      const ground=body?[Math.atan2(dot(d,body[1]),dot(d,body[0]))*deg,
        Math.acos(Math.max(-1,Math.min(1,-dot(d,body[2])/rangeKm)))*deg]:[look.azimuth*deg,90-elevation];
      angle=uplink?axes(ground,sat):axes(sat,ground);
      radialKmS=dot(d,v(ecf.velocity).map((x,j)=>x-rate[j]))/rangeKm;
      // Rotate the velocity vector alone. Ground motion (including a route)
      // is the difference between satellite and relative projections.
      const velocity=state.inertialVelocity||satelliteOffset?
        v(preciseEarthFixed({position:state.velocity},uplink?tx:rx,record[16]?.forces).position):vel;
      const projected=dot(d,velocity)/rangeKm;
      sourceProjectionKmS=uplink?projected-radialKmS:-projected;
    }
    if(geometryOnly==='directions')return angle;
    for(const [side,drive] of [['tx',txDrive],['rx',rxDrive]]){
      if(!drive)continue;
      const row=drive.at(side==='tx'?tx:rx);
      if(!row)return null;
      angle[side+'Mount']=row.axes;
      angle[side+'MountRate']=row.rate;
      angle[side+'MountError']=row.error;
      if(row.joints)for(const [key,[,,get]] of Object.entries(mountSignals))angle[side+'M'+key.slice(1)]=get(row);
    }
    // Interferers arrive at the same receive epoch. Their own receiver
    // channels are irrelevant here. The desired channel applies its filter.
    const carriers=others?.flatMap(({path,read})=>{
      const row=read(rx);
      if(!row?.active||row.blocked||!Number.isFinite(row.powerDbw))return [];
      return [{id:path.id,signalId:path.signalId,name:path.name,
        frequencyMHz:path.profile.frequencyMHz+(row.dopplerHz+(row.frequencyErrorHz??0))/1e6,
        widthMHz:signalWidth(path.profile),powerDbw:row.powerDbw,source:path.profile.electronics?.source}];
    });
    const prior=previous?.(tx);
    const upstream=prior?{sinrDb:prior.sinrDb,rateMbps:prior.rateMbps,qualified:prior.qualified,
      packetErrorRate:prior.packetErrorRate,goodputMbps:prior.goodputMbps}:previous?{qualified:0,sinrDb:null,rateMbps:0}:undefined;
    const groundAz=peer?0:look.azimuth*deg;
    const latitudeDeg=peer?undefined:site.latitude*deg,longitudeDeg=peer?undefined:site.longitude*deg;
    const geometry={time:stamp,transmitTime:tx,receiveTime:rx,rangeKm,radialKmS,sourceProjectionKmS,elevation,...angle,heightKm:site?.height,
      crosslink:!!peer,visible:(peer?clearanceKm:elevation)>=0,groundAz,latitudeDeg,longitudeDeg,carriers,upstream};
    const result=budget(geometry);
    if(context.includeReplay){
      result.geometry=geometry;
      result.replay=(signalDb,thermalDb,changes)=>budget(changes?{...geometry,...changes}:geometry,signalDb,thermalDb);
    }
    if(upstream)result.upstream=upstream;
    return {...result,time,transmitTime:tx,receiveTime:rx,delayS:delayed?rangeKm/c:0,...angle,clearanceKm,radialKmS,sourceProjectionKmS,groundAz,latitudeDeg,longitudeDeg,heightKm:site?.height};
  };
  if(txDrive?.windows||rxDrive?.windows)read.driveEdges=until=>{
    const edges=[];
    for(const [d,basis] of [[txDrive,'transmit'],[rxDrive,'receive']])if(d?.windows){
      for(const w of d.service(until))edges.push([w.start,basis],[w.end,basis]);
    }
    return edges;
  };
  if(mobile){
    const basis=uplink?'transmit':'receive';
    let otherClock;
    read.routeTime=t=>{
      if(!delayed||clock===basis)return t;
      // The missing interval is defined at the deck. To map its leading
      // edge, evaluate only the propagation delay on the continuous route.
      // This auxiliary reader never contributes a link or an observation.
      otherClock??=downlinkReader(p,{record,orbit,station:{...station,geometry:{...station.geometry,gaps:undefined}},uplink,lib},
        basis,{profile:p,budget});
      const q=otherClock(t);
      return Math.ceil((receive?q?.receiveTime:q?.transmitTime)??t);
    };
  }
  return read;
}
const mode=row=>row?.mode??row?.reason??'No orbital state';

// Sample each half-step too, then bisect every observed mode transition.
// Include authored UTC breakpoints explicitly to resolve short outages.
export function passSlices(raw,{start,end,...context},read,clock){
  const p=normalizeLink(raw),step=Math.round(p.stepSeconds*1000);
  read??=downlinkReader(p,context);
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||!(end>start)||Math.ceil((end-start)/step)>500000)
    throw Error('Use integer UTC milliseconds and up to 500,000 mode samples per pass.');
  const cuts=new Set(radioEdges({...context,profile:p},read,clock,start,end));
  const rows=[];
  function interval(a,b,left,right){
    if(b-a>1&&mode(left)!==mode(right)){
      const m=Math.floor((a+b)/2),mid=read(m);
      interval(a,m,left,mid);interval(m,b,mid,right);return;
    }
    const last=rows.at(-1);
    // Preserve authored changes in measured power even if no service mode
    // changes. Otherwise a brief signal can disappear from the exported CSV.
    if(last&&last.key===mode(left)&&!cuts.has(a))last.end=b;
    else {
      if(rows.length>=25000)throw Error('Over 25,000 changes. Shorten the inspection window.');
      rows.push({start:a,end:b,key:mode(left)});
    }
  }
  let a=start,left=read(start);
  for(const boundary of [...cuts,end])while(a<boundary){
    const b=Math.min(a+Math.ceil(step/2),boundary),right=read(b);
    interval(a,b,left,right);
    a=b;left=right;
  }
  return rows.map(({start,end,key})=>{
    const r=read(Math.floor((start+end)/2))??{reason:key,rateMbps:0,mode:null,delayS:0};
    // Packet success and a relay's upstream capacity can vary even within
    // a single modulation mode. Integrate goodput at the chosen step.
    let meanGoodputMbps=r.goodputMbps??r.rateMbps;
    if(r.rateMbps>0&&end-start>step&&(p.electronics?.quality?.ber?.length||context.upstream)){
      let sum=0;
      for(let a=start;a<end;a+=step){
        const b=Math.min(a+step,end),sample=read(Math.floor((a+b)/2));
        sum+=(sample?.goodputMbps??sample?.rateMbps??0)*(b-a);
      }
      meanGoodputMbps=sum/(end-start);
    }
    return {start,end,...r,meanGoodputMbps};
  });
}

export function linkSegments(raw,context){
  const p=normalizeLink(raw);
  // Scheduler inputs are transmitter windows even in receive-time displays.
  const clock=p.clock==='simultaneous'?'simultaneous':'transmit';
  const read=downlinkReader(p,context,clock);
  return passSlices(p,context,read,clock).filter(r=>r.meanGoodputMbps>0)
    .map(({start,end,meanGoodputMbps,delayS})=>({start,end,rateMbps:meanGoodputMbps,delayS}));
}

export function inspectPass(raw,context,index=0){
  const {start,end,peer}=context;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||!Number.isSafeInteger(end-start)||
    Math.max(Math.abs(start),Math.abs(end))>8640000000000000)
    throw Error('Choose a valid UTC analysis window with the stop after the start.');
  const p=normalizeLink(raw),read=downlinkReader(p,context);
  const clearance=t=>read(t,true)??-1e9;
  const route=context.station?.geometry;
  const access=read.routeTime?routeWindows(route,-Infinity,Infinity,true).flatMap(w=>
    solveMaskIntervals(Math.max(start,read.routeTime(w.start)),Math.min(end,read.routeTime(w.end)),clearance)):
    solveMaskIntervals(start,end,clearance);
  if(!peer)for(const pass of access){
    let lo=pass.start,hi=pass.end-1;
    while(hi-lo>10){
      const step=Math.floor((hi-lo)/3);
      if(clearance(lo+step)<clearance(hi-step))lo+=step;
      else hi-=step;
    }
    pass.peakElevation=clearance(Math.floor((lo+hi)/2));
  }
  if(!access.length)return {access,rows:[],volumeMB:0,usableS:0};
  index=Math.max(0,Math.min(index,access.length-1));
  const window=access[index];
  const rows=passSlices(p,{...context,start:window.start,end:window.end},read);
  let volumeMB=0,grossMB=0,usableS=0;
  for(const r of rows)if(r.qualified){
    const seconds=(r.end-r.start)/1000;
    grossMB+=r.rateMbps*seconds/8;volumeMB+=r.meanGoodputMbps*seconds/8;usableS+=seconds;
  }
  return {access,index,rows,volumeMB,grossMB,usableS,passive:p.service==='passive',crosslink:!!peer};
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope&&new URL(import.meta.url).searchParams.has('inspect')){
  self.onmessage=async({data})=>{
    try{
      const lib=await import('/assets/satellite.mjs');
      self.postMessage({result:inspectPass(data.profile,{...data.context,lib},data.index)});
    }catch(e){self.postMessage({error:e.message});}
  };
}
