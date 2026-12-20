// Stop conditions and target schema shared by propagation and the corrector.
import {EARTH_RADIUS_KM as R,EARTH_MU as MU} from './zonal.mjs';
import {sunVector,temeRateVelocity} from './forces.mjs';
import {compileScalar} from './component-math.mjs';

const check=(ok,text)=>{if(!ok)throw Error(text);};
const degrees=180/Math.PI;
export const mod=(n,k)=>((n%k)+k)%k;
export const relativeComponents=['dx','dy','dz','dvx','dvy','dvz'];
export const linkedKey=key=>relativeComponents.includes(key)||key==='rangeKm'||key==='relativeSpeed';
export const goalFields={
  altitudeKm:['Radial altitude','km',.01],inclination:['Inclination','°',.001],
  ltan:['Local solar time at ascending node','h',.001,24],raan:['Ascending node RA','°',.001,360],
  perigeeKm:['Perigee altitude','km',.01],apogeeKm:['Apogee altitude','km',.01],
  axisKm:['Semi-major axis','km',.01],eccentricity:['Eccentricity','1',.00001],
  latitude:['Geocentric latitude','°',.001],speed:['Speed','km/s',.00001],
  radialSpeed:['Radial speed','km/s',.00001],elapsed:['Elapsed mission time','s',.01],
  deltaV:['Cumulative Δv','m/s',.01],fuel:['Remaining propellant','kg',.001],
  dx:['Relative X','km',.001],dy:['Relative Y','km',.001],dz:['Relative Z','km',.001],
  dvx:['Relative Vx','km/s',.000001],dvy:['Relative Vy','km/s',.000001],dvz:['Relative Vz','km/s',.000001],
  rangeKm:['Separation','km',.001],relativeSpeed:['Relative speed','km/s',.000001],
};
export function measures(state,time,forces,solar=true){
  const {x,y,z}=state.position;
  const rate=forces?.inertialAxes&&forces.iau?temeRateVelocity(time,state.position):[0,0,0];
  const vx=state.velocity.x-rate[0],vy=state.velocity.y-rate[1],vz=state.velocity.z-rate[2];
  const radius=Math.hypot(x,y,z),speed=Math.hypot(vx,vy,vz),rv=x*vx+y*vy+z*vz;
  const hx=y*vz-z*vy,hy=z*vx-x*vz,hz=x*vy-y*vx,hxy=Math.hypot(hx,hy);
  const inclination=Math.atan2(hxy,hz)*degrees;
  const raan=hxy>1e-10*Math.hypot(hxy,hz)?mod(Math.atan2(hx,-hy)*degrees,360):NaN;
  const axisKm=1/(2/radius-speed*speed/MU);
  const eccentricity=Math.hypot(1-radius/axisKm,rv/Math.sqrt(MU*axisKm));
  const s=solar?sunVector(time):null;
  return {x,y,z,vx,vy,vz,speed,radialSpeed:rv/radius,altitudeKm:radius-R,
    latitude:Math.asin(z/radius)*degrees,inclination,raan,axisKm,eccentricity,
    perigeeKm:axisKm*(1-eccentricity)-R,apogeeKm:axisKm*(1+eccentricity)-R,
    ltan:s?mod(12+(raan-Math.atan2(s.y,s.x)*degrees)/15,24):NaN};
}

// A search step brackets signed crossings. Resolve every candidate in a
// bracket before choosing the first one, regardless of the list order.
export const stopVariables=['altitudeKm','latitude','radialSpeed','speed','inclination','eccentricity','perigeeKm','apogeeKm','axisKm','x','y','z','vx','vy','vz'];
export function normalizeStops(item){
  const {stops,maxSeconds=86400,stepSeconds=30}=item;
  check(Array.isArray(stops)&&stops.length,'Define at least one stopping condition.');
  check(Number.isFinite(stepSeconds)&&stepSeconds>=.1&&stepSeconds<=600,'Search step must be 0.1 to 600 seconds.');
  check(Number.isFinite(maxSeconds)&&maxSeconds>=.001&&maxSeconds<=Number.MAX_SAFE_INTEGER/1000,
    'Choose a positive search horizon in seconds.');
  return {maxSeconds,stepSeconds,stops:stops.map(({formula,target,direction='either'},i)=>{
    check(Number.isFinite(target)&&['either','increasing','decreasing'].includes(direction),'Check target and direction for stop '+(i+1)+'.');
    try{compileScalar(formula,stopVariables);}catch(error){throw Error('Stop '+(i+1)+' · '+error.message);}
    return {formula,target,direction};
  })};
}
export function customStop(segment,at,start,limit,forces){
  const {stops,maxSeconds,stepSeconds}=segment,deadline=Math.min(start+maxSeconds*1000,limit);
  const rules=stops.map(stop=>compileScalar(stop.formula,stopVariables));
  function sample(t){
    const state=at(t);
    check(state,'Missing state while searching for a stop. Check the available orbit and force data.');
    const x={...measures(state,t,forces,false),t:(t-start)/1000};
    return rules.map((fn,i)=>{
      const value=fn(x);
      check(Number.isFinite(value)&&Number.isFinite(value-stops[i].target),'Stop '+(i+1)+' is undefined at '+x.t.toFixed(3)+' s.');
      return value-stops[i].target;
    });
  }
  let t=start,values=sample(t);
  while(t<deadline){
    const end=Math.min(deadline,t+stepSeconds*1000),next=sample(end);
    let hit;
    for(const [i,stop] of stops.entries()){
      const direction=values[i]<0&&next[i]>=0?1:values[i]>0&&next[i]<=0?-1:0;
      if(!direction||stop.direction==='increasing'&&direction<0||stop.direction==='decreasing'&&direction>0)continue;
      let lo=t,hi=end;
      for(let n=0;n<50&&hi-lo>.0005;n++){
        const mid=lo+(hi-lo)/2;
        if(mid===hi||mid===lo)break;
        if(direction*sample(mid)[i]>=0)hi=mid;else lo=mid;
      }
      if(!hit||hi<hit.time)hit={time:hi,stopIndex:i+1,stopResidual:sample(hi)[i],crossing:direction>0?'increasing':'decreasing'};
    }
    if(hit)return hit;
    t=end;values=next;
  }
  throw Error('No stop crossed in '+((deadline-start)/1000)+' s. Review direction, horizon, step and available orbit.');
}

export function normalizeTargeting(data){
  const {controls,goals,iterations=12}=data;
  check(Array.isArray(controls)&&controls.length>=1,'Choose at least one independent control.');
  check(Array.isArray(goals)&&goals.length>=1,'Choose at least one goal.');
  check(Number.isSafeInteger(iterations)&&iterations>=1,'Allow a positive whole number of iterations.');
  const keys=new Set();
  const result={iterations,controls:controls.map(({key,min,max,step})=>{
    check(typeof key==='string'&&/^(?:perigeeKm|apogeeKm|semiMajorAxisKm|eccentricity|inclination|raan|argument|anomaly|(?:positionKm|velocityKmS)[012]|seq\d+_(?:seconds|thrustN|altitudeKm|(?:direction|ricMps)[012]))$/.test(key),
      'Choose an orbit or segment input.');
    check(!keys.has(key),'Choose each control once.');keys.add(key);
    check([min,max,step,max-min].every(Number.isFinite)&&min<max&&step>0&&step<=max-min,
      key+' needs increasing bounds and a positive perturbation no larger than the range.');
    return {key,min,max,step};
  }),goals:goals.map(({key,target,tolerance,uid})=>{
    check(Object.hasOwn(goalFields,key)&&[target,tolerance].every(Number.isFinite)&&tolerance>0,
      'Choose a goal, a finite target and a positive tolerance.');
    if(uid!=null)check(Number.isSafeInteger(uid)&&uid>0,'Choose a valid segment for the goal.');
    const period=goalFields[key][3];
    check(!period||target>=0&&target<period,'Enter '+key+' from 0 up to but excluding '+period+'.');
    return {key,target,tolerance,...(uid==null?{}:{uid})};
  })};
  if(data.name){
    check(typeof data.name==='string'&&!/[\r\n]/.test(data.name),'Choose a single-line profile name.');
    result.name=data.name.trim();
  }
  if(data.referenceId){
    check(typeof data.referenceId==='string'&&data.referenceId.trim(),'Select a reference spacecraft.');
    result.referenceId=data.referenceId;
  }
  if(data.paths!=null){
    check(Array.isArray(data.paths),'Use a list of path constraints.');
    result.paths=data.paths.map(({key,relation,limit,tolerance,stepSeconds,uid})=>{
      check(Object.hasOwn(goalFields,key)&&!goalFields[key][3]&&['min','max'].includes(relation),
        'Select a path measurement and a minimum or maximum.');
      check([limit,tolerance,stepSeconds].every(Number.isFinite)&&tolerance>0&&stepSeconds>=.001,
        'Use a finite limit, positive tolerance and sampling interval of at least one millisecond.');
      if(uid!=null)check(Number.isSafeInteger(uid)&&uid>0,'Choose a valid path segment.');
      return {key,relation,limit,tolerance,stepSeconds,...(uid==null?{}:{uid})};
    });
  }
  if(data.shooting!=null){
    const {uids,positionKm=.0001,velocityKmS=1e-7}=data.shooting;
    check(Array.isArray(uids)&&uids.length&&new Set(uids).size===uids.length&&uids.every(id=>Number.isSafeInteger(id)&&id>0),
      'Choose at least one distinct interior shooting boundary.');
    check([positionKm,velocityKmS].every(v=>Number.isFinite(v)&&v>0),'Enter positive continuity tolerances.');
    result.shooting={uids,positionKm,velocityKmS};
  }
  check(result.referenceId||![...goals,...(result.paths??[])].some(g=>linkedKey(g.key)),'Choose a reference spacecraft for relative goals.');
  return result;
}
