// Forecasts use only a starting state and history. Scoring sees the withheld ephemeris.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import * as satellite from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {advancedTrajectory,temeToEarthFixed} from '../public/forces.mjs';

const read = key => JSON.parse(readFileSync(new URL('inputs/truth-'+key+'.json', import.meta.url),'utf8'));
const env = read('environment'), juneEnv=read('june-environment');
const makeCatalog = products=>Object.fromEntries(Object.entries(products).flatMap(([source,product])=>{
  return Object.entries(product.objects).map(([id,rows])=>[source==='sentinel-2019'?'S1A19':id,{source,rows,windows:product.maneuverWindowsMs??[]}]);
}));
export const catalog = makeCatalog(Object.fromEntries(['science','sentinel','sentinel-2019','slr','gnss'].map(name=>[name,read(name)])));
export const june = makeCatalog(read('june'));
const isJune=epoch=>new Date(epoch).getUTCMonth()===5;
export const DAY=86400000;
const hour=3600000, omega=7.2921151467e-5;
const norm=a=>Math.hypot(...a), unit=a=>a.map(x=>x/norm(a));
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
const position=row=>row.slice(1,4);

// Endpoint derivative of the degree-nine least squares fit to 25 uniform
// samples. Generated with pinv(vander(linspace(-1,0,25),10,increasing=True))[1]/24.
// Undo terrestrial spin first to reduce high-frequency curvature, then
// return the derivative to rotating axes. No centered or forward samples.
const weights=[-.13064206577685417,.4138045347798138,-.18985140936796774,-.3418684380944224,-.05937482702719527,
  .24939329242850453,.31521680659529283,.1270221097026052,-.15151229040644634,-.3254047784528556,
  -.28525931935317994,-.05667034144988623,.2232451120023048,.3822002237176032,.306769723178061,
  .013832287946581681,-.33574636526635393,-.5011051953875552,-.2975570628086955,.23613250546968245,
  .7261535539439615,.5504299437466578,-.6675050418227989,-1.87260613362515,1.670903175328293];
export function velocity(history) {
  const row=history.at(-1);
  if(row.length===7)return row.slice(4);
  const p=position(row), v=[0,0,0], subset=history.slice(-weights.length);
  if(subset.length!==weights.length)throw Error('Insufficient past data');
  subset.forEach(([time,x,y,z],i)=>{
    if(time!==row[0]+(i-24)*300000)throw Error('GNSS gap');
    const a=omega*(time-row[0])/1000, c=Math.cos(a),s=Math.sin(a);
    const rotated=[c*x-s*y,s*x+c*y,z];
    for(let j=0;j<3;j++)v[j]+=weights[i]*(rotated[j]-p[j])/300;
  });
  return [v[0]+omega*p[1],v[1]-omega*p[0],v[2]];
}

export function environment(epoch) {
  // Use only complete days ending before the forecast origin. Project
  // Earth orientation from the last two observations and hold the
  // celestial pole offset. Exclude the centered solar flux mean.
  const past=(isJune(epoch)?juneEnv:env).filter(r=>r.ms+DAY<=epoch);
  const last=past.at(-1), prev=past.at(-2);
  if(past.length<81 || epoch-last.ms>=2*DAY)throw Error('Missing environmental history');
  const mean=(n,k)=>past.slice(-n).reduce((sum,row)=>sum+row[k],0)/n;
  const eop=past.slice(-2).map(r=>[r.ms,r.ut1,r.x,r.y,'OBS',r.dpsi,r.deps]);
  eop.push(...Array.from({length:9},(_,i)=>{
    const predict=k=>last[k]+(i+1)*(last[k]-prev[k]);
    return [last.ms+(i+1)*DAY,predict('ut1'),predict('x'),predict('y'),'EST',last.dpsi,last.deps];
  }));
  return {eop, f107:last.flux,f107a:mean(81,'flux'),ap:mean(7,'ap')};
}

// Effective areas are assumptions fixed by spacecraft class before running the arcs.
export function physical(id) {
  const base={sun:true,moon:true,srp:true,drag:false,cd:2.2,cr:1.3};
  if(id.startsWith('S1A')) return {...base,massKg:2200,drag:true,dragAreaM2:5.57,srpAreaM2:40,cr:1.2};
  if(id==='SWA')return {...base,massKg:383.661,drag:true,dragAreaM2:1.118,srpAreaM2:3.62};
  if(id==='SWB')return {...base,massKg:414.086,drag:true,dragAreaM2:1.151,srpAreaM2:3.42};
  if(id.startsWith('LAGEOS'))return {...base,massKg:id==='LAGEOS1'?406.965:405.38,srpAreaM2:Math.PI*.3**2,cr:1.13};
  if(id.startsWith('ETALON'))return {...base,massKg:1415,srpAreaM2:Math.PI*.647**2,cr:id==='ETALON1'?1.25:1.28};
  const nominal={G:108,E:114,C:80}[id[0]];
  const massKg={G03:1633,G08:1633,G09:1633,E02:707.634,E04:708.765,E05:709.755,C38:2952,C39:2949,C40:2870}[id];
  return {...base,massKg,srpAreaM2:massKg*nominal/(4560*base.cr)};
}

export function definition(id,history,overrides={}) {
  const row=history.at(-1),epoch=row[0];
  const forces={gravity:12,...physical(id),...environment(epoch),...overrides};
  return {name:id,kind:'ideal',epoch,propagator:'advanced',forces,
    definition:{sourceType:'cartesian',frame:'ECEF',positionKm:position(row).map(x=>x/1000),
      velocityKmS:velocity(history).map(x=>x/1000)}};
}

export function startIndex(id,day){
  const product=(day==='june'?june:catalog)[id];
  const date=day==='june'?Date.UTC(2024,5,10,12):Date.UTC(id==='S1A19'?2019:2024,2,day,12);
  const ms=date+(id.startsWith('S1A')?2000:product.source==='slr'?0:-18000);
  const i=product.rows.findIndex(row=>row[0]===ms);
  if(i<0)throw Error('Missing initial state '+id+' '+day);
  return i;
}

export function predict(spec) {
  const record=createVehicle(spec,satellite), sat=satelliteRecord(record,satellite);
  const positions=[];
  for(let h=0;h<=168;h++){
    const ms=spec.epoch+h*hour;
    const state=stateAt(sat,ms,satellite);
    if(!state)throw Error('No result at hour '+h);
    const {position:{x,y,z}}=temeToEarthFixed(state,ms,spec.forces,satellite);
    positions.push([ms,x*1000,y*1000,z*1000]);
  }
  return positions;
}

// Estimate drag area or solar pressure from a separate 24-hour historical arc.
// Hold the start position and velocity fixed. A local sensitivity computed
// from two backward integrations fits the entire XYZ history by least squares.
export function fitHistory(spec,past,windows) {
  const {epoch,forces:f}=spec;
  if (past.at(-1)[0]!==epoch || past.some(row=>row[0]>epoch))throw Error('Future sample in fit');
  if (windows.some(([start,end])=>start<=epoch&&end>=epoch-DAY))return {skip:'Maneuver in prior day'};
  const data=past.filter(r=>r[0]>=epoch-DAY && r[0]<epoch && (epoch-r[0])%hour===0);
  if(data.length!==24)throw Error('Incomplete prior day');
  if(catalog[spec.name].source==='slr')return {skip:'Published sphere parameters'};
  const state=stateAt(satelliteRecord(createVehicle(spec,satellite),satellite),epoch,satellite);
  const residual=changes=>{
    const at=advancedTrajectory(state,epoch,{...f,...changes});
    return data.flatMap(([t,x,y,z])=>{
      const p=temeToEarthFixed(at(t),t,f,satellite).position;
      return [p.x*1000-x,p.y*1000-y,p.z*1000-z];
    });
  };
  const baseline=residual({});
  const radius=norm(spec.definition.positionKm);
  // A 24-hour arc spans only one IGSO revolution. Estimate a single
  // pressure scale there to avoid poorly determined harmonics.
  if (!f.drag && radius<35000) {
    // Linearized ECOM fit. Constrain poorly observed combinations around
    // zero with coefficient priors, assuming 0.20 m position noise.
    const sigma=[20,3,5,5,5,5,5];
    const columns=sigma.map((_,i)=>residual({ecom:sigma.map((_,j)=>+(i===j))}).map((v,k)=>v-baseline[k]));
    const system=columns.map((a,i)=>[...columns.map((b,j)=>dot(a,b)+(i===j?(.2/sigma[i])**2:0)),-dot(a,baseline)]);
    for(let i=0;i<system.length;i++){
      const pivot=system[i][i];
      system[i]=system[i].map(x=>x/pivot);
      system.forEach((row,j)=>{
        if(j!==i)system[j]=row.map((v,k)=>v-row[i]*system[i][k]);
      });
    }
    const ecom=system.map(row=>row.at(-1));
    if(ecom.some((v,i)=>!Number.isFinite(v)||Math.abs(v)>5*sigma[i]))return {skip:'Unstable pressure estimate'};
    return {ecom};
  }
  const key=f.drag?'dragAreaM2':'srpAreaM2', change=residual({[key]:1.1*f[key]}).map((v,i)=>(v-baseline[i])*10);
  const ratio=1-dot(baseline,change)/dot(change,change);
  if(!(ratio>=.5 && ratio<=2))return {skip:'Outside prior factor range'};
  return {key,ratio};
}

export function score(id,predictions){
  const start=predictions[0][0], {rows,windows}=(isJune(start)?june:catalog)[id], i=rows.findIndex(row=>row[0]===start);
  const step=rows[1][0]-rows[0][0];
  const series=predictions.map(([time,...pos],h)=>{
    const j=i+h*hour/step, ref=rows[j];
    if(!ref||ref[0]!==time||time!==start+h*hour)throw Error(id+' wrong truth epoch for '+h);
    const p=position(ref),v=velocity(rows.slice(j-24,j+1));
    const r=unit(p),n=unit(cross(r,[v[0]-omega*p[1],v[1]+omega*p[0],v[2]])),a=cross(n,r);
    const dr=pos.map((x,k)=>x-p[k]);
    const result=[norm(dr),dot(dr,r),dot(dr,a),dot(dr,n)];
    if(!result.every(Number.isFinite))throw Error('Non-finite position');
    return result;
  });
  if(series[0][0]>.001)throw Error('Epoch mismatch for '+id);
  const maneuvers=windows.filter(([begin,end])=>end>=start&&begin<=start+7*DAY).map(([begin])=>(begin-start)/hour);
  return {id,start,altitudeKm:norm(position(rows[i]))/1000-6378.137,maneuvers,series};
}

export const starts=id=>id==='S1A19'?[19,22,24]:id==='S1A'?[9,16,23]:[10,17,24];
export const precise=id=>({gravity:id.startsWith('S')?48:id.startsWith('LAGEOS')?24:12,inertialAxes:true,solidTides:true,
  relativity:true,antennaPowerW:catalog[id].source==='gnss'?({G:240,E:265,C:310})[id[0]]:0});
export function makeForecast(id,day,settings={},fit=false){
  const product=(day==='june'?june:catalog)[id];
  const past=product.rows.slice(0,startIndex(id,day)+1);
  const spec=definition(id,past,settings);
  const calibration=fit && fitHistory(spec,past,product.windows);
  if(calibration?.key)spec.forces[calibration.key]*=calibration.ratio;
  if(calibration?.ecom)spec.forces.ecom=calibration.ecom;
  return {spec,calibration};
}
export function evaluate(id,day,settings={},fit=false){
  const {spec,calibration}=makeForecast(id,day,settings,fit);
  return {...score(id,predict(spec)),calibration};
}
export const checkpoints=row=>[24,72,168].map(h=>+row.series[h][0].toFixed(2));
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const output=[];
  const ids=process.argv[3]?.split(',')??Object.keys(catalog);
  const options=JSON.parse(process.env.FORECAST_OPTIONS??'{}');
  for(const id of ids)for(const day of starts(id)){
    const result=evaluate(id,day,{...(process.env.FORECAST_PRECISE?precise(id):{}),...options},!!process.env.FORECAST_FIT);
    console.log(id,day,...checkpoints(result),result.calibration?.ratio?.toFixed(3)??result.calibration?.skip??'');
    output.push(result);
  }
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(output)+'\n');
}
