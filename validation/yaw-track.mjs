import {compose} from '../public/component-math.mjs';
import {frameBasis} from '../public/studio-frames.mjs';
const obj=([x,y,z])=>({x,y,z});
export function yawTrack(p,start,prn){
  if(p.length!==289||p.includes(undefined))throw Error('Incomplete SP3 for '+prn);
  // Degree-eight local Lagrange interpolation in GCRF, including its derivative.
  return t=>{
    const u=(t-start)/300000;
    if(u<0||u>288)return;
    const a=Math.min(280,Math.max(0,Math.round(u)-4)),pos=[0,0,0],v=[0,0,0];
    for(let i=a;i<=a+8;i++){
      let w=1,d=0;
      for(let j=a;j<=a+8;j++)if(j!==i){d=(d*(u-j)+w)/(i-j);w*=(u-j)/(i-j);}
      for(let k=0;k<3;k++){pos[k]+=w*p[i][k];v[k]+=d*p[i][k]/300;}
    }
    const b=frameBasis('GCRF',t);
    return {position:obj(compose(b,pos)),velocity:obj(compose(b,v))};
  };
}
