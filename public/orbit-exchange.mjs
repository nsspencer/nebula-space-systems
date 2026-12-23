// Read a deliberately narrow, auditable subset of SP3-c/d and CCSDS KVN.
// Keep the source frame until a comparison chooses an Earth orientation model.
import {hasEarthOrientation,temeToItrf,temeToEarthFixed} from './forces.mjs';
import {leaps,taiMinusUtc} from './iau.mjs';
import {frameBasis,inertialPV,terrestrialBasis} from './studio-frames.mjs';
import {add,compose,scale,cross} from './component-math.mjs';
import {axesQuaternion,quaternionAxes,parseAttitude} from './attitude-history.mjs';
import {revisionKey} from './run-manifest.mjs';

const check=(condition,message)=>{if(!condition) throw new Error(message)};
const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
const gpsOrigin=Date.UTC(1980,0,6);
const leapDates=leaps.filter(t=>t>gpsOrigin);
const gpsOffsets={GPS:0,TAI:19000,TT:51184};
function clockOffset(scale){
  check(Object.hasOwn(gpsOffsets,scale),'Choose UTC, GPS, TAI or TT.');
  return gpsOffsets[scale];
}
// Both directions use calendar milliseconds, independent of the device's
// local time zone. Studio's UTC line cannot encode the leap second itself.
export function scaleFromUtc(stamp,scale){
  check(Number.isSafeInteger(stamp),'Enter a complete time.');
  if(scale==='UTC')return stamp;
  check(stamp>=gpsOrigin,'Use UTC before 6 January 1980.');
  return stamp+clockOffset(scale)+(taiMinusUtc(stamp)-19)*1000;
}
export function utcFromScale(stamp,scale){
  check(Number.isSafeInteger(stamp),'Enter a complete time.');
  if(scale==='UTC')return stamp;
  const gps=stamp-clockOffset(scale);
  check(gps>=gpsOrigin,'Use UTC before 6 January 1980.');
  let offset=0;
  for(const t of leapDates){
    if(gps<t+offset)break;
    offset+=1000;
    check(gps>=t+offset,'A leap second cannot be represented by the Studio clock.');
  }
  return gps-offset;
}
function civil(y,m,d,h,minute,s,scale){
  const day=Date.UTC(y,m-1,d);
  check(new Date(day).getUTCDate()===d && m>=1 && m<=12 && h>=0 && h<24 && minute>=0 && minute<60 &&
    s>=0 && s<60 && [y,m,d,h,minute].every(Number.isInteger),'Invalid calendar date or unsupported leap second.');
  return utcFromScale(day+3600000*h+60000*minute+Math.round(1000*s),scale);
}
function iso(value,scale) {
  const m=/^(\d{4})-(?:(\d\d)-(\d\d)|(\d{3}))T(\d\d):(\d\d):(\d\d(?:\.\d+)?)Z?$/.exec(value);
  check(m,'Expected a CCSDS calendar date or day of year.');
  if(!m[4])return civil(+m[1],+m[2],+m[3],+m[5],+m[6],+m[7],scale);
  const d=new Date(Date.UTC(+m[1],0,+m[4]));
  check(d.getUTCFullYear()===+m[1],'Invalid day of year.');
  return civil(+m[1],d.getUTCMonth()+1,d.getUTCDate(),+m[5],+m[6],+m[7],scale);
}
function coordinates(value){
  const x=Number(value);
  check(value?.trim() && Number.isFinite(x),'An orbit coordinate is missing or invalid.');
  return x;
}
function frameOf(frame){
  if(/^(ITRF\d*|ITR\d{2}|IGS\d{2}|IGb\d{2}|IGc\d{2})$/i.test(frame))return 'ITRF';
  if(/^(ECEF|WGS84)$/i.test(frame))return 'ECEF';
  check(['GCRF','TEME','EME2000'].includes(frame),'Unsupported reference frame '+frame+'. Select a terrestrial frame, TEME, GCRF or EME2000.');
  return frame;
}
function finish(data,nominal=0){
  const arcs=[];
  for(const entry of data){
    const {rows,...meta}=entry;
    if(!rows.length)continue;
    const steps=rows.slice(1).map((r,i)=>r[0]-rows[i][0]).sort((a,b)=>a-b);
    check(!steps.length||steps[0]>0,'Ephemeris epochs must increase strictly at millisecond precision.');
    const cadence=nominal||steps[Math.floor((steps.length-1)/2)];
    let start=0;
    for(let i=1;i<=rows.length;i++){
      if(i<rows.length&&rows[i][0]-rows[i-1][0]<=1.5*cadence)continue;
      if(i-start>=2){
        const samples=rows.slice(start,i);
        arcs.push({...meta,rows:samples,cadence,start:rows[start][0],end:rows[i-1][0],
          velocity:meta.type==='AEM'||samples.every(row=>row.length===7)});
      }
      start=i;
    }
  }
  check(arcs.length,'No continuous arc with two or more usable epochs.');
  return arcs;
}
function sp3(lines){
  const first=lines[0].split(/\s+/),frame=first[8],clock=lines.find(l=>l.startsWith('%c'))?.trim().split(/\s+/)[3];
  const step=Number(lines[1].trim().split(/\s+/)[3])*1000;
  check(/^#[cd][PV]/i.test(first[0])&&step>0&&Number.isFinite(step),'Use SP3-c/d with a positive sampling interval.');
  const basis=frameOf(frame);
  check(['ITRF','ECEF'].includes(basis)&&['UTC','GPS','TAI'].includes(clock),'Expected Earth-fixed SP3 in UTC, GPS or TAI.');
  const entries=new Map(),epoch=new Map();
  let time,count=0;
  for(const line of lines){
    if(line.startsWith('*')){
      const numbers=line.slice(1).trim().split(/\s+/).map(Number);
      check(numbers.length===6,'Invalid SP3 epoch.');
      time=civil(...numbers,clock);epoch.clear();count++;continue;
    }
    if(!/^[PV]/.test(line))continue;
    const id=line.slice(1,4).trim();
    check(time!=null&&/^[A-Z0-9]{1,3}$/.test(id),'Invalid SP3 record.');
    const xyz=[4,18,32].map(k=>coordinates(line.slice(k,k+14)));
    if(line[0]==='P'){
      if(!entries.has(id))entries.set(id,{type:'SP3',name:id,frame,basis,clock,rows:[],excluded:0});
      const entry=entries.get(id);
      // SP3 columns 79 and 80 mark maneuver and prediction. Clock flags
      // alone do not invalidate the orbital coordinates.
      if(line[78]==='M')(entry.windows??=[]).push([time,time]);
      if(line.slice(78,80).trim() || xyz.every(x=>x===0)){entry.excluded++;continue}
      const row=[time,...xyz];
      entry.rows.push(row);epoch.set(id,row);
    }else if(epoch.has(id)&&xyz.some(x=>x!==0)){
      const row=epoch.get(id);
      check(row.length===4,'Duplicate SP3 velocity.');
      row.push(...xyz.map(x=>x*1e-4)); // decimetres/second to km/s
    }
  }
  check(count===+first[6]&&lines.at(-1).trim()==='EOF','Incomplete SP3 file. Check the epoch count and EOF.');
  const arcs=finish(entries.values(),step);
  check(arcs.every(a=>a.rows.every(r=>Math.hypot(...r.slice(1,4))>6350)),'An SP3 position is below Earth’s surface.');
  return arcs;
}
function kvn(lines){
  const attitude=lines[0].startsWith('CCSDS_AEM_VERS');
  const entries=[];
  let meta,entry,covariance=false,metadata=false;
  for(const raw of lines){
    const line=raw.trim();
    if(!line||line.startsWith('COMMENT'))continue;
    if(line==='META_START'){metadata=true;meta={};entry=null;continue}
    if(line==='META_STOP'){
      check(metadata&&meta.OBJECT_NAME&&meta.TIME_SYSTEM,'Missing object name or time system.');
      metadata=false;
      if(meta.CENTER_NAME)check(meta.CENTER_NAME.toUpperCase()==='EARTH','Only Earth-centered products are supported.');
      if(attitude){
        check(meta.ATTITUDE_TYPE==='QUATERNION','Use quaternion-only CCSDS AEM segments.');
        const a=meta.REF_FRAME_A,b=meta.REF_FRAME_B;
        check(a&&b&&/^SC_BODY/.test(b)&&['A2B','B2A'].includes(meta.ATTITUDE_DIR??'A2B')&&
          ['FIRST','LAST'].includes(meta.QUATERNION_TYPE??'LAST'),'Expected REF_FRAME_B = SC_BODY_* and scalar FIRST or LAST.');
        entry={type:'AEM',frame:a,basis:frameOf(a),body:b};
      }else{
        check(meta.CENTER_NAME&&meta.REF_FRAME,'Expected an Earth-centered OEM reference frame.');
        entry={type:'OEM',frame:meta.REF_FRAME,basis:frameOf(meta.REF_FRAME)};
      }
      const clock=meta.TIME_SYSTEM;
      if(meta.OBJECT_ID)entry.objectId=meta.OBJECT_ID;
      Object.assign(entry,{name:meta.OBJECT_NAME,clock,rows:[],excluded:0,
        start:iso(meta.USEABLE_START_TIME??meta.START_TIME,clock),end:iso(meta.USEABLE_STOP_TIME??meta.STOP_TIME,clock)});
      check(entry.end>entry.start,'The usable ephemeris interval is empty.');
      entries.push(entry);continue;
    }
    if(metadata){
      const i=line.indexOf('=');
      check(i>0,'Malformed CCSDS metadata.');
      meta[line.slice(0,i).trim()]=line.slice(i+1).trim();continue;
    }
    if(line==='COVARIANCE_START'){covariance=true;continue}
    if(line==='COVARIANCE_STOP'){covariance=false;continue}
    if(covariance||line==='DATA_START'||line==='DATA_STOP'||(!entry&&line.includes('=')))continue;
    check(entry,'Missing META_START or META_STOP.');
    const [stamp,...values]=line.split(/\s+/);
    const t=iso(stamp,entry.clock),xyz=values.map(coordinates);
    if(t<entry.start||t>entry.end){entry.excluded++;continue}
    if(attitude){
      check(xyz.length===4 && Math.abs(Math.hypot(...xyz)-1)<.001,'Expected four unit quaternion components.');
      if(meta.QUATERNION_TYPE==='FIRST')xyz.push(xyz.shift());
      if(meta.ATTITUDE_DIR==='B2A')for(let i=0;i<3;i++)xyz[i]*=-1;
      entry.rows.push([t,...xyz.map(x=>x/Math.hypot(...xyz))]);
    }else{
      check([6,9].includes(xyz.length)&&Math.hypot(...xyz.slice(0,3))>6350,'Expected OEM Cartesian states in km and km/s.');
      entry.rows.push([t,...xyz.slice(0,6)]);
    }
  }
  check(!covariance&&!metadata,'Unclosed CCSDS block.');
  return finish(entries);
}

// The validation bundle stores exact ESA epochs in SI. Accept only these
// product tables, never scored forecasts or arbitrary scenario JSON.
function campaign(input){
  const types={gnss:'ITRF',slr:'ITR20',science:'IGS20',sentinel:'ECEF'};
  const result=[];
  for(const [key,frame] of Object.entries(types)){
    const obj=input?.[key]??input;
    if(!obj?.objects||!Array.isArray(obj.files)||(!input[key]&&
      !(obj.frame?.startsWith(frame)||frame==='ECEF'&&obj.frame==='EARTH_FIXED')))continue;
    const items=Object.entries(obj.objects).map(([name,rows])=>{
      check(Array.isArray(rows)&&rows.length>=2&&rows.every(r=>Array.isArray(r)&&r.length===(key==='gnss'?4:7)&&
        r.every(Number.isFinite)&&Number.isSafeInteger(r[0])&&Math.hypot(...r.slice(1,4))>6350000),'Invalid campaign ephemeris.');
      const windows=obj.maneuverWindowsMs??[];
      check(Array.isArray(windows)&&windows.every(w=>Array.isArray(w)&&w.length===2&&w.every(Number.isSafeInteger)),'Invalid maneuver flags.');
      return {name,frame,basis:'ECEF',type:'ESA',clock:'UTC',windows,
        rows:rows.map(([t,...a])=>[t,...a.map(x=>x/1000)]),excluded:0};
    });
    result.push(...finish(items));
  }
  check(result.length,'Choose a truth ephemeris from the Orbit-forecast References folder.');
  return result;
}
export function readOrbitFile(text){
  check(typeof text==='string','Choose a text orbit file.');
  const lines=text.trim().split(/\r?\n/);
  if(lines[0].startsWith('{'))return campaign(JSON.parse(text));
  if(lines[0].startsWith('#'))return sp3(lines);
  check(/^CCSDS_(OEM|AEM)_VERS\s*=/.test(lines[0]),'Choose a plain SP3, CCSDS OEM or AEM file in keyword-value format.');
  return kvn(lines);
}

// Write the same Cartesian and scalar-last quaternion subset accepted above.
// Explicit arc boundaries survive export. Never fabricate missing samples,
// covariance, catalog identifiers or cross-gap interpolation.
export function writeOrbitFile(arcs,options){
  return Array.from(orbitFileLines(arcs,options)).join('\n')+'\n';
}
export function* orbitFileLines(arcs,{objectId,originator='NEBULA SPACE SYSTEMS',created=Date.now(),comments=[]}={}){
  const type=arcs?.[0]?.type;
  check(Array.isArray(arcs)&&arcs.length&&['OEM','AEM'].includes(type),'Choose OEM or AEM arcs.');
  const stamp=t=>new Date(t).toISOString().slice(0,-1);
  const metadata=v=>{
    check(typeof v==='string'&&v.trim()&&v.length<=128&&!/[\x00-\x1f=]/.test(v),'Supply a short single-line metadata value.');
    return v.trim();
  };
  const attitude=type==='AEM';
  // Orekit closes the header comment block as soon as CREATION_DATE appears.
  yield 'CCSDS_'+type+'_VERS = '+(attitude?'1.0':'2.0');
  for(const comment of comments){
    const ascii=String(comment).replaceAll('→','->').replaceAll('−','-').replace(/[^\x20-\x7e]/g,' ').trim();
    if(ascii)yield 'COMMENT '+ascii;
  }
  yield 'CREATION_DATE = '+stamp(created);
  yield 'ORIGINATOR = '+metadata(originator);
  for(const arc of arcs){
    const streaming=!Array.isArray(arc.rows);
    check(arc.type===type&&(streaming?arc.rows?.[Symbol.iterator]&&Number.isSafeInteger(arc.start)&&Number.isSafeInteger(arc.end)&&arc.end>arc.start:
      arc.rows.length>=2),'Supply at least two samples per arc of the same type.');
    const start=streaming?arc.start:arc.rows[0][0],end=streaming?arc.end:arc.rows.at(-1)[0];
    const frame=metadata(arc.frame??arc.basis);frameOf(frame);
    const identity=metadata(arc.objectId??objectId);
    yield* ['','META_START','OBJECT_NAME = '+metadata(arc.name),'OBJECT_ID = '+identity,'CENTER_NAME = EARTH'];
    if(attitude)yield* ['REF_FRAME_A = '+frame,'REF_FRAME_B = '+metadata(arc.body??'SC_BODY_1'),'ATTITUDE_DIR = A2B'];
    else yield 'REF_FRAME = '+frame;
    yield* ['TIME_SYSTEM = UTC','START_TIME = '+stamp(start),'STOP_TIME = '+stamp(end)];
    if(attitude)yield* ['ATTITUDE_TYPE = QUATERNION','QUATERNION_TYPE = LAST'];
    yield 'META_STOP';
    if(attitude)yield 'DATA_START';
    let prior=-Infinity;
    for(const [t,...v] of arc.rows){
      check(Number.isSafeInteger(t)&&t>prior&&v.length===(attitude?4:6)&&v.every(Number.isFinite),
        'Use increasing UTC milliseconds and complete finite states.');
      check(attitude?Math.abs(Math.hypot(...v)-1)<.001:Math.hypot(...v.slice(0,3))>6350,'Check unit quaternions or orbit radius.');
      check(prior!==-Infinity||t===start,'First sample differs from the declared start.');
      yield [stamp(t),...v].join(' ');prior=t;
    }
    check(prior===end,'Last sample differs from the declared stop.');
    if(attitude)yield 'DATA_STOP';
  }
}
export function selectedArc(text,index){
  const arcs=readOrbitFile(text);
  check(index!=null||arcs.length===1,'Choose one of the '+arcs.length+' continuous arcs by zero-based index.');
  check(Number.isInteger(index??0)&&arcs[index??0],'Unknown ephemeris arc.');
  return arcs[index??0];
}
export function aemAttitudeCsv(text,library,forces,arcIndex){
  const arc=selectedArc(text,arcIndex);
  check(arc.type==='AEM','Choose a CCSDS quaternion attitude file.');
  const lines=['utc,qx,qy,qz,qw'];
  for(const [t,...q] of arc.rows){
    const axes=frameBasis(arc.basis,t,forces,library);
    const body=axesQuaternion(quaternionAxes(q).map(axis=>compose(axes,axis)));
    lines.push([new Date(t).toISOString(),...body].join(','));
  }
  const csv=lines.join('\n');
  parseAttitude(csv);
  return csv;
}
export function attitudeAem(csv,{name,objectId,epoch,created,source='Sampled attitude',comments=[]}){
  const {absolute,rows}=parseAttitude(csv);
  check(absolute||Number.isSafeInteger(epoch),'Supply the UTC epoch for elapsed attitude samples.');
  check(!rows.some(row=>row.hinge),'AEM quaternion export cannot retain separate hinge angles. Export a body-only CSV.');
  const samples=rows.map(({t,q})=>[absolute?t:t+epoch,...q]);
  const revision=revisionKey(JSON.stringify([name,objectId,source,samples,comments]));
  return writeOrbitFile([{name,objectId,type:'AEM',frame:'TEME',rows:samples}],{created,comments:[
    'Nebula Space Systems revision '+revision,'Source '+source,'TEME to SC_BODY_1 passive rotation, scalar last',
    absolute?'Source times UTC':'Elapsed time origin UTC '+new Date(epoch).toISOString(),...comments]});
}

export function asTeme(row,frame,forces,library){
  if(frame==='TEME')return row.slice();
  const [t,x,y,z,...v]=row,r=[x,y,z];
  if(!['ITRF','ECEF'].includes(frame))return [t,...inertialPV(frame,t,r,v).flat()];
  const {basis,rate}=terrestrialBasis(t,forces,library,frame==='ITRF');
  return [t,...compose(basis,r),...(v.length?add(compose(basis,v),compose(rate,r)):[])];
}

// Local polynomial differentiation of inertial positions is used only for
// the reported RTN axes and Hermite display interpolation. Fit positions at
// their native epochs and never pass estimated velocities to the solver.
function derivative(rows,i){
  const n=Math.min(9,rows.length),left=Math.max(0,Math.min(rows.length-n,i-Math.floor(n/2)));
  const offsets=rows.slice(left,left+n).map(r=>(r[0]-rows[i][0])/1000);
  const v=[0,0,0];
  for(let j=0;j<n;j++){
    if(offsets[j]===0)continue;
    let w=1/offsets[j];
    for(let k=0;k<n;k++)if(j!==k&&offsets[k])w*=offsets[k]/(offsets[k]-offsets[j]);
    for(let m=0;m<3;m++)v[m]+=w*(rows[left+j][m+1]-rows[i][m+1]);
  }
  return v;
}
export function samplesInTeme(arc,forces,library,start=arc.start,end=arc.end){
  check(arc.type!=='AEM','Choose an orbit for this comparison.');
  const rows=arc.rows.filter(r=>r[0]>=start&&r[0]<=end).map(row=>asTeme(row,arc.basis,forces,library));
  check(rows.length>=2,'The selected interval needs at least two native ephemeris epochs.');
  return rows.map((row,i)=>row.length===7?row:[...row,...derivative(rows,i)]);
}
export function fromTeme(row,frame,forces,library){
  const basis=frameOf(frame);
  if(basis==='TEME')return row.slice();
  const [t,x,y,z,vx,vy,vz]=row;
  if(!['ITRF','ECEF'].includes(basis))return [t,...inertialPV(basis,t,[x,y,z],[vx,vy,vz],false).flat()];
  const transform=basis==='ITRF'?temeToItrf:temeToEarthFixed;
  const {position:p,velocity:v}=transform({position:{x,y,z},velocity:{x:vx,y:vy,z:vz}},t,forces,library);
  return [t,p.x,p.y,p.z,v.x,v.y,v.z];
}
export function orientationLabel(arc,forces){
  if(arc.basis==='ITRF'||arc.basis==='ECEF'&&forces?.iau)
    return 'IAU 2006/2000A · '+(forces?.eop?.length?'pinned EOP':'constant UT1−UTC and pole');
  return arc.basis==='ECEF'?(hasEarthOrientation(forces)?'Prediction Earth orientation':'Nominal GMST without pole corrections'):'TEME of date';
}

// AEM passive A-to-B rotation q* v q. Invert it to express a selected
// spacecraft body axis in the external frame. Interpolate along the short
// quaternion arc and never extrapolate beyond either sample endpoint.
export function attitudeAt(arc,t,axis,forces,library){
  check(arc.type==='AEM'&&[0,1,2].includes(axis),'Choose an attitude and a body axis.');
  if(t<arc.start||t>arc.end)return null;
  let lo=0,hi=arc.rows.length-1;
  while(hi-lo>1){const m=(hi+lo)>>>1;if(arc.rows[m][0]<=t)lo=m;else hi=m}
  const [a,...q]=arc.rows[lo],[b,...p]=arc.rows[hi],u=(t-a)/(b-a);
  if(dot(q,p)<0)for(let i=0;i<4;i++)p[i]*=-1;
  const angle=Math.acos(Math.min(1,dot(q,p)));
  const weight=k=>angle<1e-6?k:Math.sin(k*angle)/Math.sin(angle);
  const mix=add(scale(q,weight(1-u)),scale(p,weight(u)));
  const rotation=scale(mix,1/Math.hypot(...mix)),v=rotation.slice(0,3),e=[0,0,0];e[axis]=1;
  const pointing=add(e,scale(cross(v,add(cross(v,e),scale(e,rotation[3]))),2));
  return [t,...rotation,...compose(frameBasis(arc.basis,t,forces,library),pointing)];
}
