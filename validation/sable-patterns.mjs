// Compare the same gain functions used for the editor cuts and link budgets
// against independent complex element sums and helix estimates from Python.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {antennaReader,mountedReader} from '../public/rf-antenna.mjs';

const json=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const limits={gainDb:2e-6,widthDeg:1e-8};

function compare(key,node,reference){
  const config={...node.antenna,...node.params};
  const cut=antennaReader(config),link=mountedReader(config);
  const f=config.frequencyMHz,peakDbi=cut(f,0,0);
  let checks=0,maxGainDb=0;
  function gain(read,frequency,azimuth,off,expected){
    const actual=read(frequency,azimuth,off);
    if(!Number.isFinite(actual)||!Number.isFinite(expected))throw Error('Non-finite gain for '+node.name);
    maxGainDb=Math.max(maxGainDb,Math.abs(expected-actual));
    checks++;
  }
  gain(cut,f,0,0,reference.peakDbi);
  // Full signed editor cuts. Each negative angle points to azimuth + 180°.
  for(const [i,phi] of [0,45,90].entries()){
    const samples=reference.cuts[i]??reference.cuts[0];
    for(let k=-720;k<=720;k++)gain(cut,f,k<0?phi+180:phi,Math.abs(k)/4,samples[Math.abs(k)]);
  }
  // 15° azimuth by 5° polar grid at each test frequency.
  for(const [i,frequency] of reference.carriersMHz.entries()){
    for(let j=0;j<24;j++){
      const samples=reference.grid[i][j]??reference.grid[i][0];
      for(let k=0;k<=36;k++)gain(link,frequency,15*j,5*k,samples[k]);
    }
  }
  for(const [azimuth,theta,expected] of reference.firstNulls)gain(link,f,azimuth,theta,expected);
  function width(azimuth){
    let lo=0,hi=30;
    const half=peakDbi-10*Math.log10(2);
    for(let i=0;i<48;i++){
      const theta=(lo+hi)/2;
      if(link(f,azimuth,theta)>half)lo=theta;
      else hi=theta;
    }
    checks++;
    return lo+hi;
  }
  const widthXDeg=width(0),widthYDeg=width(90);
  const maxWidthDeg=Math.max(Math.abs(widthXDeg-reference.widthDeg[0]),Math.abs(widthYDeg-reference.widthDeg[1]));
  return {scenario:key,name:node.name,peakDbi,widthXDeg,widthYDeg,maxGainDb,maxWidthDeg,checks};
}

export function compareSablePatterns(){
  const ref=json('./sable-patterns.json'),rows=[];
  for(const [key,lookup] of Object.entries(ref.packages)){
    const {nodes}=json('../output/Sable/'+key+'.json').project.lab;
    const antennas=nodes.filter(n=>n.antenna);
    if(antennas.length!==Object.keys(lookup).length)throw Error('Sable antenna count changed.');
    for(const node of antennas){
      const reference=ref.patterns[lookup[node.name]];
      if(!reference)throw Error('Missing reference for '+node.name);
      rows.push(compare(key,node,reference));
    }
  }
  const maxGainDb=Math.max(...rows.map(r=>r.maxGainDb)),maxWidthDeg=Math.max(...rows.map(r=>r.maxWidthDeg));
  return {checks:rows.reduce((s,r)=>s+r.checks,0),maxGainDb,maxWidthDeg,limits,
    passed:maxGainDb<=limits.gainDb&&maxWidthDeg<=limits.widthDeg,rows};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const report=compareSablePatterns();
  console.log(JSON.stringify(report,null,2));
  if(!report.passed)process.exitCode=1;
}
