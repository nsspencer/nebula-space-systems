// Deliver identical geodetic positions to both calculators. Orbit generation
// is a test stimulus, not part of the radiation-model accuracy claim.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {eciToGeodetic,gstime} from 'satellite.js';
import {loadBelts,electronMeV,protonMeV} from '../public/radiation-belts.mjs';

export const cases=[
  ['Crew-like LEO',417,423,51.64,120,10],
  ['Equatorial LEO',560,560,5.1,28,0],
  ['Sun-synchronous LEO',798,811,98.55,15,350],
  ['Inner belt',3000,3100,63.4,120,33],
  ['Navigation MEO',20100,20300,55,95,303],
  ['GTO',250,35786,28.4,322,180],
  ['Geosynchronous',35780,35792,.4,72,330]
];
export function points([name,perigee,apogee,inc,raan,arg]){
  const a=6378.137+(perigee+apogee)*.5,e=(apogee-perigee)/(2*a),n=Math.sqrt(398600.4418/a**3);
  const rad=Math.PI/180,theta=raan*rad,i=inc*rad;
  return Array.from({length:1440},(_,k)=>{
    const t=60*k+30,M=n*t+.938;
    let E=M;
    for(let j=0;j<12;j++)E-=(E-e*Math.sin(E)-M)/(1-e*Math.cos(E));
    const xx=a*(Math.cos(E)-e), yy=a*Math.sqrt(1-e*e)*Math.sin(E);
    const u=xx*Math.cos(arg*rad)-yy*Math.sin(arg*rad),v=xx*Math.sin(arg*rad)+yy*Math.cos(arg*rad);
    const position={
      x:Math.cos(theta)*u-Math.sin(theta)*Math.cos(i)*v,
      y:Math.sin(theta)*u+Math.cos(theta)*Math.cos(i)*v,z:Math.sin(i)*v
    };
    const p=eciToGeodetic(position,gstime(new Date(Date.UTC(2026,6,13)+t*1000)));
    return [p.latitude/rad,p.longitude/rad,p.height];
  });
}
const base=new URL('../.orbital-cache/radiation/',import.meta.url);
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url&&process.argv.includes('--points')){
  writeFileSync(new URL('belt-points.json',base),JSON.stringify(cases.map(points)));
}

export function measure(sampler,full=false){
  const ref=JSON.parse(readFileSync(new URL('./radiation-belts-reference.json',import.meta.url),'utf8'));
  const results=[];
  for(const [i,orbit] of cases.entries()){
    const pts=points(orbit),description=orbit[0],count=pts.length;
    const file=full?readFileSync(new URL('belt-response-'+i+'.bin',base)):undefined;
    const truth=full?new Float64Array(file.buffer,file.byteOffset,file.byteLength/8):undefined;
    for(const [j,model] of ref.order.entries()){
      const axis=(j%2?protonMeV:electronMeV),particle=j%2?'proton':'electron';
      const solar=j>=2?'max':'min',sum=new Float64Array(axis.length);
      const weights=axis.map((_,k)=>(axis[Math.min(axis.length-1,k+1)]-axis[Math.max(0,k-1)])*.5);
      let max=0,max0=0,abs=0,worst=0,rowIndex=0,err=0;
      const state={};
      for(const [t,pt] of pts.entries()){
        const f=sampler(...pt,solar,state)[particle];
        let current=0,expected=0;
        for(let k=0;k<axis.length;k++){
          sum[k]+=f[k]/count;
          current+=f[k]*weights[k];
          if(full){
            const r=truth[(j*count+t)*axis.length+k];
            expected+=r*weights[k];abs+=Math.abs(f[k]-r)*weights[k];
          }
        }
        max=Math.max(max,current);max0=Math.max(max0,expected);
        if(Math.abs(current-expected)>worst){worst=Math.abs(current-expected);rowIndex=t;}
      }
      const integral=v=>v.reduce((a,x,k)=>a+x*weights[k],0);
      const mean=ref.mean[i][j],scale=integral(mean);
      err=integral(sum.map((x,k)=>Math.abs(x-mean[k])));
      const result={description,model,flux:scale,errorPct:100*(integral(sum)-scale)/(scale||1),
        shapePct:100*err/(scale||1)};
      if(full)Object.assign(result,{absolutePct:100*abs/(count*scale||1),worstPctOfPeak:100*worst/(max0||1),
        peakErrorPct:100*(max-max0)/(max0||1),rowIndex});
      results.push(result);
    }
  }
  return results;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url&&!process.argv.includes('--points')){
  const s=await loadBelts(),start=performance.now(),rows=measure(s,process.argv.includes('--full'));
  console.log('Elapsed including coordinates and metrics',Math.round(performance.now()-start),'ms');
  console.table(rows.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,typeof v==='number'?+v.toPrecision(4):v]))));
}
