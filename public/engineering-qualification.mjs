// Preliminary installation and service-life checks. All geometry is evaluated
// in metres in PNT body axes. No reference data is fetched during analysis.
import {RAD,clamp,add,scale,dot} from './component-math.mjs';
import {panelGeometry,vehicleProperties} from './engineering-vehicle.mjs';

const G=9.80665;
const check=(ok,reason)=>{if(!ok)throw new RangeError(reason);};
const axes=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const names=['+X','−X','+Y','−Y','+Z','−Z'];
const pos=o=>[o.xM,o.yM,o.zM];
const available=(values,pick=Math.min)=>{
  const a=values.filter(Number.isFinite);
  return a.length?pick(...a):null;
};
export const qualificationChoices={
  loadAxis:['X','Y','Z'],doseSource:['constant','history'],shieldModel:['bulk','sectors'],
  aggregation:['incoherent','coherent']
};
export function qualificationDefaults(){
  return {
    mechanics:{loadAxis:'Z',safetyFactor:1.4,harmonicG:0.35,fasteners:4,
      areaPerFastenerMm2:8,sectionPerFastenerMm3:60,offsetMm:12,allowableMpa:140,
      panelLaunchDeg:0},
    sweep:{startDeg:-90,stopDeg:90,thicknessMm:3,requiredGapMm:3,shadowGrid:6,applyShadow:true},
    radiation:{doseSource:'constant',shieldModel:'bulk',doseFactor:1,
      plusXMmAl:1,minusXMmAl:1,plusYMmAl:1,minusYMmAl:1,plusZMmAl:1,minusZMmAl:1},
    compatibility:{aggregation:'incoherent',reserveDb:3},
    mounts:[{part:'panel',fasteners:4,areaPerFastenerMm2:10,sectionPerFastenerMm3:140,
      offsetMm:8,allowableMpa:165,localMmAl:0,limitKrad:0}],
    modes:[{enabled:false,name:'Deployable',naturalHz:35,lossPct:2,participationPct:40}],
    obstacles:[{enabled:false,part:'receiver',dxMm:0,dyMm:0,dzMm:0,widthMm:30,depthMm:24,heightMm:38,mmAl:0.5}],
    coupling:[{enabled:true,source:'downlink',victim:'clock',sourceOffsetDb:0,lossDb:12,immunityOffsetDb:0}],
    exposureHistory:[{year:0,rateKradPerYear:0},{year:3,rateKradPerYear:0}],
    // Neutral response until a user replaces this curve with measured or
    // transported data. No implicit radiation-only benefit from shielding.
    shieldCurve:[{mmAl:0,responsePct:100},{mmAl:4,responsePct:100}]
  };
}
function checked(v,description,strict=false){
  check(Number.isFinite(v)&&(strict?v>0:v>=0),'Check '+description+'.');
}
function ordered(rows,key,dependent,label){
  check(rows?.length>=2,'Supply at least two '+label+' rows.');
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    checked(row[key],label+' '+key);checked(row[dependent],label+' '+dependent);
    if(i)check(row[key]>rows[i-1][key],'Use ascending '+label+' coordinates.');
  }
}
export function qualificationDose(q,o){
  const {designYears:years,doseKradPerYear,shieldFactor}=o.environment;
  checked(years,'mission years');checked(doseKradPerYear,'annual dose');checked(shieldFactor,'shield factor');
  let integratedKrad=0;
  const history=q.exposureHistory;
  if(q.radiation.doseSource==='history'){
    ordered(history,'year','rateKradPerYear','dose history');
    check(history[0].year===0&&history.at(-1).year>=years,'Dose history must start at year zero and span the service life.');
    for(let i=1;i<history.length;i++){
      const L=history[i-1],R=history[i],span=Math.min(R.year,years)-L.year;
      if(span<=0)break;
      // Exact integral of a linearly varying dose rate over a clipped interval.
      integratedKrad+=span*(L.rateKradPerYear+.5*(R.rateKradPerYear-L.rateKradPerYear)*span/(R.year-L.year));
    }
  }else integratedKrad=doseKradPerYear*years;
  return {integratedKrad,projectedMissionDoseKrad:integratedKrad*shieldFactor,years};
}
function makeBoxes(c,q){
  const box={part:c.components.find(o=>o.type==='bus').id,center:[0,0,0],half:[c.geometry.widthM/2,c.geometry.depthM/2,c.geometry.heightM/2],mmAl:0};
  const boxes=[box];
  for(const ob of q.obstacles){
    if(!ob.enabled)continue;
    const part=c.components.find(o=>o.id===ob.part);
    check(part&&part.type!=='panel','Obstacle requires a fixed part on the vehicle.');
    const sizes=[ob.widthMm,ob.depthMm,ob.heightMm],offset=[ob.dxMm,ob.dyMm,ob.dzMm];
    check(sizes.every(v=>Number.isFinite(v)&&v>0)&&offset.every(Number.isFinite),'Check obstacle dimensions and placement.');
    checked(ob.mmAl,'obstacle shield');
    boxes.push({part:ob.part,center:add(pos(part),scale(offset,.001)),half:scale(sizes,.0005),mmAl:ob.mmAl});
  }
  return boxes;
}
// Ray/slab intersection. A positive path length is needed. A tangent point
// or an object behind the aperture cannot remove incident sunlight.
function intercept(box,origin,ray){
  let lo=0,hi=Infinity;
  for(let i=0;i<3;i++){
    const x=box.center[i]-origin[i],d=ray[i],h=box.half[i];
    if(Math.abs(d)<1e-14){if(Math.abs(x)>h)return false;continue;}
    const a=(x-h)/d,b=(x+h)/d;
    lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
    if(hi<=lo)return false;
  }
  return hi>lo+1e-12;
}
function shade(c,q,orbit,pitchDeg,panelDeg,boxes,bodySun){
  const p=panelGeometry(c,panelDeg),a=(orbit.sunAngleDeg-pitchDeg)*RAD;
  const projection=orbit.sunProjection??1;
  const v=bodySun??[projection*Math.sin(a),orbit.sunCross??Math.sqrt(Math.max(0,1-projection**2)),projection*Math.cos(a)];
  if(!p.lengthM||dot(v,p.normal)<=1e-10)return 0;
  const n=q.sweep.shadowGrid;
  check(Number.isInteger(n)&&n>0,'Enter a positive whole number of shadow samples per panel edge.');
  // A box entirely on the back side of the cell plane cannot shade it.
  const possible=boxes.filter(o=>dot(o.center,p.normal)-dot(p.hingeM,p.normal)+
    Math.abs(p.normal[0])*o.half[0]+Math.abs(p.normal[2])*o.half[2]>0);
  if(!possible.length)return 0;
  let hits=0;
  for(let i=0;i<n;i++){
    const v0=add(p.hingeM,scale(p.along,(i+.5)*p.lengthM/n));
    for(let j=0;j<n;j++){
      const origin=[v0[0],v0[1]+p.widthM*((j+.5)/n-.5),v0[2]];
      if(possible.some(o=>intercept(o,origin,v)))hits++;
    }
  }
  return 100*hits/(n*n);
}
export function panelShadePct(c,q,orbit,pitchDeg,panelDeg,bodySun){
  if(!q?.sweep.applyShadow||orbit.sunlight<=0)return 0;
  return shade(c,q,orbit,pitchDeg,panelDeg,makeBoxes(c,q),bodySun);
}

// Distance from the rectangular moving panel to a box. Both have an axis
// parallel to Y, so the orthogonal problem is a segment versus an XZ box.
function faceDistance(p,box){
  const lo=box.center.map((v,k)=>v-box.half[k]-p.hingeM[k]);
  const hi=box.center.map((v,k)=>v+box.half[k]-p.hingeM[k]);
  const y=Math.max(0,lo[1]-p.widthM/2,-hi[1]-p.widthM/2);
  let squared=Infinity;
  // Distance squared on the segment is piecewise quadratic. Include every
  // breakpoint plus projections of all four corners onto the segment.
  const knots=[0,p.lengthM];
  for(const k of [0,2])if(Math.abs(p.along[k])>1e-14)knots.push(lo[k]/p.along[k],hi[k]/p.along[k]);
  for(const x of [lo[0],hi[0]])for(const z of [lo[2],hi[2]])knots.push(x*p.along[0]+z*p.along[2]);
  for(const t of knots){
    const a=clamp(t,0,p.lengthM),x=a*p.along[0],z=a*p.along[2];
    squared=Math.min(squared,(x-clamp(x,lo[0],hi[0]))**2+(z-clamp(z,lo[2],hi[2]))**2);
  }
  return Math.sqrt(squared+y*y);
}
export function installationClearance(c,q,angle){
  const p=panelGeometry(c,angle);
  if(!p.lengthM)return [];
  return makeBoxes(c,q).map(box=>({...box,marginMm:1000*faceDistance(p,box)-q.sweep.thicknessMm/2-q.sweep.requiredGapMm}));
}
function deploymentCase(c,q,box){
  const {startDeg,stopDeg,thicknessMm,requiredGapMm}=q.sweep;
  const panel=panelGeometry(c,startDeg),hinge=panel.hingeM;
  const lo=box.center.map((x,i)=>x-box.half[i]-hinge[i]),hi=box.center.map((x,i)=>x+box.half[i]-hinge[i]);
  const angles=new Set([startDeg,stopDeg]);
  // A hinge sweeps a circular sector. Closest features are a radial
  // boundary, projected corner, or edge normal. Include all extrema
  // even for clearances narrower than a degree.
  function insert(a){
    for(const v of [a-360,a,a+360])if(v>=Math.min(startDeg,stopDeg)&&v<=Math.max(startDeg,stopDeg))angles.add(v);
  }
  for(const a of [-180,-90,0,90,180])insert(a);
  for(const x of [lo[0],hi[0]])for(const z of [lo[2],hi[2]])insert(Math.atan2(-z,x)/RAD);
  const gap=angle=>1000*faceDistance(panelGeometry(c,angle),box)-thicknessMm/2;
  const candidates=[...angles].sort((a,b)=>stopDeg>=startDeg?a-b:b-a);
  let minimumGapMm=Infinity,closestDeg=null,firstContactDeg=null,prev=startDeg;
  for(const a of candidates){
    const value=gap(a);
    if(value<minimumGapMm){minimumGapMm=value;closestDeg=a;}
    if(firstContactDeg===null&&value<=requiredGapMm+1e-9){
      let L=prev,H=a;
      for(let i=0;i<48;i++){
        const mid=(L+H)/2;
        if(gap(mid)>requiredGapMm+1e-9)L=mid;else H=mid;
      }
      firstContactDeg=H;
    }
    prev=a;
  }
  const travelMarginDeg=c.panel.travelDeg-Math.max(Math.abs(startDeg),Math.abs(stopDeg));
  return {part:box.part,minimumGapMm,requiredGapMm,clearanceMarginMm:minimumGapMm-requiredGapMm,
    closestDeg,firstContactDeg,travelMarginDeg,pass:firstContactDeg===null&&travelMarginDeg>=0};
}

function response(name,frequencyHz,lossPct,participationPct,forcingHz,g){
  checked(frequencyHz,'natural frequency',true);checked(lossPct,'modal damping',true);checked(participationPct,'modal participation');
  const ratio=forcingHz/frequencyHz,d=2*lossPct/100*ratio;
  const transmissibility=Math.hypot(1,d)/Math.hypot(1-ratio*ratio,d);
  return {name,frequencyHz,lossPct,participationPct,forcingHz,transmissibility,responseG:transmissibility*g*participationPct/100};
}
function loadCase(part,placement,loadG,axis,safety,center,massKg){
  const {fasteners,areaPerFastenerMm2,sectionPerFastenerMm3,offsetMm,allowableMpa}=placement;
  check(Number.isSafeInteger(fasteners)&&fasteners>=1,'Enter the number of fasteners on '+part.id+'.');
  for(const [k,v] of Object.entries({areaPerFastenerMm2,sectionPerFastenerMm3,allowableMpa}))checked(v,k,true);
  checked(offsetMm,'mount length');
  const forceN=loadG*G*massKg;
  const install=pos(part);
  const armMm=offsetMm+1e3*Math.hypot(...center.map((x,i)=>i===axis?0:x-install[i]));
  const momentNm=forceN*armMm/1000;
  const stressMpa=safety*(forceN/areaPerFastenerMm2+momentNm*1000/sectionPerFastenerMm3)/fasteners;
  return {forceN,armMm,momentNm,stressMpa,allowableMpa,stressMarginMpa:allowableMpa-stressMpa};
}
function responseAt(curve,x){
  if(x<curve[0].mmAl||x>curve.at(-1).mmAl)return null;
  for(let j=1;j<curve.length;j++){
    const a=curve[j-1],b=curve[j];
    if(x<=b.mmAl)return (a.responsePct+(b.responsePct-a.responsePct)*(x-a.mmAl)/(b.mmAl-a.mmAl))/100;
  }
  return null;
}
function environments(q,base,boxes,part,center,localMmAl,limitKrad,exposure){
  const r=q.radiation,sector=r.shieldModel==='sectors';
  const depth=[r.plusXMmAl,r.minusXMmAl,r.plusYMmAl,r.minusYMmAl,r.plusZMmAl,r.minusZMmAl];
  let factor=1;
  if(sector){
    factor=0;
    for(let i=0;i<axes.length;i++){
      const direction=axes[i];
      let mmAl=localMmAl;
      for(const [k,box] of boxes.entries()){
        if(k>0&&box.part===part.id)continue;
        if(intercept(box,center,direction))mmAl+=k?box.mmAl:depth[i];
      }
      const ratio=responseAt(q.shieldCurve,mmAl);
      exposure.push({part:part.id,face:names[i],mmAl,relativePct:ratio==null?null:ratio*100,
        doseKrad:ratio==null?null:base.projectedMissionDoseKrad*ratio});
      if(ratio===null)factor=null;
      else if(factor!==null)factor+=ratio/6;
    }
  }
  const doseKrad=factor==null?null:factor*base.projectedMissionDoseKrad;
  const doseMarginKrad=doseKrad==null?null:limitKrad-r.doseFactor*doseKrad;
  let lifeYears=null;
  if(doseKrad>0){
    if(r.doseSource==='constant')lifeYears=base.years*limitKrad/(doseKrad*r.doseFactor);
    else if(doseMarginKrad<=0){
      let l=0,h=base.years;
      for(let j=0;j<45;j++){
        const y=(l+h)/2;
        const partial=qualificationDose(q,{environment:{designYears:y,doseKradPerYear:0,shieldFactor:1}});
        if(partial.integratedKrad/base.integratedKrad*doseKrad*r.doseFactor>=limitKrad)h=y;else l=y;
      }
      lifeYears=h;
    }
  }
  return {doseKrad,limitKrad,doseMarginKrad,lifeYears};
}

function interfacesFor(c,q,s){
  const rows=[],byVictim=new Map(),ids=new Set(c.components.map(x=>x.id));
  const {reserveDb,aggregation}=q.compatibility;
  checked(reserveDb,'compatibility reserve');
  const factor=aggregation==='coherent'?20:10;
  for(const r of q.coupling){
    if(!r.enabled)continue;
    check(ids.has(r.source)&&ids.has(r.victim)&&r.source!==r.victim,'Choose two installed components for each coupling path.');
    checked(r.lossDb,'coupling loss');
    check([r.sourceOffsetDb,r.immunityOffsetDb].every(Number.isFinite),'Check emission and immunity offsets.');
    const levelDbuv=s.emissionDbuv+r.sourceOffsetDb-r.lossDb;
    const immunityDbuv=s.immunityDbuv+r.immunityOffsetDb;
    if(!byVictim.has(r.victim))byVictim.set(r.victim,[]);
    byVictim.get(r.victim).push(levelDbuv);
    rows.push({source:r.source,victim:r.victim,levelDbuv,immunityDbuv,reserveDb});
  }
  for(const r of rows){
    const levels=byVictim.get(r.victim),high=Math.max(...levels);
    r.combinedDbuv=high+factor*Math.log10(levels.reduce((a,b)=>a+10**((b-high)/factor),0));
    r.marginDb=r.immunityDbuv-r.combinedDbuv-reserveDb;
  }
  return rows;
}

export function qualify(vehicle,q,operations,samples=[]){
  const {mechanics:m,sweep,radiation:r}=q,s=operations.structure;
  const base=qualificationDose(q,operations);
  for(const group of [m,sweep,r,q.compatibility])for(const [key,v] of Object.entries(group)){
    if(qualificationChoices[key])check(qualificationChoices[key].includes(v),'Choose a valid '+key+'.');
    if(typeof v==='number')check(Number.isFinite(v),'Check '+key+'.');
  }
  checked(r.doseFactor,'radiation factor',true);
  checked(m.safetyFactor,'load safety factor',true);
  checked(m.harmonicG,'vibration input');
  checked(sweep.thicknessMm,'panel thickness');checked(sweep.requiredGapMm,'sweep clearance');
  check(Number.isSafeInteger(sweep.shadowGrid)&&sweep.shadowGrid>0,'Use a positive shadow grid.');
  check([sweep.startDeg,sweep.stopDeg,m.panelLaunchDeg].every(v=>Math.abs(v)<=180),'Use hinge angles within ±180°.');
  if(r.shieldModel==='sectors'){
    ordered(q.shieldCurve,'mmAl','responsePct','shield response');
    for(const [k,v] of Object.entries(r))if(k.endsWith('MmAl'))checked(v,'Al equivalent depth');
  }
  const boxes=makeBoxes(vehicle,q);
  const deployment=vehicle.panel.areaM2>0?boxes.map(o=>deploymentCase(vehicle,q,o)):[];
  const modes=[response('Primary',s.modeHz,s.dampingPct,100,s.forcingHz,m.harmonicG),
    ...q.modes.filter(x=>x.enabled).map(o=>response(o.name,o.naturalHz,o.lossPct,o.participationPct,s.forcingHz,m.harmonicG))];
  const peakResponseG=s.launchG+Math.hypot(...modes.map(o=>o.responseG));
  const interfaces=interfacesFor(vehicle,q,s);
  const axis='XYZ'.indexOf(m.loadAxis);
  const placements=new Map(q.mounts.map(o=>[o.part,o]));
  check(placements.size===q.mounts.length,'Use one load and shielding override per part.');
  for(const row of q.mounts){
    check(vehicle.components.some(o=>o.id===row.part),'Unknown mounted component '+row.part+'.');
    checked(row.limitKrad,'dose limit');checked(row.localMmAl,'local shielding');
  }
  const launch=vehicleProperties(vehicle,{panelDeg:m.panelLaunchDeg});
  const exposure=[];
  const components=vehicle.components.map(part=>{
    const row=placements.get(part.id);
    const isBus=part.type==='bus',p=launch.panel;
    // The bus row is the spacecraft-to-launcher interface. Component loads
    // on that same bus are reported separately and must never be added to it.
    const center=isBus?launch.centerM:part.type==='panel'?add(p.hingeM,scale(p.along,p.lengthM/2)):pos(part);
    const massKg=isBus?launch.massKg:part.massKg;
    const loads=loadCase(part,row??m,peakResponseG,axis,m.safetyFactor,center,massKg);
    const effects=environments(q,base,boxes,part,isBus?pos(part):center,row?.localMmAl??0,
      row?.limitKrad||operations.environment.partLimitKrad,exposure);
    return {part:part.id,scope:isBus?'Whole vehicle':'Part',massKg,...loads,...effects};
  });
  const validDoses=components.every(x=>x.doseMarginKrad!=null);
  const contacts=deployment.map(d=>d.firstContactDeg).filter(Number.isFinite);
  const firstContactDeg=available(contacts,sweep.startDeg<=sweep.stopDeg?Math.min:Math.max);
  let maxBlockedPct=null;
  for(const row of samples){
    if(row.sunlightPct<=0)continue;
    const value=row.blockedPct??(sweep.applyShadow&&Number.isFinite(row.sunAngleDeg)?
      shade(vehicle,q,row,row.startPitchDeg??row.pitchDeg,row.startPanelDeg??row.panelDeg,boxes):null);
    if(Number.isFinite(value))maxBlockedPct=Math.max(maxBlockedPct??0,value);
  }
  const metrics={
    clearanceMarginMm:available(deployment.map(o=>o.clearanceMarginMm)),firstContactDeg,
    deploymentPass:deployment.every(x=>x.pass),peakResponseG,minLaunchMarginG:s.qualificationG-peakResponseG,
    minStressMarginMpa:available(components.map(o=>o.stressMarginMpa)),
    minEmcMarginDb:available(interfaces.map(o=>o.marginDb)),
    minDoseMarginKrad:validDoses?available(components.map(o=>o.doseMarginKrad)):null,
    designLifeYears:base.years,doseLimitYears:validDoses?available(components.map(o=>o.lifeYears)):null,
    projectedMissionDoseKrad:base.projectedMissionDoseKrad,maxBlockedPct
  };
  return {metrics,components,deployment,modes,interfaces,exposure};
}
