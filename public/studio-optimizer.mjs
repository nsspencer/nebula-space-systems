// Scale different target units by the supplied tolerances. The worst
// normalized error is <= 1 precisely when every target is satisfied.
export function targetError(metrics,row){
  if(row.partial)return null;
  let worst=0;
  for(const [i,m] of metrics.entries())if(m.direction==='target'){
    const residual=Math.abs(row['m'+i]-m.goal)/m.tolerance;
    if(!Number.isFinite(residual))return null;
    worst=Math.max(worst,residual);
  }
  return worst;
}

// Version 1 stores the first limit on the measure itself. Further limits
// share its statistic so the expensive measurement is evaluated only once.
export function metricLimits(metric){
  return [...(metric.relation?[{relation:metric.relation,threshold:metric.threshold}]:[]),...(metric.limits??[])];
}

// Deterministic bound-constrained coordinate search. Optimize one response,
// treating all other explicit limits as feasibility requirements. Initial
// scouting and periodic restarts avoid spending the whole budget on a plateau.
export function patternSearch(recipe,scouts,evaluate){
  const {dimensions,metrics}=recipe,rows=[],seen=new Set();
  const objective=metrics.findIndex(m=>m.direction),sign=metrics[objective].direction==='max'?-1:1;
  const targeting=metrics[objective].direction==='target';
  const score=row=>targeting?targetError(metrics,row)??Infinity:row['m'+objective]*sign;
  const constraints=metrics.flatMap((m,i)=>metricLimits(m).map(c=>({...c,key:'m'+i})));
  function violation(row){
    if(row.partial)return Infinity;
    return constraints.reduce((v,c)=>v+Math.max(0,(c.relation==='gte'?1:-1)*
      (c.threshold-row[c.key]))/Math.max(1,Math.abs(c.threshold)),0);
  }
  function better(a,b){
    if(!b)return true;
    const x=violation(a),y=violation(b);
    return x<y||x===y&&score(a)<score(b);
  }
  let best,base,delta=.25;
  function tryPoint(p){
    if(rows.length>=scouts.length)return;
    const key=JSON.stringify(dimensions.map((_,k)=>p['p'+k]));if(seen.has(key))return;
    seen.add(key);
    const row=evaluate(p,rows.length);rows.push(row);
    if(better(row,best))best=row;
    if(better(row,base))base=row;
    return row;
  }
  const count=Math.min(Math.ceil(scouts.length/4),4+dimensions.length*2);
  const middle=Object.fromEntries(dimensions.map(({min,max,integer,values},i)=>
    ['p'+i,values?values[Math.floor(values.length/2)]:integer?Math.round((min+max)/2):(min+max)/2]));
  tryPoint(middle);
  // Small, fully discrete designs can be searched exhaustively without
  // replacement within the same budget. Never materialize the product.
  const sizes=dimensions.map(d=>d.values?.length??(d.integer?d.max-d.min+1:Infinity));
  const cardinality=sizes.reduce((a,b)=>a*b,1);
  if(cardinality<=scouts.length){
    for(let j=0;j<cardinality;j++){
      const point={};let n=j;
      for(let k=dimensions.length-1;k>=0;k--){
        const d=dimensions[k],index=n%sizes[k];
        point['p'+k]=d.values?d.values[index]:d.min+index;
        n=Math.floor(n/sizes[k]);
      }
      tryPoint(point);
    }
    return rows;
  }
  let i=0;
  while(i<count&&rows.length<scouts.length)tryPoint(scouts[i++]);
  while(rows.length<scouts.length){
    const previous=base;
    for(let k=0;k<dimensions.length&&rows.length<scouts.length;k++){
      const key='p'+k,{min,max,integer,values}=dimensions[k],p=base.parameters;
      const lo=values?0:min,hi=values?values.length-1:max;
      const origin=values?values.indexOf(p[key]):p[key];
      const step=integer||values?Math.max(1,Math.round((hi-lo)*delta)):(hi-lo)*delta;
      for(const direction of [-1,1]){
        const value=Math.max(lo,Math.min(hi,origin+direction*step));
        tryPoint({...p,[key]:values?values[value]:value});
      }
    }
    if(base===previous)delta/=2;
    // Both neighbors may have already been visited at this step. Refine
    // the step before restarting or the search can stall far from the optimum.
    if(delta<1e-7||Number.isFinite(cardinality)&&sizes.every(n=>(n-1)*delta<.5)){
      if(i>=scouts.length)break;
      base=tryPoint(scouts[i++])??best;delta=.25;
    }
  }
  return rows;
}

// Gaussian copula for two bounded, uniformly distributed inputs. Transform
// the requested uniform Pearson correlation into the latent normal one.
function normalCdf(z){
  const t=1/(1+.2316419*Math.abs(z));
  const tail=.3989422804014327*Math.exp(-z*z/2)*t*(.319381530+
    t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
  return z<0?tail:1-tail;
}
export function correlate(rows,dimensions,rho,random){
  const r=2*Math.sin(Math.PI*rho/6),s=Math.sqrt(Math.max(0,1-r*r));
  for(const row of rows){
    const radius=Math.sqrt(-2*Math.log(1-random())),a=2*Math.PI*random();
    const x=radius*Math.cos(a),y=x*r+s*radius*Math.sin(a);
    for(const [i,z] of [x,y].entries()){
      const {min,max}=dimensions[i];row['p'+i]=min+(max-min)*normalCdf(z);
    }
  }
}
