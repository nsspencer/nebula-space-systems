// GeographicLib performs the inverse, direct and polygon calculations in
// metres. Graphics positions and the public survey results use km.
import geo from './geographiclib-geodesic.mjs';
const earth=geo.Geodesic.WGS84,rad=Math.PI/180,a=earth.a/1000,b2=(1-earth.f)**2;
export function surfaceVertex(latitude,longitude){
  if(!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180)
    throw Error('Use latitude from −90 to 90 and longitude from −180 to 180 degrees.');
  const phi=latitude*rad,lambda=longitude*rad,c=Math.cos(phi),s=Math.sin(phi);
  const n=a/Math.hypot(c,Math.sqrt(b2)*s);
  return [n*c*Math.cos(lambda),n*c*Math.sin(lambda),n*b2*s];
}
// Radial projection onto WGS84, as used by the surface vertex editor.
export function surfaceCoordinates(point){
  if(!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite)||Math.hypot(...point)<1e-8)
    throw Error('Use a nonzero ECEF vector in km for each surface point.');
  const [x,y,z]=point;
  return [Math.atan2(z,Math.hypot(x,y)*b2)/rad,Math.atan2(y,x)/rad];
}
export function surfaceMidpoint(p,q){
  const line=earth.InverseLine(...surfaceCoordinates(p),...surfaceCoordinates(q));
  const {lat2,lon2}=line.Position(line.s13/2);
  return surfaceVertex(lat2,lon2);
}
const bearing=az=>(az+360)%360;
export function measureSurface({vertices,closed=false}){
  if(typeof closed!=='boolean'||!Array.isArray(vertices)||vertices.length<(closed?3:2))
    throw Error('Supply two ECEF points for a line or at least three for a closed outline.');
  const coordinates=vertices.map(surfaceCoordinates),legs=[];
  const polygon=earth.Polygon(!closed);
  for(const p of coordinates)polygon.AddPoint(...p);
  for(let i=0;i<coordinates.length-(closed?0:1);i++){
    const j=(i+1)%coordinates.length;
    const {s12,azi1,azi2}=earth.Inverse(...coordinates[i],...coordinates[j]);
    if(Math.abs(coordinates[i][0]+coordinates[j][0])<1e-11&&
      (Math.abs(coordinates[i][0])===90||Math.abs(Math.abs(coordinates[i][1]-coordinates[j][1])-180)<1e-11))
      throw Error('Add an intermediate point between antipodal surface vertices.');
    legs.push({from:i,to:j,distanceKm:s12/1000,initialBearingDeg:s12?bearing(azi1):null,finalBearingDeg:s12?bearing(azi2):null});
  }
  const {perimeter,area}=polygon.Compute(false,true);
  return {closed,coordinates,legs,lengthKm:perimeter/1000,areaKm2:closed?Math.abs(area)/1e6:null,signedAreaKm2:closed?area/1e6:null};
}
export const surveyUnits=Object.freeze({km:1,m:1000,nmi:1/1.852});
export function surveyText(report,{measure='both',measureUnit='km',measureDigits=2}={}){
  const factor=surveyUnits[measureUnit],text=[];
  if(measure==='both'||measure==='length')text.push((report.lengthKm*factor).toFixed(measureDigits)+' '+measureUnit);
  if(report.closed&&(measure==='area'||measure==='both'))text.push((report.areaKm2*factor**2).toFixed(measureDigits)+' '+measureUnit+'²');
  return text.join(' · ');
}
export function surveyCSV(report){
  const rows=[['from','to','lat1_deg','lon1_deg','lat2_deg','lon2_deg','distance_km','initial_bearing_deg','final_bearing_deg','cumulative_km','area_km2','signed_area_km2']];
  let sum=0;
  for(const {from,to,distanceKm,initialBearingDeg,finalBearingDeg} of report.legs){
    sum+=distanceKm;
    const last=rows.length===report.legs.length;
    rows.push([from+1,to+1,...report.coordinates[from],...report.coordinates[to],distanceKm,initialBearingDeg,finalBearingDeg,
      last?report.lengthKm:sum,last?report.areaKm2:null,last?report.signedAreaKm2:null]);
  }
  return rows.map(row=>row.join(',')).join('\r\n')+'\r\n';
}

// Recompute distance and initial bearing from each rendered vertex. The
// nominal radius and the actual sampled distance remain separate columns.
export function rangeCSV({time,base,primitives}){
  if(base?.kind!=='range'||!Number.isSafeInteger(time)||!primitives?.length)
    throw Error('Inspect a visible ground range at a valid UTC instant first.');
  const utc=new Date(time).toISOString();
  const rows=['utc,stroke,kind,vertex,break_before,center_lat_deg,center_lon_deg,nominal_radius_km,distance_km,initial_bearing_deg,latitude_deg,longitude_deg,x_km,y_km,z_km'];
  for(const [i,{center,radiusKm,points,breaks}] of primitives.entries()){
    if(!Array.isArray(center)||center.length!==2||!center.every(Number.isFinite)||radiusKm!=null&&!Number.isFinite(radiusKm))
      throw Error('Invalid ground range stroke.');
    const split=new Set(breaks);
    let previous;
    for(const [j,point] of points.entries()){
      const [lat,lon]=surfaceCoordinates(point);
      const {s12,azi1}=earth.Inverse(...center,lat,lon);
      const restart=!j||split.has(j)||Math.abs(lon-previous)>180;
      rows.push([utc,i+1,radiusKm==null?'side':'arc',j+1,+restart,...center,radiusKm??'',s12/1000,
        s12>1e-6?bearing(azi1):'',lat,lon,...point].join(','));
      previous=lon;
    }
  }
  return rows.join('\r\n')+'\r\n';
}

// Cache only the active vertex list. Camera motion, time, label formatting
// and Workbench color changes need no new inverse solutions. Mutating a
// coordinate in place must also invalidate a previously rendered path.
const paths=new WeakMap();

// Use the foot of the ellipsoid normal. A radial projection of a high
// spacecraft can miss this location by kilometres.
function nadirCoordinates([x,y,z]){
  const p=Math.hypot(x,y);
  if(!Number.isFinite(p)||!Number.isFinite(z)||Math.hypot(p,z)<1e-6)return null;
  if(p<1e-6)return [Math.sign(z)*90,0];
  let lat=Math.atan2(z,p*b2);
  for(let i=0;i<10;i++){
    const s=Math.sin(lat),n=a/Math.sqrt(1-(1-b2)*s*s);
    const next=Math.atan2(z+(1-b2)*n*s,p);
    if(Math.abs(next-lat)<1e-15)break;
    lat=next;
  }
  return [lat/rad,Math.atan2(y,x)/rad];
}

function rangeArc(center,km,start,sweep){
  const points=[],breaks=new Set(),end=start+sweep,sign=Math.sign(sweep);
  const point=az=>{
    const {lat2,lon2}=earth.Direct(...center,az,km*1000,geo.Geodesic.LATITUDE|geo.Geodesic.LONGITUDE);
    return [lat2,lon2];
  };
  const push=v=>points.push(surfaceVertex(...v));
  // Include meridians exactly. Refine both in physical distance and in
  // longitude so even an arc just missing the pole wraps on the map.
  function segment(a,p,b,q){
    const dl=Math.abs(q[1]-p[1]);
    if(Math.min(dl,360-dl)>1&&Math.abs(b-a)>1e-10){
      const m=(a+b)/2,r=point(m);
      segment(a,p,m,r);segment(m,r,b,q);
    }else push(q);
  }
  const cuts=[start];
  for(let az=(Math.floor(sign*start/90)+1)*90;az<sign*end;az+=90)cuts.push(sign*az);
  cuts.push(end);
  let p=point(start);
  for(let i=1;i<cuts.length;i++){
    const a=cuts[i-1],b=cuts[i];
    const count=Math.max(1,Math.ceil(Math.abs(b-a)*Math.max(.5,km*rad/40)));
    // A circle tangent to a pole approaches and leaves it on opposite
    // meridians. Start a new map stroke there, never across the top edge.
    if(Math.abs(p[0])>90-1e-11){
      if(points.length)breaks.add(points.length);
      p=[Math.sign(p[0])*90,point(a+sign*Math.min(1e-5,Math.abs(b-a)/2))[1]];
      push(p);
    }else if(!points.length)push(p);
    let prev=a;
    for(let j=1;j<=count;j++){
      const az=j===count?b:a+(b-a)*j/count;
      let q=point(az);
      if(Math.abs(q[0])>90-1e-11)q=[Math.sign(q[0])*90,point(az-sign*Math.min(1e-5,Math.abs(b-a)/2))[1]];
      segment(prev,p,az,q);prev=az;p=q;
    }
  }
  return {points,breaks,radiusKm:km};
}

// A style evaluation copies the outer object, retaining its range options.
// Cache only the last position per authored guide, independent of ink.
const rings=new WeakMap();
export function groundRanges(origin,km,range){
  const center=nadirCoordinates(origin);
  if(!center)return [];
  const {levels,startDeg,sweepDeg,edges}=range;
  const old=rings.get(range);
  if(old&&old.km===km&&old.startDeg===startDeg&&old.sweepDeg===sweepDeg&&old.edges===edges&&
    levels.length===old.levels.length&&levels.every((v,i)=>v===old.levels[i])&&
    center.every((v,i)=>Math.abs(v-old.center[i])<1e-12))return old.lines;
  const lines=[...levels,100].map(percent=>({...rangeArc(center,km*(percent/100),startDeg,sweepDeg),center}));
  if(edges&&Math.abs(sweepDeg)<360){
    const start=surfaceVertex(...center),rim=lines.at(-1).points;
    for(const [bearingDeg,end] of [[startDeg,rim[0]],[startDeg+sweepDeg,rim.at(-1)]]){
      const {points,breaks}=surfacePath([start,end],false);
      lines.push({points,breaks,center,bearingDeg});
    }
  }
  rings.set(range,{km,startDeg,sweepDeg,edges,levels:levels.slice(),center,lines});
  return lines;
}
export function surfacePath(vertices,closed){
  const old=paths.get(vertices);
  if(old&&old.closed===closed&&old.xyz.length===vertices.length&&
    vertices.every((p,i)=>p.every((v,j)=>v===old.xyz[i][j])))return old;
  const report=measureSurface({vertices,closed}),points=[],breaks=new Set();
  const add=(lat,lon)=>points.push(surfaceVertex(lat,lon));
  add(...report.coordinates[0]);
  for(const {from,to,distanceKm} of report.legs){
    let p=report.coordinates[from],q=report.coordinates[to];
    if(!distanceKm){add(...q);continue;}
    // An explicit pole vertex may join two different meridians. At the
    // pole alone longitude is arbitrary, so take it from the leg interior.
    if(Math.abs(p[0])===90){
      p=[p[0],q[1]];
      if(points.length===1)points[0]=surfaceVertex(...p);
      else{breaks.add(points.length);add(...p);}
    }
    if(Math.abs(q[0])===90)q=[q[0],p[1]];
    // A meridian that runs through a pole has two map longitudes at
    // the same physical point. End and restart there, avoiding a seam.
    const meridian=Math.abs(Math.abs(p[1]-q[1])-180)<1e-10;
    if(distanceKm<=40&&Math.min(Math.abs(p[1]-q[1]),360-Math.abs(p[1]-q[1]))<=1){
      add(...q);continue;
    }
    const line=earth.InverseLine(...p,...q);
    const pole=meridian&&Math.abs(p[0])<90&&Math.abs(q[0])<90&&
      Math.abs(Math.sin(line.azi1*rad))<1e-12?(Math.abs(line.azi1)<90?90:-90):0;
    function section(s0,s1,start,end,depth=0){
      // Refine near high-latitude turns as well as on long ground legs.
      const dl=Math.abs(end[1]-start[1]);
      if(s1-s0>40000||Math.min(dl,360-dl)>1&&s1-s0>1&&depth<32){
        const s=(s0+s1)/2,{lat2,lon2}=line.Position(s),m=[lat2,lon2];
        section(s0,s,start,m,depth+1);section(s,s1,m,end,depth+1);
      }else add(...end);
    }
    if(pole){
      const s=earth.Inverse(...p,pole,p[1]).s12;
      section(0,s,p,[pole,p[1]]);
      breaks.add(points.length);add(pole,q[1]);
      section(s,line.s13,[pole,q[1]],q);
    }else section(0,line.s13,p,q);
  }
  const result={points,breaks,report,closed,xyz:vertices.map(p=>p.slice())};
  paths.set(vertices,result);
  return result;
}
