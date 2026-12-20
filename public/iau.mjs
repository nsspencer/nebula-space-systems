// Standards-based inertial and terrestrial rotations. Matrices act on
// column vectors. The passive R1/R2/R3 signs match ERFA. Algorithms and
// coefficients adapted from liberfa/erfa v2.0.1. See iau-series.mjs for
// the license, validation/build-iau-series.py for the source archive.
import {N80,LS,PL,SCOEFF,S0,S1,S2,S3,S4} from './iau-series.mjs';
const A=Math.PI/648000, TAU=2*Math.PI, DAY=86400000, J2000=946728000000;
const {cos,sin}=Math;
export const leaps=Object.freeze(['1972-01','1972-07','1973-01','1974-01','1975-01','1976-01','1977-01',
  '1978-01','1979-01','1980-01','1981-07','1982-07','1983-07','1985-07','1988-01',
  '1990-01','1991-01','1992-07','1993-07','1994-07','1996-01','1997-07','1999-01',
  '2006-01','2009-01','2012-07','2015-07','2017-01'].map(s=>Date.parse(s+'-01T00:00:00Z')));
const drift=[
  [1960,1,1.417818],[1961,1,1.422818],[1961,8,1.372818],[1962,1,1.845858],[1963,11,1.945858],
  [1964,1,3.24013],[1964,4,3.34013],[1964,9,3.44013],[1965,1,3.54013],[1965,3,3.64013],
  [1965,7,3.74013],[1965,9,3.84013],[1966,1,4.31317],[1968,2,4.21317],
].map(([y,m,base],i)=>[Date.UTC(y,m-1,1),base,...(i<3?[37300,.001296]:i<5?[37665,.0011232]:i<12?[38761,.001296]:[39126,.002592])]);
export function taiMinusUtc(ms){
  for(let i=leaps.length-1;i>=0;i--)if(ms>=leaps[i])return 10+i;
  for(let i=drift.length-1;i>=0;i--){
    const [epoch,base,mjd,rate]=drift[i];
    if(ms>=epoch)return base+(ms/DAY+40587-mjd)*rate;
  }
  throw new RangeError('UTC frame conversions begin in 1960.');
}
export function ttMillis(ms){return ms-J2000+(32.184+taiMinusUtc(ms))*1000;}
export function terrestrialDays(ms){return ttMillis(ms)/DAY;}
const x=t=>[[1,0,0],[0,cos(t),sin(t)],[0,-sin(t),cos(t)]];
const y=t=>[[cos(t),0,-sin(t)],[0,1,0],[sin(t),0,cos(t)]];
const z=t=>[[cos(t),sin(t),0],[-sin(t),cos(t),0],[0,0,1]];
export function transpose(m){return [[m[0][0],m[1][0],m[2][0]],[m[0][1],m[1][1],m[2][1]],[m[0][2],m[1][2],m[2][2]]];}
function mul(a,b){
  return a.map(([i,j,k])=>[i*b[0][0]+j*b[1][0]+k*b[2][0],
    i*b[0][1]+j*b[1][1]+k*b[2][1],i*b[0][2]+j*b[1][2]+k*b[2][2]]);
}
const product=(...terms)=>terms.reduce(mul);
const bias=product(x(.0068192*A),y(-.041775*A*sin(84381.448*A)),z(-.0146*A));

// EME2000 to uncorrected TEME, as used with SGP4 by Orekit. IAU 1976
// precession, all 106 IAU 1980 terms and the equation of the equinoxes.
// The IAU 1994 complementary terms took effect on 1997-02-27.
function classical(tt){
  const t=tt/(36525*DAY);
  const za=(2306.2181+(.30188+.017998*t)*t)*t*A;
  const zz=(2306.2181+(1.09468+.018203*t)*t)*t*A;
  const theta=(2004.3109+(-.42665-.041833*t)*t)*t*A;
  const eps=(84381.448+(-46.815+(-.00059+.001813*t)*t)*t)*A;
  const l=(485866.733+(715922.633+(31.31+.064*t)*t)*t)*A+(1325*t%1)*TAU;
  const lp=(1287099.804+(1292581.224+(-.577-.012*t)*t)*t)*A+(99*t%1)*TAU;
  const f=(335778.877+(295263.137+(-13.257+.011*t)*t)*t)*A+(1342*t%1)*TAU;
  const d=(1072261.307+(1105601.328+(-6.891+.019*t)*t)*t)*A+(1236*t%1)*TAU;
  const om=(450160.28+(-482890.539+(7.455+.008*t)*t)*t)*A+(-5*t%1)*TAU;
  let dp=0,de=0;
  for(let i=N80.length-9;i>=0;i-=9){
    const a=N80[i]*l+N80[i+1]*lp+N80[i+2]*f+N80[i+3]*d+N80[i+4]*om;
    dp+=(N80[i+5]+N80[i+6]*t)*sin(a);
    de+=(N80[i+7]+N80[i+8]*t)*cos(a);
  }
  dp*=A*1e-4;de*=A*1e-4;
  const eq=dp*cos(eps)+(tt>=-1038.5*DAY?A*(.00264*sin(om)+.000063*sin(om+om)):0);
  return {dp,de,eps,eq,pre:product(z(-zz),y(theta),z(-za))};
}
const trueEquator=({pre,eps,dp,de},p=0,q=0)=>product(x(-eps-de-q*A),z(-dp-p*A),x(eps),pre);
function classicalAxes(c){
  const eme=mul(z(c.eq),trueEquator(c));
  return {eme,gcrf:mul(eme,bias)};
}
export function inertialRotation(tt,frame='GCRF'){
  const m=classicalAxes(classical(tt));
  return frame==='GCRF'?m.gcrf:m.eme;
}

// IAU 2006 precession and complete IAU 2000A luni-solar and planetary
// series. The solar mean anomaly and elongation use the original small
// rounding differences between the MHB series and the CIO series.
function pole(t){
  const angle=a=>a%1296000*A;
  const l=angle(485868.249036+t*(1717915923.2178+t*(31.8792+t*(.051635-.0002447*t))));
  const lp=b=>angle(b+t*(129596581.0481+t*(-.5532+t*(.000136-.00001149*t))));
  const f=angle(335779.526232+t*(1739527262.8478+t*(-12.7512+t*(-.001037+.00000417*t))));
  const d=b=>angle(b+t*(1602961601.209+t*(-6.3706+t*(.006593-.00003169*t))));
  const om=angle(450160.398036+t*(-6962890.5431+t*(7.4722+t*(.007702-.00005939*t))));
  const sun=lp(1287104.79305),elong=d(1072260.70369);
  let dp=0,de=0;
  for(let i=LS.length-11;i>=0;i-=11){
    const arg=(LS[i]*l+LS[i+1]*sun+LS[i+2]*f+LS[i+3]*elong+LS[i+4]*om)%TAU;
    const s=sin(arg),c=cos(arg);
    dp+=(LS[i+5]+LS[i+6]*t)*s+LS[i+7]*c;
    de+=(LS[i+8]+LS[i+9]*t)*c+LS[i+10]*s;
  }
  const planets=[2.35555598+8328.6914269554*t,1.627905234+8433.466158131*t,
    5.198466741+7771.3771468121*t,2.18243920-33.757045*t,
    4.402608842+2608.7903141574*t,3.176146697+1021.3285546211*t,
    1.753470314+628.3075849991*t,6.203480913+334.06124267*t,
    .599546497+52.9690962641*t,.874016757+21.329910496*t,
    5.481293872+7.4781598567*t,5.321159+3.8127774*t,(.024381750+.00000538691*t)*t].map(a=>a%TAU);
  for(let i=PL.length-17;i>=0;i-=17){
    let a=0;
    for(let j=0;j<13;j++)a+=PL[i+j]*planets[j];
    const s=sin(a%TAU),c=cos(a%TAU);
    dp+=PL[i+13]*s+PL[i+14]*c;
    de+=PL[i+15]*s+PL[i+16]*c;
  }
  const j2=-2.7774e-6*t;
  dp*=A*1e-7*(1+.4697e-6+j2);de*=A*1e-7*(1+j2);
  const ga=A*(-.052928+t*(10.556378+t*(.4932044+t*(-.00031238+t*(-.000002788+.000000026*t)))));
  const ph=A*(84381.412819+t*(-46.811016+t*(.0511268+t*(.00053289+t*(-.00000044-.0000000176*t)))));
  const ps=A*(-.041775+t*(5038.481484+t*(1.5584175+t*(-.00018522+t*(-.000026452-.0000000148*t)))));
  const ep=A*(84381.406+t*(-46.836769+t*(-.0001831+t*(.0020034+t*(-.000000576-.0000000434*t)))));
  const [X,Y]=product(x(-ep-de),z(-ps-dp),x(ph),z(ga))[2];
  const fa=[l,lp(1287104.793048),f,d(1072260.703692),om,planets[5],planets[6],planets[12]];
  let cio=SCOEFF[5],order=4;
  for(const data of [S4,S3,S2,S1,S0]){
    let w=SCOEFF[order--];
    for(let i=data.length-10;i>=0;i-=10){
      let arg=0;
      for(let j=0;j<8;j++)arg+=data[i+j]*fa[j];
      w+=data[i+8]*sin(arg)+data[i+9]*cos(arg);
    }
    cio=w+t*cio;
  }
  return [X,Y,cio*A-X*Y/2];
}

// Reuse the costly series at uniform TT knots. Six-point interpolation
// applies only to X,Y,s. ERA, EOP and the bias rotations use the exact time.
const seriesCache=new Map(),step=900000;
function xys(tt){
  const i=Math.floor(tt/step),u=tt/step-i;
  const v=[0,0,0];
  for(let j=-2;j<=3;j++){
    const key=i+j;
    let knot=seriesCache.get(key);
    if(!knot){
      if(seriesCache.size>=4096)seriesCache.delete(seriesCache.keys().next().value);
      knot=pole(key*step/(DAY*36525));seriesCache.set(key,knot);
    }
    let w=1;
    for(let k=-2;k<=3;k++)if(k!==j)w*=(u-k)/(j-k);
    for(let k=0;k<3;k++)v[k]+=w*knot[k];
  }
  return v;
}

// TEME to the terrestrial intermediate system before the daily spin.
// Using ERA minus GMST82 analytically cancels the high frequency part.
// dX and dY are observed offsets to the theoretical CIP in arcseconds.
// With only equinox corrections, recover the observed pole using the
// model those offsets refer to (IAU 1976/1980, without a second bias).
export function earthCorrection(tt,ut,dp,de,dx,dy){
  const model=classical(tt),gcrf=classicalAxes(model).gcrf;
  const [X,Y,s]=xys(tt);
  const [a,b]=dx!=null?[X+dx*A,Y+dy*A]:dp!=null?trueEquator(model,dp,de)[2]:[X,Y];
  const e=Math.atan2(b,a),d=Math.asin(Math.hypot(a,b));
  const tu=ut/(DAY*36525);
  const eraMinusGmst=TAU*(.7790572732640-67310.54841/86400+
    tu*(.00273781191135448*36525-(8640184.812866+tu*(.093104-.0000062*tu))/86400));
  const sp=-47e-6*A*tt/(DAY*36525);
  return product(z(sp+eraMinusGmst-e-s),y(d),z(e),transpose(gcrf));
}
