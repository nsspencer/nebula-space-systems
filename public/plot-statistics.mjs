// Pure plot statistics shared by interactive and export renderers. Input
// vectors may contain missing or rejected cells. Never coerce those to zero.
const vector=a=>Array.isArray(a)||(ArrayBuffer.isView(a)&&typeof a.length==='number');
function invalid(path,message){
  throw Object.assign(new RangeError(message),{code:'INVALID_ARGUMENT',path,
    hint:'Check the chart fields, sample units, limits and bin settings.'});
}
function interpolate(a,b,t){
  if(t===0||a===b)return a;
  if(t===1)return b;
  // A valid interval can span more than Number.MAX_VALUE.
  return Number.isFinite(b-a)?a+(b-a)*t:a*(1-t)+b*t;
}

// Return null for an empty sample. Otherwise five contains the lower
// whisker, Q1, median, Q3 and upper whisker. Quartiles use linear interpolation
// at zero-based index (n - 1) * p (type 7). Whiskers end at observations
// inside the inclusive fences, clipped to the box if a fence is very tight.
// Outliers retain multiplicity. Count includes them and excludes invalid cells.
export function boxSummary(values,{whiskers='tukey',iqrFactor=1.5}={}){
  if(!vector(values))invalid('series','Supply a sample vector for the box plot.');
  if(!['extent','tukey'].includes(whiskers))invalid('whiskers','Choose tukey or extent whiskers.');
  if(!Number.isFinite(iqrFactor)||iqrFactor<0)invalid('iqrFactor','Choose a nonnegative finite IQR multiplier.');
  const sorted=[];
  for(const v of values)if(Number.isFinite(v))sorted.push(v);
  const count=sorted.length;
  if(!count)return null;
  sorted.sort((a,b)=>a-b);
  const q=p=>{
    const x=(count-1)*p,i=Math.floor(x);
    return interpolate(sorted[i],sorted[Math.min(i+1,count-1)],x-i);
  };
  const q1=q(.25),median=q(.5),q3=q(.75);
  let low=sorted[0],high=sorted[count-1];
  const outliers=[];
  if(whiskers==='tukey'){
    // Half-scale only when direct arithmetic overflows. A large margin
    // can still give a finite fence after subtraction.
    const margin=(q3-q1)*iqrFactor;
    const scale=Number.isFinite(margin)?1:2;
    const m=scale===1?margin:(q3/2-q1/2)*iqrFactor;
    const a=scale*(q1/scale-m),b=scale*(q3/scale+m);
    let first=0,last=count-1;
    while(sorted[first]<a)outliers.push(sorted[first++]);
    while(sorted[last]>b)last--;
    for(let i=last+1;i<count;i++)outliers.push(sorted[i]);
    low=Math.min(q1,sorted[first]);
    high=Math.max(q3,sorted[last]);
  }
  return {five:[low,q1,median,q3,high],outliers,count};
}

function checkSize(n,groups,budget){
  // Account for edges, the per-series output matrix and group metadata
  // before allocating anything proportional to the requested number of bins.
  const bytes=16*(n+1+groups*(n+8));
  if(n>=0xffffffff||bytes>budget)invalid('bins','Histogram needs approximately '+bytes+
    ' bytes. Reduce the number of groups or bins, or increase the plot memory budget.');
}
function edgesFor(lo,hi,n,automatic){
  if(lo===hi){
    const pad=Math.max(.5,Math.abs(lo)*.01);
    lo=Math.max(-Number.MAX_VALUE,lo-pad);
    hi=Math.min(Number.MAX_VALUE,hi+pad);
  }
  const edges=[lo];
  for(let i=1;i<n;i++){
    const edge=interpolate(lo,hi,i/n);
    if(!(edge>edges[i-1]&&edge<hi)){
      if(automatic)return [lo,hi];
      invalid('bins','Bin edges coincide at this precision. Increase the range or use fewer bins.');
    }
    edges.push(edge);
  }
  edges.push(hi);
  return edges;
}

// A shared set of strictly increasing edges for all series. Supply a positive
// bin count and optional range, or an explicit edge vector. By default use
// Sturges' rule on the pooled in-range samples, with one bin for a constant.
// Bins include their left endpoint. Only the final bin includes the right
// endpoint. Per-group counts include in-range observations, excluded combines
// invalid and out-of-range cells. Each row of values uses that group's count
// for normalization. Density is per unit of X, including for unequal widths.
// If there are no finite samples and no bounds, edges and all rows are empty.
export function histogramGroups(groups,{bins,range,normalize='count',budgetBytes=32*1024*1024}={}){
  if(!Array.isArray(groups))invalid('series','Supply an array of sample vectors.');
  if(!['count','probability','density','percent'].includes(normalize))
    invalid('normalize','Choose count, probability, density or percent.');
  if(!Number.isSafeInteger(budgetBytes)||budgetBytes<1)invalid('budgetBytes','Choose a positive memory budget in bytes.');
  const explicit=vector(bins),automatic=bins===undefined;
  if(explicit&&range!==undefined)invalid('range','Explicit bin edges already define the range.');
  if(!explicit&&!automatic&&(!Number.isSafeInteger(bins)||bins<1))invalid('bins','Choose a positive integer bin count or increasing bin edges.');
  if(range!==undefined&&(!vector(range)||range.length!==2||!Number.isFinite(range[0])||
      !Number.isFinite(range[1])||range[0]>=range[1]))invalid('range','Use two increasing finite histogram limits.');
  if(explicit&&bins.length<2)invalid('bins','Choose at least two bin edges.');
  checkSize(explicit?bins.length-1:bins??1,groups.length,budgetBytes);
  if(explicit)for(let i=0;i<bins.length;i++){
    if(!Number.isFinite(bins[i])||(i&&bins[i]<=bins[i-1]))invalid('bins','Choose strictly increasing finite bin edges.');
  }
  let lo=range?.[0]??Infinity,hi=range?.[1]??-Infinity,total=0;
  for(const samples of groups){
    if(!vector(samples))invalid('series','Each histogram series needs a sample vector.');
    if(explicit||(!automatic&&range))continue;
    for(const x of samples){
      if(!Number.isFinite(x)||(range&&(x<lo||x>hi)))continue;
      lo=Math.min(lo,x);hi=Math.max(hi,x);total++;
    }
  }
  let edges;
  if(explicit)edges=Array.from(bins);
  else if(lo===Infinity)edges=[];
  else{
    const n=bins??(lo===hi||!total?1:Math.ceil(Math.log2(total))+1);
    checkSize(n,groups.length,budgetBytes);
    edges=edgesFor(lo,hi,n,automatic);
  }
  const n=Math.max(0,edges.length-1),values=[],counts=[],excluded=[];
  for(const samples of groups){
    const row=new Array(n).fill(0);
    let count=0;
    if(n)for(const x of samples){
      if(!Number.isFinite(x)||x<edges[0]||x>edges[n])continue;
      // Search actual edges to assign boundary values without rounding an index.
      let left=0,right=n;
      while(right-left>1){
        const mid=Math.floor((left+right)/2);
        if(x<edges[mid])right=mid;
        else left=mid;
      }
      row[left]++;count++;
    }
    if(count&&normalize!=='count')for(let i=0;i<n;i++){
      const p=row[i]/count;
      if(normalize==='density'){
        const a=edges[i],b=edges[i+1],width=b-a;
        row[i]=Number.isFinite(width)?p/width:(p/2)/(b/2-a/2);
        if(!Number.isFinite(row[i]))invalid('bins','Density exceeds numeric precision. Use wider bins or rescale the data.');
      }else row[i]=normalize==='percent'?p*100:p;
    }
    values.push(row);counts.push(count);excluded.push(samples.length-count);
  }
  return {edges,values,counts,excluded};
}
