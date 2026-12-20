// Compare the same design IDs at one finer numerical setting. Never replace
// the active scenario, re-optimize, redraw inputs or promote the new winner.
import {buildGraph} from './lab-engine.mjs';
import {labTradePlan,solveLabTrade,tradeSeries,seriesCost} from './lab-trade.mjs';
import {metricLimits} from './studio-optimizer.mjs';
import {MIN_CELL_DEG,coverageInputs} from './definitions.mjs';
import {coverageEstimate} from './coverage.mjs';
import {studyRun} from './run-manifest.mjs';

const half=s=>Math.round(s*500)/1000;
const requireValue=(valid,reason)=>{if(!valid)throw Error(reason);};

export function tradeResolutionPlan(project,recipe,count,graph=buildGraph(project)){
  const outputs=[...new Set(recipe.metrics.filter(m=>m.stat!=='parameter').map(m=>m.node))].map(id=>graph.items.get(id));
  const series=tradeSeries(outputs);
  const axes={};
  const cadence=recipe.stepSeconds,search=recipe.eventStep??cadence;
  if(cadence>=.2&&series.some(n=>!n.event))axes.sample='Samples · '+cadence+' → '+half(cadence)+' s';
  if(search>=.2&&series.some(n=>n.event))axes.event='Event search · '+search+' → '+half(search)+' s';
  const grids=[];
  for(const {id,definition:d} of outputs){
    if(!d?.settings.grid)continue;
    const {grid,stepSeconds}=d.settings;
    const varies=key=>recipe.dimensions.some(m=>m.node===id&&m.key===key);
    const spacing=grid.spacing;
    const row={id,name:d.name,spacing,stepSeconds,mode:grid.mode};
    grids.push(row);
    if(!varies('spacing')&&spacing>=2*MIN_CELL_DEG)
      axes['spacing:'+id]=d.name+' · '+spacing+'° → '+spacing/2+'°';
    if(!varies('stepSeconds')&&grid.mode!=='refined'&&stepSeconds>=2)
      axes['time:'+id]=d.name+' · '+stepSeconds+' → '+Math.round(stepSeconds/2)+' s grid sampling';
  }
  return {axes,count,grids,series,sampleSeconds:cadence,eventSeconds:search,boundaryMs:1,
    uncertainty:'Same inputs and draws at both resolutions'};
}

export function resolutionCase(project,plan,axis){
  requireValue(Object.hasOwn(plan.axes,axis),'Choose a supported refinement. Study inputs cannot also be refined.');
  const refined={...plan,grids:plan.grids.map(grid=>({...grid}))};
  if(axis==='sample')refined.sampleSeconds=half(plan.sampleSeconds);
  if(axis==='event')refined.eventSeconds=half(plan.eventSeconds);
  const definitions=(project.coverageDefinitions??[]).map(d=>{
    const id='coverage:'+d.id,grid=refined.grids.find(g=>g.id===id);
    if(axis==='time:'+id)grid.stepSeconds=Math.round(grid.stepSeconds/2);
    else if(axis==='spacing:'+id)grid.spacing/=2;
    else return d;
    return {...d,settings:{...d.settings,stepSeconds:grid.stepSeconds,grid:{...d.settings.grid,spacing:grid.spacing}}};
  });
  const next=definitions.length?{...project,coverageDefinitions:definitions}:project;
  const cost=(p,settings)=>{
    const rows=count=>count*(plan.count+1); // includes scenario baseline
    const series=seriesCost(p,settings);
    const grids=settings.grids.map(g=>{
      const d=p.coverageDefinitions.find(v=>'coverage:'+v.id===g.id);
      const estimate=coverageEstimate({...coverageInputs(p,d),sensitivity:false});
      if(!estimate)throw Error('No grid centers for '+g.name+'.');
      if(axis==='time:'+g.id&&estimate.refined)throw Error('This single cell already uses refined events.');
      return {id:g.id,cells:estimate.count,checks:rows(estimate.checks),memory:estimate.memoryLabel};
    });
    return {cases:plan.count,...series,grids,nominalChecks:series.nominalSamples+grids.reduce((sum,g)=>sum+g.checks,0)};
  };
  return {next,refined,cost:{original:cost(project,plan),refined:cost(next,refined),
    assumptions:'Full-window estimate at baseline fleet and grid. Gate windows, edge refinement, linked inputs and variable fleets change the cost.'}};
}

// Equal objectives share an ordinal. Stable case-ID tie breaking, excluded
// cases and global shifts in rank are not pairwise reversals.
function ordinals(rows,sweep){
  const order=new Map();
  let previous,k=0;
  for(const r of rows){
    if(!r.feasible)continue;
    if(!previous||sweep.objectives.some(({metric})=>r[metric]!==previous[metric]))k++;
    order.set(r.index,k);
    previous=r;
  }
  return order;
}
function inversions(a,b,sweep){
  const before=ordinals(a,sweep),after=ordinals(b,sweep),reversed=new Map();
  const order=[...before.keys()].filter(id=>after.has(id));
  // A prefix maximum (and reverse suffix minimum) supplies one witness
  // per affected design in linear time without enumerating every pair.
  for(const sign of [1,-1]){
    let extreme=null;
    for(let i=0,j;i<order.length;i=j){
      for(j=i;j<order.length&&before.get(order[i])===before.get(order[j]);j++){
        if(extreme!==null&&sign*(after.get(extreme)-after.get(order[j]))>0)reversed.set(order[j],extreme);
      }
      for(let k=i;k<j;k++)if(extreme===null||sign*(after.get(order[k])-after.get(extreme))>0)extreme=order[k];
    }
    order.reverse();
  }
  return reversed;
}

export function decisionChanges(original,refined,sweep){
  const {recipe,titles}=original;
  const find=new Map(refined.rows.map(r=>[r.index,r]));
  requireValue(find.size===original.rows.length,'Different numbers of cases. Cannot compare rankings.');
  const reversals=inversions(original.rows,refined.rows,sweep);
  const rows=[],cells=[];
  let flips=0,unknown=0;
  for(const a of original.rows){
    const b=find.get(a.index);
    requireValue(b&&recipe.dimensions.every((_,i)=>a.parameters['p'+i]===b.parameters['p'+i]),
      'Design changed in case '+(a.index+1)+'. Cannot compare rankings.');
    const reasons=[];
    if(a.partial||b.partial)unknown++;
    else{
      if(a.feasible!==b.feasible)reasons.push('Feasibility');
      if(a.converged!==b.converged)reasons.push('Target tolerance');
    }
    recipe.metrics.forEach((m,i)=>{
      const key='m'+i,x=a[key],y=b[key];
      if(x===y)return;
      const valid=Number.isFinite(x)&&Number.isFinite(y);
      const crossed=valid?metricLimits(m).filter(({relation,threshold})=>
        relation==='gte'?(x>=threshold)!==(y>=threshold):(x<=threshold)!==(y<=threshold)):[];
      if(crossed.length)reasons.push(titles[key]);
      cells.push({case:a.index+1,metric:key,title:titles[key],base:x,fine:y,delta:valid?y-x:null,crossed});
    });
    if(reasons.length)flips++;
    const verdict=r=>r.partial?'Missing':!r.feasible?'Fail':
      r.converged==null?'Pass':r.converged?'Within tolerance':'Outside tolerance';
    rows.push({case:a.index+1,parameters:a.parameters,original:verdict(a),refined:verdict(b),
      rank:a.rank,newRank:b.rank,front:a.front,newFront:b.front,reasons,
      reversedWith:reversals.has(a.index)?reversals.get(a.index)+1:null});
  }
  return {rows,cells,flips,unknown,reversals:reversals.size};
}

export function compareTradeResolution(project,{recipe,axis},library,astronomy,reference,onProgress){
  const started=performance.now();
  const graph=buildGraph(project),plan=labTradePlan(graph,recipe);
  const settings=tradeResolutionPlan(project,plan.recipe,reference?.rows.length??plan.cases.length,graph);
  requireValue(Object.hasOwn(settings.axes,axis),'Choose a supported refinement. Study inputs cannot also be refined.');
  const base=reference??solveLabTrade(project,plan.recipe,library,astronomy);
  settings.count=base.rows.length;
  const {next,refined,cost}=resolutionCase(project,settings,axis);
  const locked=plan.recipe.method==='optimize'?[...base.rows].sort((a,b)=>a.index-b.index).map(r=>r.parameters):undefined;
  const fine=solveLabTrade(next,plan.recipe,library,astronomy,{refinement:{axis,locked},onProgress});
  const changes=decisionChanges(base,fine,plan.sweep);
  const ids=[...new Set([...recipe.metrics,...recipe.dimensions].map(m=>m.node))];
  const run={...studyRun(project,'trade','@trade:resolution',
    {recipe:plan.recipe,axis,locked,inputs:ids.map(id=>({id,signature:graph.signature(id,0)}))},
    ids.flatMap(id=>[...graph.walk(id)]),{axis,settings,refined}),state:'current'};
  const {revision}=run;
  return {kind:'trade',revision,run,axis,recipe:plan.recipe,settings,refined,cost:{...cost,reusedOriginal:!!reference,
    elapsedMs:performance.now()-started},...changes};
}
