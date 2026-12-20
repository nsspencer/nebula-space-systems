// Canonical timestamped scalar parser and sample interpolation.
export function parseMeasurements(text){
  if(typeof text!=='string')throw new Error('Choose a time series in text format.');
  const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  if(/^(time|timestamp|utc|epoch)\b/i.test(lines[0]))lines.shift();
  const samples=[];
  for(const [i,line] of lines.entries()){
    if(!line.trim())continue;
    const [time,value,...extra]=line.split(/[,;\t]/).map(v=>v.trim());
    if(extra.length||!value||value!=='NA'&&!Number.isFinite(Number(value)))throw new Error('Expected a UTC timestamp and one finite number or NA at row '+(i+1)+'.');
    const stamp=/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?Z?$/i.test(time)?
      Date.parse(time.replace(' ','T').replace(/z$/i,'')+'Z'):NaN;
    if(!Number.isSafeInteger(stamp)||new Date(stamp).toISOString().slice(0,10)!==time.slice(0,10))
      throw new Error('Use UTC ISO dates, for example 2026-12-15T00:00:00Z, at row '+(i+1)+'.');
    if(samples.length&&stamp<=samples.at(-1)[0])throw new Error('Timestamps must increase strictly. Check row '+(i+1)+'.');
    samples.push([stamp,value==='NA'?null:Number(value)]);
  }
  if(!samples.length)throw new Error('Enter at least one sample.');
  return samples;
}
export function measurementAt(samples,time,{gapSeconds=0,interpolation='linear',outside='missing'}={}){
  let a=0,b=samples.length;
  while(a<b){const m=(a+b)>>>1;if(samples[m][0]<time)a=m+1;else b=m;}
  if(samples[a]?.[0]===time)return samples[a][1];
  if(!a||a===samples.length)return outside==='hold'?samples[a? a-1:0][1]:null;
  const [left,x]=samples[a-1],[right,y]=samples[a];
  if(x==null||y==null||interpolation==='exact'||gapSeconds>0&&right-left>gapSeconds*1000)return null;
  if(interpolation==='hold')return x;
  if(interpolation==='nearest')return time-left<=right-time?x:y;
  return x+(y-x)*(time-left)/(right-left);
}
