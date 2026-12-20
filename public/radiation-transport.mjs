// IRBEM SHIELDOSE-2 silicon response, INUC=3, behind aluminum.
// See validation/radiation-transport.py for numerical response generation.
// Incident spectra are omnidirectional dF/dE [cm^-2 MeV^-1], never per sr.
// Supplying a rate per second in place of a fluence gives rad(Si) per second.
import data from './radiation-response.mjs';

export const transportLimits = Object.freeze({
  electron:Object.freeze([.01,10]), proton:Object.freeze([.1,1000]), mm:Object.freeze([.05,50])
});

const {depths}=data;
const dz=Math.log(depths[1]/depths[0]);
const tables={};

function decode(key){
  if(tables[key])return tables[key];
  const bytes=atob(data[key]),table=new Float64Array(bytes.length/2);
  for(let i=0;i<table.length;i++){
    const code=bytes.charCodeAt(2*i)+bytes.charCodeAt(2*i+1)*256;
    table[i]=code?10**(code/2047-32):0;
  }
  return tables[key]=table;
}

// Smooth depth interpolation on the native log(depth) axis. The sphere
// transformation is linear in D and its derivative: 2(D - dD/d ln z).
// Differentiate AFTER integrating over each energy bin. Factor two converts
// IRBEM's documented half-dose at center to the full isotropic sphere.
function kernel(which,mm,geometry,brems=false){
  const table=decode(which), count=data[which+'s'].length-1;
  const channel=which==='proton'?0:(geometry==='slab'?2:0)+(brems?1:0);
  const pos=Math.log(mm/depths[0])/dz,i=Math.floor(pos),t=pos-i;
  const base=((channel*depths.length)+i)*count;
  const w=new Float64Array(count);
  for(let j=0;j<count;j++){
    const k=base+j,a=table[k-count],b=table[k],c=table[k+count],d=table[k+2*count];
    const s=(c-a)/2,q=a-2.5*b+2*c-.5*d,r=.5*(d-a)+1.5*(b-c);
    let response=b+t*(s+t*(q+t*r));
    if(geometry==='sphere'&&which==='proton'){
      // Use a cardinal cubic B-spline for proton range cutoffs. Ordinary
      // interpolating cubics ring at the edge of the Bragg peak and can
      // introduce false reversals when sweeping shield thickness.
      const u=1-t;
      const smooth=(a*u**3+b*(4-6*t*t+3*t**3)+c*(4-6*u*u+3*u**3)+d*t**3)/6;
      const derivative=((b-a)*u*u+(c-b)*(1+2*t*u)+(d-c)*t*t)/(2*dz);
      response=2*(smooth-derivative);
    }else if(geometry==='sphere')response=2*(response-(s+t*(2*q+t*3*r))/dz);
    w[j]=Math.max(0,response);
  }
  return w;
}

// Each table value averages the response at substeps in a fine logarithmic
// cell. At a supplied energy boundary keep only its overlapping fraction.
function prepareGrid(which,energy,mm,geometry){
  if(energy==null||energy.length===0)return null;
  const [min,max]=transportLimits[which];
  const n=energy.length;
  if(!Number.isInteger(n)||n<2)throw Error('A spectrum needs two or more energies.');
  const x=new Float64Array(n),h=new Float64Array(n-1);
  for(let i=0;i<n;i++){
    const e=energy[i];
    if(!Number.isFinite(e)||e<min*(1-1e-12)||e>max*(1+1e-12)||i&&e<=energy[i-1])
      throw Error('Use increasing '+which+' energies from '+min+' to '+max+' MeV.');
    x[i]=Math.log(e);
    if(i){
      h[i-1]=x[i]-x[i-1];
      if(h[i-1]<1e-12)throw Error('Combine duplicate spectral energies.');
    }
  }
  const edges=data[which+'s'];
  const response=kernel(which,mm,geometry),secondary=which==='electron'?kernel(which,mm,geometry,true):null;
  // Split cells again at every supplied knot. A narrow measured feature
  // between two response midpoints must contribute its fluence too.
  const size=response.length+n;
  const intervals=new Uint32Array(size),fraction=new Float64Array(size);
  const a=new Float64Array(size),b=secondary?new Float64Array(size):null;
  let bins=0,j=0;
  for(let i=0;i<response.length;i++){
    let lo=Math.max(energy[0],edges[i]);
    const end=Math.min(energy[n-1],edges[i+1]);
    if(!response[i]&&!secondary?.[i])continue;
    while(lo<end){
      while(j+1<n-1&&lo>=energy[j+1])j++;
      const hi=Math.min(end,energy[j+1]);
      intervals[bins]=j;
      fraction[bins]=((Math.log(lo)+Math.log(hi))/2-x[j])/h[j];
      a[bins]=response[i]*(hi-lo);
      if(b)b[bins]=secondary[i]*(hi-lo);
      bins++;
      lo=hi;
    }
  }
  // Native SHIELDOSE-2 uses natural cubic interpolation in log E, log F.
  // Factor its tridiagonal system once per energy grid. Limit overshoot
  // near cutoffs. Use local Hermite slopes when zeros interrupt the fit.
  const log=new Float64Array(n),slope=new Float64Array(n),secant=new Float64Array(n-1);
  const upper=new Float64Array(n),inv=new Float64Array(n),second=new Float64Array(n);
  for(let i=1;i<n-1;i++){
    inv[i]=1/(2*(h[i-1]+h[i])-h[i-1]*upper[i-1]);
    upper[i]=h[i]*inv[i];
  }
  function limitSlope(raw,left,right){
    if(raw*left<=0||raw*right<=0)return 0;
    return Math.sign(raw)*Math.min(Math.abs(raw),3*Math.abs(left),3*Math.abs(right));
  }
  const result={primary:0,brems:0};
  return fluence=>{
    if(fluence.length!==n)throw Error('Energy and fluence arrays must have matching lengths.');
    let any=false,positive=true;
    for(let i=0;i<n;i++){
      const f=fluence[i];
      if(!Number.isFinite(f)||f<0)throw Error('Use finite nonnegative differential fluences.');
      if(f>0)any=true;else positive=false;
      log[i]=f?Math.log(f):0;
      if(i>0)secant[i-1]=f&&fluence[i-1]?(log[i]-log[i-1])/h[i-1]:0;
    }
    result.primary=result.brems=0;
    if(!any)return result;
    if(positive){
      for(let i=1;i<n-1;i++)second[i]=(6*(secant[i]-secant[i-1])-h[i-1]*second[i-1])*inv[i];
      for(let i=n-2;i>0;i--)second[i]-=upper[i]*second[i+1];
      for(let i=0;i<n-1;i++){
        const raw=secant[i]-h[i]*(2*second[i]+second[i+1])/6;
        slope[i]=limitSlope(raw,secant[i],secant[Math.max(0,i-1)]);
      }
      const last=secant[n-2];
      slope[n-1]=limitSlope(last+h[n-2]*second[n-2]/6,last,last);
    }else{
      slope[0]=secant[0];slope[n-1]=secant[n-2];
      for(let i=1;i<n-1;i++){
        const l=secant[i-1],r=secant[i];
        if(!fluence[i-1])slope[i]=r;
        else if(!fluence[i+1])slope[i]=l;
        else if(l*r<=0)slope[i]=0;
        else{
          const w1=2*h[i]+h[i-1],w2=h[i]+2*h[i-1];
          slope[i]=(w1+w2)/(w1/l+w2/r);
        }
      }
    }
    let primary=0,secondary=0;
    for(let k=0;k<bins;k++){
      const i=intervals[k],t=fraction[k],u=1-t;
      const value=fluence[i]&&fluence[i+1]?
        Math.exp(log[i]+t*t*(3-2*t)*(log[i+1]-log[i])+u*t*h[i]*(u*slope[i]-t*slope[i+1])):
        u*fluence[i]+t*fluence[i+1];
      primary+=a[k]*value;
      if(b)secondary+=b[k]*value;
    }
    result.primary=primary;result.brems=secondary;
    return result;
  };
}

// Compile once per shield depth, geometry and set of energy grids. Reuse
// the returned function in the orbit loop. Inputs may be typed arrays.
export function prepareDose(energy,mm,geometry='sphere'){
  if(!Number.isFinite(mm)||mm<.05||mm>50)throw Error('Use 0.05–50 mm of aluminum.');
  if(!['sphere','semi','slab'].includes(geometry))throw Error('Unknown aluminum shield geometry.');
  const E=prepareGrid('electron',energy.electron,mm,geometry);
  const P=prepareGrid('proton',energy.proton,mm,geometry);
  const S=prepareGrid('proton',energy.solar,mm,geometry);
  return (e,p,s)=>{
    if(!E&&e?.length||!P&&p?.length||!S&&s?.length)throw Error('Provide the energy grid for each fluence.');
    const er=E&&e!=null?E(e):null;
    const electron=er?.primary??0,brems=er?.brems??0;
    const proton=P&&p!=null?P(p).primary:0,solar=S&&s!=null?S(s).primary:0;
    const total=electron+brems+proton+solar;
    if(!Number.isFinite(total))throw Error('Dose exceeds numerical range.');
    return {electron,brems,proton,solar,total};
  };
}

export function doseAt({electron,proton,solar},mm,geometry='sphere'){
  for(const spec of [electron,proton,solar])
    if(spec!=null&&(!spec.energy?.length||!spec.fluence))throw Error('Provide a grid of energies and differential fluences.');
  const evaluate=prepareDose({electron:electron?.energy,proton:proton?.energy,solar:solar?.energy},mm,geometry);
  return evaluate(electron?.fluence,proton?.fluence,solar?.fluence);
}
