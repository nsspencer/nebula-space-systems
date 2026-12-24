// Summaries describe the actual evaluated cases. Grids and adaptive searches
// do not imply a probability distribution. Estimates exclude masked scores.
import {sensitivity} from './science-sampling.mjs';

function moments(rows,index){
  let n=0,mean=0,sum=0;
  const sorted=[];
  for(const row of rows){
    const x=row[index];
    if(!Number.isFinite(x))continue;
    const dx=x-mean;mean+=dx/++n;sum+=dx*(x-mean);
    sorted.push(x);
  }
  if(!n)return {valid:0,missing:rows.length};
  sorted.sort((a,b)=>a-b);
  const quantile=p=>{
    const i=p*(n-1),lo=Math.floor(i),hi=Math.ceil(i);
    return sorted[lo]*(1-(i-lo))+sorted[hi]*(i-lo);
  };
  return {valid:n,missing:rows.length-n,mean,sd:n>1?Math.sqrt(Math.max(0,sum/(n-1))):null,
    min:sorted[0],max:sorted[n-1],p05:quantile(.05),p50:quantile(.5),p95:quantile(.95)};
}

function correlation(rows,x,y){
  let n=0,mx=0,my=0,sx=0,sy=0,c=0;
  for(const row of rows){
    const a=row[x],b=row[y];
    if(!Number.isFinite(a)||!Number.isFinite(b))continue;
    const dx=a-mx,dy=b-my;
    mx+=dx/++n;my+=dy/n;sx+=dx*(a-mx);sy+=dy*(b-my);c+=dx*(b-my);
  }
  return sx>0&&sy>0?Math.max(-1,Math.min(1,c/(Math.sqrt(sx)*Math.sqrt(sy)))):null;
}
async function pareto(rows,offset,metrics,signal){
  const signs=metrics.map(m=>m.rule.direction==='max'?-1:1);
  const candidates=rows.filter(r=>r.at(-2));
  // Ascending primary objective. Equal primary values must also be sorted by
  // the other targets to avoid removing or hiding equivalent feasible cases.
  const compare=(a,b)=>{
    for(const [i,s] of signs.entries()){
      const d=s*(a[offset+i]-b[offset+i]);
      if(d)return d;
    }
    return 0;
  };
  candidates.sort(compare);
  const front=new Set(),unique=[];
  let previous,bestSecondary,started=performance.now();
  for(const row of candidates){
    if(previous&&compare(previous,row)===0){
      if(front.has(previous))front.add(row);
      continue;
    }
    previous=row;
    if(signs.length===2){
      const value=signs[1]*row[offset+1];
      if(bestSecondary===undefined||value<bestSecondary){bestSecondary=value;front.add(row)}
    }else{
      let dominated=false;
      for(const prior of unique){
        if(signs.every((s,i)=>s*(prior[offset+i]-row[offset+i])<=0)){dominated=true;break}
      }
      if(!dominated){unique.push(row);front.add(row)}
    }
    if(performance.now()-started>12){
      await new Promise(resolve=>setTimeout(resolve,0));signal?.throwIfAborted();started=performance.now();
    }
  }
  for(const row of rows)row.push(front.has(row));
  return front.size;
}
export async function studyDiagnostics(plan,summary,rows,metrics,d,report,signal){
  const offset=d.parameters.length+1,primary=metrics.filter(m=>m.rule.direction);
  const stats={evaluations:rows.length,budget:summary.count,method:summary.mode,
    objective:primary.map(({id,c},i)=>({id,unit:c.unit,...moments(rows,offset+i)})),
    correlation:summary.variables.map(({id})=>({id,pearson:correlation(rows,d.parameters.findIndex(p=>p.id===id)+1,offset)})),
    population:plan?.mode==='sensitivity'?'Sensitivity design, including hybrid samples':'All evaluated cases with valid values'};
  if(report)stats.termination=report;
  if(primary.length>1)stats.paretoCount=await pareto(rows,offset,primary,signal);
  if(plan?.mode==='sensitivity'){
    stats.sensitivity=sensitivity(plan,rows.map(r=>r[offset]),summary.variables.map(v=>v.id),{signal});
  }
  return stats;
}
