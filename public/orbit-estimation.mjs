// Offline position-only least squares. All residuals use prediction minus
// reference in metres. Hold-out times are never passed to the estimator.
import {satelliteRecord,stateAt} from './astro.mjs';
import {createVehicle} from './vehicles.mjs';
import {trajectoryBounds,trajectoryProvider} from './trajectory.mjs';
import {ECOM_TERMS,advancedTrajectory} from './forces.mjs';
import {cross,unit,resolve} from './component-math.mjs';
import {samplesInTeme,asTeme,readOrbitFile} from './orbit-exchange.mjs';
import {frameProvenance} from './frame-metadata.mjs';
import {importScenario} from './scenarios.mjs';
import {csvTable} from './figures.mjs';

const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
const vec=({x,y,z})=>[x,y,z];
const sum=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
const rms=v=>Math.sqrt(sum(v,v)/(v.length/3));
const epoch=t=>new Date(t).toISOString();
const keys=['X','Y','Z','VX','VY','VZ'];
export function sampleTimes(start,end,stepSeconds){
  const step=Math.round(stepSeconds*1000);
  check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&end>start,'Choose an increasing UTC interval.');
  check(Number.isSafeInteger(step)&&step>=1,'Choose a positive sample interval in seconds.');
  const count=Math.ceil((end-start)/step);
  return [...Array.from({length:count},(_,i)=>start+step*i),end];
}
function trajectory(record,times,library){
  const sat=satelliteRecord(record,library);
  return times.map(t=>{
    const s=stateAt(sat,t,library);
    check(s?.position&&s?.velocity,record[1]+' is unavailable at '+epoch(t)+'. Check the common interval.');
    const row=[t,...vec(s.position),...vec(s.velocity)];
    check(row.every(Number.isFinite),'Invalid propagated state at '+epoch(t));
    return row;
  });
}
function compare(record,rows,library){
  return trajectory(record,rows.map(row=>row[0]),library).flatMap((p,i)=>[
    (p[1]-rows[i][1])*1000,(p[2]-rows[i][2])*1000,(p[3]-rows[i][3])*1000]);
}
function basis(row){
  const p=row.slice(1,4),v=row.slice(4),r=unit(p),n=unit(cross(p,v));
  check(r&&n,'The reference orbit plane is undefined at '+epoch(row[0])+'.');
  return [r,cross(n,r),n];
}
function referenceRows(request,library){
  const {trial,reference,arc,stepSeconds}=request;
  check(trial&&!!reference!==!!arc,'Choose one prediction and one reference orbit.');
  check(!reference||trial[0]!==reference[0],'Choose different spacecraft for the two trajectories.');
  const a=trajectoryBounds(trial),b=arc?{analysisStart:arc.start,end:arc.end}:trajectoryBounds(reference);
  const start=Math.max(request.start,a.analysisStart,b.analysisStart),end=Math.min(request.end,a.end,b.end);
  check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&end>start,'The selected orbits and time interval do not overlap.');
  if(arc)return samplesInTeme(arc,trial[16]?.forces,library,start,end);
  // A previously imported ephemeris still has precise native timestamps.
  if(reference[16]?.kind==='ephemeris')return reference[16].samples.filter(r=>r[0]>=start&&r[0]<=end);
  return trajectory(reference,sampleTimes(start,end,stepSeconds),library);
}

export function availableEstimates(record){
  const spec=record?.[16];
  if(spec?.kind!=='ideal'||spec.samples||spec.sequence||spec.mission||spec.insertion!=null)return [];
  const keys=['state'];
  if(spec.forces?.drag)keys.push('drag');
  if(spec.forces?.srp)keys.push('srp','ecom');
  return keys;
}

function parameters(record,fit,library){
  check(fit.every(key=>availableEstimates(record).includes(key)),'Select a designed orbit and enable the chosen forces in its properties.');
  check(!(fit.includes('srp')&&fit.includes('ecom')),'Choose solar area or the empirical pressure terms, since D0 can absorb area.');
  const {forces,propagator,model,color,attitude}=record[16];
  const pv=trajectory(record,[record[2]],library)[0].slice(1).map(x=>x*1000);
  const fields=[];
  if(fit.includes('state'))keys.forEach((name,i)=>fields.push({
    name,unit:i<3?'m':'m/s',initial:pv[i],step:i<3?.5:.0005,
    assign:({pv},x)=>{pv[i]=x}
  }));
  for(const key of ['drag','srp'])if(fit.includes(key)){
    const field=key+'AreaM2',initial=forces[field];
    fields.push({name:key==='drag'?'Drag area':'Solar area',unit:'m²',initial,step:initial*.01,min:0,max:forces.massKg,
      assign:({forces},x)=>{forces[field]=x}});
  }
  if(fit.includes('ecom')){
    const prior=[20,3,5,5,5,5,5];
    ECOM_TERMS.forEach((name,i)=>fields.push({name,unit:'nm/s²',initial:forces.ecom?.[i]??0,prior:prior[i],step:1,min:-500,max:500,
      assign:({forces},x)=>{forces.ecom??=Array(7).fill(0);forces.ecom[i]=x}}));
  }
  const make=values=>{
    const settings={pv:pv.slice(),forces:structuredClone(forces)};
    fields.forEach((f,i)=>f.assign(settings,values[i]));
    const y=settings.pv.map(x=>x/1000);
    return createVehicle({id:record[0],name:record[1],kind:'ideal',epoch:record[2],model,color,attitude,propagator,
      forces:settings.forces,definition:{sourceType:'cartesian',frame:'TEME',positionKm:y.slice(0,3),velocityKmS:y.slice(3)}},library);
  };
  return {fields,make};
}

// Twice-reorthogonalized modified Gram-Schmidt QR in scaled coordinates.
// The triangular factor maps independent perturbations of size sigma into
// a parameter covariance factor, without forming normal equations.
export function leastSquares(columns,residual,sigma){
  const k=columns.length,scale=columns.map(c=>Math.sqrt(sum(c,c)));
  const q=[],r=Array.from({length:k},()=>Array(k).fill(0));
  for(let i=0;i<k;i++){
    check(scale[i]>1e-10,'This arc has no measurable response to a chosen parameter. Try a longer interval or fewer parameters.');
    const v=columns[i].map(x=>x/scale[i]);
    for(let pass=0;pass<2;pass++)for(let j=0;j<i;j++){
      const coeff=sum(q[j],v);r[j][i]+=coeff;
      for(let m=0;m<v.length;m++)v[m]-=coeff*q[j][m];
    }
    r[i][i]=Math.sqrt(sum(v,v));
    check(r[i][i]>1e-7,'Parameters are poorly separated. Fit fewer terms or extend the estimation arc.');
    q.push(v.map(x=>x/r[i][i]));
  }
  const solve=b=>{
    const x=b.slice();
    for(let i=k-1;i>=0;i--){
      for(let j=i+1;j<k;j++)x[i]-=r[i][j]*x[j];
      x[i]/=r[i][i];
    }
    return x.map((v,i)=>v/scale[i]);
  };
  const step=solve(q.map(v=>-sum(v,residual)));
  const factor=q.map((_,i)=>solve(q.map((_,j)=>i===j?sigma:0)));
  const covariance=q.map((_,i)=>q.map((_,j)=>factor.reduce((s,col)=>s+col[i]*col[j],0)));
  return {step,covariance,factor};
}
function jacobian(make,fields,x,rows,library){
  return fields.map((f,i)=>{
    const offset=h=>x.map((v,j)=>i===j?v+h:v);
    // Switch to an inward one-sided stencil near an allowed bound.
    const h=x[i]+f.step>f.max?0:f.step,k=x[i]-f.step<=f.min?0:f.step;
    check(h+k>0,'This parameter is too close to the physical limits.');
    const plus=compare(make(offset(h)),rows,library),minus=compare(make(offset(-k)),rows,library);
    return plus.map((value,j)=>(value-minus[j])/(h+k));
  });
}
function linearization(columns,fields,x,residual,sigma){
  const a=columns.map(c=>c.slice()),b=residual.slice();
  fields.forEach((f,i)=>{
    if(!f.prior)return;
    a.forEach((col,j)=>col.push(i===j?sigma/f.prior:0));
    b.push((x[i]-f.initial)*sigma/f.prior);
  });
  return leastSquares(a,b,sigma);
}
function estimate(record,fit,rows,library,sigma,progress){
  const {fields,make}=parameters(record,fit,library);
  check(rows.length>=Math.max(4,fields.length+1),'Use at least '+Math.max(4,fields.length+1)+' epochs before the fit cutoff.');
  check(Number.isFinite(sigma)&&sigma>0,'Enter positive position uncertainty in metres per axis.');
  let x=fields.map(f=>f.initial),v=compare(record,rows,library);
  const cost=(v,x)=>sum(v,v)+fields.reduce((s,f,i)=>s+(f.prior?((x[i]-f.initial)*sigma/f.prior)**2:0),0);
  const history=[rms(v)];
  let stop='Iteration limit';
  for(let i=0;i<5;i++){
    if(rms(v)<1e-5){stop='Residual below numerical floor';break}
    progress('Iteration '+(i+1)+' · fit RMS '+rms(v).toPrecision(4)+' m');
    const derivatives=jacobian(make,fields,x,rows,library);
    const {step}=linearization(derivatives,fields,x,v,sigma);
    const current=cost(v,x);
    let accepted=false;
    for(let fraction=1;fraction>=1/32;fraction/=2){
      const next=x.map((a,k)=>a+step[k]*fraction);
      let w;
      try{w=compare(make(next),rows,library)}catch{continue} // Invalid orbit, retry a smaller step.
      if(cost(w,next)>=current)continue;
      x=next;v=w;accepted=true;history.push(rms(v));break;
    }
    if(!accepted){stop='No further decreasing step';break}
    if(current-cost(v,x)<1e-7*current){stop='Small relative cost change';break}
  }
  return {fields,x,make,history,stop};
}
function diagnostic(result,rows,fitCount,library,sigma){
  const {fields,x,make,history,stop}=result;
  const record=make(x),residual=compare(record,rows,library);
  const jac=jacobian(make,fields,x,rows,library),length=3*fitCount;
  const {covariance,factor}=linearization(jac.map(c=>c.slice(0,length)),fields,x,residual.slice(0,length),sigma);
  const parameters=fields.map(({assign,step,...meta},i)=>({...meta,value:x[i],sigma:Math.sqrt(covariance[i][i])}));
  const positionSigma=rows.map((row,i)=>{
    const axes=basis(row);
    const derivatives=jac.map(col=>resolve(axes,col.slice(3*i,3*i+3)));
    return axes.map((_,axis)=>Math.hypot(...factor.map(col=>sum(col,derivatives.map(v=>v[axis])))));
  });
  return {record,residual,parameterFit:{epoch:record[2],parameters,covariance,history,stop,sigma},positionSigma};
}
export function estimateOrbit(request,library,progress=()=>{}){
  const {trial,fit=[],cutoff,sigmaM=1}=request;
  const rows=referenceRows(request,library);
  check(rows.length>=2,'Choose an interval with at least two common epochs.');
  progress('Evaluating '+rows.length+' reference epochs');
  const initial=compare(trial,rows,library);
  let result,fitCount=0;
  if(fit.length){
    check(Number.isSafeInteger(cutoff)&&cutoff>rows[0][0]&&cutoff<rows.at(-1)[0],'Place the fit cutoff inside the common interval and leave later epochs for prediction.');
    check(trial[2]<=cutoff,'The prediction orbit epoch must be at or before the fit cutoff.');
    fitCount=rows.findIndex(row=>row[0]>cutoff);
    const estimateResult=estimate(trial,fit,rows.slice(0,fitCount),library,sigmaM,progress);
    progress('Propagating formal covariance and scoring held-out epochs');
    result=diagnostic(estimateResult,rows,fitCount,library,sigmaM);
  }
  const samples=rows.map((row,i)=>{
    const axes=basis(row),delta=res=>{
      const dr=res.slice(i*3,i*3+3);
      return [Math.hypot(...dr),...resolve(axes,dr)];
    };
    return {t:row[0],initial:delta(initial),...(result?{solution:delta(result.residual),sigma:result.positionSigma[i]}:{})};
  });
  const summary=(from,to)=>{
    const values=flat=>flat.slice(3*from,3*to);
    return {count:to-from,initial:rms(values(initial)),...(result?{solution:rms(values(result.residual))}:{})};
  };
  const span={start:rows[0][0],end:rows.at(-1)[0]};
  const frames={prediction:trial[16]?.exchange?.provenance??frameProvenance({...span,frame:'TEME'},trial[16]?.forces),
    reference:request.arc?frameProvenance({...request.arc,...span},trial[16]?.forces):
      request.reference[16]?.exchange?.provenance??frameProvenance({...span,frame:'TEME'},request.reference[16]?.forces)};
  return {samples,frames,fitCount,initialName:trial[1],referenceName:request.arc?.name??request.reference[1],
    ...(result?{estimated:result.record,fit:result.parameterFit,cutoff,training:summary(0,fitCount)}:{}),
    prediction:summary(fitCount,samples.length)};
}
// Studio and the paired browser publish the same model, covariance and held-out
// diagnostics. The destination allocates a new ID without modifying the trial.
export function estimatedOrbitRecord(result){
  const {fit,samples,training,prediction}=result;
  if(!fit||!result.estimated)throw Error('Choose a completed position fit before inserting its estimated orbit.');
  const record=structuredClone(result.estimated);
  record[1]=result.initialName.slice(0,70)+' · estimate';
  record[16].positionFit=structuredClone({...fit,source:result.referenceName,original:result.initialName,
    arcStart:samples[0].t,cutoff:result.cutoff,testEnd:samples.at(-1).t,training,prediction});
  return record;
}

export function comparisonCsv(result){
  const suffix=['3d_m','radial_m','along_m','normal_m'];
  const columns=['utc','arc',...suffix.map(k=>'original_'+k)];
  if(result.fit)columns.push(...suffix.map(k=>'fit_'+k),'sigma_radial_m','sigma_along_m','sigma_normal_m');
  return [columns.join(','),...result.samples.map((s,i)=>[epoch(s.t),i<result.fitCount?'training':result.fit?'prediction':'comparison',
    ...s.initial,...(s.solution??[]),...(s.sigma??[])].join(','))].join('\r\n')+'\r\n';
}

const horizons=[1,3,7];
function aliasesFor(text){
  const pairs=new Map();
  for(const line of text.trim().split(/[,\n]/).filter(s=>s.trim())){
    const [a,b,extra]=line.split('=').map(s=>s.trim());
    check(a&&b&&extra==null&&!pairs.has(a),'Enter each alias once as spacecraft = reference, separated by commas.');
    pairs.set(a,b);
  }
  return pairs;
}
// End-point slope of a degree-nine least-squares polynomial on a uniform
// trailing window. The derivative row of the Vandermonde pseudoinverse is
// in samples. Subtracting the last position improves conditioning.
const slope25=[-.13064206577685417,.4138045347798138,-.18985140936796774,-.3418684380944224,-.05937482702719527,
  .24939329242850453,.31521680659529283,.1270221097026052,-.15151229040644634,-.3254047784528556,
  -.28525931935317994,-.05667034144988623,.2232451120023048,.3822002237176032,.306769723178061,
  .013832287946581681,-.33574636526635393,-.5011051953875552,-.2975570628086955,.23613250546968245,
  .7261535539439615,.5504299437466578,-.6675050418227989,-1.87260613362515,1.670903175328293];
function referenceSeed(segment,side,method,forces,library){
  const pieces=side==='before'?segment.slice().reverse():segment;
  const first=pieces[0].arc,edge=side==='before'?first.rows.at(-1):first.rows[0];
  const count=edge.length===7?1:method==='fit25'?25:9;
  const rows=[],files=[];
  for(const {arc,file} of pieces){
    check(arc.basis===first.basis&&arc.frame===first.frame,'Seed would cross a reference frame change.');
    files.push(file);
    const n=count-rows.length;
    if(side==='before')rows.unshift(...arc.rows.slice(-n));else rows.push(...arc.rows.slice(0,n));
    if(rows.length===count)break;
  }
  check(rows.length===count,'Need '+count+' consecutive positions '+side+' this gap.');
  let pv;
  if(count===1)pv=asTeme(edge,first.basis,forces,library);
  else{
    const step=rows[1][0]-rows[0][0];
    check(rows.every((r,i)=>r[0]===rows[0][0]+i*step),'Velocity estimation needs equally spaced samples.');
    // An endpoint polynomial through a long orbital arc can report a
    // numerically plausible but meaningless velocity. Check span in phase.
    const rMin=Math.min(...rows.map(r=>Math.hypot(...r.slice(1,4))));
    const phase=(count-1)*step/1000*Math.sqrt(398600.4418/rMin**3);
    check(phase<Math.PI,'Velocity fit would span at least half a circular orbit at the minimum radius. Use denser positions or supplied velocities.');
    if(count===9){
      const arc={...first,rows:rows.map(r=>r.slice(0,4)),start:rows[0][0],end:rows.at(-1)[0]};
      pv=samplesInTeme(arc,forces,library).at(-1);
    }else{
      const pos=rows.map(r=>asTeme(r.slice(0,4),first.basis,forces,library));
      const end=pos.at(-1),v=[0,0,0];
      for(let i=0;i<count;i++)for(let j=0;j<3;j++)v[j]+=slope25[i]*(pos[i][j+1]-end[j+1])*1000/step;
      pv=[...end,...v];
    }
  }
  const xyz=([x,y,z])=>({x,y,z}),time=pv[0];
  return {time,start:rows[0][0],files:[...new Set(files)],samples:count,method:count===1?'file':method,
    position:xyz(pv.slice(1)),velocity:xyz(pv.slice(4))};
}
function metresBetween(a,b){
  check(a?.position&&b?.position,'Propagation unavailable at requested time.');
  const metres=1000*Math.hypot(a.position.x-b.position.x,a.position.y-b.position.y,a.position.z-b.position.z);
  check(Number.isFinite(metres),'Invalid predicted position.');
  return metres;
}
// Inputs can be single days, a complete archive or only checkpoint files.
// Gaps describe the supplied reference coverage, never a proven burn.
function continuity(arcs,start,stop){
  const segments=[],windows=new Map();
  let overlap=false,last;
  for(const pair of arcs.slice().sort((a,b)=>a.arc.start-b.arc.start)){
    const {arc}=pair;
    for(const w of arc.windows??[])if(w[0]<=stop&&w[1]>=start)windows.set(String(w),w);
    if(arc.end<start||arc.start>stop)continue;
    if(last&&arc.start<=last.end)overlap=true;
    if(!last||arc.start-last.end>1.5*Math.max(last.cadence,arc.cadence))segments.push([]);
    segments.at(-1).push(pair);
    if(!last||arc.end>last.end)last=arc;
  }
  return {segments,windows:[...windows.values()],overlap,stop};
}
function investigate(record,sat,library,continuity,checks,recovery){
  const {segments,windows,overlap}=continuity,start=record[2],spec=record[16],forces=spec?.forces;
  const gaps=[],first=segments[0]?.[0].arc.start;
  const missingStart=first==null||first>start;
  const reference=(arc,row)=>{
    const [,x,y,z]=asTeme(row,arc.basis,forces,library);
    return {position:{x,y,z}};
  };
  if(!overlap)for(let i=1;i<segments.length;i++){
    const left=segments[i-1],right=segments[i],a=left.at(-1),b=right[0];
    const before=a.arc.end,after=b.arc.start;
    const gap={before,after,from:a.file,to:b.file,spanSeconds:(after-before)/1000};
    gaps.push(gap);
    try{
      gap.beforeM=metresBetween(stateAt(sat,before,library),reference(a.arc,a.arc.rows.at(-1)));
      gap.afterM=metresBetween(stateAt(sat,after,library),reference(b.arc,b.arc.rows[0]));
    }catch(e){gap.error=e.message}
    if(recovery==='none')continue;
    try{
      check(spec?.kind==='ideal'&&spec.propagator==='advanced'&&!spec.sequence&&spec.insertion==null,
        'Recovery requires an Advanced orbit without a sequence or ascent.');
      const seed=referenceSeed(right,'after',recovery,forces,library);
      check(seed.time<=continuity.stop,'Initialization extends past the forecast period.');
      check(!windows.some(([a,b])=>a<=seed.time&&b>=seed.start),'Maneuver flags overlap the post-gap initialization.');
      gap.recovery=seed;
      try{
        const pre=referenceSeed(left,'before',recovery,forces,library);
        check(!windows.some(([a,b])=>a<=seed.time&&b>=pre.start),'Maneuver flags overlap the gap or initialization.');
        gap.bridgeM=metresBetween(advancedTrajectory(pre,pre.time,forces)(seed.time),seed);
        gap.preStart=pre.start;
      }catch(e){gap.bridgeError=e.message}
      const targets=checks.filter(c=>!c.error&&c.t>=after&&c.t<=right.at(-1).arc.end);
      check(targets.length,'No exact checkpoint in the post-gap segment.');
      for(const c of targets){
        if(c.t<=seed.time)c.recoveryError='Checkpoint is inside the post-gap initialization.';
        else if(windows.some(([a,b])=>a<=c.t&&b>=seed.time))c.recoveryError='Maneuver flag after initialization.';
      }
      // Score every native epoch up to each checkpoint. A small final error
      // can mask a large interior peak even on a short, continuous holdout.
      const pending=targets.filter(c=>!c.recoveryError);
      if(!pending.length)continue;
      const solve=advancedTrajectory(seed,seed.time,forces);
      let count=0,sumSquares=0,peakM=-1,peakTime,firstTime;
      for(const {arc} of right){
        for(const row of arc.rows){
          const t=row[0];
          if(t<=seed.time)continue;
          if(t>pending.at(-1).t)break;
          const metres=metresBetween(solve(t),reference(arc,row));
          firstTime??=t;count++;sumSquares+=metres*metres;
          if(metres>peakM){peakM=metres;peakTime=t}
          const c=pending.find(c=>c.t===t);
          if(c)c.recovered={cutoff:seed.time,seconds:(c.t-seed.time)/1000,metres,method:seed.method,
            count,firstTime,rmsM:Math.sqrt(sumSquares/count),peakM,peakTime};
        }
      }
    }catch(e){gap.recoveryError=e.message}
  }
  for(const c of checks){
    c.gaps=overlap?null:gaps.filter(g=>g.after<=c.t).length;
    c.flags=windows.filter(([a,b])=>a<=c.t&&b>=start).length;
  }
  return {first,missingStart,overlap,gaps,windows,recovery};
}
// Score each checkpoint at an exact reference epoch only. A position-only
// product needs no derivative here. Rotating the reference into TEME with
// the forecast's pinned orientation preserves the Euclidean error norm.
function replayRecord(record,p,file,products,aliases,library,recovery){
  const [id,name,start]=record,reference=aliases.get(name)??name;
  const provider=trajectoryProvider(record[16]),bounds=trajectoryBounds(record);
  const arcs=products.get(reference);
  check(arcs?.length,'No reference named '+reference+'. Check the object names or add an alias.');
  check(record[16]?.kind!=='ephemeris','A sampled trajectory is not a propagated forecast.');
  const sat=satelliteRecord(record,library);
  const checks=horizons.map(day=>{
    const t=start+day*86400000;
    try{
      check(t>=p.start&&t<=p.end,'Outside scenario period');
      check(t>=bounds.analysisStart&&t<=bounds.end,'Outside trajectory or pinned environment');
      const matches=[];
      for(const {file,arc} of arcs){
        if(t<arc.start||t>arc.end)continue;
        let lo=0,hi=arc.rows.length-1;
        while(lo<hi){
          const mid=(lo+hi)>>>1;
          if(arc.rows[mid][0]<t)lo=mid+1;else hi=mid;
        }
        if(arc.rows[lo][0]===t)matches.push({file,arc,row:arc.rows[lo]});
      }
      check(matches.length,'No exact reference epoch');
      check(matches.length===1,'Ambiguous reference epoch in '+matches.length+' segments');
      const {file,arc,row}=matches[0];
      const target=asTeme(row,arc.basis,record[16]?.forces,library);
      const state=stateAt(sat,t,library);
      check(state?.position,'Prediction unavailable');
      const metres=1000*Math.hypot(...vec(state.position).map((x,i)=>x-target[i+1]));
      check(Number.isFinite(metres),'Invalid predicted position');
      return {day,t,file,metres};
    }catch(e){return {day,t,error:e.message}}
  });
  const coverage=continuity(arcs,start,Math.min(p.end,bounds.end,checks.at(-1).t));
  const diagnostics=investigate(record,sat,library,coverage,checks,recovery);
  const result={file,scenario:p.name,id,name,reference,start,provider,checks,diagnostics};
  if(checks.some(c=>c.recovered)){
    const {model,color,attitude,forces}=record[16];
    result.recoveryModel={model,color,attitude,forces};
  }
  return result;
}
// Insert only on explicit request. The original object and its trajectory
// are unchanged, and no future target positions enter the new orbit.
export function recoveredVehicle({name,reference,seed,model,revision},library){
  check(seed&&model?.forces,'Choose a replay with a separate post-gap forecast.');
  const record=createVehicle({
    kind:'ideal',propagator:'advanced',epoch:seed.time,forces:model.forces,
    name:name.slice(0,44)+' · restart '+epoch(seed.time).slice(0,16)+'Z',
    model:model.model,attitude:model.attitude,color:model.color,
    definition:{sourceType:'cartesian',frame:'TEME',positionKm:vec(seed.position),velocityKmS:vec(seed.velocity)}
  },library);
  record[16].positionFit={source:reference,original:name,arcStart:seed.start,cutoff:seed.time,
    mode:'post-gap',samples:seed.samples,method:seed.method,files:seed.files,revision};
  return record;
}
export async function replayForecasts({scenarios,references,aliases='',recovery='none'},library,progress=()=>{}){
  check(['none','fit25','end9'].includes(recovery),'Select a post-gap recovery method.');
  check(scenarios.length&&references.length,'Select both exported scenarios and reference ephemerides.');
  const names=aliasesFor(aliases),products=new Map(),rows=[],issues=[],jobs=[],needed=new Set();
  // Keep only requested tracks, especially when replaying weeks of multi-GNSS files.
  for(const file of scenarios){
    try{
      const p=importScenario(await file.text());
      check(p.records.length,'No spacecraft in this scenario.');
      jobs.push({p,file});
      for(const [,name] of p.records)needed.add(names.get(name)??name);
    }catch(e){issues.push({file:file.name,error:e.message})}
  }
  for(const file of references){
    try{
      progress('Reading '+file.name);
      const compressed=/\.gz$/i.test(file.name);
      check(!compressed||typeof DecompressionStream==='function','Unzip the reference in this browser first.');
      const raw=compressed?await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text():await file.text();
      check(/^\s*(\{|#|CCSDS_)/.test(raw),'Unsupported reference. Select a truth product, SP3 or OEM.');
      const arcs=readOrbitFile(raw);
      check(!arcs.some(a=>a.type==='AEM'),'Attitude data cannot be used as position truth.');
      for(const arc of arcs){
        if(!needed.has(arc.name))continue;
        if(!products.has(arc.name))products.set(arc.name,[]);
        products.get(arc.name).push({arc,file:file.name});
      }
    }catch(e){issues.push({file:file.name,error:e.message})}
  }
  for(const [i,{p,file}] of jobs.entries()){
    for(const record of p.records){
      progress('Scenario '+(i+1)+' / '+jobs.length+' · '+record[1]);
      try{
        rows.push(replayRecord(record,p,file.name,products,names,library,recovery));
      }catch(e){issues.push({file:file.name,name:record[1],error:e.message})}
    }
  }
  return {rows,issues};
}
export function forecastCsv({rows,issues}){
  const head=['scenario_file','scenario','object','id','provider','epoch_utc','reference',
    ...horizons.flatMap(day=>['utc','error_m','reference_file','flagged_windows','reason'].map(k=>'day'+day+'_'+k)),
    'start_unobserved','ambiguous_coverage','recovery_policy','gap_diagnostics_json',
    ...horizons.flatMap(day=>['reference_gaps','new_cutoff_utc','new_horizon_s','new_forecast_m','new_method','new_reason',
      'new_sample_count','new_rms_m','new_peak_m','new_peak_utc'].map(k=>'day'+day+'_'+k)),'skipped'];
  return csvTable([head,...rows.map(r=>[r.file,r.scenario,r.name,r.id,r.provider,epoch(r.start),r.reference,
    ...r.checks.flatMap(c=>[epoch(c.t),c.metres,c.file,c.flags,c.error]),
    r.diagnostics?.missingStart,r.diagnostics?.overlap,r.diagnostics?.recovery,JSON.stringify(r.diagnostics?.gaps??[]),
    ...r.checks.flatMap(c=>[c.gaps,c.recovered?epoch(c.recovered.cutoff):'',c.recovered?.seconds,c.recovered?.metres,
      c.recovered?.method,c.recoveryError,c.recovered?.count,c.recovered?.rmsM,c.recovered?.peakM,
      c.recovered?epoch(c.recovered.peakTime):'']),'']),
    ...issues.map(v=>[v.file,'',v.name,...Array(head.length-4).fill(''),v.error])]);
}
