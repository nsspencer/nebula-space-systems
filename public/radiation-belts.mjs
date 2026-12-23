// Omnidirectional trapped differential flux in particles/(cm² s MeV).
// The only geographic approximation is interpolation of magnetic coordinates.
// Coefficient surfaces use radial interpolation between the NASA PT-11B curves.
// See validation/radiation-belts.py for data provenance and reconstruction.
const channels=64;
function grid(a,b){
  return Object.freeze(Array.from({length:channels},(_,i)=>
    i===channels-1?b:a*Math.pow(b/a,i/(channels-1))));
}
export const electronMeV=grid(.05,7);
export const protonMeV=grid(.1,300);
export const beltModel=Object.freeze({
  name:'NASA AE8 / AP8 · historical climatology',
  minAltitudeKm:100,maxAltitudeKm:70000,
  coordinates:'Geodetic latitude, longitude and ellipsoid height',
  electron:'AE8 MIN or MAX · Jensen & Cain 1960 · L 1.2–12 · 0.05–7 MeV',
  proton:'AP8 MIN · Jensen & Cain 1960 or MAX · GSFC 12/66 (1970) · L 1–11 · 0.1–300 MeV',
  limitation:'Static trapped populations. Missing flux outside the empirical ranges is omitted. Zero does not imply absence of radiation.'
});

// Cubic Lagrange interpolation in geodetic latitude, longitude and reciprocal
// geocentric scale. Use a periodic longitude and one-sided edge stencils.
function weights(a,t){
  a[0]=-(t-1)*(t-2)*(t-3)/6;
  a[1]=t*(t-2)*(t-3)/2;
  a[2]=-t*(t-1)*(t-3)/2;
  a[3]=t*(t-1)*(t-2)/6;
}
function coordinates(values,nz,ny,nx){
  const wx=new Float64Array(4),wy=new Float64Array(4),wz=new Float64Array(4);
  const col=new Int32Array(4);
  const pair={L:0,ratio:0};
  return function at(lat,lon,h,gsfc){
    const inv=6371.2/(6371.2+h);
    const x=((lon%360+540)%360)*nx/360;
    const y=(lat+90)*(ny-1)/180,z=32*inv-2;
    const ix=Math.floor(x)-1,iy=Math.max(0,Math.min(ny-4,Math.floor(y)-1)),
      iz=Math.max(0,Math.min(nz-4,Math.floor(z)-1));
    weights(wx,x-ix); weights(wy,y-iy); weights(wz,z-iz);
    for(let i=0;i<4;i++)col[i]=2*((ix+i+nx)%nx);
    let a=0,b=0;
    for(let k=0;k<4;k++)for(let j=0;j<4;j++){
      const off=2*nx*((iz+k+(gsfc?nz:0))*ny+iy+j);
      const w=wz[k]*wy[j];
      for(let i=0;i<4;i++){
        const idx=off+col[i],t=w*wx[i];
        a+=t*values[idx];
        b+=t*values[idx+1];
      }
    }
    const local=(16000+b/1.2)*inv**3;
    pair.L=a>0?56000/(a*inv):Infinity;
    pair.ratio=Math.max(1,local*pair.L**3/31165.3);
    return pair;
  };
}

// Each row describes a descending log10 integral spectrum at fixed L and
// energy, with steps in scaled (B/B0 - 1). Intersect common rays through
// the origin with adjacent polylines. Precomputing these intersections
// reduces each sample to two interval searches and a linear interpolation.
function strip(left,right,step){
  const knots=[];
  let i=0,j=0,x=0,y=0;
  const a=left.dx,b=right.dx;
  while((!a.length||i<a.length)&&(!b.length||j<b.length)&&(a.length||b.length)){
    const v=left.top-(i+1)*step,w=right.top-(j+1)*step;
    const u=a.length?v/(x+a[i]):-Infinity,r=b.length?w/(y+b[j]):-Infinity;
    if(u>=r){
      x+=a[i++];
      const z=b.length?(y+b[j]*(1+w/step))/(1+u*b[j]/step):0;
      knots.push(x,z,u);
    }else{
      y+=b[j++];
      const z=a.length?(x+a[i]*(1+v/step))/(1+r*a[i]/step):0;
      knots.push(z,y,r);
    }
  }
  return {l:left.l,delta:right.l-left.l,k:left.top,dk:right.top-left.top,knots:new Float64Array(knots)};
}
function rowIndex(rows,L){
  let a=0,b=rows.length;
  while(a+1<b){
    const m=(a+b)>>1;
    if(rows[m].l<=L)a=m;else b=m;
  }
  return a;
}
function level(rows,L,B){
  const {l,delta,k,dk,knots}=rows[rowIndex(rows,L)];
  const t=(L-l)/delta;
  let lo=0,hi=knots.length/3;
  while(lo<hi){
    const m=(lo+hi)>>1,i=m*3;
    const x=knots[i]+t*(knots[i+1]-knots[i]);
    if(x<B)lo=m+1;else hi=m;
  }
  const i=3*lo;
  if(i>=knots.length)return 0;
  const x0=i?knots[i-3]+t*(knots[i-2]-knots[i-3]):0,y0=i?x0*knots[i-1]:k+dk*t;
  const x1=knots[i]+t*(knots[i+1]-knots[i]),y1=x1*knots[i+2];
  return x1-x0<1e-10?0:Math.max(0,y0+(y1-y0)*((B-x0)/(x1-x0)));
}

function belt(table,axis,min,max,threshold){
  const [,perDecade,,energyScale,lScale,bScale,fScale]=table;
  const energies=[],rows=[];
  for(let i=8;i<table.length&&table[i];i+=table[i]){
    energies.push(table[i+1]/energyScale);
    const slices=[];
    let left;
    for(let j=i+2;j<i+table[i];j+=table[j]){
      if(table[j]<3||j+table[j]>i+table[i])throw Error('Corrupt radiation belt coefficients.');
      const right={l:table[j+1],top:table[j+2],dx:table.subarray(j+3,j+table[j])};
      if(left)slices.push(strip(left,right,fScale/perDecade));
      left=right;
    }
    rows.push(slices);
  }
  const logs=new Float64Array(energies.length);
  const bands=[];
  for(const e of axis)for(const d of [-.001,.001]){
    const E=e+d;
    let j=1;
    while(j<energies.length-1&&E>energies[j])j++;
    const t=(E-energies[j-1])/(energies[j]-energies[j-1]);
    const s=j>1?(E-energies[j-2])/(energies[j-1]-energies[j-2]):0;
    bands.push({j,t,s});
  }
  function integral({j,t,s}){
    const u=logs[j-1],v=logs[j];
    let value=u+t*(v-u);
    if(!v&&j>1)value=Math.min(value,logs[j-2]+s*(u-logs[j-2]));
    return value>0?Math.pow(10,value):0;
  }
  // The comparison thresholds coincide with original PT-11B energy
  // nodes. Use the integral directly, before differencing and truncation.
  const peakIndex=energies.indexOf(threshold);
  if(threshold!=null&&peakIndex<0)throw Error('Missing integral flux energy node.');
  const evaluate=({L,ratio},out)=>{
    if(!Number.isFinite(L)||!Number.isFinite(ratio)||L<min||L>max){out.fill(0);if(peakIndex>=0)evaluate.above=0;return null;}
    const l=Math.floor(L*lScale),b=Math.floor((ratio-1)*bScale);
    for(let i=0;i<rows.length;i++)logs[i]=level(rows[i],l,b)/fScale;
    if(peakIndex>=0)evaluate.above=logs[peakIndex]>0?10**logs[peakIndex]:0;
    // Match the reference model's central 2-keV difference and never
    // infer a slope from a missing endpoint or a negative empirical bin.
    for(let i=0;i<axis.length;i++){
      const lower=integral(bands[2*i]),upper=integral(bands[2*i+1]);
      out[i]=upper>1&&lower>upper?(lower-upper)/.002:0;
    }
    return L;
  };
  return evaluate;
}

// Optional grids support numerical convergence studies against the
// original map limits, which extend beyond the standard IRBEM grids.
export function beltSampler(bytes,{electronAxis=electronMeV,protonAxis=protonMeV,peakFlux=false}={}){
  const valid=(a,x,y)=>a?.length>=3&&a.every((v,i)=>Number.isFinite(v)&&v>=x&&v<=y&&(!i||v>a[i-1]));
  if(!valid(electronAxis,.04,7)||!valid(protonAxis,.1,400))throw Error('Invalid NASA belt energy grid.');
  const ne=electronAxis.length,np=protonAxis.length;
  if(ArrayBuffer.isView(bytes))bytes=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  // Check the pinned data revision before using any encoded length or
  // offset. FNV-1a also works on home LAN HTTP without a secure context.
  const raw=new Uint8Array(bytes);
  let fingerprint=0x811c9dc5;
  for(let j=0;j<raw.length;j++)fingerprint=Math.imul(fingerprint^raw[j],0x01000193);
  if((fingerprint>>>0)!==0xcddfa99c)throw Error('Radiation maps are incomplete or from a different version. Reload Studio.');
  const data=new Uint32Array(bytes);
  const [magic,nz,ny,nx]=data;
  if(magic!==0x52414431||nz!==31||ny<4||nx<4)throw Error('Unsupported radiation map format.');
  const field=coordinates(new Uint16Array(bytes,16,4*nx*ny*nz),nz,ny,nx);
  let i=4+2*nx*ny*nz;
  function table(){
    const end=i+8+data[i+7];
    if(!Number.isSafeInteger(end)||end>data.length)throw Error('Truncated radiation maps.');
    const block=data.subarray(i,end);
    i=end;
    return block;
  }
  const emin=belt(table(),electronAxis,1.2,12,peakFlux?1:null),emax=belt(table(),electronAxis,1.2,12,peakFlux?1:null);
  const pmin=belt(table(),protonAxis,1,11,peakFlux?50:null),pmax=belt(table(),protonAxis,1,11,peakFlux?50:null);
  return (lat,lon,h,solar='min',out={})=>{
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(h)||Math.abs(lat)>90)throw Error('Invalid geodetic position for trapped radiation.');
    if(h<beltModel.minAltitudeKm||h>beltModel.maxAltitudeKm)throw RangeError('Trapped-belt model requires altitude from 100 to 70,000 km.');
    if(solar!=='min'&&solar!=='max'&&solar!=='worst')throw Error('Unknown solar condition for AE8/AP8.');
    out.electron??=new Float64Array(ne);
    out.proton??=new Float64Array(np);
    if(out.electron===out.proton||out.electron.length!==ne||out.proton.length!==np)
      throw Error('Use separate '+ne+'-channel and '+np+'-channel buffers for electrons and protons.');
    const jc=field(lat,lon,h,false);
    const e=solar==='min'?emin:emax,p=solar==='max'?pmax:pmin;
    // field() reuses one scratch pair. Save the actual shell before GSFC
    // overwrites it. eL/pL retain their original in-model-only contract.
    out.eShell=Number.isFinite(jc.L)&&Number.isFinite(jc.ratio)?jc.L:null;
    out.eL=e(jc,out.electron);
    const pc=solar==='max'?field(lat,lon,h,true):jc;
    out.pShell=Number.isFinite(pc.L)&&Number.isFinite(pc.ratio)?pc.L:null;
    out.pL=p(pc,out.proton);
    if(peakFlux){out.eAbove1=e.above;out.pAbove50=p.above;}
    return out;
  };
}

let loaded;
export async function loadBelts(){
  if(loaded)return loaded;
  const url=new URL('./radiation-maps.bin',import.meta.url);
  if(url.protocol==='file:'){
    const {readFile}=await import('node:fs/promises');
    return loaded=beltSampler(await readFile(url),{peakFlux:true});
  }
  const response=await fetch(url);
  if(!response.ok)throw Error('Could not load radiation maps · HTTP '+response.status);
  return loaded=beltSampler(await response.arrayBuffer(),{peakFlux:true});
}

/* Data source for NASA PT-11B tables · https://github.com/jacobwilliams/radbelt
BSD 3-Clause License

Copyright (c) 2024, Jacob Williams
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
