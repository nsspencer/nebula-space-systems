// Client-side path models for synthetic links. Inputs and limits in RF-ENVIRONMENT.md.
// P.676-12 tables 1 and 2 from ITU-Rpy 0.4.0, itur/data/676/v12_lines_*.
// Numeric coefficients and reference verification via https://github.com/inigodelportillo/ITU-Rpy
/*
Copyright (c) 2016 Inigo del Portillo, Massachusetts Institute of Technology

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
const oxygen=[
  [50.474214,0.975,9.651,6.69,0,2.566,6.85],
  [50.987745,2.529,8.653,7.17,0,2.246,6.8],
  [51.50336,6.193,7.709,7.64,0,1.947,6.729],
  [52.021429,14.32,6.819,8.11,0,1.667,6.64],
  [52.542418,31.24,5.983,8.58,0,1.388,6.526],
  [53.066934,64.29,5.201,9.06,0,1.349,6.206],
  [53.595775,124.6,4.474,9.55,0,2.227,5.085],
  [54.130025,227.3,3.8,9.96,0,3.17,3.75],
  [54.67118,389.7,3.182,10.37,0,3.558,2.654],
  [55.221384,627.1,2.618,10.89,0,2.56,2.952],
  [55.783815,945.3,2.109,11.34,0,-1.172,6.135],
  [56.264774,543.4,0.014,17.03,0,3.525,-0.978],
  [56.363399,1331.8,1.654,11.89,0,-2.378,6.547],
  [56.968211,1746.6,1.255,12.23,0,-3.545,6.451],
  [57.612486,2120.1,0.91,12.62,0,-5.416,6.056],
  [58.323877,2363.7,0.621,12.95,0,-1.932,0.436],
  [58.446588,1442.1,0.083,14.91,0,6.768,-1.273],
  [59.164204,2379.9,0.387,13.53,0,-6.561,2.309],
  [59.590983,2090.7,0.207,14.08,0,6.957,-0.776],
  [60.306056,2103.4,0.207,14.15,0,-6.395,0.699],
  [60.434778,2438,0.386,13.39,0,6.342,-2.825],
  [61.150562,2479.5,0.621,12.92,0,1.014,-0.584],
  [61.800158,2275.9,0.91,12.63,0,5.014,-6.619],
  [62.41122,1915.4,1.255,12.17,0,3.029,-6.759],
  [62.486253,1503,0.083,15.13,0,-4.499,0.844],
  [62.997984,1490.2,1.654,11.74,0,1.856,-6.675],
  [63.568526,1078,2.108,11.34,0,0.658,-6.139],
  [64.127775,728.7,2.617,10.88,0,-3.036,-2.895],
  [64.67891,461.3,3.181,10.38,0,-3.968,-2.59],
  [65.224078,274,3.8,9.96,0,-3.528,-3.68],
  [65.764779,153,4.473,9.55,0,-2.548,-5.002],
  [66.302096,80.4,5.2,9.06,0,-1.66,-6.091],
  [66.836834,39.8,5.982,8.58,0,-1.68,-6.393],
  [67.369601,18.56,6.818,8.11,0,-1.956,-6.475],
  [67.900868,8.172,7.708,7.64,0,-2.216,-6.545],
  [68.431006,3.397,8.652,7.17,0,-2.492,-6.6],
  [68.960312,1.334,9.65,6.69,0,-2.773,-6.65],
  [118.750334,940.3,0.01,16.64,0,-0.439,0.079],
  [368.498246,67.4,0.048,16.4,0,0,0],
  [424.76302,637.7,0.044,16.4,0,0,0],
  [487.249273,237.4,0.049,16,0,0,0],
  [715.392902,98.1,0.145,16,0,0,0],
  [773.83949,572.3,0.141,16.2,0,0,0],
  [834.145546,183.1,0.145,14.7,0,0,0]
];
const water=[
  [22.23508,0.1079,2.144,26.38,0.76,5.087,1],
  [67.80396,0.0011,8.732,28.58,0.69,4.93,0.82],
  [119.99594,0.0007,8.353,29.48,0.7,4.78,0.79],
  [183.310087,2.273,0.668,29.06,0.77,5.022,0.85],
  [321.22563,0.047,6.179,24.04,0.67,4.398,0.54],
  [325.152888,1.514,1.541,28.23,0.64,4.893,0.74],
  [336.227764,0.001,9.825,26.93,0.69,4.74,0.61],
  [380.197353,11.67,1.048,28.11,0.54,5.063,0.89],
  [390.134508,0.0045,7.347,21.52,0.63,4.81,0.55],
  [437.346667,0.0632,5.048,18.45,0.6,4.23,0.48],
  [439.150807,0.9098,3.595,20.07,0.63,4.483,0.52],
  [443.018343,0.192,5.048,15.55,0.6,5.083,0.5],
  [448.001085,10.41,1.405,25.64,0.66,5.028,0.67],
  [470.888999,0.3254,3.597,21.34,0.66,4.506,0.65],
  [474.689092,1.26,2.379,23.2,0.65,4.804,0.64],
  [488.490108,0.2529,2.852,25.86,0.69,5.201,0.72],
  [503.568532,0.0372,6.731,16.12,0.61,3.98,0.43],
  [504.482692,0.0124,6.731,16.12,0.61,4.01,0.45],
  [547.67644,0.9785,0.158,26,0.7,4.5,1],
  [552.02096,0.184,0.158,26,0.7,4.5,1],
  [556.935985,497,0.159,30.86,0.69,4.552,1],
  [620.700807,5.015,2.391,24.38,0.71,4.856,0.68],
  [645.766085,0.0067,8.633,18,0.6,4,0.5],
  [658.00528,0.2732,7.816,32.1,0.69,4.14,1],
  [752.033113,243.4,0.396,30.86,0.68,4.352,0.84],
  [841.051732,0.0134,8.177,15.9,0.33,5.76,0.45],
  [859.965698,0.1325,8.055,30.6,0.68,4.09,0.84],
  [899.303175,0.0547,7.914,29.85,0.68,4.53,0.9],
  [902.611085,0.0386,8.429,28.65,0.7,5.1,0.95],
  [906.205957,0.1836,5.11,24.08,0.7,4.7,0.53],
  [916.171582,8.4,1.441,26.73,0.7,5.15,0.78],
  [923.112692,0.0079,10.293,29,0.7,5,0.8],
  [970.315022,9.009,1.919,25.5,0.64,4.94,0.67],
  [987.926764,134.6,0.257,29.85,0.68,4.55,0.9],
  [1780,17506,0.952,196.3,2,24.15,5]
];

const rad=Math.PI/180,valid=(n,lo,hi)=>Number.isFinite(n)&&n>=lo&&n<=hi;
const check=(ok,msg)=>{if(!ok)throw Error(msg);};

export const environmentOptions={
  gas:['Gases · P.676-12',1,1000,'Line-by-line oxygen and water vapour. Enter the dry pressure and temperature at this station. Remove any duplicate clear-sky losses above.'],
  cloud:['Cloud · P.840-9',1,200,'Supply the measured column liquid water path. Use 5° or higher.'],
  rain:['Rain percentile · P.618-14',1,55,'Annual exceedance model. Uses the rain top from Weather and interference. Set instantaneous rain to zero.'],
  scintillation:['Scintillation percentile · P.618-14',4,55,'Tropospheric fade depth at the selected time percentage. Requires at least 5° elevation.'],
  ionosphere:['Ionosphere · thin shell',.1,12,'Additional group delay and Faraday rotation from the specified vertical electron content. Supply the signed magnetic field component along propagation.'],
  brightness:['Sky and Earth noise',null,null,'Adds atmospheric emission and Earth spillover to the receiver antenna temperature. Use a baseline excluding these contributions.'],
  terrain:['Local horizon',null,null,'Blocked azimuths suppress reception. A grid search repeats this same assumed horizon in each cell.']
};
export const environmentFields={
  gas:{dryPressure:['Dry pressure · hPa',1003.25,1,1100],temperatureK:['Temperature · K',288.15,180,340],vapourDensity:['Water vapour · g/m³',7.5,0,60]},
  cloud:{liquidWater:['Liquid water · kg/m²',.2,0,20]},
  rain:{rain001:['Rain R₀.₀₁ · mm/h',35,0,500],rainPercent:['Exceeded · %',.01,.001,5]},
  scintillation:{nWet:['Median wet refractivity · N',50,0,200],antennaDiameter:['Ground diameter · m',.4,.0001,200],apertureEfficiency:['Aperture efficiency',.6,.001,1],scintPercent:['Exceeded · %',.1,.010001,50]},
  ionosphere:{vtec:['Vertical TEC · TECU',10,0,1000],shellKm:['Shell height · km',350,100,1000],bParallel:['Signed B ∥ · µT',30,-100,100]},
  brightness:{meanRadiatingK:['Atmosphere · K',275,0,350],earthK:['Earth brightness · K',280,0,350],earthFraction:['Earth fraction · 0–1',0,0,1]}
};

export function normalizeEnvironment(raw){
  if(raw==null)return undefined;
  check(typeof raw==='object'&&!Array.isArray(raw),'Check RF path environment.');
  const out={};
  for(const key of Object.keys(environmentOptions)){
    if(raw[key]==null||raw[key]===false)continue;
    check(raw[key]===true,'Check model selection for '+key+'.');out[key]=true;
    for(const [name,[label,def,lo,hi]] of Object.entries(environmentFields[key]??{})){
      const value=raw[name]??def;
      check(valid(value,lo,hi),label+' must be between '+lo+' and '+hi+'.');
      out[name]=value;
    }
  }
  if(!Object.keys(out).length)return undefined;
  out.provenance=raw.provenance??'Scenario assumptions';
  check(typeof out.provenance==='string'&&out.provenance.trim()&&out.provenance.length<=240,'Enter a path data source or label the values as assumptions.');
  if(out.terrain){
    check(Array.isArray(raw.horizon)&&raw.horizon.length>0&&raw.horizon.length<=4096,
      'Provide 1–4,096 horizon rows in azimuth order.');
    out.horizon=raw.horizon.map((r,i)=>{
      check(Array.isArray(r)&&r.length===2&&valid(r[0],0,360)&&r[0]!==360&&valid(r[1],0,90)&&(!i||r[0]>raw.horizon[i-1][0]),
        'Use ascending azimuth [0,360) and minimum elevation 0–90° at horizon row '+(i+1)+'.');
      return [...r];
    });
  }
  if((out.ionosphere||out.cloud)&&raw.history?.length){
    check(Array.isArray(raw.history)&&raw.history.length<=20000,'Use up to 20,000 liquid-water and VTEC samples.');
    out.history=raw.history.map((r,i)=>{
      check(Array.isArray(r)&&r.length===3&&Number.isSafeInteger(r[0])&&Math.abs(r[0])<8.64e15&&(!i||r[0]>raw.history[i-1][0])&&
        valid(r[1],0,20)&&valid(r[2],0,1000),'Use increasing UTC, water 0–20 kg/m² and VTEC 0–1,000 TECU at row '+(i+1)+'.');
      return [...r];
    });
  }
  return out;
}

// ITU-R P.676-12 Annex 1. GHz, dry pressure in hPa, vapour density in g/m³,
// temperature in K. Return combined specific attenuation in dB/km.
export function gasSpecific(f,p,density,T){
  const u=300/T,e=density*T/216.7,width=.00056*(p+e)*u**.8;
  let result=f*p*u*u*(.0000614*width/(width*width+f*f)+1.4e-12*p*u**1.5/(1+.000019*f**1.5));
  for(const lines of [oxygen,water]){
    const dry=lines===oxygen;
    for(const [center,a,b,c,d,h,g] of lines){
      const strength=a*(dry?1e-7*p*u**3:.1*e*u**3.5)*Math.exp(b*(1-u));
      const l=c*1e-4*(dry?p*u**(.8-d)+1.1*e*u:p*u**d+h*e*u**g);
      const half=dry?Math.sqrt(l*l+2.25e-6):.535*l+Math.sqrt(.217*l*l+2.1316e-12*center*center/u);
      const mix=dry?(h+g*u)*1e-4*(p+e)*u**.8:0;
      const x=center-f,y=center+f;
      result+=strength*f/center*((half-mix*x)/(x*x+half*half)+(half-mix*y)/(y*y+half*half));
    }
  }
  return .182*f*result;
}

// Geometric integration along a straight ray through concentric shells.
// Precompute midpoint absorption at load time, independent of orbit geometry.
function gasColumn(f,q){
  const layers=[];
  for(let h=0;h<80;){
    const top=h+(h<10?.25:h<20?.5:2),z=(h+top)/2;
    const T=Math.max(190,q.temperatureK-6.5*Math.min(z,11)+Math.min(12,Math.max(0,z-20))+
      2.8*Math.min(15,Math.max(0,z-32))-2.8*Math.min(20,Math.max(0,z-51))-2*Math.max(0,z-71));
    const base=h===0?q.dryPressure:layers.at(-1).next;
    const decay=Math.exp(-9.80665*(top-h)*1000/(287.05*T));
    layers.push({top,next:base*decay,loss:gasSpecific(f,base*Math.sqrt(decay),q.vapourDensity*Math.exp(-z/2),T)});
    h=top;
  }
  return (sin,radius,range)=>{
    const b=radius*sin;
    let db=0,last=0;
    for(const {top,loss} of layers){
      const segment=Math.min(range,Math.sqrt(b*b+top*(2*radius+top))-b);
      db+=loss*(segment-last);last=segment;
      if(last>=range)break;
    }
    return db;
  };
}

// P.840-9 Annex 1 eqs. 2–12, instantaneous integrated liquid water path.
export function cloudCoefficient(f){
  const x=300/273.75-1,e0=77.66+103.3*x,e1=.0671*e0,e2=3.52;
  const q=f/(20.20-146*x+316*x*x),r=q/39.8;
  const p=(e0-e1)/(1+q*q),s=(e1-e2)/(1+r*r);
  const real=p+s+e2,imag=q*p+r*s;
  const correction=.1522*Math.exp(-((f+23.9589)**2)/3299.1)+11.51*Math.exp(-((f-219.2096)**2)/2759500)-10.4912;
  return .819*f*imag/((2+real)**2+imag**2)*correction;
}

function scintillation(f,q){
  const log=Math.log10(q.scintPercent);
  const a=3+log*(-1.71+log*(.072-.061*log));
  const base=a*(.0036+.0001*q.nWet)*f**(7/12);
  return sin=>{
    const L=2000/(Math.sqrt(sin*sin+.000235)+sin);
    const x=1.22*q.antennaDiameter**2*q.apertureEfficiency*f/L;
    const gain=x>=7?0:Math.sqrt(Math.max(0,3.86*(1+x*x)**(11/12)*Math.sin(11/6*Math.atan2(1,x))-7.08*x**(5/6)));
    return base*gain/sin**1.2;
  };
}

function rainPercentile(f,q,p,coefficients){
  check(Array.isArray(coefficients)&&coefficients.length===4,'P.838-3 rain coefficients are required for statistical rain.');
  const [kh,kv,ah,av]=coefficients;
  const tilt=(p.txAntenna?.polarization??p.txPol)==='linear'?(p.txAntenna?.tiltDeg??p.txTilt):45;
  return (angle,height,latitude,rainProjection)=>{
    const depth=p.rainHeightKm-height;
    if(!(depth>0&&q.rain001>0))return 0;
    check(Number.isFinite(latitude),'Statistical rain requires a ground latitude.');
    const cos=Math.cos(angle*rad),sin=Math.sin(angle*rad);
    const slant=angle>=5?depth/sin:2*depth/(Math.sqrt(sin*sin+2*depth/8500)+sin);
    const depol=cos*cos*(rainProjection??Math.cos(2*tilt*rad));
    const k=.5*(kh+kv+depol*(kh-kv)),alpha=.5*(kh*ah+kv*av+depol*(kh*ah-kv*av))/k;
    const gamma=k*q.rain001**alpha,horizontal=slant*cos;
    const reduced=slant/(1+.78*Math.sqrt(horizontal*gamma/f)-.38*(1-Math.exp(-2*horizontal)));
    const distance=Math.min(reduced,angle>0?depth/sin:Infinity);
    const v=Math.max(0,36-Math.abs(latitude));
    const factor=1+Math.sqrt(sin)*(31*(1-Math.exp(-angle/(1+v)))*Math.sqrt(distance*gamma)/f**2-.45);
    const nominal=gamma*distance/factor;
    const frac=q.rainPercent;
    const b=frac>=1||v===0?0:.005*v+(angle>=25?0:1.8-4.25*sin);
    return nominal*(frac/.01)**-(.655+.033*Math.log(frac)-.045*Math.log(nominal)-b*(1-frac)*sin);
  };
}

function sample(rows,arg,k,wrap=false){
  if(!wrap&&arg<=rows[0][0])return rows[0][k];
  if(!wrap&&arg>=rows.at(-1)[0])return rows.at(-1)[k];
  let lo=0,hi=rows.length;
  while(lo<hi){
    const m=(lo+hi)>>1;if(rows[m][0]<=arg)lo=m+1;else hi=m;
  }
  const a=rows[lo-1]??rows.at(-1),b=rows[lo]??rows[0];
  const offset=arg-a[0]+(lo===0?360:0),span=b[0]-a[0]+(!lo||lo===rows.length?360:0);
  return a[k]+offset/span*(b[k]-a[k]);
}

// A standalone environment has no carrier until linked to a signal.
export function checkEnvironmentUse(q,p){
  if(!q)return;
  if(q.rain)check(!p.rainRate&&!p.environment?.some(row=>row[1]),'Set rain rate and weather rain samples to zero before selecting statistical rain.');
  if(p.frequencyMHz==null)return;
  const f=p.frequencyMHz/1000;
  for(const [key,[label,lo,hi]] of Object.entries(environmentOptions)){
    if(q[key]&&lo!=null)check(valid(f,lo,hi),label+' supports '+lo+'–'+hi+' GHz.');
  }
}
export function environmentReader(config,p,coefficients){
  const q=normalizeEnvironment(config);
  if(!q)return null;
  checkEnvironmentUse(q,p);
  const f=p.frequencyMHz/1000;
  const gas=q.gas&&gasColumn(f,q),cloud=q.cloud&&cloudCoefficient(f);
  const fade=q.scintillation&&scintillation(f,q),rain=q.rain&&rainPercentile(f,q,p,coefficients);
  const minimum=q.cloud||q.scintillation?5:0;
  return ({elevation,groundAz,heightKm=0,rangeKm=Infinity,crosslink,time,latitudeDeg,rainProjection})=>{
    if(crosslink)return {gasDb:0,cloudDb:0,scintillationDb:0,skyNoiseK:0,groupDelayNs:0,faradayDeg:0,
      blocked:false,maskDeg:0,rainStatDb:0,limited:false};
    const radius=6371+heightKm,angle=Math.max(0,elevation),sin=Math.sin(angle*rad);
    const limited=angle<minimum;
    const bounded=limited?Math.sin(minimum*rad):sin;
    if(q.terrain)check(Number.isFinite(groundAz),'The horizon mask requires ground azimuth.');
    const maskDeg=q.terrain?sample(q.horizon,((groundAz%360)+360)%360,1,true):0;
    const gasDb=gas?gas(sin,radius,rangeKm):0;
    const useSeries=q.history&&Number.isFinite(time);
    const cloudDb=cloud?cloud*(useSeries?sample(q.history,time,1):q.liquidWater)/bounded:0;
    const rainStatDb=rain?rain(angle,heightKm,latitudeDeg,rainProjection):0;
    const scintillationDb=fade?fade(bounded):0;
    const skyNoiseK=q.brightness?q.meanRadiatingK*(1-10**(-(gasDb+cloudDb+rainStatDb)/10))*(1-q.earthFraction)+q.earthK*q.earthFraction:0;
    let groupDelayNs=0,faradayDeg=0;
    if(q.ionosphere&&q.shellKm>heightKm){
      const cosZ=radius*Math.cos(angle*rad)/(6371+q.shellKm);
      const shellDistance=Math.sqrt((6371+q.shellKm)**2-(radius*Math.cos(angle*rad))**2)-radius*sin;
      if(rangeKm>=shellDistance){
        const tec=(useSeries?sample(q.history,time,2):q.vtec)/Math.sqrt(1-cosZ*cosZ);
        groupDelayNs=40.3*.01*tec/f**2/299792458*1e9;
        faradayDeg=.000236*q.bParallel*tec/f**2/rad;
      }
    }
    return {gasDb,cloudDb,rainStatDb,scintillationDb,skyNoiseK,groupDelayNs,faradayDeg,
      blocked:limited||angle<maskDeg,maskDeg,limited};
  };
}
