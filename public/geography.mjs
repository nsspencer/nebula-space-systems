// Locations use WGS84 geodetic degrees, ellipsoid heights in km, UTC ms.
// Route interpolation follows the shorter great-circle arc in geodetic
// coordinates, with linear height. Waypoints are [lon, lat, km, utcMs].
export const geoKinds={route:'Moving route',area:'Area target',line:'Line target',volume:'Time-varying volume'};
const rad=Math.PI/180;
const wrap=x=>x-360*Math.floor((x+180)/360);
const norm=v=>Math.hypot(...v);
function direction([x,y]){
  const c=Math.cos(y*rad);
  return [c*Math.cos(x*rad),c*Math.sin(x*rad),Math.sin(y*rad)];
}
function place(v,h=0){
  return {longitude:Math.atan2(v[1],v[0])/rad,latitude:Math.atan2(v[2],Math.hypot(v[0],v[1]))/rad,heightKm:h};
}
function check(value,message){if(!value)throw Error(message);}
function valid(t){return Number.isSafeInteger(t)&&Math.abs(t)<=8640000000000000;}
export function normalizeGeometry(value){
  const {kind,vertices,limits=[]}=value??{};
  check(Object.hasOwn(geoKinds,kind),'Choose a route, line, region or volume.');
  const route=kind==='route',polygon=kind==='area'||kind==='volume',min=polygon?3:2;
  const max=polygon?256:route?Infinity:20000;
  check(Array.isArray(vertices)&&vertices.length>=min&&vertices.length<=max,'Use '+min+' to '+max+' vertices for this object.');
  const rows=vertices.map((v,i)=>{
    check(Array.isArray(v)&&v.length>=(route?4:2)&&v.length<=(route?4:3)&&v.every(Number.isFinite)&&
      Math.abs(v[0])<=180&&Math.abs(v[1])<=90,'Check longitude, latitude and height on vertex '+(i+1)+'.');
    if(route){
      check(valid(v[3])&&(!i||v[3]>vertices[i-1][3]),'Route times must be in increasing UTC order.');
      if(i)check(norm(direction(v).map((x,j)=>x+direction(vertices[i-1])[j]))>1e-7,'Split antipodal route legs with a waypoint.');
    }
    return [...v];
  });
  if(polygon){
    let x=rows.at(-1)[0],y=rows.at(-1)[1],area=0;
    for(const [lon,lat] of rows){
      area+=wrap(lon-x)*(lat+y);x=lon;y=lat;
    }
    check(Math.abs(area)>1e-12,'Use three or more non-collinear vertices.');
  }
  if(route){
    const {attitude=[],gaps=[],mountM=[0,0,0]}=value;
    check(Array.isArray(attitude)&&Array.isArray(gaps),'Supply arrays of attitude samples and data gaps.');
    check(Array.isArray(mountM)&&mountM.length===3&&mountM.every(Number.isFinite),'Use forward, right and up offsets in metres.');
    const result={kind,vertices:rows};
    if(mountM.some(Boolean))result.mountM=mountM.slice();
    if(attitude.length)result.attitude=attitude.map((v,i)=>{
      check(Array.isArray(v)&&v.length===4&&valid(v[0])&&v.every(Number.isFinite)&&(!i||v[0]>attitude[i-1][0])&&
        Math.abs(v[1])<=360&&Math.abs(v[2])<=90&&Math.abs(v[3])<=180,
        'Check UTC order, heading (±360°), pitch (±90°) and roll (±180°) at attitude row '+(i+1)+'.');
      return v.slice();
    });
    if(gaps.length)result.gaps=gaps.map((v,i)=>{
      check(Array.isArray(v)&&v.length===2&&v.every(valid)&&v[0]<v[1]&&v[0]>=rows[0][3]&&v[1]<=rows.at(-1)[3]&&
        (!i||v[0]>=gaps[i-1][1]),'Use ordered, nonoverlapping gap intervals within the waypoint span. Check gap '+(i+1)+'.');
      return v.slice();
    });
    return result;
  }
  if(kind!=='volume')return {kind,vertices:rows};
  check(Array.isArray(limits)&&limits.length>=2&&limits.length<=20000,'Enter lower and upper heights at two or more UTC times.');
  const bands=limits.map((v,i)=>{
    check(Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)&&valid(v[0])&&(!i||v[0]>limits[i-1][0])&&v[1]<v[2],
      'Use ordered UTC times, floor and ceiling in km.');
    return [...v];
  });
  return {kind,vertices:rows,limits:bands};
}

export function normalizeEnvironment(value){
  const {source,start,end,terrainKm=null,cloudPct=null}=value??{};
  check(typeof source==='string'&&source.trim()&&source.length<=160&&valid(start)&&valid(end)&&start<end,
    'Give the environmental data a source and a valid UTC interval.');
  check(terrainKm!=null||cloudPct!=null,'Enter terrain elevation or cloud fraction.');
  check(terrainKm===null||Number.isFinite(terrainKm)&&terrainKm>=-12&&terrainKm<=12,'Enter terrain height in km.');
  check(cloudPct===null||Number.isFinite(cloudPct)&&cloudPct>=0&&cloudPct<=100,'Cloud fraction must be 0–100%.');
  return {source:source.trim(),start,end,terrainKm,cloudPct};
}
export function environmentAt(point,t){
  const e=point.environment;
  return e&&e.start<=t&&t<e.end?e:null;
}

export function geoAnchor(geometry){
  const v=geometry.vertices;
  if(geometry.kind==='route')return {longitude:v[0][0],latitude:v[0][1],heightKm:v[0][2]};
  const total=[0,0,0];
  for(const row of v)direction(row).forEach((n,i)=>total[i]+=n);
  check(norm(total)>1e-8,'Split this feature into smaller regions with unique reference directions.');
  return place(total,v.reduce((s,row)=>s+(row[2]??0),0)/v.length);
}
function pair(rows,t,col){
  if(t<rows[0][col]||t>rows.at(-1)[col])return null;
  let lo=0,hi=rows.length-1;
  while(hi-lo>1){
    const mid=(lo+hi)>>1;
    if(rows[mid][col]<=t)lo=mid;else hi=mid;
  }
  const a=rows[lo],b=rows[hi];
  return [a,b,(t-a[col])/(b[col]-a[col])];
}
export function volumeAt(geometry,time){
  const seg=pair(geometry.limits,time,0);
  if(!seg)return null;
  const [a,b,f]=seg;
  return [a[1]+f*(b[1]-a[1]),a[2]+f*(b[2]-a[2])];
}
export function interpolatePlace(a,b,f){
  const u=direction(a),v=direction(b),theta=2*Math.asin(Math.min(1,norm(u.map((x,i)=>x-v[i]))/2));
  const m=theta<1e-8?1-f:Math.sin((1-f)*theta)/Math.sin(theta);
  const n=theta<1e-8?f:Math.sin(f*theta)/Math.sin(theta);
  return place(u.map((x,i)=>m*x+n*v[i]),(a[2]??0)*(1-f)+(b[2]??0)*f);
}
export function locationAt(point,time){
  const g=point.geometry;
  if(g?.kind!=='route')return point;
  if(routeGap(g,time))return null;
  const seg=pair(g.vertices,time,3);
  return seg?interpolatePlace(...seg):null;
}
function gapIndex(rows,t){
  let lo=0,hi=rows.length;
  while(lo<hi){const mid=Math.floor((hi+lo)/2);if(rows[mid][1]<=t)lo=mid+1;else hi=mid;}
  return lo;
}
export function routeGap(g,t){
  if(!g.gaps)return false;
  const gap=g.gaps[gapIndex(g.gaps,t)];
  return !!gap&&gap[0]<=t;
}
export function routeBreaks(g){
  return g?.kind==='route'?[...new Set([...g.vertices.map(v=>v[3]),...(g.gaps??[]).flat(),
    ...(g.attitude??[]).map(v=>v[0])])].sort((a,b)=>a-b):[];
}
export function routeWindows(g,start,end,mounted=false){
  if(g?.kind!=='route')return [{start,end}];
  const a=mounted&&g.attitude?.length>1?g.attitude:null;
  let t=Math.max(start,g.vertices[0][3],a?a[0][0]:-Infinity);
  const stop=Math.min(end,g.vertices.at(-1)[3],a?a.at(-1)[0]:Infinity);
  const out=[];
  for(const [x,y] of g.gaps??[]){
    if(t>=stop||x>=stop)break;
    if(x>t)out.push({start:t,end:x});
    t=Math.max(t,y);
  }
  if(t<stop)out.push({start:t,end:stop});
  return out;
}
// Heading clockwise from true north. Positive pitch lifts the bow/nose.
// Positive roll lowers the starboard side. Columns form right-handed FRD.
export function platformAxes(site,g,t){
  const samples=g.attitude;
  let angles=[0,0,0];
  if(samples?.length===1)angles=samples[0].slice(1);
  else if(samples?.length){
    const arc=pair(samples,t,0);if(!arc)return null;
    const [a,b,f]=arc;
    angles=[1,2,3].map(i=>a[i]+f*(i===2?b[i]-a[i]:wrap(b[i]-a[i])));
  }
  const [yaw,pitch,roll]=angles.map(v=>v*rad);
  const {latitude:l,longitude:m}=site;
  const north=[-Math.sin(l)*Math.cos(m),-Math.sin(l)*Math.sin(m),Math.cos(l)];
  const east=[-Math.sin(m),Math.cos(m),0];
  const up=[Math.cos(l)*Math.cos(m),Math.cos(l)*Math.sin(m),Math.sin(l)];
  const rot=(a,b,q)=>a.map((v,i)=>v*Math.cos(q)+b[i]*Math.sin(q));
  const forward=rot(north,east,yaw),right=rot(east,north,-yaw);
  const vertical=rot(up,forward,-pitch);
  return [rot(forward,up,pitch),rot(right,vertical,-roll),rot(vertical,right,roll).map(x=>-x)];
}
const asSite=pt=>({latitude:pt.latitude*rad,longitude:pt.longitude*rad,height:pt.heightKm});
const xyz=['x','y','z'];
// Keep the full WGS84 flattening for a moving phase centre. The rounded
// polar radius in satellite.js creates tens of micrometres of deck error.
export function geodeticWGS84({longitude:l,latitude:b,height:h}){
  const f=1/298.257223563,e=f*(2-f),n=6378.137/Math.sqrt(1-e*Math.sin(b)**2),r=(n+h)*Math.cos(b);
  return {x:r*Math.cos(l),y:r*Math.sin(l),z:(n*(1-e)+h)*Math.sin(b)};
}
export function movingStation(point,t,lib,mounted=false){
  const g=point.geometry,center=locationAt(point,t);
  if(!center)return null;
  const site=asSite(center),body=platformAxes(site,g,t);
  if(!body&&mounted)return null;
  const offset=mounted&&g.mountM;
  const position=(s,time,axes)=>{
    const q=geodeticWGS84(s);
    if(offset){
      const basis=axes??platformAxes(s,g,time);
      for(const [i,key] of xyz.entries())q[key]+=.001*(basis[0][i]*offset[0]+basis[1][i]*offset[1]-basis[2][i]*offset[2]);
    }
    return q;
  };
  const fixed=position(site,t,body);
  const [a,b]=pair(g.vertices,t,3);
  let lo=a[3],hi=b[3];
  if(g.gaps){
    const i=gapIndex(g.gaps,t);
    if(i)lo=Math.max(lo,g.gaps[i-1][1]);
    if(g.gaps[i])hi=Math.min(hi,g.gaps[i][0]);
  }
  if(offset&&g.attitude?.length>1){
    const [a,b]=pair(g.attitude,t,0);lo=Math.max(lo,a[0]);hi=Math.min(hi,b[0]);
  }
  // Never differentiate through an outage or turn. Hold the final incoming
  // derivative at the final endpoint. A lone valid instant has no velocity.
  const delta=Math.min(250,(hi-lo)*.01);
  const sample=time=>position(asSite(interpolatePlace(a,b,(time-a[3])/(b[3]-a[3]))),time);
  const left=Math.max(lo,t-delta),right=Math.min(hi,t+delta);
  if(!(right>left))return null;
  const prev=sample(left),next=sample(right);
  const rate=xyz.map(k=>(next[k]-prev[k])*1000/(right-left));
  return {site,fixed,rate,body};
}

// Distance to a polygon edge or line segment in a tangent-plane metric.
// The sign uses straight edges in unwrapped lon/lat as in the grid solver.
export function regionMargin(geometry,location,time){
  const {vertices,kind}=geometry;
  if(kind==='route')return null;
  const {latitude,longitude,heightKm=0}=location;
  const scale=Math.max(1e-9,Math.cos(latitude*rad));
  let [x0,y0]=kind==='line'?vertices[0]:vertices.at(-1);
  let inside=false,dist=Infinity;
  for(const [x1,y1] of vertices){
    const dx=wrap(x1-x0),dy=y1-y0;
    const x=wrap(longitude-(x0+dx/2))+dx/2,y=latitude-y0;
    const k=(dx*dx*scale*scale+dy*dy);
    const u=k?Math.max(0,Math.min(1,(x*dx*scale*scale+y*dy)/k)):0;
    dist=Math.min(dist,Math.hypot((x-dx*u)*scale,y-dy*u));
    x0=x1;y0=y1;
  }
  // Cast one ray in the same longitude chart as the entire ring.
  let left=vertices[0][0],right=left,x=left;
  const ring=vertices.map(([lon,lat])=>{
    x+=wrap(lon-x);left=Math.min(left,x);right=Math.max(right,x);return [x,lat];
  });
  const px=longitude+360*Math.round(((left+right)/2-longitude)/360);
  let [x2,y2]=ring.at(-1);
  for(const [x1,y1] of ring){
    if((y2>latitude)!==(y1>latitude)&&px<(x1-x2)*(latitude-y2)/(y1-y2)+x2)inside=!inside;
    x2=x1;y2=y1;
  }
  const horizontal=dist*rad*6371*(inside&&kind!=='line'?1:-1);
  if(kind!=='volume')return horizontal;
  const bounds=volumeAt(geometry,time);
  return bounds?Math.min(horizontal,heightKm-bounds[0],bounds[1]-heightKm):null;
}
