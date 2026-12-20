// Display and archive exactly the time/rotation assumptions used at interchange.
import {taiMinusUtc,leaps} from './iau.mjs';
import {localSha256,incrementalSha256} from './local-sha256.mjs';
import {orientationLabel} from './orbit-exchange.mjs';
import {revisionKey} from './run-manifest.mjs';

const iso=t=>new Date(t).toISOString();
const day=86400000;
const fixedFrames=['ECEF','ITRF'];
const axes={
  TEME:'True equator, mean equinox of date',EME2000:'Mean equator and equinox J2000',
  GCRF:'Geocentric celestial, ICRF-aligned',ITRF:'Earth-fixed X toward reference meridian, Z toward pole',
  ECEF:'Earth-fixed under the selected trajectory convention'
};
function table(rows,start,end){
  if(!rows?.length)return null;
  const first=rows[0][0],last=rows.at(-1)[0],counts={};
  for(const row of rows)counts[row[4]]=(counts[row[4]]??0)+1;
  return {from:iso(first),last:iso(last),untilExclusive:iso(last+day),covered:first<=start&&end<last+day,
    counts,columns:rows[0].length,days:rows.length,sha256:localSha256(new TextEncoder().encode(JSON.stringify(rows)))};
}
export function frameProvenance(arc,forces,exporting=false){
  const {start,end,frame,basis=frame,clock='UTC',type='OEM'}=arc;
  const eop=table(forces?.eop,start,end),weather=table(forces?.weather,start,end);
  const fixed=fixedFrames.includes(basis),warnings=[];
  const constants={dut1Seconds:forces?.dut1Seconds??0,xpArcsec:forces?.xpArcsec??0,ypArcsec:forces?.ypArcsec??0};
  const chain=[basis];
  if(fixed)chain.push(orientationLabel({basis},forces));
  else if(basis!=='TEME')chain.push('IAU rotation and basis rate in TT');
  if(basis!=='TEME')chain.push('TEME');
  if(exporting)chain.reverse();
  if(fixed&&!eop)warnings.push('Approximation · Missing EOP. Constant UT1−UTC '+constants.dut1Seconds+' s, pole X/Y '+constants.xpArcsec+'/'+constants.ypArcsec+'″.');
  if(fixed&&eop&&!eop.covered)warnings.push('Outside pinned EOP span. Transformation will reject uncovered dates.');
  if(fixed&&eop?.covered&&end>=Date.parse(eop.last))warnings.push('Final EOP day uses the last tabulated row.');
  if(fixed&&basis!==frame)warnings.push(frame+' treated as '+basis+' without realization or plate-motion corrections.');
  if(exporting&&basis==='ECEF')warnings.push('ECEF is an internal frame name. Choose ITRF for CCSDS exchange.');
  const offsets=[start,end].map(t=>t>=Date.UTC(1960,0,1)?taiMinusUtc(t):null);
  const crossings=leaps.slice(1).filter(t=>t>start&&t<=end).map(iso);
  if(crossings.length)warnings.push('UTC crosses a leap. The Studio UTC line omits the leap second itself.');
  if(offsets.includes(null))warnings.push('TAI−UTC unavailable before 1960.');
  const units=type==='AEM'?'unit quaternion':type==='SP3'?'km, velocity dm/s → km/s':type==='ESA'?'m and m/s → km and km/s':'km and km/s';
  return {type,frame,basis,axes:axes[basis],direction:exporting?'export':'import',chain,units,
    clock,start:iso(start),end:iso(end),taiMinusUtcSeconds:offsets,leaps:crossings,lastLeapTableEntry:iso(leaps.at(-1)),
    timeResolution:'UTC milliseconds',eop,constants,weather,drag:!!forces?.drag,
    ...(forces?.drag&&!weather?{spaceWeatherConstants:{f107:forces.f107,f107a:forces.f107a,ap:forces.ap}}:{}),warnings};
}
export function frameSummary(m){
  const [a,b]=m.taiMinusUtcSeconds;
  const times=(a??'unknown')+(b===a?'':' → '+b);
  const span=s=>s.from.slice(0,10)+' – '+s.last.slice(0,10)+' (SHA-256 '+s.sha256.slice(0,12)+')';
  return [m.frame+' · '+m.axes,m.chain.join(' → '),m.units,m.clock==='UTC'?'UTC':m.clock+' → UTC',m.start+' – '+m.end,
    'TAI−UTC '+times+' s','EOP '+(m.eop?span(m.eop):fixedFrames.includes(m.basis)?'missing':'unused by this transform'),
    ...(m.weather?['Weather '+span(m.weather)]:m.drag?['Constant space weather']:[]),...m.warnings].join(' · ');
}
// OFP1 detaches large sample arrays and restores them after ordinary fields.
// Hash the same JSON value independently of object insertion order. Retain all
// array order and feed large state histories to the digest incrementally.
function orbitRecordDigest(record){
  const hash=incrementalSha256(),encoder=new TextEncoder();
  let text='';
  function append(token){
    text+=token;
    if(text.length>=65536){hash.update(encoder.encode(text));text='';}
  }
  function visit(value){
    if(value==null||typeof value!=='object'){
      append(JSON.stringify(value)??'null');
    }else if(Array.isArray(value)){
      if(value.length<=32&&value.every(v=>typeof v==='number')){append(JSON.stringify(value));return;}
      append('[');
      for(let i=0;i<value.length;i++){if(i)append(',');visit(value[i]);}
      append(']');
    }else{
      append('{');
      let first=true;
      for(const key of Object.keys(value).sort()){
        if(value[key]===undefined)continue;
        append((first?'':',')+JSON.stringify(key)+':');
        first=false;
        visit(value[key]);
      }
      append('}');
    }
  }
  visit(record);
  return hash.update(encoder.encode(text)).digest();
}
export function orbitExportMetadata(project,record,options,forces,format='OEM'){
  const {start,end,stepSeconds,objectId}=options;
  const frame=format==='CZML'?'ITRF':options.frame;
  const output=frameProvenance({frame,start,end},forces,true);
  if(format==='CZML')Object.assign(output,{type:format,units:'m and m/s',referenceFrame:'FIXED'});
  const input={id:record[0],trajectoryEpoch:record[2],objectId,stepSeconds,
    recordEncoding:'json-sorted-keys-v1',recordSha256:orbitRecordDigest(record)};
  const epoch=project.epoch??project.start;
  const revision=revisionKey(JSON.stringify([input,epoch,output]));
  return {source:record[16]?.exchange??null,output,run:{revision,state:'frozen',source:'sat:'+record[0],
    domain:'trajectory-exchange',epoch,start,end,timeScale:'UTC',timeUnit:'Unix ms',inputs:JSON.stringify(input)}};
}
export function exchangeRecord(arc,forces,source,start=arc.start,end=arc.end){
  return {type:arc.type,frame:arc.frame,clock:arc.clock,derivedVelocity:!arc.velocity,excluded:arc.excluded,
    source:source.slice(0,120),provenance:frameProvenance({...arc,start,end},forces),
    orientation:fixedFrames.includes(arc.basis)?(forces?.eop??[forces?.dut1Seconds??0,forces?.xpArcsec??0,forces?.ypArcsec??0]):null};
}
// Fixed WGS84 ellipsoid coordinates at the requested epoch, no plate motion.
const deg=Math.PI/180,a=6378.137,f=1/298.257223563,e2=f*(2-f);
export function stationFile(site,epoch){
  if(site.geometry)throw Error('Choose a fixed point station.');
  if(!Number.isSafeInteger(epoch))throw Error('Choose a station epoch in UTC milliseconds.');
  const lat=site.latitude*deg,lon=site.longitude*deg,h=site.heightKm??0;
  const n=a/Math.sqrt(1-e2*Math.sin(lat)**2),r=(n+h)*Math.cos(lat);
  return {frame:'ITRF',axes:axes.ITRF,units:'km',epoch:iso(epoch),label:site.label,
    position:[r*Math.cos(lon),r*Math.sin(lon),(n*(1-e2)+h)*Math.sin(lat)],
    convention:'Static WGS84 ellipsoid. No tectonic motion, realization offsets or displacement model.'};
}
export function importStation(data){
  if(data?.frame!=='ITRF'||data.units!=='km'||data.velocity||typeof data.label!=='string'||!data.label.trim()||
    !Array.isArray(data.position)||data.position.length!==3||!data.position.every(Number.isFinite)||
    typeof data.epoch!=='string'||!data.epoch.endsWith('Z')||!Number.isFinite(Date.parse(data.epoch)))
    throw Error('Supply a fixed ITRF station with label, UTC epoch ending in Z and three position coordinates in km.');
  const [x,y,z]=data.position,r=Math.hypot(x,y);
  if(Math.hypot(r,z)<6000)throw Error('Check station XYZ length and units.');
  let lat=Math.atan2(z,r*(1-e2));
  for(let i=0;i<10;i++){
    const s=Math.sin(lat),n=a/Math.sqrt(1-e2*s*s);
    lat=Math.atan2(z+e2*n*s,r);
  }
  const heightKm=r*Math.cos(lat)+z*Math.sin(lat)-a*Math.sqrt(1-e2*Math.sin(lat)**2);
  return {label:data.label,latitude:lat/deg,longitude:Math.atan2(y,x)/deg,heightKm};
}
