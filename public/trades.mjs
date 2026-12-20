import { coverageDefinition, coverageInputs, coverageWorkspace, DISCRETE, PARAMETERS, MAX_SHELL_ASSETS } from './definitions.mjs';
import { createVehicle } from './vehicles.mjs';
import { createScenario, validateSatelliteRecord } from './scenarios.mjs';
import { computeCoverage, validateCoverage } from './coverage.mjs';
import { EARTH_MU } from './trajectory.mjs';
import { evaluateFigures, csvTable } from './figures.mjs';
import {coverageBasis,basisText} from './coverage-stages.mjs';
import {designSeries,experiment,indexedCases} from './experiment.mjs';

function check(condition,message) { if(!condition) throw new Error(message); }
export function varyOrbit(row,parameter,value,library) {
  const [id,name,epoch,motion,e,inclination,raan,argument,anomaly]=row;
  const info=row[16];
  check(info?.kind==='ideal'&&!info.samples&&info.insertion==null,
    'Orbit trades require designed orbits without ascent samples. Check '+name+'.');
  if(parameter==='propagator') {
    const spec={...info,propagator:value};
    delete spec.provider;
    if(value!=='advanced') delete spec.forces;
    return validateSatelliteRecord([...row.slice(0,16),spec]);
  }
  if(parameter==='altitudeKm') check(e<1e-10,'Altitude trades require circular orbits. Check '+name+'.');
  // Keep the authored elements, anomaly convention and property paths. In
  // particular a change of inclination must not erase an altitude provider.
  if(info.definition&&info.definition.sourceType!=='cartesian'){
    const definition={...info.definition};
    if(parameter==='inclination')definition.inclination=value;
    else if(definition.sourceType==='keplerian')definition.semiMajorAxisKm=6378.137+value;
    else definition.perigeeKm=definition.apogeeKm=value;
    return createVehicle({...info,definition,id,name,epoch},library);
  }
  const {model,color,attitude,propagator}=info;
  const spec={...info,definition:undefined,kind:'ideal',id,name,epoch,model,color,attitude,propagator,forces:info.forces,sequence:info.sequence,raan,argument,anomaly,
    inclination:parameter==='inclination'?value:inclination};
  if(parameter==='altitudeKm') Object.assign(spec,{sourceType:'circular',perigeeKm:value});
  else Object.assign(spec,{sourceType:'keplerian',semiMajorAxisKm:Math.cbrt(EARTH_MU/(2*Math.PI*motion/86400)**2),eccentricity:e});
  return createVehicle(spec,library);
}

export function coverageExperiment(sweep){
  const dimensions=(sweep.dimensions??[sweep]).map(d=>({...d,id:d.parameter,label:PARAMETERS[d.parameter],
    integer:DISCRETE.includes(d.parameter),unit:PARAMETERS[d.parameter].split(' · ')[1]??''}));
  return experiment({domain:'coverage',method:sweep.method??'grid',seed:sweep.seed,
    parameters:dimensions,objectives:sweep.objectives??[{metric:'meanCoveragePct',direction:'max'}],
    constraints:sweep.constraints,count:sweep.samples??sweep.values.length,recipe:sweep});
}

export function tradeDesign(definition){
  const {sweep}=coverageDefinition(definition);
  check(sweep,'Choose the parameters and enter the trade values.');
  return designSeries({...sweep,dimensions:coverageExperiment(sweep).parameters});
}

export function shellRecords(shell,start,library,used=new Set(),maxAssets=MAX_SHELL_ASSETS,progress){
  const {planes,perPlane,phase=0,altitudeKm,inclination,propagator,raan=0,span=360,anomaly=0,
    model='cubesat-6u-wings',attitude='lvlh',color,name:prefix}=shell;
  check([planes,perPlane].every(n=>Number.isSafeInteger(n)&&n>0),'Choose positive whole plane and spacecraft counts.');
  const total=planes*perPlane;
  const free=MAX_SHELL_ASSETS-Array.from(used).filter(id=>/^3\d{9}$/.test(id)).length;
  check(total<=Math.min(maxAssets,free),'Available spacecraft IDs for this run · '+Math.min(maxAssets,free)+'.');
  check([raan,span,anomaly,phase].every(Number.isFinite)&&span>0&&span<=360,'Use a RAAN span above 0° through 360° and finite phase angles.');
  const wrap=x=>x>=0?x%360:(x%360+360)%360;
  let next=3000000000;
  const records=[];
  for(let plane=0;plane<planes;plane++)for(let slot=0;slot<perPlane;slot++){
    const name=(prefix?prefix+' · ':'Plane ')+(plane+1)+' · '+(slot+1);
    let id=3900000000+plane*Math.max(100,perPlane)+slot;
    if(id>=4000000000||used.has(String(id))){
      while(used.has(String(next)))next++;
      id=next++;
    }
    used.add(String(id));
    records.push(createVehicle({kind:'ideal',name,id:String(id),epoch:start,
      perigeeKm:altitudeKm,inclination,propagator,raan:wrap(raan+span*plane/planes),anomaly:wrap(anomaly+360*slot/perPlane+phase*plane),
      model,attitude,color},library));
    if(progress&&(!(records.length%256)||records.length===total))progress(records.length/total);
  }
  return records;
}

// Generate from the same initial snapshot every time. No case inherits an
// earlier result or reads live catalog updates. The worker owns each solve.
export function tradeCases(project,definition,library,{lazy=false}={}) {
  const original=coverageDefinition(definition);
  const {sweep}=original;
  const vectors=tradeDesign(original);
  const template=coverageInputs(project,original);
  const keys=Object.keys(vectors[0]);
  if(keys.includes('halfCone'))check(template.attitude!=='track','Target tracking is unconstrained. Select a fixed pointing law to vary the cone.');
  if(keys.some(k=>['spacing','stepSeconds'].includes(k)))check(template.grid,'Choose a grid before varying grid settings.');
  if(keys.includes('stepSeconds'))check(template.grid.mode!=='refined','Choose sampled grid timing to vary the time step.');
  const targets=template.targets.map(t=>({...t}));
  const records=sweep.constellation?[]:template.records.map(validateSatelliteRecord);
  // Retain only the active fleet during sequential runs. Cost estimation and
  // confirmation must not first allocate every spacecraft in every case.
  let active;
  return indexedCases(vectors.length,index=>{
    const parameters=vectors[index];
    const value=sweep.dimensions?parameters:parameters[sweep.parameter];
    const shell=sweep.constellation&&{...sweep.constellation,...parameters};
    const count=shell?shell.planes*shell.perPlane:parameters.fleetSize??records.length;
    if(shell)check(count<=MAX_SHELL_ASSETS,'Reduce the shell to at most '+MAX_SHELL_ASSETS+' spacecraft per case.');
    else check(count<=records.length,'Use a fleet size between 1 and the selected asset count.');
    const options={...template,targets};
    if(parameters.spacing!=null) options.grid={...template.grid,spacing:parameters.spacing};
    for(const key of ['mask','halfCone','stepSeconds','requiredCount'])if(parameters[key]!=null)options[key]=parameters[key];
    const label=sweep.dimensions?'Case '+(index+1):PARAMETERS[sweep.parameter].split(' · ')[0]+' '+value;
    const name=original.name+' · '+label;
    function materialize(){
      if(active?.index===index)return active;
      const inputs={...options,records:shell?shellRecords(shell,options.start,library):records.slice(0,count)};
      if(!shell)for(const key of ['altitudeKm','inclination','propagator'])if(parameters[key]!=null)
        inputs.records=inputs.records.map(row=>varyOrbit(row,key,parameters[key],library));
      try { validateCoverage(inputs); }
      catch(error) { throw new Error('Case '+(index+1)+' · '+error.message); }
      const candidate=coverageDefinition({...original,assetIds:inputs.records.map(r=>r[0]),settings:inputs});
      active={name,definition:candidate,value,inputs,parameters,index};
      return active;
    }
    if(!lazy)return materialize();
    return {name,value,parameters,index,estimate:{...options,assetCount:count},
      get inputs(){return materialize().inputs;},get definition(){return materialize().definition;}};
  });
}

export function tradeSummary(entry,result) {
  const figures=evaluateFigures(result,entry.definition.figures).map(({bySite,...row})=>row);
  const sites=result.cells.length?result.cells:result.targets;
  const parameters=entry.parameters??(typeof entry.value==='object'?entry.value:{[entry.definition.sweep.parameter]:entry.value});
  const longestGapS=sites.reduce((worst,row)=>Math.max(worst,row.longestGapMs),0)/1000;
  const meanEclipseS=result.satellites.reduce((sum,s)=>sum+s.eclipseMs,0)/1000/result.satellites.length;
  return {value:entry.value,parameters,index:entry.index,meanCoveragePct:result.meanCoveragePct,figures,longestGapS,meanEclipseS,
    partial:result.satellites.some(row=>row.missingMs>0),cells:result.cells.length,spacecraft:result.satellites.length,
    basis:basisText(coverageBasis(result,figures))};
}

export function metricValue(row,key){
  if(key.startsWith('parameter:'))return row.parameters[key.slice(10)];
  if(!key.includes(':'))return row[key];
  const [type,id]=key.split(':');
  const figure=row.figures.find(item=>item.figure.id===id);
  return type==='satisfied'?figure?.satisfiedPct:figure?.value;
}

// Non-dominated sorting uses the unrounded objective values. Prefer the
// first objective within a front, then each following objective in order.
export function rankTrade(definition,rows){
  const {objectives=[{metric:'meanCoveragePct',direction:'max'}],constraints=[]}=definition.sweep;
  const ranked=rows.map((row,i)=>{
    const reasons=[];
    if(row.partial)reasons.push('Incomplete orbital data');
    const scores=objectives.map(({metric,direction})=>{
      const value=metricValue(row,metric);
      if(!Number.isFinite(value))reasons.push('Missing '+metric);
      return (direction==='max'?-1:1)*value;
    });
    for(const {metric,relation,threshold} of constraints){
      const value=metricValue(row,metric);
      if(!Number.isFinite(value)||!(relation==='gte'?value>=threshold:value<=threshold))
        reasons.push(metric+(relation==='gte'?' ≥ ':' ≤ ')+threshold);
    }
    return {...row,index:row.index??i,scores,reasons,feasible:!reasons.length,front:null,rank:null};
  });
  const dominates=(a,b)=>a.scores.every((s,i)=>s<=b.scores[i])&&a.scores.some((s,i)=>s<b.scores[i]);
    // Lexicographic order puts all dominators before a design. Its front is
    // one beyond the deepest of those, without retaining O(n²) pair lists.
    const remaining=ranked.filter(r=>r.feasible).sort((a,b)=>{
      for(let i=0;i<a.scores.length;i++)if(a.scores[i]!==b.scores[i])return a.scores[i]-b.scores[i];
      return 0;
    });
    if(objectives.length<=2){
      // Lexicographic order plus a prefix-maximum tree gives Pareto depth
      // in O(n log n). Process ties as one point so equals never dominate.
      const second=r=>r.scores[1]??0;
      const ranks=new Map([...new Set(remaining.map(second))].sort((a,b)=>a-b).map((x,i)=>[x,i+1]));
      const tree=new Uint32Array(ranks.size+1);
      let previous;
      for(const row of remaining){
        if(previous&&previous.scores[0]===row.scores[0]&&second(previous)===second(row)){
          row.front=previous.front;continue;
        }
        const k=ranks.get(second(row));
        let depth=0;
        for(let i=k;i>0;i-=i&-i)depth=Math.max(depth,tree[i]);
        row.front=depth+1;
        for(let i=k;i<tree.length;i+=i&-i)tree[i]=Math.max(tree[i],row.front);
        previous=row;
      }
    }else for(let i=0;i<remaining.length;i++){
      const row=remaining[i];row.front=1;
      for(let j=i-1;j>=0;j--){
        const other=remaining[j];
        if(other.front>=row.front&&dominates(other,row))row.front=other.front+1;
      }
    }
  ranked.sort((a,b)=>{
    if(!a.feasible||!b.feasible)return Number(b.feasible)-Number(a.feasible)||a.index-b.index;
    if(a.front!==b.front)return a.front-b.front;
    for(let i=0;i<a.scores.length;i++)if(a.scores[i]!==b.scores[i])return a.scores[i]-b.scores[i];
    return a.index-b.index;
  });
  return ranked.map(({scores,...row},i)=>({...row,rank:row.feasible?i+1:null,pareto:row.front===1}));
}

export function tradeSensitivity(definition,rows,metric=definition.sweep.objectives?.[0]?.metric??'meanCoveragePct'){
  const complete=rows.filter(r=>!r.partial&&Number.isFinite(metricValue(r,metric)));
  return (definition.sweep.dimensions??[definition.sweep]).map(({parameter})=>{
    const values=[...new Set(complete.map(r=>r.parameters[parameter]))].sort((a,b)=>typeof a==='number'?a-b:String(a).localeCompare(b));
    const count=values.length>8?6:values.length;
    const indices=new Map(values.map((v,i)=>[v,i]));
    const grouped=Array.from({length:count},()=>[]);
    for(const row of complete){
      const i=indices.get(row.parameters[parameter]);
      grouped[Math.floor(i*count/values.length)].push(row);
    }
    const bins=grouped.map(group=>{
      const levels=group.map(r=>r.parameters[parameter]),ys=group.map(r=>metricValue(r,metric));
      const lo=typeof levels[0]==='string'?levels[0]:levels.reduce((a,b)=>Math.min(a,b)),hi=typeof levels[0]==='string'?levels[0]:levels.reduce((a,b)=>Math.max(a,b));
      return {lo,hi,count:group.length,mean:ys.reduce((s,v)=>s+v,0)/ys.length,min:ys.reduce((a,b)=>Math.min(a,b)),max:ys.reduce((a,b)=>Math.max(a,b))};
    });
    const means=bins.map(b=>b.mean);
    return {parameter,bins,effect:means.length>1?Math.max(...means)-Math.min(...means):null};
  });
}

export function tradeStatistics(rows,metric){
  const values=rows.filter(row=>!row.partial).map(row=>metricValue(row,metric)).filter(Number.isFinite).sort((a,b)=>a-b);
  const n=values.length;
  const percentile=p=>n?values[Math.ceil(p*n)-1]:null;
  return {count:n,total:rows.length,feasible:rows.filter(row=>row.feasible).length,
    mean:n?values.reduce((a,b)=>a+b,0)/n:null,p05:percentile(.05),p50:percentile(.5),p95:percentile(.95)};
}

export function solveTrade(project,definition,library,{onProgress,signal}={}){
  const cases=tradeCases(project,definition,library,{lazy:true});
  const summaries=cases.map((entry,i)=>{
    signal?.throwIfAborted();
    const result=computeCoverage(entry.inputs,library,f=>onProgress?.((i+f)/cases.length));
    return tradeSummary(entry,result);
  });
  const resolved=coverageDefinition(definition);
  const rows=rankTrade(resolved,summaries);
  return {cases,rows,experiment:coverageExperiment(resolved.sweep),pareto:rows.filter(r=>r.pareto),sensitivity:tradeSensitivity(resolved,rows),
    stats:tradeStatistics(rows,resolved.sweep.objectives?.[0]?.metric??'meanCoveragePct')};
}

export function tradeProject(project,entry){
  const {start,end,targets,records,mask,sensor,...study}=entry.inputs;
  const selectedId=records.find(r=>r[0]===project.selectedId)?.[0]??records[0][0];
  const definition=coverageDefinition({...entry.definition,sweep:null,window:sensor?{start,end}:null,assetIds:records.map(r=>r[0]),
    targetIds:targets.every(t=>t.id)?targets.map(t=>t.id):null});
  return createScenario({name:entry.name,start,end,time:start,mask,study,targets,records,selectedId,...coverageWorkspace(targets,sensor,records,study.deliveryTerminals,study.regionTarget),
    ...(entry.inputs.extended&&{extended:true}),
    targetIndex:targets.length?0:-1,coverageDefinitions:[definition],activeCoverageId:definition.id});
}

export function tradeCSV(definition,rows){
  return csvTable(tradeRows(definition,rows));
}
export function tradeRows(definition,rows){
  const metrics=definition.figures.flatMap(f=>[f.name+' '+f.statistic+' ('+f.unit+')', f.name+' valid %',
    f.name+' meeting '+(f.threshold==null?'(no threshold)':(f.relation==='gte'?'>=':'<=')+f.threshold)+' %']);
  if(definition.sweep.dimensions){
    const axes=definition.sweep.dimensions.map(d=>d.parameter);
    return [['case','method','seed',...axes.map(k=>PARAMETERS[k]),'assets','cells','partial','feasible','rank','Pareto front','excluded by',
      'mean coverage %','worst gap s','mean eclipse s',...metrics,'coverage_basis'],...rankTrade(definition,rows).map(row=>[
      row.index+1,definition.sweep.method,definition.sweep.seed,...axes.map(k=>row.parameters[k]),row.spacecraft,row.cells,row.partial,
      row.feasible,row.rank,row.front,row.reasons.join(' / '),row.meanCoveragePct,row.longestGapS,row.meanEclipseS,
      ...row.figures.flatMap(f=>[f.value,f.validPct,f.satisfiedPct]),row.basis])];
  }
  return [[PARAMETERS[definition.sweep.parameter],'assets','cells','partial','mean coverage %',...metrics,'coverage_basis'],
    ...rows.map(row=>[row.value,row.spacecraft,row.cells,row.partial,row.meanCoveragePct,
      ...row.figures.flatMap(f=>[f.value,f.validPct,f.satisfiedPct]),row.basis])];
}
