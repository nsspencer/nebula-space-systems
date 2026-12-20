// Optional terrain masks use the app's local NOAA ETOPO 2022 60 arcsecond
// tiles. Each cell has 600 samples plus an apron on each edge. The blue
// channel stores a quantized nonnegative height, in steps of 32 m.
import {RAD} from './component-math.mjs';
import {pairedProfile,interpolateProfile} from './instrument-math.mjs';
const radius=6371.0088;
const tile=(lat,lon)=>[Math.min(17,Math.floor((90-lat)/10)),Math.floor((lon+180)/10)];
export function reliefSample(bytes,lat,lon){
  const [row,col]=tile(lat,lon);
  const x=((lon+180)-col*10)*60+11.5,y=((90-lat)-row*10)*60+11.5;
  const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j;
  const h=(i,j)=>bytes[(j*624+i)*4+2]*.032;
  return (1-b)*((1-a)*h(i,j)+a*h(i+1,j))+b*((1-a)*h(i,j+1)+a*h(i+1,j+1));
}
export const stationKey=point=>[point.latitude,point.longitude,point.heightKm??0].join(',');
// A station profile is a local obstruction angle, clockwise from true north.
// An optional measured apparent lift applies only to these obstructions.
export function stationHorizon(point,input){
  if(!input)return null;
  if(!point||point.geometry)throw Error('A horizon profile requires a fixed station.');
  const {profile,site='',builtUTC='',liftDeg=0}=input;
  if(site&&site!==stationKey(point))throw Error('Terrain location changed. Rebuild or clear the station horizon.');
  if(typeof builtUTC!=='string'||builtUTC&&!Number.isFinite(Date.parse(builtUTC)))throw Error('Invalid horizon build date.');
  if(!Number.isFinite(liftDeg)||liftDeg<0||liftDeg>90)throw Error('Check the measured apparent lift in degrees.');
  const rows=pairedProfile(profile,'horizon');
  return {settings:{profile,site,builtUTC,liftDeg},
    floor:azimuth=>Math.max(0,interpolateProfile(rows,azimuth)-liftDeg)};
}
export function effectiveLimits(project,ids,mask=0,maxRangeKm=0){
  const rows=ids.map(id=>({id,...project.workspace?.constraints?.[id]}));
  const range=[maxRangeKm,...rows.map(v=>v.maxRangeKm)].filter(v=>v>0);
  const active=rows.filter(v=>v.horizon);
  return {mask:Math.max(mask,...rows.map(v=>v.mask??0)),maxRangeKm:range.length?Math.min(...range):0,
    endpoints:rows,profiles:active.map(v=>({id:v.id,source:v.horizon.site?'ETOPO 2022':'Manual profile',
      builtUTC:v.horizon.builtUTC,liftDeg:v.horizon.liftDeg??0}))};
}
// Report the same physical gates used by the graph. Resource locks, pointing,
// link margin, availability and operating schedules are additional gates.
export function profileText(h){
  const terrain=h.source==='ETOPO 2022';
  return h.source+(h.liftDeg?' · '+h.liftDeg+'° fixed lift':'')+
    (terrain?' · 60 arcsec relief':'')+(h.builtUTC?' · built '+h.builtUTC:
      terrain?' · build date unavailable':' · measurement date unavailable');
}
export function pathLimits(project,ids,{mask=0,maxRangeKm=0,inherit=true,point}={}){
  const hasGround=ids.some(k=>k?.startsWith('point:'));
  const local=hasGround?Number(mask)||0:0;
  const limits=effectiveLimits(project,inherit?ids:[],local,Number(maxRangeKm)||0);
  const rule=(n,effective)=>!n?'off':!inherit?'ignored':n===effective?'inherited':'overridden';
  const unsupported=[];
  const endpoints=ids.map(id=>{
    const {mask=0,maxRangeKm=0,horizon}=project.workspace?.constraints?.[id]??{};
    const fixed=id?.startsWith('point:')?(point??project.targets?.find(p=>'point:'+p.id===id)):null;
    if(fixed?.geometry)unsupported.push('Fixed terrain profiles unsupported for '+(fixed.label??id)+' (moving or extended location)');
    const moved=!!(fixed&&horizon?.site&&horizon.site!==stationKey(fixed));
    if(moved)unsupported.push('Terrain location changed for '+(fixed.label??id)+'. Rebuild or clear the profile.');
    const status=!horizon?'off':!inherit?'ignored':fixed?.geometry||moved?'unsupported':'inherited';
    return {id,mask,maxRangeKm,elevation:rule(mask,limits.mask),range:rule(maxRangeKm,limits.maxRangeKm),
      horizon:status,profile:horizon?{source:horizon.site?'ETOPO 2022':'Manual profile',
        builtUTC:horizon.builtUTC,liftDeg:horizon.liftDeg??0}:null};
  });
  const own=(n,effective)=>!n?'off':n===effective?'selected':'overridden';
  const authored={mask:Number(mask)||0,maxRangeKm:Number(maxRangeKm)||0,
    elevation:!hasGround&&Number(mask)?'ignored':own(local,limits.mask),range:own(Number(maxRangeKm),limits.maxRangeKm)};
  const lines=[hasGround?'Elevation floor '+limits.mask+'°':'Earth limb',limits.maxRangeKm?limits.maxRangeKm+' km':'no range limit'];
  if(authored.mask&&authored.elevation!=='selected')lines.push('local '+authored.mask+'° '+authored.elevation);
  if(authored.range==='overridden')lines.push('local '+authored.maxRangeKm+' km overridden');
  for(const p of endpoints){
    if(p.mask)lines.push(p.id+' '+p.mask+'° '+p.elevation);
    if(p.maxRangeKm)lines.push(p.id+' '+p.maxRangeKm+' km '+p.range);
    if(p.profile)lines.push('station profile '+p.horizon+' · '+profileText(p.profile));
  }
  return {...limits,endpoints,inherit,hasGround,local:authored,unsupported,summary:[...lines,...unsupported].join(' · ')};
}
export function radioLimits(profile,hasGround){
  if(!profile)return '';
  if(!hasGround)return 'RF elevation and terrain ignored for a crosslink.';
  return 'RF profile '+(profile.minElevation??0)+'° floor'+(profile.rfEnvironment?.terrain?
    ' · additional RF horizon · measurement date unavailable':'');
}
// Coverage evaluates an instrument against a moving grid ray. Its original
// target steers the mount, but the target's station limits must not follow
// that ray. A relay uses its original endpoints and therefore keeps theirs.
export function coverageAssetLimits(project,members,mask=0){
  const sensors=new Set(),relays=new Set(),rows=[];
  for(const m of members){
    if(m.sensorId)sensors.add(m.sensorId);
    if(m.chainId)relays.add(m.chainId);
  }
  if(!sensors.size&&!relays.size)return rows;
  const nodes=project.lab?.nodes??[],index=new Map(nodes.map(n=>[n.id,n]));
  for(const id of sensors){
    const root=index.get(id),ray=index.get(id+'-visible'),horizon=index.get(id+'-horizon');
    if(!root?.device||!ray)continue;
    const {mask:floor=0,maxRangeKm=0}=ray.params;
    const dynamic=['mask','maxRangeKm'].filter(k=>ray.refs?.['parameter-'+k]);
    const target=root.device.target,station=project.targets?.find(p=>'point:'+p.id===target);
    rows.push(root.name+' · '+(dynamic.length?'Time-varying '+dynamic.join(' and ')+'. Nominal values · ':'')+
      'device floor '+floor+'°'+(floor<mask?' overridden by study floor':floor>mask?' overrides study floor':'')+
      ' · '+(maxRangeKm?'device range '+maxRangeKm+' km':'no device range limit')+
      (horizon?' · '+profileText({source:horizon.params.site?'ETOPO 2022':'Manual profile'})+
        ' only at '+(station?.label??target):'')+
      (station?' · Steering target limits do not follow the sensor to other locations.':''));
  }
  for(const n of nodes){
    if(n.op!=='access'||!relays.has(n.owner))continue;
    const limits=pathLimits(project,[n.refs.from,n.refs.to],n.params);
    const rate=index.get(n.id.slice(0,-9)+'-rate');
    const radio=rate?.op==='downlinkRate'?radioLimits(radioProfile(rate,index),limits.hasGround):'';
    rows.push(n.name+' · '+limits.summary+(radio?' · '+radio:''));
  }
  return rows;
}
function radioProfile(rate,index){
  const linked=index.get(rate.refs?.rfEnvironment);
  return {...rate.downlink,...rate.params,rfEnvironment:linked?linked.hardware?.rfEnvironment:rate.downlink?.rfEnvironment};
}
export function inspectPathLimits(project,g,source){
  const rows=[],deps=g.walk(source);
  for(const id of deps){
    const n=g.items.get(id);
    if(n?.relationship){
      const {from,to}=n.relationship;
      const values={mask:g.items.get(id+'-limit')?.params.value,maxRangeKm:g.items.get(id+'-geometry')?.params.maxRangeKm};
      rows.push({id,name:n.name,...pathLimits(project,[from,to],values)});
    }else if(n?.op==='access'&&!(deps.has(n.owner)&&g.items.get(n.owner)?.relationship)){
      const raw=g.lab.nodes.find(r=>r.id===id)??n;
      const ids=n.limitOwner?[n.limitOwner]:[n.refs.from,n.refs.to];
      const limits=pathLimits(project,ids,{...raw.params,inherit:!!(n.limitOwner||n.inheritConstraints)});
      const horizon=n.owner&&g.items.get(n.owner+'-horizon');
      if(horizon?.op==='horizonElevation')limits.summary+=' · device profile · '+
        profileText({source:horizon.params.site?'ETOPO 2022':'Manual profile'});
      const rate=id.endsWith('-geometry')&&g.items.get(id.slice(0,-9)+'-rate');
      if(rate?.op==='downlinkRate'){
        limits.summary+=' · '+radioLimits(radioProfile(rate,g.items),limits.hasGround);
      }
      const variable=['mask','maxRangeKm'].filter(key=>n.refs['parameter-'+key]);
      if(variable.length)limits.summary+=' · Time-varying '+variable.join(' and ')+'. Static values shown before time evaluation.';
      rows.push({id,name:n.name,...limits});
    }
  }
  return rows;
}
export async function terrainHorizon(point,load=async key=>{
  const r=await fetch('/orbit-relief/'+key,{signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw new Error('Missing local elevation data for '+key+'.');
  return new Uint8Array(await r.arrayBuffer());
}){
  const {latitude,longitude,heightKm=0}=point;
  const lat=latitude*RAD,lon=longitude*RAD;
  const sin=Math.sin(lat),cos=Math.cos(lat);
  const cells=new Map(),samples=[];
  function add(phi,lambda,d,az){
    const y=phi/RAD,x=((lambda/RAD+540)%360)-180;
    const [r,c]=tile(y,x),k=r*36+c;
    if(!cells.has(k))cells.set(k,[]);
    cells.get(k).push({y,x,d,az});
  }
  add(lat,lon,0,0);
  // Use equal 1° directions and 1 km range steps, starting 2 km away
  // because the source cannot resolve nearby obstructions.
  for(let az=0;az<360;az++){
    const a=az*RAD;
    for(let km=2;km<=180;km++){
      const d=km/radius,s=Math.sin(d),c=Math.cos(d);
      const y=Math.asin(Math.max(-1,Math.min(1,sin*c+cos*s*Math.cos(a))));
      const x=lon+Math.atan2(Math.sin(a)*s*cos,c-sin*Math.sin(y));
      add(y,x,d,az);
    }
  }
  const index=await load('overview');
  if(index.length<648)throw new Error('The local elevation index is incomplete.');
  let base=0;
  for(const [k,points] of cells){
    if(!index[k])continue; // The tile is entirely ocean or sea level.
    const bytes=await load(Math.floor(k/36)+'-'+k%36);
    if(bytes.length!==624*624*4)throw new Error('The local elevation file is incomplete.');
    for(const {y,x,d,az} of points){
      const h=reliefSample(bytes,y,x);
      if(!d)base=h;
      else samples.push({d,h,az});
    }
  }
  const observer=Math.max(heightKm,base),profile=Array(360).fill(0);
  for(const {d,h,az} of samples){
    const elev=Math.atan2((radius+h)*Math.cos(d)-(radius+observer),(radius+h)*Math.sin(d))/RAD;
    profile[az]=Math.max(profile[az],elev);
  }
  return {text:profile.map((v,i)=>i+','+v.toFixed(3)).join('; '),
    peak:Math.max(...profile),height:observer,source:stationKey(point)};
}
