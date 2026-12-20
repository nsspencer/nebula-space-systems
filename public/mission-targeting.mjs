// Bounded, client-side differential correction for Earth-orbit designs.
// All trial evaluations go through the normal vehicle and mission resolvers.
import {nativeParameters,assignNative} from './studio-data.mjs';
import {mod,linkedKey,relativeComponents,goalFields,measures,stopVariables,normalizeStops,customStop,normalizeTargeting} from './mission-stops.mjs';
export {relativeComponents,goalFields,measures,stopVariables,normalizeStops,customStop,normalizeTargeting};
const check=(ok,text)=>{if(!ok)throw Error(text);};
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const difference=(x,y,period)=>period?mod(x-y+period/2,period)-period/2:x-y;

export function targetControls(record){
  return nativeParameters({record,name:record[1]}).filter(f=>!f.readOnly&&!f.force&&(!f.key.startsWith('seq')||/^seq\d+_/.test(f.key))).map(f=>{
    const step=({'°':.001,km:.01,'km/s':.0001,'m/s':.05,s:.1,N:.01})[f.unit]??.00001;
    const max=f.max??(f.unit==='km'?150000:100);
    return {...f,min:f.min??-max,max,step};
  });
}
function valueAt(record,row,key,reference){
  const values=measures(row.state,row.end,record[16].forces,key==='ltan');
  if(linkedKey(key)){
    const target=reference?.(row.end);
    check(target,'Reference ephemeris unavailable at '+new Date(row.end).toISOString()+'.');
    const d=['x','y','z','vx','vy','vz'].map(k=>values[k]-target[k]);
    if(key==='rangeKm')return Math.hypot(...d.slice(0,3));
    if(key==='relativeSpeed')return Math.hypot(...d.slice(3));
    return d[relativeComponents.indexOf(key)];
  }
  return ({...values,elapsed:(row.end-record[2])/1000,deltaV:row.cumulativeDeltaVMps,fuel:row.propellantKg})[key];
}
export function goalValue(record,segments,goal,reference){
  const row=goal.uid==null?segments.at(-1):segments.findLast(s=>s.uid===goal.uid);
  check(row,'Goal references a missing segment. Choose another evaluation boundary.');
  const value=valueAt(record,row,goal.key,reference);
  check(Number.isFinite(value),'The '+goal.key+' goal is undefined. A node needs an inclined orbit.');
  return value;
}
function pathResult(path,record,mission,reference){
  const {key,limit,relation,tolerance,stepSeconds,uid}=path;
  let samples=0,worst=null;
  function sample(row){
    const value=valueAt(record,row,key,reference);
    check(Number.isFinite(value),'Path measurement '+key+' is undefined.');
    const excess=relation==='max'?value-limit:limit-value;
    if(!worst||excess>worst.excess)worst={time:row.end,value,excess};
    samples++;
  }
  let before={end:record[2],state:mission.initial,cumulativeDeltaVMps:0,propellantKg:record[16].sequence.propellantKg};
  for(const row of mission.segments){
    if(uid==null||row.uid===uid){
      sample(before);
      for(let t=row.start+stepSeconds*1000;t<row.end;t+=stepSeconds*1000){
        const state=mission.propagate(t),ledger=mission.at(t);
        check(state&&ledger,'Path exceeds the available ephemeris.');
        sample({state,end:t,cumulativeDeltaVMps:ledger.deltaVMps,propellantKg:ledger.propellantKg});
      }
      sample(row);
    }
    before=row;
  }
  check(worst,'Path constraint references a missing segment.');
  const violation=Math.max(0,worst.excess);
  return {...path,...worst,samples,violation,scaled:violation/tolerance,pass:violation<=tolerance};
}
function solveLinear(matrix){
  // Pivoted elimination. Column scaling and the positive diagonal damping
  // keep the small normal system nonsingular even with redundant controls.
  const n=matrix.length;
  for(let i=0;i<n;i++){
    let p=i;
    for(let k=i+1;k<n;k++)if(Math.abs(matrix[k][i])>Math.abs(matrix[p][i]))p=k;
    [matrix[i],matrix[p]]=[matrix[p],matrix[i]];
    const pivot=matrix[i][i];
    check(Math.abs(pivot)>1e-16,'Singular correction. Change the control set or perturbations.');
    for(let j=i;j<=n;j++)matrix[i][j]/=pivot;
    for(let k=0;k<n;k++)if(k!==i){
      const factor=matrix[k][i];
      for(let j=i;j<=n;j++)matrix[k][j]-=factor*matrix[i][j];
    }
  }
  return matrix.map(row=>row[n]);
}
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);

const vector=state=>['position','velocity'].flatMap(k=>['x','y','z'].map(axis=>state[k][axis]));
function nodeStates(indices,x){
  const nodes=new Map();
  indices.forEach((index,j)=>{
    const [a,b,c,d,e,f]=x.slice(6*j,6*j+6);
    nodes.set(index,{position:{x:a,y:b,z:c},velocity:{x:d,y:e,z:f}});
  });
  return nodes;
}
function scaleReport(controls,columns){
  // Rank is a diagnostic on normalized, finite-difference columns. The
  // regularized solve below can still improve an underdetermined design.
  const basis=[];
  return columns.map((column,j)=>{
    const length=Math.hypot(...column);
    let independent=false;
    if(length){
      const u=column.map(x=>x/length);
      for(let pass=0;pass<2;pass++)for(const q of basis){
        const w=dot(q,u);
        for(let i=0;i<u.length;i++)u[i]-=w*q[i];
      }
      const remaining=Math.hypot(...u);
      independent=remaining>1e-7;
      if(independent)basis.push(u.map(v=>v/remaining));
    }
    return {key:controls[j].key,sensitivity:length,step:controls[j].step,independent,
      response:length*controls[j].step};
  });
}
export function correctionSize(profile){
  const variables=profile.controls.length+6*(profile.shooting?.uids.length??0);
  const residuals=profile.goals.length+(profile.paths?.length??0)+6*(profile.shooting?.uids.length??0);
  return {variables,residuals,evaluationsPerIteration:2*variables+10,
    matrixBytes:8*variables*(variables+1+3*residuals)};
}
export function rendezvousProfile(record,referenceId){
  const rows=record[16]?.sequence?.segments;
  const impulses=rows?.filter(s=>s.type==='impulse')??[];
  const first=impulses[0],last=impulses.at(-1);
  check(referenceId&&referenceId!==record[0],'Choose a different spacecraft to rendezvous with.');
  check(impulses.length>=2&&rows.at(-1)===last&&rows.slice(rows.indexOf(first)+1,-1).some(s=>['coast','finite'].includes(s.type)),
    'Start with an impulse, a coast and a final impulse. Both impulses become controls.');
  check(!record[16].sequence.repeats?.length,'Create a rendezvous profile without repeats, or configure repeated controls individually.');
  const middle=Math.floor((rows.indexOf(first)+rows.length-1)/2);
  return normalizeTargeting({
    name:'Two-impulse rendezvous',referenceId,iterations:20,
    controls:[first,last].flatMap(s=>s.ricMps.map((_,j)=>({key:'seq'+s.uid+'_ricMps'+j,min:-20000,max:20000,step:.01}))),
    goals:relativeComponents.map(key=>({key,target:0,tolerance:goalFields[key][2]})),
    paths:[{key:'perigeeKm',relation:'min',limit:record[16].propagator==='advanced'?150:120,tolerance:.001,stepSeconds:60}],
    shooting:{uids:[rows[middle].uid]}
  });
}
export async function correctMission(seed,settings,library,onStep=()=>{},project={}){
  const profile=normalizeTargeting(settings);
  const {controls,goals,iterations,paths=[],shooting,referenceId}=profile;
  const [{createVehicle},{attachTrajectory,missionSummary,withStudyArcs},{satelliteRecord,stateAt}]=await Promise.all([
    import('./vehicles.mjs'),import('./trajectory.mjs'),import('./astro.mjs')]);
  const fields=targetControls(seed),history=[],blocked=new Set();
  let evaluations=0,reference,referenceRecord;
  if(referenceId){
    referenceRecord=project.records?.find(r=>r[0]===referenceId);
    check(referenceRecord&&referenceId!==seed[0],'Select a different reference spacecraft in this scenario.');
    const sat=satelliteRecord(referenceRecord,library);
    reference=t=>{
      const state=stateAt(sat,t,library);
      return state?.position&&state?.velocity?measures(state,t,referenceRecord[16]?.forces,false):null;
    };
  }
  const initial=controls.map(c=>{
    const f=fields.find(f=>f.key===c.key);
    check(f,'Control '+c.key+' is unavailable. Select a current orbit or maneuver property.');
    check(c.min>=f.min&&c.max<=f.max&&f.value>=c.min&&f.value<=c.max,f.title+' must start within bounds inside '+f.min+' … '+f.max+'.');
    return f.value;
  });
  const all=controls.slice(),indices=[],count=controls.length;
  if(shooting){
    const origin=missionSummary(seed);
    for(const uid of shooting.uids){
      const i=origin.findLastIndex(row=>row.uid===uid);
      check(i>=0&&i<origin.length-1,'Choose a shooting boundary before the final segment.');
      indices.push(i);
      initial.push(...vector(origin[i].state));
      for(const component of ['x','y','z','vx','vy','vz'])all.push({
        key:'#'+uid+' '+component,min:-Infinity,max:Infinity,step:component.startsWith('v')?1e-6:.001});
    }
  }
  function run(values){
    evaluations++;
    const spec=structuredClone(seed[16]);
    spec.sequence.targeting=profile;
    controls.forEach(({key},i)=>assignNative(spec.definition,key,values[i],spec));
    const record=createVehicle({...spec,id:seed[0],name:seed[1],epoch:seed[2]},library);
    const nodes=shooting?nodeStates(indices,values.slice(count)):null;
    const mission=attachTrajectory(record,null,nodes).mission;
    const measured=goals.map(g=>goalValue(record,mission.segments,g,reference));
    const residuals=measured.map((v,i)=>difference(v,goals[i].target,goalFields[goals[i].key][3]));
    const sampled=paths.map(path=>pathResult(path,record,mission,reference));
    const scaled=[...residuals.map((r,i)=>r/goals[i].tolerance),...sampled.map(x=>x.scaled)];
    const continuity=indices.map(index=>{
      const r=mission.segments[index],node=vector(nodes.get(index));
      const defect=vector(r.state).map((v,j)=>v-node[j]);
      const normalized=defect.map((v,j)=>v/(j<3?shooting.positionKm:shooting.velocityKmS));
      scaled.push(...normalized);
      return {uid:r.uid,time:r.end,defect,positionKm:Math.hypot(...defect.slice(0,3)),
        velocityKmS:Math.hypot(...defect.slice(3)),pass:normalized.every(v=>Math.abs(v)<=1)};
    });
    check(scaled.every(Number.isFinite),'Check residual scale and tolerance.');
    const actual=targetControls(record);
    const x=controls.map(c=>actual.find(f=>f.key===c.key).value);
    return {x:[...x,...values.slice(count)],measured,residuals,scaled,paths:sampled,continuity,
      norm:Math.hypot(...scaled),success:scaled.every(v=>Math.abs(v)<=1),record};
  }
  return withStudyArcs(()=>{
    let best=run(initial),reason='Iteration limit reached.',damping=1e-5,diagnostics=[];
    const trial=x=>{try{return run(x);}catch(error){blocked.add(error.message);return null;}};
    function log(){
      const {x,measured,residuals,norm}=best;
      const state={x:x.slice(0,count),measured,residuals,norm,iterations:history.length,
        worstScaled:best.scaled.reduce((m,v)=>Math.max(m,Math.abs(v)),0)};
      history.push(state);onStep({iteration:history.length-1,evaluations,...state});
    }
    log();
    for(let k=0;k<iterations&&!best.success;k++){
      const columns=all.map((c,j)=>{
        const perturb=sign=>{
          const y=best.x.slice();y[j]=clamp(y[j]+sign*c.step,c.min,c.max);
          return y[j]===best.x[j]?null:trial(y);
        };
        const a=perturb(-1)??best,b=perturb(1)??best,width=b.x[j]-a.x[j];
        return best.scaled.map((_,i)=>{
          if(!width)return 0;
          if(i>=goals.length)return (b.scaled[i]-a.scaled[i])/width;
          const g=goals[i];
          return difference(b.measured[i],a.measured[i],goalFields[g.key][3])/(width*g.tolerance);
        });
      });
      diagnostics=scaleReport(all,columns);
      const scale=diagnostics.map(c=>c.sensitivity||1);
      const J=columns.map((col,i)=>col.map(y=>y/scale[i]));
      let improved=false;
      for(let attempt=0;attempt<10&&!improved;attempt++){
        const matrix=J.map((a,i)=>[...J.map((b,j)=>dot(a,b)+(i===j?damping:0)),-dot(a,best.scaled)]);
        const step=solveLinear(matrix);
        const x=all.map((c,i)=>{
          const value=best.x[i]+step[i]/scale[i];
          return c.min===0&&c.max===360&&['raan','argument','anomaly'].includes(c.key)?mod(value,360):clamp(value,c.min,c.max);
        });
        if(x.every((v,i)=>v===best.x[i]))break;
        const candidate=trial(x);
        if(candidate&&(candidate.success||candidate.norm<best.norm*(1-1e-12))){
          best=candidate;damping=Math.max(1e-10,damping/5);improved=true;log();
        }else damping*=10;
      }
      if(!improved){reason='No improving step. Review control sensitivity, bounds, perturbations and conflicting goals.';break;}
    }
    // Only an uninterrupted replay of the unmodified physics is eligible
    // for acceptance. Temporary independent states never enter the scenario.
    const record=best.record,mission=attachTrajectory(record).mission;
    const final=mission.segments.at(-1),plan=record[16].sequence;
    const measured=goals.map(g=>goalValue(record,mission.segments,g,reference));
    const residuals=measured.map((v,i)=>difference(v,goals[i].target,goalFields[goals[i].key][3]));
    const scaled=residuals.map((v,i)=>v/goals[i].tolerance);
    const sampled=paths.map(path=>pathResult(path,record,mission,reference));
    const failures=goals.flatMap((g,i)=>Math.abs(scaled[i])>1?[g.key]:[]);
    for(const p of sampled)if(!p.pass)failures.push('path '+p.key);
    for(const node of best.continuity)if(!node.pass)failures.push('continuity #'+node.uid);
    const mass={initialKg:plan.massKg,finalKg:final.massKg,remainingKg:final.propellantKg,
      consumedKg:plan.massKg-final.massKg,deltaVMps:final.cumulativeDeltaVMps,
      balanceErrorKg:final.massKg-(plan.massKg-plan.propellantKg+final.propellantKg),
      rocketEquationErrorKg:final.massKg-plan.massKg*Math.exp(-final.cumulativeDeltaVMps/(9.80665*plan.ispSeconds))};
    const success=failures.length===0;
    if(!success&&best.success)reason='Continuous replay failed. Tighten shooting tolerances.';
    const bounds=controls.flatMap((c,i)=>best.x[i]===c.min||best.x[i]===c.max?[c.key+' at '+(best.x[i]===c.min?'minimum':'maximum')]:[]);
    return {record,success,x:best.x.slice(0,count),measured,residuals,scaled,norm:best.norm,history,evaluations,bounds,
      paths:sampled,mass,diagnostics,continuity:best.continuity,rank:diagnostics.filter(d=>d.independent).length,
      reference:referenceRecord?{id:referenceId,name:referenceRecord[1],epoch:referenceRecord[2]}:null,
      reason:success?'All goals within tolerance.':[reason,'Outside tolerance · '+failures.join(', '),...bounds,...[...blocked].slice(0,2)].join(' ')};
  });
}
