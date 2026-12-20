// Radiation design screening. All input spectra are mission-integrated,
// omnidirectional and differential. Nuclear interactions in the shield,
// scattering and ion transport are outside this model. See RADIATION-EFFECTS.md.
const check=(ok,why)=>{if(!ok)throw new RangeError(why);};

// NIST PSTAR, material 013 (Al), default CSDA range grid through 1 GeV.
// https://physics.nist.gov/PhysRefData/Star/Text/PSTAR-t.html
const MeV=[
  0.001,0.0015,0.002,0.0025,0.003,0.004,0.005,0.006,0.007,0.008,
  0.009,0.01,0.0125,0.015,0.0175,0.02,0.0225,0.025,0.0275,0.03,
  0.035,0.04,0.045,0.05,0.055,0.06,0.065,0.07,0.075,0.08,
  0.085,0.09,0.095,0.1,0.125,0.15,0.175,0.2,0.225,0.25,
  0.275,0.3,0.35,0.4,0.45,0.5,0.55,0.6,0.65,0.7,
  0.75,0.8,0.85,0.9,0.95,1,1.25,1.5,1.75,2,
  2.25,2.5,2.75,3,3.5,4,4.5,5,5.5,6,
  6.5,7,7.5,8,8.5,9,9.5,10,12.5,15,
  17.5,20,25,27.5,30,35,40,45,50,55,
  60,65,70,75,80,85,90,95,100,125,
  150,175,200,225,250,275,300,350,400,450,
  500,550,600,650,700,750,800,850,900,950,
  1000
];
const gPerCm2=[
  0.00001471,0.00001906,0.00002285,0.00002623,0.00002933,0.00003487,0.00003981,0.0000443,0.00004845,0.00005232,
  0.00005597,0.00005943,0.00006746,0.00007489,0.00008186,0.00008848,0.00009481,0.0001009,0.0001069,0.0001126,
  0.0001239,0.0001348,0.0001455,0.000156,0.0001665,0.000177,0.0001875,0.0001981,0.0002087,0.0002194,
  0.0002302,0.0002411,0.0002521,0.0002632,0.0003205,0.0003808,0.0004439,0.0005098,0.0005785,0.0006498,
  0.0007236,0.0008001,0.0009605,0.001131,0.001312,0.001503,0.001704,0.001915,0.002136,0.002366,
  0.002606,0.002856,0.003114,0.003382,0.003659,0.003945,0.005509,0.007287,0.009272,0.01146,
  0.01384,0.01641,0.01916,0.0221,0.02852,0.03563,0.04343,0.05188,0.06098,0.07072,
  0.08109,0.09207,0.1037,0.1158,0.1286,0.142,0.1559,0.1705,0.2515,0.3462,
  0.4541,0.5748,0.8533,1.011,1.18,1.552,1.968,2.427,2.928,3.469,
  4.05,4.669,5.325,6.018,6.747,7.511,8.309,9.141,10.01,14.8,
  20.32,26.51,33.31,40.67,48.55,56.91,65.72,84.54,104.8,126.3,
  148.9,172.4,196.8,221.9,247.6,274,300.8,328.2,355.9,384,
  412.4
];

// T.P. O’Brien, ATR-2016-03268, eqs. 11–13. SCREAM 5.16 fit in
// natural logarithms, and corresponding 1 MeV neutron NIEL in MeV cm²/g.
const response={
  Si:{neutron:2.02e-3,coeff:[
    -3.772340e-8,-2.548842e-7,4.819647e-6,3.222443e-5,-2.098495e-4,
    -1.386437e-3,3.200604e-3,2.818910e-2,2.581182e-3,-.9613505,-2.774328]},
  GaAs:{neutron:5.83e-4,coeff:[
    -3.899905e-8,-1.089147e-7,5.595386e-6,1.315995e-5,-2.925291e-4,
    -6.026951e-4,6.340144e-3,2.050628e-2,-3.452284e-2,-.9202241,-2.926445]}
};
function niel(energy,coeff){
  const x=Math.log(energy);
  let y=0;
  for(let i=0;i<coeff.length;i++)y=y*x+coeff[i];
  return Math.exp(y);
}
export function protonNiel(energyMeV,material='Si'){
  check(Object.hasOwn(response,material),'Choose Si or GaAs.');
  check(Number.isFinite(energyMeV)&&energyMeV>=.0002&&energyMeV<=1000,'NIEL energy must be 0.0002–1000 MeV.');
  return niel(energyMeV,response[material].coeff);
}

function segment(x,a){
  let lo=0,hi=a.length-1;
  while(hi-lo>1){
    const mid=Math.floor((hi+lo)/2);
    if(a[mid]<=x)lo=mid;else hi=mid;
  }
  return lo;
}
// Positive differential spectra and CSDA use piecewise power laws.
// Zero endpoints use affine interpolation. Device response tables always
// interpolate linearly to preserve measured zeros and sharp thresholds.
function interp(x,a,b,logarithmic=true){
  const i=segment(x,a),x0=a[i],x1=a[i+1],y0=b[i],y1=b[i+1];
  if(x===x0||y0===y1)return y0;
  if(x===x1)return y1;
  if(logarithmic&&x0>0&&y0>0&&y1>0){
    const t=Math.log1p((x-x0)/x0)/Math.log1p((x1-x0)/x0);
    return Math.exp((1-t)*Math.log(y0)+t*Math.log(y1));
  }
  const t=(x-x0)/(x1-x0);
  return y0*(1-t)+y1*t;
}
const range=e=>interp(e,MeV,gPerCm2);
const energyAt=r=>interp(r,gPerCm2,MeV);

function axis(x,y,label,protons=false){
  check(x&&y&&x.length>=2&&x.length===y.length,label+' needs at least two paired samples.');
  for(let i=0;i<x.length;i++){
    check(Number.isFinite(x[i])&&x[i]>=0&&(!i||x[i]>x[i-1]),label+' needs a strictly increasing nonnegative axis.');
    check(Number.isFinite(y[i])&&y[i]>=0,label+' values must be finite and nonnegative.');
  }
  if(protons)check(x[0]>=MeV[0]&&x.at(-1)<=MeV.at(-1),label+' energies must be 0.001–1000 MeV.');
  return {x,y};
}
function table(text,label){
  if(text==null||text==='')return null;
  check(typeof text==='string',label+' expects a two-column text table.');
  if(!text.trim())return null;
  const x=[],y=[];
  const number=/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/;
  let header=true;
  for(const [i,line] of text.split(/\r?\n/).entries()){
    const raw=line.split('#')[0].trim();
    if(!raw)continue;
    const values=raw.split(/[,;\t]/.test(raw)?/[,;\t]/:/\s+/).map(s=>s.trim());
    if(header&&/^[a-zA-Z]/.test(raw)&&values.every(v=>/[a-zA-Z]/.test(v)&&!number.test(v)&&!/^(NaN|Infinity)$/i.test(v))){
      header=false;continue;
    }
    header=false;
    check(values.length===2&&values.every(v=>number.test(v)),label+' line '+(i+1)+' needs two numbers.');
    x.push(Number(values[0]));y.push(Number(values[1]));
  }
  return axis(x,y,label);
}

// Gauss-Legendre integration. Split at every input and response knot, at
// each PSTAR range segment on both sides of the shield, and at the cutoff.
// Integrating over incident energy conserves fluence without a Jacobian.
const gauss=[
  [.1834346424956498,.3626837833783620],[.525532409916329,.3137066458778873],
  [.7966664774136267,.2223810344533745],[.9602898564975363,.1012285362903763]
];
function integrate(edges,visit){
  edges.sort((a,b)=>a-b);
  for(let i=1;i<edges.length;i++){
    const a=edges[i-1],b=edges[i];
    if(b<=a)continue;
    // Subdivide wide intervals so very broad or sparse LET tables remain stable.
    let lo=a;
    while(lo<b){
      const hi=lo>0&&lo*1.4>lo?Math.min(b,lo*1.4):b;
      const h=(hi-lo)/2,m=lo+h;
      for(const [x,w] of gauss){
        visit(m-x*h,w*h);
        visit(m+x*h,w*h);
      }
      lo=hi;
    }
  }
}
function fold(spectrum,cs,material,thickness){
  const {x,y}=spectrum,first=x[0],last=x.at(-1);
  let start=first;
  const sum={ddd:0,fluence:0,covered:0,events:0};
  const edges=[last];
  function split(v){if(v>start&&v<last)edges.push(v);}
  if(thickness>0){
    const lastRange=range(last);
    if(lastRange<=thickness+gPerCm2[0])return sum;
    start=Math.max(start,energyAt(thickness+gPerCm2[0]));
    for(let i=0;i<MeV.length;i++){
      split(MeV[i]);
      if(gPerCm2[i]+thickness<lastRange)split(energyAt(gPerCm2[i]+thickness));
    }
  }
  edges.push(start);
  for(let i=1;i<x.length;i++){
    split(x[i]);
    // A near-zero, positive tail can fall by many decades in a narrow
    // interval. Bound the log dynamic range seen by each quadrature rule.
    if(x[i]<=start||!x[i-1]||!y[i]||!y[i-1])continue;
    const n=Math.ceil(Math.abs(Math.log(y[i])-Math.log(y[i-1]))/3);
    if(n>1){
      const step=Math.log1p((x[i]-x[i-1])/x[i-1])/n;
      for(let j=1;j<n;j++)split(x[i-1]*Math.exp(step*j));
    }
  }
  if(cs)for(const v of cs.x){
    if(!thickness)split(v);
    else if(v>=MeV[0]&&v<last&&range(v)+thickness<range(last))split(energyAt(range(v)+thickness));
  }
  integrate(edges,(inEnergy,weight)=>{
    const outEnergy=thickness?energyAt(Math.max(gPerCm2[0],range(inEnergy)-thickness)):inEnergy;
    const f=weight*interp(inEnergy,x,y);
    sum.fluence+=f;
    if(material)sum.ddd+=f*niel(outEnergy,response[material].coeff);
    if(cs&&outEnergy>=cs.x[0]&&outEnergy<=cs.x.at(-1)){
      sum.covered+=f;
      sum.events+=f*interp(outEnergy,cs.x,cs.y,false);
    }
  });
  check(Object.values(sum).every(Number.isFinite),'Fluence or device response exceeds numerical range. Check units.');
  return sum;
}

/**
 * Fold external proton and at-device ion fluences over the full mission.
 * The separate solar component may use a different energy grid. Use
 * direction-averaged cross sections in cm²/device, for the same event type.
 * DDD is proton-only in MeV/g and neq is equivalent 1 MeV neutrons/cm².
 * A missing device response produces null. Probability is P(N >= 1), 0..1.
 */
export function radiationEffects({energyMeV,protonFluence,solar,depthMm=0,material='Si',count=1,
    protonCrossSection='',ionCrossSection='',ionSpectrum=''}={}){
  check(Object.hasOwn(response,material),'Choose Si or GaAs.');
  check(Number.isFinite(depthMm)&&depthMm>=0,'Aluminum thickness must be a nonnegative number in mm.');
  check(Number.isSafeInteger(count)&&count>=1,'Device count must be a positive whole number.');
  const protonCS=table(protonCrossSection,'Proton cross section');
  const ionCS=table(ionCrossSection,'Ion cross section');
  const ions=table(ionSpectrum,'Ion differential fluence');
  check(!!ionCS===!!ions,'Provide both the ion LET cross section and the differential LET fluence at the device.');
  const warnings=[];
  const trapped=fold(axis(energyMeV,protonFluence,'Proton fluence',true),protonCS,material,.27*depthMm);
  const sun=solar?fold(axis(solar.energy,solar.fluence,'Solar proton fluence',true),protonCS,material,.27*depthMm):null;
  const ion=ions?fold(ions,ionCS,null,0):null;
  const protons={...trapped};
  if(sun)for(const k of Object.keys(protons))protons[k]+=sun[k];
  function tally(s,cs,label){
    if(!cs)return null;
    if(s.fluence>0&&s.covered===0){
      warnings.push(label+' cross section has no overlap with nonzero fluence at the device. Its contribution is unknown.');
      return null;
    }
    if(s.covered<s.fluence*(1-1e-10)){
      const pct=100*(1-s.covered/s.fluence);
      warnings.push(label+' cross section omits '+(pct<.01?'<0.01':pct.toFixed(2))+'% of fluence at the device. Event results include only the overlap.');
    }
    return s.events*count;
  }
  const protonEvents=tally(protons,protonCS,'Proton');
  const ionEvents=tally(ion,ionCS,'Ion');
  const events=(!protonCS&&!ionCS)||(protonCS&&protonEvents===null)||(ionCS&&ionEvents===null)
    ?null:(protonEvents??0)+(ionEvents??0);
  const ddd=protons.ddd,neq=ddd/response[material].neutron;
  check([ddd,neq,protons.fluence,protonEvents,ionEvents,events].every(v=>v===null||Number.isFinite(v)),
    'The calculated effect exceeds numerical range. Check units.');
  if(ions)warnings.push('The supplied LET spectrum is already at the device. Provide a new spectrum for each shielding case.');
  if(depthMm&&protons.fluence===0&&(protonFluence.some(v=>v>0)||solar?.fluence.some(v=>v>0))){
    warnings.push('No protons reach the device above 1 keV in the supplied energy range. Check the high-energy cutoff.');
  }
  return {ddd,neq,protonEvents,ionEvents,events,probability:events===null?null:-Math.expm1(-events),warnings,
    trappedDdd:trapped.ddd,solarDdd:sun?.ddd??0,transmittedProtons:protons.fluence,
    protonCoverage:protonCS&&protons.fluence?protons.covered/protons.fluence:null,
    ionCoverage:ion?.fluence?ion.covered/ion.fluence:null};
}
