import {readFileSync,writeFileSync} from 'node:fs';
import {norm,angle,add,scale} from '../public/component-math.mjs';
import {profileAt} from '../public/mission-sequence.mjs';
const {sun,cases}=JSON.parse(readFileSync(new URL('./inputs/navigation-yaw.json',import.meta.url)));
const obj=([x,y,z])=>({x,y,z});
function solar(ms){
  const x=ms/60000+300,i=Math.floor(x),u=x-i;
  return obj([1,2,3].map(j=>sun[i][j]*(1-u)+sun[i+1][j]*u));
}
export function compare(){
  const results=[];
  for(const {kind:law,beta,night,p,v,points} of cases)for(const kind of [law,...(['gpsIIA','gpsIIF'].includes(law)?[law+'Linear']:[])]){
    const n=norm(v)/norm(p);
    const at=ms=>{
      const a=ms*n/1000,c=Math.cos(a),s=Math.sin(a);
      return {position:obj(add(scale(p,c),scale(v,s/n))),velocity:obj(add(scale(v,c),scale(p,-s*n)))};
    };
    const samples=points.map(([t,...x])=>{
      const rec=profileAt(kind,t*1000,at(t*1000),solar,null,at,kind==='gpsIIFLinear'?{yawBias:-.5}:undefined);
      const reference=kind==='gpsIIR'||kind==='galileoIOV'?scale(x,-1):x;
      const diff=angle(rec.reference,reference);
      return {t,diff,...rec.navigation};
    });
    const peak=samples.reduce((a,b)=>a.diff>b.diff?a:b);
    const avg=samples.reduce((a,b)=>a+b.diff,0)/samples.length;
    results.push({kind,beta,night,peak:peak.diff,time:peak.t,avg,first:samples[0].diff,mid:samples[100].diff,samples});
  }
  return results;
}
if(process.argv[1]?.endsWith('navigation-yaw.mjs')){
  const result=compare();
  for(const {kind,beta,night,peak,time,avg,first,mid} of result)
    console.log(kind,beta,night?'night':'noon',...[peak,avg,first,mid].map(x=>x.toFixed(4)),time);
  writeFileSync('output/Attitude-program/orekit-yaw.json',JSON.stringify(result));
}
