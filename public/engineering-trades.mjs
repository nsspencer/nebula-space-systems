// Paired, reproducible draws. Only allow a named existing scalar setting.
import {runMission} from './engineering-mission.mjs';
import {decisionDefaults} from './engineering-program.mjs';
import {assembledVehicle} from './engineering-design.mjs';
import {localSha256} from './local-sha256.mjs';
import {experiment,experimentDiff,indexedCases,revisionOf} from './experiment.mjs';
import {createScenario} from './scenarios.mjs';
export const tradeChoices={search:['manual','grid','Latin hypercube'],direction:['maximize','minimize'],distribution:['uniform','normal','lognormal'],
  ranking:['mean','tail mean','worst case'],sampler:['Legacy','SHA-256']};
function pathRef(def,path){
  const keys=path.split('.'),k=keys.pop();
  if(!['operations','signals','vehicle','program','qualification','avionics','fleet'].includes(keys[0]))throw Error('Select a physical input for '+path+'.');
  if(keys[0]==='program'&&['requirements','reviews','budgets','gates'].includes(keys[1]))
    throw Error('Keep verification limits and approvals common across designs. Choose another input instead of '+path+'.');
  let parent=def;
  for(const v of [...keys,k]){
    if(!parent||typeof parent!=='object'||!Object.hasOwn(parent,v)||v==='length'||['__proto__','constructor','prototype'].includes(v))
      throw Error('Missing trade input '+path+'.');
    parent=parent[v];
  }
  if(!['number','string','boolean'].includes(typeof parent))throw Error('Select a single setting for '+path+'.');
  return [keys.reduce((x,key)=>x[key],def),k];
}
export function designCases(config,{preview=false}={}){
  validateStudy(config.study);
  const groups=new Map([['Reference',[]]]);
  for(const alt of config.study.alternatives.filter(x=>x.enabled)){
    const name=alt.name.trim();
    if(!name||name==='Reference')throw Error('Give each alternative a name other than Reference.');
    if(!groups.has(name))groups.set(name,[]);
    if(groups.get(name).some(x=>x.path===alt.path))throw Error('Duplicate input in '+name+'.');
    if(config.study.uncertainties.some(x=>x.enabled&&x.path===alt.path))throw Error('An uncertainty would overwrite '+alt.path+' in '+name+'.');
    groups.get(name).push(alt);
  }
  const s=config.study;
  let generated=0,build;
  if(s.search!=='manual'){
    const varying=s.variables.filter(x=>x.enabled);
    if(!Number.isSafeInteger(s.designBudget)||s.designBudget<1||!Number.isSafeInteger(s.levels)||s.levels<2)
      throw Error('Choose a positive whole design budget and at least two grid levels.');
    const count=s.search==='grid'?s.levels**varying.length:s.designBudget;
    if(count>s.designBudget)throw Error('This grid needs '+count+' designs. Increase the design budget or use Latin hypercube sampling.');
    const rng=useSha(s)?shaStream('search',s.seed):random(s.seed),sample=[];
    for(const v of varying){
      const [obj,key]=pathRef(config,v.path);
      if(typeof obj[key]!=='number'||!Number.isFinite(v.high)||!Number.isFinite(v.low)||v.high<v.low||
        varying.filter(q=>q.path===v.path).length>1||s.uncertainties.some(q=>q.path===v.path&&q.enabled))
        throw Error('Choose distinct numeric design variables and ordered bounds separate from uncertainties.');
    }
    generated=varying.length?count:0;
    for(const name of groups.keys())if(/^Search [1-9]\d*$/.test(name)&&Number(name.slice(7))<=generated)
      throw Error('Rename the manual design '+name+'.');
    // Keep the exact paired random sequence used by saved studies. Store
    // only strata and jitter, never thousands of cloned mission definitions.
    build=i=>{
      if(s.search!=='grid'&&!sample.length){
        for(const v of varying){
          const strata=new Uint32Array(count);
          for(let k=0;k<count;k++)strata[k]=k;
          for(let j=count-1;j>0;j--){const k=Math.floor(rng()*(j+1));[strata[j],strata[k]]=[strata[k],strata[j]];}
          sample.push({strata,q:new Float64Array(count)});
        }
        for(let row=0;row<count;row++)for(const {strata,q} of sample)q[row]=(strata[row]+rng())/count;
      }
      return varying.map((v,k)=>{
        const q=s.search==='grid'?Math.floor(i/s.levels**k)%s.levels/(s.levels-1):sample[k].q[i];
        return {path:v.path,value:String(v.low+(v.high-v.low)*q)};
      });
    };
  }
  const manual=Array.from(groups.keys()),length=manual.length+generated;
  const nameAt=index=>manual[index]??'Search '+(index-manual.length+1);
  function design(index){
    const name=nameAt(index),items=groups.get(name)??build(index-manual.length);
    const c=structuredClone(config);
    for(const {path,value} of items){
      const [obj,key]=pathRef(c,path);
      const type=typeof obj[key];
      if(type==='boolean'&&!['true','false'].includes(value)||type==='number'&&(!String(value).trim()||!Number.isFinite(Number(value))))
        throw Error('Invalid '+type+' for '+path+'.');
      obj[key]=type==='boolean'?value==='true':type==='number'?Number(value):value;
    }
    return {name,config:c,settings:Object.fromEntries(items.map(x=>['design.'+x.path,x.value]))};
  }
  if(!Number.isSafeInteger(length*s.draws))throw Error('The design exceeds exact integer indexing.');
  if(preview||length>32)for(let i=1;i<manual.length;i++)design(i);
  if(preview)return {length,nameAt};
  return indexedCases(length,design,{lazy:length>32});
}
export function engineeringExperiment(config,project){
  const s=config.study,{length}=designCases(config,{preview:true});
  const paths=new Map();
  for(const field of [...s.alternatives,...(s.search==='manual'?[]:s.variables),...s.uncertainties]){
    if(!field.enabled)continue;
    const id=field.path,[obj,key]=pathRef(config,id);
    paths.set(id,{id,label:id,type:typeof obj[key],baseline:obj[key],
      ...(field.low!=null?{min:field.low,max:field.high}:{})});
  }
  const recipe=structuredClone(s);
  const spec=experiment({domain:'engineering',method:s.search,seed:s.seed,sampler:s.sampler??'Legacy',recipe,
    count:length,draws:s.draws,parameters:Array.from(paths.values()),measures:1+s.criteria.length,
    objectives:[{metric:s.objective,direction:s.direction==='maximize'?'max':'min',statistic:s.ranking}],
    constraints:s.criteria.map(v=>({metric:v.metric,relation:v.operator==='atLeast'?'gte':'lte',threshold:v.limit}))});
  return {...spec,recipe,...(project&&{inputRevision:revisionOf([project,config])})};
}
export function engineeringChanges(plan,config,design){
  const before={},after={};
  for(const {id} of plan.parameters){
    const [a,k]=pathRef(config,id),[b]=pathRef(design.config,id);
    before[id]=a[k];after[id]=b[k];
  }
  return experimentDiff(plan,before,after);
}
export function engineeringDesign(config,name){
  const {length,nameAt}=designCases(config,{preview:true});
  const index=/^Search [1-9]\d*$/.test(name)&&config.study.search!=='manual'?
    new Set(config.study.alternatives.filter(x=>x.enabled).map(x=>x.name.trim())).size+Number(name.slice(7)):-1;
  const designs=designCases(config);
  const selected=index>=0&&index<length&&nameAt(index)===name?designs[index]:designs.find(d=>d.name===name);
  if(!selected)throw Error('This design is no longer in the experiment.');
  return selected;
}
export function promoteEngineeringDesign(project,config,name){
  const selected=engineeringDesign(config,name);
  const {id,updatedAt,runs,reports,...base}=project;
  return createScenario({...base,name:(project.name+' · '+name).slice(0,120),
    workspace:{...project.workspace,engineering:selected.config}});
}
function random(seed){
  let n=seed>>>0;
  return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return (n+.5)/4294967296;};
}
// Keep saved studies reproducible. Select the counter-based stream explicitly
// for fresh validation draws, including over plain HTTP on a local network.
function useSha(s){
  if(s.sampler===undefined||s.sampler==='Legacy')return false;
  if(s.sampler!=='SHA-256')throw Error('Choose a supported trial sampler.');
  if(!Number.isSafeInteger(s.seed))throw Error('Choose a whole-number study seed.');
  return true;
}
const encoder=new TextEncoder();
function shaStream(...keys){
  // Four disjoint 52-bit integers per block. Half-step centering keeps both
  // endpoints out of the Box–Muller transform even in binary64 arithmetic.
  let block=0,hex='',offset=52;
  return ()=>{
    if(offset===52){
      hex=localSha256(encoder.encode(JSON.stringify(['Meridian/trades/v1',...keys,block++])));
      offset=0;
    }
    const n=Number.parseInt(hex.slice(offset,offset+13),16);
    offset+=13;
    return (n+.5)/4503599627370496;
  };
}
function cdf(z){
  const t=1/(1+.2316419*Math.abs(z)),y=.3989422804*Math.exp(-z*z/2)*t*(.31938153+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
  return z<0?y:1-y;
}
function normalQuantile(p){
  let lo=-10,hi=10;
  for(let k=0;k<50;k++){const m=(lo+hi)/2;if(cdf(m)<p)lo=m;else hi=m;}
  return (hi+lo)/2;
}
export function tradeDraw(config,i){
  const c=structuredClone(config),s=c.study,strong=useSha(s);
  if(strong&&(!Number.isSafeInteger(i)||i<0))throw Error('Choose a nonnegative trial index.');
  const random01=strong?shaStream('inputs',s.seed,i):random(s.seed^Math.imul(i+1,0x9e3779b9));
  const gaussian=()=>Math.sqrt(-2*Math.log(random01()))*Math.cos(2*Math.PI*random01());
  const groups=new Map(),vars={};
  for(const v of s.uncertainties.filter(x=>x.enabled)){
    if(!tradeChoices.distribution.includes(v.distribution)||Math.abs(v.rho)>1||!Number.isFinite(v.rho)||!Number.isFinite(v.low)||!Number.isFinite(v.high)||
        (v.distribution==='uniform'?v.high<v.low:v.high<0))throw Error('Check distribution for '+v.path+'.');
    const [o,k]=pathRef(c,v.path);
    if(typeof o[k]!=='number'||Object.hasOwn(vars,v.path))throw Error('Choose distinct numeric uncertainties.');
    if(!groups.has(v.group))groups.set(v.group,gaussian());
    const z=v.rho*groups.get(v.group)+Math.sqrt(1-v.rho**2)*gaussian();
    const value=v.distribution==='uniform'?v.low+(v.high-v.low)*cdf(z):v.distribution==='lognormal'?Math.exp(v.low+v.high*z):v.low+v.high*z;
    vars[v.path]=o[k]=value;
  }
  if(s.draws>1)c.signals.clock.seed=strong?
    1+Math.floor(shaStream('clock',s.seed,i,c.signals.clock.seed)()*2147483646):
    1+((c.signals.clock.seed+Math.imul(31,i))>>>0)%2147483646;
  if(s.commonFailures)for(const part of assembledVehicle(c.vehicle,c.signals).components){
    if(!Number.isFinite(part.mtbfHours)||part.mtbfHours<=0)throw Error('Set a positive MTBF for '+part.id+' before sampling failures.');
    const u=strong?shaStream('lifetime',s.seed,i,part.id)():random01();
    const t=-Math.log(u)*part.mtbfHours*3600,d=c.operations.timing.durationS;
    if(t<d)c.operations.faults.push({enabled:true,kind:'component',target:part.id,startS:t,durationS:d-t,value:0});
  }
  return {config:c,vars};
}
const mean=v=>v.length?v.reduce((sum,x)=>sum+x,0)/v.length:null;
const corr=(x,y)=>{
  const a=mean(x),b=mean(y);let xx=0,yy=0,xy=0;
  for(let i=0;i<x.length;i++){const u=x[i]-a,v=y[i]-b;xx+=u*u;yy+=v*v;xy+=u*v;}
  return xx*yy?xy/Math.sqrt(xx*yy):null;
};
function validateStudy(settings){
  const s={...decisionDefaults(),...settings},percent=x=>Number.isFinite(x)&&x>=0&&x<=100;
  useSha(s);
  if(!Number.isSafeInteger(s.draws)||s.draws<1||!percent(s.confidencePct)||s.confidencePct===0||s.confidencePct===100)
    throw Error('Choose positive whole draws and a confidence level between 0 and 100%.');
  if(!percent(s.minimumPassPct)||!percent(s.minimumLowerPct)||!Number.isSafeInteger(s.minimumDraws)||s.minimumDraws<1||
      !percent(s.maxIntervalWidthPct)||s.maxIntervalWidthPct<=0||!percent(s.tailPct)||s.tailPct<=0)
    throw Error('Use positive whole minimum draws, a 0–100% pass target and positive interval width and tail percentage up to 100%.');
  if(!tradeChoices.direction.includes(s.direction)||!tradeChoices.ranking.includes(s.ranking)||!s.objective?.trim())
    throw Error('Select an objective, direction and ranking statistic.');
  for(const rule of s.criteria)if(!rule.metric?.trim()||!['atLeast','atMost'].includes(rule.operator)||!Number.isFinite(rule.limit))
    throw Error('Each trade criterion needs a metric, operator and finite limit.');
  return s;
}
function wilson(count,n,z){
  if(!n)return {lowPct:null,highPct:null,widthPct:null};
  const p=count/n,d=1+z*z/n,mid=(p+z*z/(2*n))/d,width=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/d;
  const lowPct=count===0?0:100*(mid-width),highPct=count===n?100:100*(mid+width);
  return {lowPct,highPct,widthPct:highPct-lowPct};
}
function dispersion(xs){
  const m=mean(xs),n=xs.length;
  const sd=n<2?null:Math.sqrt(xs.reduce((y,x)=>y+(x-m)**2,0)/(n-1));
  return {mean:m,sd,se:sd==null?null:sd/Math.sqrt(n)};
}
// Fractional weight at the cutoff gives exactly the selected empirical
// probability mass, even when the tail size is less than one whole draw.
function adverseTail(xs,dir,pct){
  const sorted=xs.slice().sort((a,b)=>dir*(b-a));
  let total=0;
  const count=pct*xs.length/100;
  for(let i=0;i<count;i++)total+=Math.min(1,count-i)*sorted[i];
  return {worstObjective:sorted[0]??null,tailMean:count?total/count:null};
}
function pairedRows(groups,z,dir){
  const rows=[],reference=new Map((groups.get('Reference')??[]).map(t=>[t.trial,t]));
  for(const [design,data] of groups){
    if(design==='Reference')continue;
    let wins=0,losses=0,passGain=0,passLoss=0;
    const deltas=[];
    for(const t of data){
      const ref=reference.get(t.trial);
      if(!Number.isFinite(ref?.objective)||!Number.isFinite(t.objective))continue;
      const delta=t.objective-ref.objective;
      deltas.push(delta);
      if(dir*delta<0)wins++;
      if(dir*delta>0)losses++;
      if(t.pass&&!ref.pass)passGain++;
      if(ref.pass&&!t.pass)passLoss++;
    }
    const n=deltas.length,{mean:meanDelta,se:deltaSE}=dispersion(deltas),ci=wilson(wins,wins+losses,z);
    rows.push({design,reference:'Reference',pairs:n,excluded:data.length-n,meanDelta,deltaSE,
      wins,losses,ties:n-wins-losses,winPct:wins+losses?100*wins/(wins+losses):null,
      winLowPct:ci.lowPct,winHighPct:ci.highPct,passGain,passLoss,passDeltaPct:n?100*(passGain-passLoss)/n:null});
  }
  return rows;
}
export function summarizeStudy(settings,raw){
  const s=validateStudy(settings),z=normalQuantile(.5+s.confidencePct/200),dir=s.direction==='maximize'?-1:1;
  const summary=[],sensitivity=[],gates=[],convergence=[],trials=[],groups=new Map();
  for(const {_gates=[],...row} of raw){
    const {design,trial}=row;
    if(!groups.has(design))groups.set(design,[]);
    groups.get(design).push(row);
    trials.push(row);
    for(const gate of _gates)gates.push({design,trial,...gate});
  }
  const reference=new Map((groups.get('Reference')??[]).map(x=>[x.trial,x.objective]));
  for(const [design,data] of groups){
    data.sort((a,b)=>a.trial-b.trial);
    if(data.some((t,i)=>t.trial!==i+1)||data.length>s.draws)throw Error('Missing or duplicate trial number for '+design+'.');
    const ok=data.filter(x=>Number.isFinite(x.objective)),n=data.length;
    const avg=k=>mean(ok.map(x=>x[k]).filter(Number.isFinite));
    const values=ok.map(x=>x.objective),stats=dispersion(values),tail=adverseTail(values,dir,s.tailPct);
    const rankObjective=s.ranking==='mean'?stats.mean:s.ranking==='worst case'?tail.worstObjective:tail.tailMean;
    let passed=0,valid=0,total=0,next=1;
    for(const row of data){
      if(Number.isFinite(row.objective)){
        valid++;total+=row.objective;
        if(row.pass)passed++;
      }
      if(row.trial===next||row.trial===n){
        convergence.push({design,draws:row.trial,valid,passPct:100*passed/row.trial,meanObjective:valid?total/valid:null,
          ...wilson(passed,row.trial,z)});
        next*=2;
      }
    }
    const ci=wilson(passed,n,z),passPct=100*passed/n;
    const stochastic=s.commonFailures||s.uncertainties.some(x=>x.enabled);
    const need=Math.max(s.minimumDraws,stochastic?2:1);
    const converged=n===s.draws&&ok.length===n&&n>=need&&ci.widthPct<=s.maxIntervalWidthPct;
    const failed=data.filter(t=>t.status==='fail').length,waived=data.filter(t=>t.status==='waived').length;
    const unverified=data.filter(t=>t.status==='unknown'||t.status==='stale').length;
    const blockers=data.filter(t=>t.status!=='pass'||!t.feasible);
    const priced=ok.every(t=>Number.isFinite(t.programCostUsd));
    const status=ok.length<n?'invalid':failed?'fail':blockers.some(t=>t.status==='stale')?'stale':
      unverified||!priced?'unknown':waived?'waived':blockers.length?'unknown':passPct<s.minimumPassPct?'criteria':
      !converged?'unconverged':ci.lowPct<s.minimumLowerPct?'criteria':'pass';
    const reasons=new Set(blockers.map(t=>t.reason||'Missing verification'));
    if(!priced)reasons.add('Program cost unavailable');
    if(passPct<s.minimumPassPct)reasons.add('Pass rate below '+s.minimumPassPct+'%');
    if(ci.lowPct<s.minimumLowerPct)reasons.add('Lower confidence bound below '+s.minimumLowerPct+'%');
    if(n<need||n!==s.draws)reasons.add('Need '+Math.max(need,s.draws)+' draws');
    if(ci.widthPct>s.maxIntervalWidthPct)reasons.add('Pass interval wider than '+s.maxIntervalWidthPct+'%');
    summary.push({design,status,feasible:status==='pass',draws:n,valid:ok.length,passPct,rankObjective,
      ...ci,converged,engineeringPassPct:100*(n-blockers.length)/n,failedDraws:failed,waivedDraws:waived,unverifiedDraws:unverified,
      meanObjective:stats.mean,objectiveSd:stats.sd,objectiveSE:stats.se,...tail,
      onTimePct:avg('onTimePct'),clockP95Ns:avg('clockP95Ns'),minBatteryPct:avg('minBatteryPct'),programCostUsd:avg('programCostUsd'),
      missed:avg('missed'),reason:[...reasons].slice(0,3).join(' | ')+(reasons.size>3?' | See trial details':'')});
    for(const v of s.uncertainties.filter(x=>x.enabled)){
      const rows=ok.filter(x=>Number.isFinite(x[v.path]));
      const paired=design==='Reference'?[]:rows.filter(x=>Number.isFinite(reference.get(x.trial)));
      const values=rows.map(x=>x[v.path]);
      sensitivity.push({design,input:v.path,draws:rows.length,correlation:corr(values,rows.map(x=>x.objective)),
        passCorrelation:corr(values,rows.map(x=>Number(x.pass))),pairs:paired.length,
        deltaCorrelation:corr(paired.map(x=>x[v.path]),paired.map(x=>x.objective-reference.get(x.trial)))});
    }
  }
  summary.sort((a,b)=>Number(b.feasible)-Number(a.feasible)||b.passPct-a.passPct||
    a.draws-a.valid-(b.draws-b.valid)||dir*(a.rankObjective-b.rankObjective));
  for(const a of summary)a.pareto=a.feasible&&!summary.some(b=>b.feasible&&b.programCostUsd<=a.programCostUsd&&
    b.passPct>=a.passPct&&dir*b.rankObjective<=dir*a.rankObjective&&
    (b.programCostUsd<a.programCostUsd||b.passPct>a.passPct||b.rankObjective!==a.rankObjective));
  return {summary,sensitivity,trials,gates,convergence,paired:pairedRows(groups,z,dir)};
}
export function runTrial(p,c,lib,design,index){
  const {name,settings,config}=design,s=c.study,draw=tradeDraw(config,index);
  const row={design:name,trial:index+1,...settings,...draw.vars};
  try{
    const {metrics:m,review}=runMission(p,draw.config,lib,{compact:true});
    const {status,reason,feasible}=review.decision;
    const objective=m[s.objective];
    if(!Number.isFinite(objective))throw Error('Unavailable objective · '+s.objective);
    const bad=s.criteria.filter(v=>{
      const value=typeof m[v.metric]==='boolean'?Number(m[v.metric]):m[v.metric];
      return !Number.isFinite(value)||!(v.operator==='atLeast'?value>=v.limit:value<=v.limit);
    });
    const criteriaPass=!bad.length;
    const issues=bad.map(v=>'Criterion '+v.metric);
    if(reason)issues.push(reason);
    return {...row,...m,objective,criteriaPass,pass:criteriaPass&&(!s.requireCompliance||feasible),status,feasible,
      reason:issues.join(' | '),_gates:review.gates};
  }catch(e){
    return {...row,objective:null,criteriaPass:false,pass:false,status:'invalid',feasible:false,reason:e.message};
  }
}
export function runComparison(p,c,lib,notify=()=>{},trials=[]){
  const s=c.study,designs=designCases(c),total=designs.length*s.draws;
  for(let j=trials.length;j<total;j++){
    const design=designs[j%designs.length];
    trials.push(runTrial(p,c,lib,design,Math.floor(j/designs.length)));
    notify(j+1,total,design.name,trials);
  }
  return {...summarizeStudy(s,trials),experiment:engineeringExperiment(c,p)};
}
