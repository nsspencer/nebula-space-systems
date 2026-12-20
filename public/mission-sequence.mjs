// Piecewise Earth-orbit propagation. Advanced events retain fractional UTC ms.
// Guidance components are radial, in-track and cross-track, in that order.
import {EARTH_MU as MU, EARTH_RADIUS_KM as R, zonalTrajectory, zonalDerivative} from './zonal.mjs';
import {advancedTrajectory,dateAxes,sunVector,solarSight,solarReferences,temeRateVelocity,hasEarthOrientation,solarIllumination} from './forces.mjs';
import {solveTrajectory} from './force-solver.mjs';
import {normalizeStops,customStop,normalizeTargeting} from './mission-stops.mjs';

const G0=9.80665, TAU=2*Math.PI;
const finite=(x,min,max,label)=>{
  if(!Number.isFinite(x)||x<min||x>max)throw Error(label+' must be between '+min+' and '+max+'.');
  return x;
};
const check=(condition,message)=>{if(!condition)throw Error(message);};
const triple=(v,limit)=>{
  check(Array.isArray(v)&&v.length===3,'Supply three RIC components.');
  return Array.from(v,x=>finite(x,-limit,limit,'RIC component'));
};
export const segmentLabels={coast:'Propagate',impulse:'Impulse',finite:'Finite burn',transfer:'Set opposite apsis',circularize:'Circularize'};
export const stopLabels={duration:'Elapsed time',apogee:'Next apogee',perigee:'Next perigee',ascending:'Ascending node',descending:'Descending node',custom:'First custom crossing'};
import {navigationProfiles,navigationYaw} from './gnss-yaw.mjs';
import {attitudeAxes,resolve} from './component-math.mjs';
import {bodyProfiles} from './attitude-history.mjs';
import {guidanceGeometry,boxProjection,earthView} from './systems-schema.mjs';
import {frameBasis,terrestrialBasis} from './studio-frames.mjs';
export {bodyProfiles,solarReferences};
export const solarProfiles=new Set(['maxPower','minDrag','thermalSafe','solar','antisolar','yaw','velocitySun','sunNadir','sunEcliptic','sunPole','sunLimb','sunPlane','xpop','xpopHold','spinSun']);
export const missionAttitudes={inherit:'Use spacecraft setting',thrust:'Align engine with burn',...bodyProfiles};
export const burnReferences={auto:'Most perpendicular RIC axis',nadir:'Nadir',along:'In-track',normal:'Orbit normal',sun:'Sun'};
function validateBurnMount(segment,item){
  check(segment.type==='finite','Engine alignment requires a finite burn.');
  const read=(values,label)=>{
    check(Array.isArray(values)&&values.length===3&&values.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e6)&&norm(values)>1e-10,'Check the '+label+' body vector.');
    return values.slice();
  };
  segment.thrustAxis=read(item.thrustAxis??[1,0,0],'thrust');
  if(segment.attitude==='thrust'){
    segment.thrustSecondary=read(item.thrustSecondary??[0,0,1],'clocking');
    check(attitudeAxes(segment.thrustAxis,segment.thrustSecondary),'Thrust and clocking axes cannot be parallel.');
    segment.thrustReference=item.thrustReference??'auto';
    check(Object.hasOwn(burnReferences,segment.thrustReference),'Choose a valid engine clocking reference.');
    segment.thrustLeadSeconds=item.thrustLeadSeconds??0;
    check(Number.isFinite(segment.thrustLeadSeconds)&&segment.thrustLeadSeconds>=0&&
      (segment.thrustLeadSeconds===0||Math.round(1000*segment.thrustLeadSeconds)>0),'Enter a nonnegative ignition lead time at millisecond resolution.');
    segment.thrustRoll=item.thrustRoll??0;
    check(Number.isFinite(segment.thrustRoll),'Supply a finite engine roll angle.');
  }else check(item.thrustLeadSeconds==null&&item.thrustSecondary==null&&item.thrustRoll==null&&item.thrustReference==null,'Select Align engine with burn to configure roll.');
}
function burnAlignment(row,direction,ric,t,state,mode,sunAt){
  const [radial,along,normal]=ric;
  const i=row.direction.map(Math.abs).indexOf(Math.min(...row.direction.map(Math.abs)));
  const ref=row.thrustReference==='sun'?solarSight(t,state,mode,sunAt):
    ({nadir:radial.map(x=>-x),along,normal,auto:ric[i]})[row.thrustReference];
  let pair=attitudeAxes(direction,ref,row.thrustRoll),reason;
  if(!pair||norm(cross(direction,ref))<1e-8){
    pair=attitudeAxes(direction,ric[i],row.thrustRoll);
    reason='Clocking reference parallel to burn · using most perpendicular RIC axis';
  }
  const body=attitudeAxes(row.thrustAxis,row.thrustSecondary);
  const map=v=>compose(pair,resolve(body,v));
  return {attitude:'thrust',primary:map([0,0,1]),reference:map([1,0,0]),...(reason&&{reason})};
}
export function bodyProfile(law){return Object.hasOwn(bodyProfiles,law)?law:'lvlh';}

// Return velocity relative to the rotating Earth, still expressed in TEME.
// The precise branch differentiates the same Earth transform as access and RF.
export function earthTrack(t,state,forces){
  const p=vec(state.position);
  if(!hasEarthOrientation(forces))return weighted(vec(state.inertialVelocity??state.velocity),1,[-p[1],p[0],0],-7.292115e-5);
  const {basis,rate}=terrestrialBasis(t,forces);
  return weighted(vec(state.velocity),1,compose(basis,rate.map(row=>dot(row,p))),1);
}
export function eclipticNorth(t){
  // Mean J2000 ecliptic, IAU 1980 obliquity in the EME2000 frame.
  const eps=84381.448*Math.PI/648000;
  return compose(frameBasis('EME2000',t),[0,-Math.sin(eps),Math.cos(eps)]);
}
export function occultationNormal(p,sun){
  // Scale the WGS84 ellipsoid to a unit sphere. The sight plane is still
  // a plane through the origin. Tangency means q.p = q.q = 1 in that space.
  const radii=[6378.137,6378.137,6356.752314245];
  const scale=v=>v.map((x,i)=>x/radii[i]);
  const a=scale(p),b=scale(sun),d=norm(a);
  if(!(d>1))return null;
  const u=unit(a),w=weighted(b,1,u,-dot(b,u));
  if(norm(w)<1e-14)return null;
  const h=Math.sqrt(1-1/(d*d));
  let best=-Infinity,normal=null;
  for(const sign of [1,-1]){
    const q=weighted(u,1/d,unit(w),sign*h);
    const ray=unit(q.map((x,i)=>x*radii[i]-p[i]));
    const score=dot(ray,sun);
    if(score>best){best=score;normal=unit(scale(q));}
  }
  return normal;
}

const engineeringKinds=new Set(['minDrag','maxPower','thermalSafe']);
const eye=[[1,0,0],[0,1,0],[0,0,1]],rad=Math.PI/180;
function supports(v,ref){return norm(cross(v,ref))>1e-8;}
function transverse(axis,ref,...fallbacks){
  for(const v of [ref,...fallbacks,...eye])if(supports(axis,v))return v;
}
function section(g,ram,panel){
  return boxProjection(g.areas,ram)+g.panelArea*Math.abs(dot(panel,ram));
}
// A sum of weighted absolute projections is linear inside each sign cell.
// Its positive minimum on the sphere is at a vertex. With a Y hinge,
// the candidates are the three box axes and the panel edge in XZ.
function slenderAxis(g){
  const panel=g.drive==='ideal'?[0,0,0]:g.panel;
  const candidates=[...eye];
  if(g.panelArea&&g.drive!=='ideal')candidates.push([-panel[2],0,panel[0]]);
  let min=Infinity,best;
  for(const v of candidates){
    const area=section(g,v,panel);
    if(area<min-1e-13){min=area;best=v;}
  }
  return best;
}
function engineeringPose(kind,g,radial,track,sun,along,normal){
  const panel=g.panel,ideal=g.drive==='ideal',z=eye[2],down=radial.map(v=>-v);
  let reason;
  function match(u,b,v,w){
    const a=attitudeAxes(u,transverse(u,b));
    const pair=attitudeAxes(v,transverse(v,w,normal,along));
    return eye.map(e=>compose(pair,resolve(a,e)));
  }
  if(!g.panelArea&&kind!=='minDrag')reason='No panel area · no direct panel power';
  let axes;
  if(kind==='minDrag'){
    if(norm(track)<1e-8)reason='Undefined ram direction · using orbital tangent';
    const ram=reason?along:unit(track);
    let slender=slenderAxis(g);
    const favor=g.dragClock==='power'&&!ideal&&g.panelArea>0;
    if(favor&&dot(panel,slender)*dot(sun,ram)<-1e-14)slender=slender.map(v=>-v);
    // The secondary axis can lose its projection when the panel is face-on.
    axes=favor&&supports(slender,panel)?match(slender,panel,ram,sun):match(slender,z,ram,down);
  }else if(kind==='maxPower'){
    if(ideal){
      reason='Ideal array tracks the Sun independently · radiator points outward';
      axes=match(z,eye[0],radial,along);
    }else{
      // Maximize panel cosine. Free clocking minimizes radiator Earth view.
      axes=match(panel,z,sun,supports(panel,z)?radial:normal);
    }
  }else{
    // Minimize the Earth view of +Z. For a given Sun separation theta
    // the largest attainable panel cosine is cos(theta - panelOffset).
    const offset=Math.acos(Math.max(-1,Math.min(1,panel[2])));
    const bound=Math.acos(g.minPanelPct/100);
    const limit=!ideal&&g.panelArea>0&&g.minPanelPct>0;
    const keep=g.radiatorKeepOut*rad;
    const low=limit?Math.max(keep,offset-bound):keep;
    const high=limit?Math.min(Math.PI,offset+bound):Math.PI;
    if(low>high+1e-12)reason='Panel minimum infeasible · radiator exclusion takes priority';
    const theta=Math.max(low,Math.min(high,Math.acos(Math.max(-1,Math.min(1,dot(radial,sun))))));
    const plane=attitudeAxes(sun,transverse(sun,radial,normal,along));
    const out=weighted(sun,Math.cos(theta),plane[0],Math.sin(theta));
    axes=!ideal&&supports(z,panel)?match(z,panel,out,sun):match(z,eye[0],out,normal);
  }
  return {attitude:kind,primary:axes[2],reference:axes[0],...(reason&&{reason})};
}

export function engineeringScalars(spec,state,t,axes,sunAt=sunVector){
  if(!axes||!state?.velocity)return null;
  const g=guidanceGeometry(spec),p=vec(state.position),dist=norm(p);
  const sun=resolve(axes,solarSight(t,state,'geometric',sunAt));
  const ram=earthTrack(t,state,spec.forces),speed=norm(ram);
  const panel=g.drive==='ideal'?sun:g.panel;
  return {
    ramArea:speed>1e-8?section(g,resolve(axes,unit(ram)),panel):null,
    panelIncidence:Math.max(0,Math.min(1,dot(panel,sun)))*100,
    panelCollection:g.panelArea*Math.max(0,Math.min(1,dot(panel,sun)))*(1-g.shade/100),
    radiatorSun:Math.acos(Math.max(-1,Math.min(1,sun[2])))/rad,
    radiatorEarth:100*earthView(-dot(axes[2],p)/dist,Math.min(1,R/dist))
  };
}

// Return the body Z and X axes in TEME. X-first laws preserve the complete
// velocity or Sun direction even with large flight-path angles.
export function profileAt(attitude,t,state,sunAt=sunVector,forces,stateAt,options){
  if(Object.hasOwn(navigationProfiles,attitude)){
    const result=navigationYaw(attitude,t,state,sunAt,stateAt,options,solarIllumination);
    if(result)return result;
    return {...profileAt('lvlh',t,state,sunAt,forces),attitude,reason:'No orbit plane for navigation yaw'};
  }
  const p=vec(state.position),v=vec(state.inertialVelocity??state.velocity);
  const radial=unit(p),down=radial.map(x=>-x),h=cross(p,v);
  let reason;
  function fallback(axis){
    const e=Math.abs(axis[0])<.8?[1,0,0]:[0,1,0];
    return unit(weighted(e,1,axis,-dot(e,axis)));
  }
  const orbital=norm(h)>1e-12*norm(p);
  const normal=orbital?unit(h):unit(cross(radial,fallback(radial))),along=cross(normal,radial);
  function tangent(axis,ref){
    let w=ref&&weighted(ref,1,axis,-dot(ref,axis));
    if(!w||!(norm(w)>1e-8)){
      reason??='Undefined constraint · using orbital tangent or transverse axis';
      w=Math.abs(dot(axis,along))<.98?weighted(along,1,axis,-dot(along,axis)):cross(axis,normal);
    }
    return unit(w);
  }
  function directions(primary,axis){
    const reference=tangent(primary,axis);
    return {attitude,primary,reference,...(reason&&{reason})};
  }
  function aligned(axis,ref){
    if(!(norm(axis)>1e-8)){
      reason='Undefined velocity · using orbital tangent';
      axis=along;
    }
    const reference=unit(axis),primary=tangent(reference,ref);
    return {attitude,primary,reference,...(reason&&{reason})};
  }
  if(!orbital&&['lvlh','ric','vnc','normal','nadirNormal','sunPlane','xpop','qzss','zenith','solar','antisolar'].includes(attitude))
    reason='Undefined orbit plane · using deterministic tangent';
  if(engineeringKinds.has(attitude)){
    const g=guidanceGeometry(options?.vehicle??options);
    return engineeringPose(attitude,g,radial,earthTrack(t,state,forces),solarSight(t,state,options?.solarReference,sunAt),along,normal);
  }
  switch(attitude){
    case 'j2000':{const axes=dateAxes(t);return directions(axes[2],axes[0]);}
    case 'ric':return directions(normal,radial);
    case 'vnc':return aligned(v,cross(v,normal));
    case 'velocity':return aligned(v,down);
    case 'normal':return directions(normal,along);
    case 'nadirNormal':return directions(down,normal);
    case 'zenith':return directions(radial,along);
    case 'groundRadial':case 'groundNadir':case 'ecf':case 'geodetic':{
      const track=earthTrack(t,state,forces);
      if(attitude==='groundRadial')return aligned(track,radial);
      if(attitude==='groundNadir')return aligned(track,down);
      if(attitude==='ecf')return directions(down,track);
      let z=p[2];
      for(let i=0;i<5;i++){
        const s=z/Math.hypot(p[0],p[1],z);
        z=p[2]+42.6976727*s/Math.sqrt(1-.00669437999*s*s);
      }
      return directions(unit([-p[0],-p[1],-z]),track);
    }
    case 'solar':case 'antisolar':case 'yaw':case 'velocitySun':case 'sunNadir':
    case 'sunEcliptic':case 'sunPole':case 'sunLimb':case 'sunPlane':
    case 'xpop':case 'gpsNominal':case 'reverseYaw':case 'qzss':{
      const sun=solarSight(t,state,solarProfiles.has(attitude)?options?.solarReference:'geometric',sunAt);
      switch(attitude){
        case 'velocitySun':return aligned(v,sun);
        case 'sunNadir':return aligned(sun,down);
        case 'sunEcliptic':return aligned(sun,eclipticNorth(t));
        case 'sunPole':return aligned(sun,dateAxes(t)[2]);
        case 'sunLimb':{
          if(!hasEarthOrientation(forces))return aligned(sun,occultationNormal(p,sun));
          // With EOP, the pole of the Earth figure is not TEME Z.
          const b=terrestrialBasis(t,forces).basis;
          const n=occultationNormal(b.map(e=>dot(e,p)),b.map(e=>dot(e,sun)));
          return aligned(sun,n&&compose(b,n));
        }
        case 'sunPlane':return aligned(sun,cross(normal,sun));
        case 'xpop':{
          // X points away from the Sun's side of the orbit plane.
          // Y = X cross Sun, hence projected Z points down at local noon.
          const side=dot(normal,sun);
          if(Math.abs(side)<1e-12)reason='Zero solar beta · using positive orbit normal';
          return aligned(side>1e-12?normal.map(x=>-x):normal,sun.map(x=>-x));
        }
        case 'qzss':if(Math.abs(dot(normal,sun))<Math.sin(Math.PI/9))return directions(down,along);
          return directions(down,sun.map(x=>-x));
        case 'reverseYaw':return directions(down,sun.map(x=>-x));
        case 'gpsNominal':case 'yaw':return directions(down,sun);
        default:return directions(attitude==='solar'?sun:sun.map(x=>-x),along);
      }
    }
    default:return directions(down,along);
  }
}
export function heldProfile(entry,epoch,t){
  const fixed=profileAt('lvlh',epoch,entry),axes=dateAxes(epoch),now=dateAxes(t);
  const rotate=v=>unit(compose(now,axes.map(axis=>dot(axis,v))));
  return {attitude:'inertial',primary:rotate(fixed.primary),reference:rotate(fixed.reference)};
}

// A repeat refers to the permanent IDs of its first and last segment.
// Authored properties remain single inputs even when executed many times.
// Validate ranges and compute multiplicities in authored space. Do not expand
// the repeats during file import, validation or edits.
function sequenceProgram(plan){
  const {segments,repeats=[]}=plan;
  const lookup=new Map(segments.map((s,i)=>[s.uid,i]));
  const blocks=repeats.map(({first,last,count})=>{
    const start=lookup.get(first),end=lookup.get(last);
    check(start<=end,'Select an ordered start and end for every repeat.');
    check(Number.isSafeInteger(count)&&count>=2,'Each repeat needs at least two whole passes.');
    return {start,end,count,children:[]};
  }).sort((a,b)=>a.start-b.start||b.end-a.end);
  const root={start:0,end:segments.length-1,count:1,children:[],copies:1},stack=[root];
  let count=0,poweredSeconds=0,elapsedMs=0,workBytes=0,maneuvers=0,depth=0,next=0;
  for(const [i,s] of segments.entries()){
    while(stack.at(-1).end<i)stack.pop();
    while(blocks[next]?.start===i){
      const block=blocks[next++],parent=stack.at(-1);
      check(block.end<=parent.end,'Repeat blocks may nest or run in order. Partial overlaps are ambiguous.');
      block.copies=block.count*parent.copies;
      parent.children.push(block);stack.push(block);
    }
    const copies=stack.at(-1).copies;
    count+=copies;
    // Every boundary carries a physical state used for playback, correction
    // and reports. JS arrays cannot address more than 2^32 - 1 rows.
    check(count<=0xffffffff,'The executed state history exceeds the JavaScript array address range. Split this plan across arcs.');
    depth=Math.max(depth,stack.length-1);
    if(s.type!=='coast')maneuvers+=copies;
    if(s.type==='finite')poweredSeconds+=copies*s.seconds;
    elapsedMs+=copies*Math.round((s.seconds??0)*1000);
    workBytes+=copies*(1536+8*stack.length+(s.type==='coast'?0:2048));
  }
  // Estimate retained rows, post-maneuver arcs and nominal 10 s burn
  // integration steps. Adaptive forces and worker transfer can use more.
  const estimate={authored:segments.length,count,depth,poweredSeconds,elapsedMs,maneuvers,
    historyMiB:Math.ceil((workBytes+poweredSeconds/10*1024)/1048576)};
  function* stream(){
    if(!repeats.length){yield* segments;return;}
    const counts=new Map(),frames=[];
    const push=group=>frames.push({group,pass:1,next:0,i:group.start});
    push(root);
    while(frames.length){
      const frame=frames.at(-1),{group,i}=frame;
      if(i>group.end){
        if(++frame.pass>group.count)frames.pop();
        else {frame.next=0;frame.i=group.start;}
        continue;
      }
      const child=group.children[frame.next];
      if(child?.start===i){frame.next++;frame.i=child.end+1;push(child);continue;}
      frame.i++;
      const s=segments[i],occurrence=(counts.get(s.uid)??0)+1;
      counts.set(s.uid,occurrence);
      yield {...s,occurrence,passes:frames.slice(1).map(f=>f.pass)};
    }
  }
  return {estimate,stream};
}
export const sequenceEstimate=plan=>sequenceProgram(plan).estimate;
export const sequenceSteps=plan=>sequenceProgram(plan).stream();
export const expandSequence=plan=>plan.repeats?.length?[...sequenceSteps(plan)]:plan.segments;
export function normalizeSequence(input,forces) {
  check(Array.isArray(input?.segments)&&input.segments.length,'Include at least one mission segment.');
  const massKg=finite(forces?.massKg??input.massKg,.1,1e7,'Initial mass in kg');
  if(forces&&input.massKg!=null) check(input.massKg===massKg,'Match the initial mass to the advanced force model.');
  const propellantKg=finite(input.propellantKg,0,massKg-.1,'Propellant in kg');
  const ispSeconds=finite(input.ispSeconds,1,100000,'Specific impulse in seconds');
  const ids=new Set();
  const authored=[],nested=[];
  const parents=new Set(),frames=[{items:input.segments,i:0}];
  while(frames.length){
    const current=frames.at(-1);
    if(current.i===current.items.length){
      frames.pop();
      if(current.repeat){
        parents.delete(current.repeat);
        nested.push({first:current.first,last:authored.length-1,count:current.repeat.count});
      }
      continue;
    }
    const item=current.items[current.i++];
    if(item?.type==='repeat'){
      check(!parents.has(item),'A repeat cannot contain itself.');
      check(Array.isArray(item.segments)&&item.segments.length,'Include at least one segment in each repeat.');
      parents.add(item);
      frames.push({items:item.segments,i:0,repeat:item,first:authored.length});
    }else authored.push(item);
  }
  const segments=Array.from(authored,(item,i)=>{
    const type=item?.type;
    check(typeof type==='string'&&Object.hasOwn(segmentLabels,type),'Choose a supported type for segment '+(i+1)+'.');
    const name=item.name??segmentLabels[type];
    check(typeof name==='string'&&name.trim().length>0&&name.length<=60&&!/[\r\n]/.test(name),'Name each mission segment in 60 characters or less.');
    const uid=item.uid??(i+1);
    check(Number.isSafeInteger(uid)&&uid>0&&uid<=4294967295&&!ids.has(uid),'Use distinct positive segment IDs.');
    ids.add(uid);
    const segment={type,name:name.trim(),uid};
    if(item.attitude!=null&&item.attitude!=='inherit'){
      check(type==='coast'||type==='finite','Choose attitude on the adjacent coast or finite burn. Impulses have no duration.');
      check(typeof item.attitude==='string'&&Object.hasOwn(missionAttitudes,item.attitude),'Choose a valid mission attitude.');
      segment.attitude=item.attitude;
    }
    if(segment.attitude==='thrust'||item.thrustAxis!=null||item.thrustLeadSeconds!=null||item.thrustSecondary!=null||item.thrustReference!=null||item.thrustRoll!=null)validateBurnMount(segment,item);
    if(item.solarReference!=null&&item.solarReference!=='inherit'){
      check((type==='coast'||type==='finite')&&(!segment.attitude||solarProfiles.has(segment.attitude)||segment.thrustReference==='sun')&&
        Object.hasOwn(solarReferences,item.solarReference),'Choose a solar pointing segment and valid Sun reference.');
      segment.solarReference=item.solarReference;
    }
    if(type==='coast'){
      const stop=item.stop??'duration';
      check(typeof stop==='string'&&Object.hasOwn(stopLabels,stop),'Choose a stopping condition.');
      segment.stop=stop;
      if(stop==='duration')segment.seconds=finite(item.seconds,.001,Number.MAX_SAFE_INTEGER/1000,'Propagation time in seconds');
      if(stop==='custom')Object.assign(segment,normalizeStops(item));
    }
    if(type==='impulse')segment.ricMps=triple(item.ricMps,20000);
    if(type==='finite'){
      segment.thrustN=finite(item.thrustN,1e-8,1e7,'Thrust in newtons');
      segment.seconds=finite(item.seconds,.001,Number.MAX_SAFE_INTEGER/1000,'Burn time in seconds');
      segment.direction=triple(item.direction,1e6);
      check(Math.hypot(...segment.direction)>0,'Supply a nonzero RIC thrust direction.');
    }
    if(segment.seconds)segment.seconds=Math.round(segment.seconds*1000)/1000;
    if(type==='transfer'){
      segment.altitudeKm=finite(item.altitudeKm,150,150000-R,'Opposite apsis altitude in km');
      // Older scenarios deliberately target the instantaneous osculating ellipse.
      if(item.targeting!=null){
        check(['osculating','propagated'].includes(item.targeting),'Choose how to target the opposite apsis.');
        segment.targeting=item.targeting;
      }
    }
    return segment;
  });
  const plan={massKg,propellantKg,ispSeconds,segments};
  if(input.exactIgnition!=null){
    check(typeof input.exactIgnition==='boolean','Select an ignition integration method.');
    plan.exactIgnition=input.exactIgnition;
  }
  const ranges=input.repeats??[];
  check(Array.isArray(ranges),'Use a list of repeat blocks.');
  if(ranges.length||nested.length)plan.repeats=[
    ...ranges.map(({first,last,count})=>({first,last,count})),
    ...nested.map(({first,last,count})=>({first:segments[first].uid,last:segments[last].uid,count}))];
  sequenceEstimate(plan);
  if(input.targeting!=null)plan.targeting=normalizeTargeting(input.targeting);
  return plan;
}

const norm=v=>Math.hypot(...v);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit=v=>v.map(a=>a/norm(v));
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
const xyz=([x,y,z])=>({x,y,z});
const vec=({x,y,z})=>[x,y,z];
const weighted=(a,x,b,y)=>a.map((v,i)=>v*x+b[i]*y);
const compose=(axes,d)=>axes[0].map((_,j)=>axes[0][j]*d[0]+axes[1][j]*d[1]+axes[2][j]*d[2]);
function basis(r,v) {
  const radial=unit(r),normal=unit(cross(r,v));
  return [radial,cross(normal,radial),normal];
}

function orbitInfo(state,rate){
  const r=vec(state.position),coordinate=vec(state.velocity),radius=norm(r);
  const v=rate?weighted(coordinate,1,rate,-1):coordinate;
  const axis=1/(2/radius-dot(v,v)/MU);
  const eCos=1-radius/axis,eSin=dot(r,v)/Math.sqrt(MU*axis);
  const ecc=Math.hypot(eCos,eSin),period=TAU*Math.sqrt(axis**3/MU);
  return {r,v,rate,radius,axis,eCos,eSin,ecc,period,perigeeKm:axis*(1-ecc)-R,apogeeKm:axis*(1+ecc)-R};
}
function checkOrbit(state,mode,forces,time){
  check(state?.position&&state?.velocity,'The trajectory ended before this boundary. Check the orbit and environment coverage.');
  const info=orbitInfo(state,forces?.inertialAxes&&forces.iau?temeRateVelocity(time,state.position):null);
  const min=mode==='advanced'?150:120;
  check(Number.isFinite(info.period)&&info.perigeeKm>=min-1e-7&&info.apogeeKm+R<=150000+1e-7,
    'Keep a bound Earth orbit with perigee ≥'+min+' km and apogee radius ≤150,000 km.');
  return info;
}

// Kepler f and g from the eccentric anomaly increment. No singular
// node or periapsis angle when a maneuver ends on a circular orbit.
function keplerArc(state,epoch){
  const {r,v,radius,axis,eCos,eSin,period}=orbitInfo(state),n=TAU/period;
  return time=>{
    const dt=(time-epoch)/1000;
    const m=n*(dt-period*Math.round(dt/period));
    let lo=m-4,hi=m+4,E=m,s,c,den;
    for(let i=0;i<52;i++){
      s=Math.sin(E);c=1-Math.cos(E);
      den=1-eCos*Math.cos(E)+eSin*s;
      const residual=E-eCos*s+eSin*c-m;
      if(Math.abs(residual)<1e-15)break;
      if(residual>0)hi=E;else lo=E;
      const next=E-residual/den;
      E=next>=lo&&next<=hi?next:(lo+hi)/2;
    }
    s=Math.sin(E);c=1-Math.cos(E);
    den=1-eCos*Math.cos(E)+eSin*s;
    const f=1-axis*c/radius,g=(m-E+s)/n;
    const fdot=-n*axis*s/(radius*den),gdot=1-c/den;
    return {position:xyz(weighted(r,f,v,g)),velocity:xyz(weighted(r,fdot,v,gdot))};
  };
}

function coastAt(state,epoch,mode,forces,massKg,event=false){
  if(mode==='advanced'){
    const settings={...forces,massKg};
    // Locating a turning point uses interpolated velocity, which is less
    // accurate than position. Limit dense-output spans on event coasts
    // only. Use identical spans for the trial burn and its accepted coast.
    if(event&&forces.iau&&forces.inertialAxes)settings.maxStepSeconds=30;
    return advancedTrajectory(state,epoch,settings);
  }
  if(mode==='j2'||mode==='j3')return zonalTrajectory(state,epoch,mode);
  return keplerArc(state,epoch);
}

function nextStop(stop,at,start,limit,initial,mode){
  const node=stop==='ascending'||stop==='descending',positive=stop==='ascending'||stop==='perigee';
  if(node)check(Math.hypot(initial.r[2]/initial.radius,initial.v[2]/norm(initial.v))>1e-10,
    'Equatorial orbits have no unique node. Choose a different stop.');
  else check(mode!=='two-body'||initial.ecc>1e-9,'A circular orbit has no unique apsis. Choose a duration or node.');
  const deadline=Math.min(limit,start+Math.ceil(initial.period*1300));
  function sample(t){
    const s=at(t);
    check(s,'No state before the requested event. Check the environment and orbit bounds.');
    const r=vec(s.position),v=vec(s.velocity);
    const sign=(node?r[2]:dot(r,v)/norm(r))*(positive?1:-1);
    return {sign,step:Math.max(100,Math.min(300000,Math.floor(35*Math.sqrt(norm(r)**3/MU))))};
  }
  // Skip a zero at the start, including an earlier event rounded to 1 ms.
  let t=start+1,previous=sample(t);
  while(t<deadline) {
    let hi=Math.min(t+previous.step,deadline);
    const next=sample(hi);
    if(previous.sign<0&&next.sign>=0) {
      while(hi-t>1){
        const mid=initial.rate?t+(hi-t)/2:Math.floor((hi+t)/2);
        if(sample(mid).sign>=0)hi=mid;else t=mid;
      }
      // A millisecond of rounding can shift a LEO burn several metres.
      // Interpolate the signed crossing inside the final bracket.
      if(initial.rate){
        const a=sample(t).sign,b=sample(hi).sign;
        const root=t+(hi-t)*(-a)/(b-a);
        // Round to the crossing side even when the nearest representable
        // UTC instant falls just short. This keeps the event state in the
        // new segment for both ascending and descending nodes.
        if(sample(root).sign>=0)hi=root;else t=root;
        for(let i=0;i<24&&hi-t>1e-6;i++){
          const mid=t+(hi-t)/2;
          if(mid===t||mid===hi)break;
          if(sample(mid).sign>=0)hi=mid;else t=mid;
        }
        return hi;
      }
      return hi;
    }
    previous=next;t=hi;
  }
  throw Error('No '+stopLabels[stop].toLowerCase()+' within the available orbit. Check the stop and pinned dates.');
}

function velocityChange(segment,info){
  const {r,v,radius}=info,axes=basis(r,v);
  const coordinate=u=>info.rate?weighted(u,1,info.rate,1):u;
  if(segment.type==='impulse')return {ric:segment.ricMps,velocity:coordinate(weighted(v,1,compose(axes,segment.ricMps),.001))};
  // Apsidal targeting removes radial velocity and preserves the plane.
  // Solve for tangential speed against osculating opposite radius.
  const target=segment.type==='transfer'?R+segment.altitudeKm:radius;
  let speed=Math.sqrt(MU/radius),iterations=0,residual=0;
  if(segment.type==='transfer'){
    let lo=0,hi=Math.SQRT2*speed;
    for(iterations=1;iterations<=60;iterations++){
      speed=(hi+lo)/2;
      residual=2/(2/radius-speed*speed/MU)-radius-target;
      if(Math.abs(residual)<=1e-8)break;
      if(residual>0)hi=speed;else lo=speed;
    }
    check(iterations<=60,'Apsis target did not converge.');
  }
  return {velocity:coordinate(axes[1].map(x=>speed*x)),ric:[-1000*dot(v,axes[0]),1000*(speed-dot(v,axes[1])),0],
    targetKm:target-R,residualM:1000*residual,iterations};
}

// Correct the starting tangential speed against the *next propagated*
// radial extremum. The osculating opposite altitude is a well scaled
// shooting variable. Recompute mass and perturbed trajectory on every trial.
function targetApsis(segment,info,state,start,limit,mode,forces,mass,exhaust,endpoint) {
  const target=segment.altitudeKm,change=target+R-info.radius;
  check(Math.abs(change)>.00001,'The target matches the current radius. Use Circularize instead.');
  const stop=change>0?'apogee':'perigee';
  let guess=target,previous,accepted;
  for(let i=1;i<=12;i++){
    check(guess>=120&&guess+R<=150000,'Apsis correction leaves the allowed orbital range.');
    const burn=velocityChange({...segment,altitudeKm:guess},info);
    const initial={position:state.position,velocity:xyz(burn.velocity)};
    const elements=checkOrbit(initial,mode,forces,start);
    const nextMass=mass*Math.exp(-norm(burn.ric)/exhaust);
    const at=coastAt(initial,start,mode,forces,nextMass,true);
    const end=nextStop(stop,at,start,limit,elements,mode);
    const achieved=norm(vec(at(end,endpoint).position))-R;
    const residual=achieved-target;
    // A small radial bias at circularization accumulates into a much
    // larger along-track error. Polish an accepted solution once, keeping
    // the original if the perturbed event search is at numerical noise.
    const polishing=!!accepted;
    if(Math.abs(residual)<=.00001&&(!accepted||Math.abs(residual*1000)<Math.abs(accepted.residualM))){
      accepted={...burn,targetKm:target,achievedKm:achieved,apsisTime:end,iterations:i,residualM:residual*1000};
    }
    if(accepted&&(!info.rate||Math.abs(residual)<=1e-8||polishing||i===12))return accepted;
    const slope=previous?(residual-previous.residual)/(guess-previous.guess):1;
    previous={guess,residual};
    guess-=residual/(slope>.05&&slope<20?slope:1);
    if(accepted&&!(guess>=120&&guess+R<=150000))return accepted;
  }
  throw Error('Next '+stop+' did not converge within 0.01 m. Review the starting orbit and target altitude.');
}

function poweredArc(segment,state,epoch,mode,forces,massKg,flow){
  const direction=unit(segment.direction);
  const burn={
    seconds:segment.seconds,
    mass:t=>massKg-flow*(t-epoch)/1000,
    apply(y,out,m){
      const ric=basis([y[0],y[1],y[2]],[y[3],y[4],y[5]]);
      const thrust=compose(ric,direction);
      const scale=segment.thrustN/(1000*m);
      for(let j=0;j<3;j++)out[j+3]+=scale*thrust[j];
    },
  };
  if(mode==='advanced')return advancedTrajectory(state,epoch,{...forces,massKg},burn);
  return solveTrajectory([...vec(state.position),...vec(state.velocity)],epoch,(ms,y,out)=>{
    zonalDerivative(y,mode,out);
    burn.apply(y,out,burn.mass(ms));
    return 1;
  },{rtol:1e-12,maxStepSeconds:10,stopSeconds:segment.seconds});
}

// A mission resolves into disjoint trajectory arcs. A query exactly at
// an instantaneous maneuver observes the post-maneuver state. Coast
// boundaries do not reset the integrator or quantize earlier ephemerides.
// Match the historical integration of saved Advanced plans without a flag.
export function usesExactIgnition(plan,forces) {
  return plan.exactIgnition??Boolean(forces?.iau&&forces?.inertialAxes);
}

export function resolveMission(initial,epoch,spec,bounds,shootingNodes,onProgress) {
  const plan=normalizeSequence(spec.sequence,spec.forces),mode=spec.propagator??'two-body';
  const program=sequenceProgram(plan);
  // Do not seed a new integration arc from the derivative of a display
  // polynomial. Advance the last fraction of a step on a private branch.
  // Older propagators and explicitly selected legacy replay retain the
  // original interpolant. A coast does not reset the main integrator.
  const precise=mode==='advanced'&&usesExactIgnition(plan,spec.forces);
  const endpoint=precise?{endpoint:true}:undefined;
  const fallback=bodyProfile(spec.attitude);
  const dry=plan.massKg-plan.propellantKg,exhaust=plan.ispSeconds*G0;
  const limit=Math.min(bounds.end,8640000000000000);
  let time=epoch,state=initial,mass=plan.massKg,dv=0;
  let elements=checkOrbit(state,mode,spec.forces,time);
  // One forward cursor inspects upcoming coast stops. It advances at most
  // once per segment, including across repeat and multiple-shooting boundaries.
  const noEvents=plan.segments.every(s=>s.type!=='coast'||s.stop==='duration');
  const ahead=program.stream();
  let examined=-1,nextEvent=false;
  const eventAfter=i=>{
    if(noEvents||mode!=='advanced'||!spec.forces?.iau||!spec.forces?.inertialAxes)return false;
    while(examined<=i){
      const {value:s,done}=ahead.next();
      if(done){examined=Infinity;nextEvent=false;break;}
      examined++;
      if(examined<=i)continue;
      if(s.type!=='coast'){nextEvent=false;break;}
      if(s.stop!=='duration'){nextEvent=true;break;}
      // Look beyond fixed-duration coasts for events in this same arc.
      i=examined;
    }
    return nextEvent;
  };
  let propagate=coastAt(state,epoch,mode,spec.forces,mass,eventAfter(-1));
  const arcs=[{start:-Infinity,propagate}],segments=[];
  let index=0;
  for(const segment of program.stream()) {
    const i=index++;
    if(onProgress&&i%Math.max(1,Math.ceil(program.estimate.count/200))===0)onProgress(i/program.estimate.count);
    const start=time,initialMassKg=mass,initialDeltaVMps=dv;
    let burn=0,details={};
    try {
      if(segment.type==='coast'){
        if(segment.stop==='custom'){
          const hit=customStop(segment,propagate,start,limit,spec.forces);
          time=hit.time;details={stopIndex:hit.stopIndex,stopResidual:hit.stopResidual,crossing:hit.crossing};
        }else time=segment.stop==='duration'?start+Math.round(segment.seconds*1000):
          nextStop(segment.stop,propagate,start,limit,elements,mode);
        check(time<=limit,'Propagation exceeds the available orbit or force tables.');
        state=propagate(time,endpoint);
      } else {
        const finiteBurn=segment.type==='finite';
        if(finiteBurn) {
          if(segment.thrustLeadSeconds){
            const coast=segments.at(-1),prepareAt=start-Math.round(1000*segment.thrustLeadSeconds);
            check(coast?.type==='coast'&&prepareAt>=coast.start,'Ignition lead must fit in the immediately preceding coast.');
            details.prepareAt=prepareAt;
          }
          const flow=segment.thrustN/exhaust;
          time+=Math.round(segment.seconds*1000);
          check(time<=limit,'The burn exceeds the available orbit or force tables.');
          mass-=flow*segment.seconds;
          check(mass>=dry-1e-10,'Insufficient propellant for the burn.');
          burn=exhaust*Math.log(initialMassKg/mass);
          const powered=poweredArc(segment,state,start,mode,spec.forces,initialMassKg,flow);
          arcs.push({start,propagate:powered});
          state=powered(time);
        } else {
          const {velocity,...info}=segment.type==='transfer'&&segment.targeting==='propagated'?
            targetApsis(segment,elements,state,time,limit,mode,spec.forces,mass,exhaust,endpoint):velocityChange(segment,elements);
          details=info;
          state={position:state.position,velocity:xyz(velocity)};
          burn=norm(info.ric);
          mass*=Math.exp(-burn/exhaust);
          check(mass>=dry-1e-10,'Insufficient propellant for the maneuver.');
        }
        dv+=burn;
        checkOrbit(state,mode,spec.forces,time);
        propagate=coastAt(state,time,mode,spec.forces,mass,eventAfter(i));
        arcs.push({start:time,propagate});
      }
      elements=checkOrbit(state,mode,spec.forces,time);
      segments.push({...segment,index:i+1,start,end:time,initialMassKg,massKg:mass,propellantKg:Math.max(0,mass-dry),
        initialDeltaVMps,deltaVMps:burn,cumulativeDeltaVMps:dv,perigeeKm:elements.perigeeKm,apogeeKm:elements.apogeeKm,
        ...details,state});
      // Multiple shooting trials alone can start the next arc at an
      // independent state. Time, fuel and cumulative Δv remain continuous.
      // The arriving state above supplies the six continuity equations.
      if(shootingNodes?.has(i)){
        state=shootingNodes.get(i);
        elements=checkOrbit(state,mode,spec.forces,time);
        propagate=coastAt(state,time,mode,spec.forces,mass,eventAfter(i));
        arcs.push({start:time,propagate});
      }
    } catch(error){throw new Error('Segment '+(i+1)+' · '+segment.name+' — '+error.message);}
  }
  // At a shared epoch, select the last boundary (all impulses applied).
  function lastStart(rows,t){
    let lo=0,hi=rows.length;
    while(lo<hi){
      const mid=lo+Math.floor((hi-lo)/2);
      if(rows[mid].start<=t)lo=mid+1;else hi=mid;
    }
    return rows[lo-1];
  }
  function propagateAt(t){
    if(!Number.isFinite(t)||t<bounds.start||t>bounds.end)return null;
    if(precise&&time===t&&segments.at(-1)?.type==='coast'&&!shootingNodes?.has(segments.length-1))
      return segments.at(-1).state;
    return lastStart(arcs,t).propagate(t);
  }
  function at(t){
    if(!Number.isFinite(t)||t<bounds.analysisStart||t>bounds.end)return null;
    let massKg=plan.massKg,deltaVMps=0,segmentIndex=0,segmentName='Initial orbit',thrustN=0;
    let attitude=fallback,attitudeEpoch=epoch,segmentUid=null,solarReference=spec.solarReference;
    const row=lastStart(segments,t);
    if(row&&t<row.end){
      segmentIndex=row.index;segmentName=row.name;segmentUid=row.uid;
      massKg=row.initialMassKg;deltaVMps=row.initialDeltaVMps;
      if(row.attitude){attitude=row.attitude;attitudeEpoch=row.start;}
      if(row.solarReference)solarReference=row.solarReference;
      if(row.type==='finite'){
        thrustN=row.thrustN;
        massKg=row.initialMassKg-thrustN*(t-row.start)/(1000*exhaust);
        deltaVMps=row.initialDeltaVMps+exhaust*Math.log(row.initialMassKg/massKg);
      }
    }else if(row){
      massKg=row.massKg;deltaVMps=row.cumulativeDeltaVMps;
    }
    if(t>=time){segmentIndex=segments.length+1;segmentName='Final coast';}
    const next=row?.type==='coast'&&segments[row.index];
    const preparing=next&&t>=next.prepareAt&&t<next.start;
    if(preparing){attitude='thrust';attitudeEpoch=next.prepareAt;}
    return {...(preparing&&{preparingIgnition:next.start}),massKg,propellantKg:Math.max(0,massKg-dry),deltaVMps,segmentIndex,segmentName,segmentUid,thrustN,...(thrustN&&row?.thrustAxis?{thrustAxis:row.thrustAxis.slice()}:{}),attitude,attitudeEpoch,...(solarReference&&{solarReference})};
  }
  // The body command lives outside the trajectory derivative. Its +Z axis is
  // the payload pointing vector, with +X as the roll reference. Freeze both
  // in the J2000 axes for a hold, independent of playback order or sampling.
  const holds=new Map();
  const ignitionHolds=new WeakMap();
  function burning(t,current){
    const row=lastStart(segments,t);
    if(row?.type!=='finite'||t>=row.end||t<row.start)return null;
    const state=current??propagateAt(t);
    if(!state?.velocity)return null;
    const ric=basis(vec(state.position),vec(state.inertialVelocity??state.velocity));
    return {row,state,ric,direction:unit(compose(ric,row.direction))};
  }
  function pointingAt(t,current,sunAt=sunVector){
    const budget=at(t);
    if(!budget)return null;
    const {attitude,attitudeEpoch}=budget;
    if(attitude==='thrust'){
      if(budget.preparingIgnition!=null){
        // Request the predicted ignition orientation early. Hold in inertial
        // axes through the last part of the coast, with no early force.
        const start=budget.preparingIgnition,row=lastStart(segments,start);
        let fixed=ignitionHolds.get(row);
        if(!fixed||fixed.provider!==sunAt){
          const q=pointingAt(start,null,sunAt);
          if(!q)return null;
          const atStart=dateAxes(start);
          fixed={provider:sunAt,primary:resolve(atStart,q.primary),reference:resolve(atStart,q.reference),reason:q.reason};
          ignitionHolds.set(row,fixed);
        }
        const now=dateAxes(t);
        return {attitude:'thrust',name:'Prepare for ignition',reason:fixed.reason,
          primary:compose(now,fixed.primary),reference:compose(now,fixed.reference)};
      }
      const active=burning(t,current);
      if(!active)return null;
      return burnAlignment(active.row,active.direction,active.ric,t,active.state,budget.solarReference,sunAt);
    }
    if(attitude==='inertial'){
      if(!holds.has(attitudeEpoch)){
        const entry=propagateAt(attitudeEpoch);
        if(!entry)return null;
        const [radial,along]=basis(vec(entry.position),vec(entry.inertialVelocity??entry.velocity)),axes=dateAxes(attitudeEpoch);
        holds.set(attitudeEpoch,[radial.map(x=>-x),along].map(v=>axes.map(axis=>dot(axis,v))));
      }
      const axes=dateAxes(t),[primary,reference]=holds.get(attitudeEpoch).map(v=>unit(compose(axes,v)));
      return {attitude,primary,reference};
    }
    const state=current??propagateAt(t);
    if(!state)return null;
    return profileAt(attitude,t,state,sunAt,spec.forces,propagateAt,engineeringKinds.has(attitude)?{...budget,vehicle:spec}:budget);
  }
  // Preparation is inside the preceding coast. Emit its knot before
  // ignition so one-way integration and derivative readers see it in time.
  function boundaries(){
    const knots=[];
    for(const row of segments){
      if(row.prepareAt!=null&&knots.at(-1)!==row.prepareAt)knots.push(row.prepareAt);
      if(knots.at(-1)!==row.start)knots.push(row.start);
    }
    if(segments.length&&knots.at(-1)!==time)knots.push(time);
    return knots;
  }
  return {segments,initial,end:time,propagate:propagateAt,at,pointingAt,burning,boundaries};
}
