// All direction bases are right handed and expressed in inertial TEME axes.
export const RAD = Math.PI / 180;
export const AU_KM = 149597870.7;
export const OMEGA = 7.292115e-5;
export const LIGHT_SPEED_KM_S = 299792.458;
export const add = (a,b) => a.map((x,i)=>x+b[i]);
export const sub = (a,b) => a.map((x,i)=>x-b[i]);
export const scale = (a,s) => a.map(x=>x*s);
export const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const norm = v => Math.hypot(v[0],v[1],v[2]);
export const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
export const unit = v => norm(v)>1e-14 ? scale(v,1/norm(v)) : null;
export const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
export const spin = v => [-OMEGA*v[1],OMEGA*v[0],0];
export const angle = (a,b) => norm(a)&&norm(b) ? Math.atan2(norm(cross(a,b)),dot(a,b))/RAD : null;
export function project(v,normal) {
  const n = unit(normal);
  return n && sub(v,scale(n,dot(v,n)));
}
export function rotate(v,axis,degrees) {
  const n = unit(axis);
  if (!n) return null;
  const c = Math.cos(degrees*RAD), s = Math.sin(degrees*RAD);
  return add(add(scale(v,c),scale(cross(n,v),s)),scale(n,dot(n,v)*(1-c)));
}

export function frameAxes(frame,state,gmst) {
  if (frame==='TEME') return [[1,0,0],[0,1,0],[0,0,1]];
  if (frame==='ECEF') return [[Math.cos(gmst),Math.sin(gmst),0],[-Math.sin(gmst),Math.cos(gmst),0],[0,0,1]];
  if (frame==='ENU') {
    if (!state?.site) return null;
    const lambda = state.site.longitude + gmst, phi = state.site.latitude;
    const east = [-Math.sin(lambda),Math.cos(lambda),0];
    const up = [Math.cos(lambda)*Math.cos(phi),Math.sin(lambda)*Math.cos(phi),Math.sin(phi)];
    return [east,cross(up,east),up];
  }
  if (!state?.p || !state.v) return null;
  const normal = unit(cross(state.p,state.v));
  if (!normal) return null;
  const radial = unit(state.p);
  if (frame==='RIC') return [radial,cross(normal,radial),normal];
  if (frame==='LVLH') return [cross(normal,radial),scale(normal,-1),scale(radial,-1)];
  if (frame==='VNB') {
    const velocity = unit(state.v);
    return [velocity,normal,cross(velocity,normal)];
  }
  throw new Error('Unknown reference frame.');
}
export const resolve = (axes,v) => axes.map(axis=>dot(axis,v));
export const compose = (axes,v) => axes[0].map((_,i)=>dot(axes.map(axis=>axis[i]),v));

export function attitudeAxes(primary,reference,roll=0) {
  const z = unit(primary), ref = unit(reference);
  if (!z || !ref) return null;
  const y0 = unit(cross(z,ref));
  if (!y0) return null;
  const y = rotate(y0,z,roll);
  return [cross(y,z),y,z];
}

export function trackStep(a,b,maxDegrees) {
  const next = unit(b);
  if (!next) return null;
  const degrees = angle(a,next);
  if (degrees<=maxDegrees) return next;
  // For an exact 180° reversal there are multiple equally short arcs.
  const axis = unit(cross(a,next)) ?? cross(a,Math.abs(a[0])<.9 ? [1,0,0] : [0,1,0]);
  return unit(rotate(a,axis,maxDegrees));
}

// Distance in a scaled WGS84 ellipsoid. The sign is exact for the ellipsoid.
// Magnitude is an equatorial-radius equivalent, not geodetic altitude.
export function limbClearance(a,b) {
  const ratio = 1/(1-1/298.257223563);
  const p = [a[0],a[1],a[2]*ratio];
  const d = sub([b[0],b[1],b[2]*ratio],p);
  const t = dot(d,d) ? clamp(-dot(p,d)/dot(d,d),0,1) : 0;
  const km = norm(add(p,scale(d,t)))-6378.137;
  return Math.abs(km)<1e-8 ? 0 : km;
}

// Plane overlap of two apparent angular discs. Explicit nesting cases avoid
// division by zero at central conjunction and handle annular occultation.
export function discFraction(radius,occultor,distance) {
  const r = radius, R = occultor, d = distance;
  if (d>=R+r) return 1;
  if (d<=Math.abs(R-r)) return R>=r ? 0 : 1-(R/r)**2;
  const segment = (a,b) => {
    const half = Math.acos(clamp((d*d+a*a-b*b)/(2*d*a),-1,1));
    return a*a*(half-Math.sin(half)*Math.cos(half));
  };
  return clamp(1-(segment(r,R)+segment(R,r))/(Math.PI*r*r),0,1);
}

// Instantaneous, one-way vacuum geometry. Range rate is positive on
// recession. Keep the tiny fractional shift separate from the ratio near
// 1 to avoid cancellation when converting it into hertz.
export function signalMetrics(rangeKm,rangeRateKmS,frequencyMHz=2200) {
  const delay=Number.isFinite(rangeKm)&&rangeKm>=0 ? 1000*rangeKm/LIGHT_SPEED_KM_S : null;
  if(delay==null||rangeKm<1e-10||!Number.isFinite(rangeRateKmS))return {delay,dopplerFactor:null,doppler:null};
  const fractional=rangeRateKmS===0?0:-rangeRateKmS/LIGHT_SPEED_KM_S;
  const doppler=Number.isFinite(frequencyMHz)&&frequencyMHz>0 ? fractional*frequencyMHz*1e6 : null;
  return {delay,dopplerFactor:1+fractional,doppler};
}

export function linkBudget(distanceKm,rangeRateKmS,p) {
  const frequency = p.frequencyMHz*1e6;
  const freeSpaceLoss = 20*Math.log10(4*Math.PI*distanceKm*frequency/LIGHT_SPEED_KM_S);
  const receivedPower = 10*Math.log10(p.txPowerW)+p.txGainDbi+p.rxGainDbi-freeSpaceLoss-p.lossDb;
  const cn0 = receivedPower-10*Math.log10(1.380649e-23*p.noiseK);
  const ebNo = cn0-10*Math.log10(p.bitRateMbps*1e6);
  return {freeSpaceLoss,receivedPower,cn0,ebNo,linkMargin:ebNo-p.requiredDb,
    doppler:signalMetrics(distanceKm,rangeRateKmS,p.frequencyMHz).doppler};
}

// Bounded expression grammar. Never resolve property names or run source
// text. All trigonometry accepts or produces degrees, like graph angles.
const functions = Object.freeze({
  sin:x=>Math.sin(x*RAD),cos:x=>Math.cos(x*RAD),tan:x=>Math.tan(x*RAD),
  asin:x=>Math.asin(x)/RAD,acos:x=>Math.acos(x)/RAD,atan:x=>Math.atan(x)/RAD,atan2:(y,x)=>Math.atan2(y,x)/RAD,
  deg:x=>x/RAD,rad:x=>x*RAD,
  sqrt:Math.sqrt,abs:Math.abs,exp:Math.exp,log:Math.log,ln:Math.log,log10:Math.log10,
  min:Math.min,max:Math.max,clamp,pow:Math.pow,hypot:Math.hypot,
  floor:Math.floor,ceil:Math.ceil,round:Math.round,sign:Math.sign,mod:(x,y)=>x-y*Math.floor(x/y),
});
export {functions as scalarMath};
export const formulaFunctions=Object.freeze({
  ...Object.fromEntries(Object.entries(functions).map(([name,fn])=>[name,fn.length])),if:3,
});
const comparisons=Object.freeze({
  '<':(a,b)=>a<b,'<=':(a,b)=>a<=b,'>':(a,b)=>a>b,'>=':(a,b)=>a>=b,
  '==':(a,b)=>a===b,'!=':(a,b)=>a!==b,
});
const arithmetic=Object.freeze({
  '+':(a,b)=>a+b,'-':(a,b)=>a-b,'*':(a,b)=>a*b,'/':(a,b)=>a/b,'^':(a,b)=>a**b,
});
// Keep undefined intermediate samples missing even when an outer operation
// would otherwise hide them, e.g. 1 / Infinity or NaN raised to power zero.
function binary(left,op,right) {
  return values=>{
    const a=left(values),b=right(values);
    return Number.isFinite(a)&&Number.isFinite(b)?Number(op(a,b)):NaN;
  };
}
export function validateVariables(names) {
  if (!Array.isArray(names))throw new Error('Supply a list of formula inputs.');
  const seen=new Set();
  for(const name of names) {
    if(typeof name!=='string'||!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name))
      throw new Error('Start each input name with a letter. Use up to 32 letters, digits or underscores.');
    if(['t','pi','prototype'].includes(name)||Object.hasOwn(formulaFunctions,name)||Object.hasOwn(Object.prototype,name))
      throw new Error('“'+name+'” is reserved. Rename this input.');
    if(seen.has(name))throw new Error('“'+name+'” is already in use. Give each input a distinct name.');
    seen.add(name);
  }
}

// Older one- and two-input components pass a boolean instead of named slots.
// A visitor can walk the identical bounded grammar for static analysis, so
// power precedence, conditionals and input names always match evaluation.
export function compileScalar(text,inputs=true,visitor=null) {
  const names=Array.isArray(inputs)?inputs:inputs?['a','b']:['a'];
  validateVariables(names);
  if (typeof text!=='string'||!text.trim()) throw new Error('Enter an expression.');
  const variables=new Set(names);
  const tokens = text.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z][a-zA-Z0-9_]*|<=|>=|==|!=|[^\s]/g);
  let i=0,depth=0;
  // Guard recursive syntax against stack exhaustion. Flat operator lists
  // are evaluated iteratively regardless of channel count or text length.
  function nested(fn){
    if(++depth>128)throw Error('Expression nesting exceeds the parser stack budget. Name an intermediate result.');
    const result=fn();
    depth--;
    return result;
  }
  function combine(op,left,right){
    return visitor?visitor.binary(op,left,right):binary(left,arithmetic[op]??comparisons[op],right);
  }
  function expect(token) {
    if(tokens[i]!==token)throw new Error('Expected “'+token+'” '+(tokens[i]?'before “'+tokens[i]+'”':'at the end')+'.');
    i++;
  }
  function atom() {
    const token=tokens[i++];
    if (token==='(') { const fn=nested(expression); expect(')'); return fn; }
    if (token==='t'||variables.has(token)) return visitor?visitor.variable(token):x=>Number.isFinite(x[token])?x[token]:NaN;
    if (token==='pi') return visitor?visitor.literal(Math.PI):()=>Math.PI;
    if (token && Number.isFinite(Number(token))) {const n=Number(token);return visitor?visitor.literal(n):()=>n;}
    if (!Object.hasOwn(formulaFunctions,token)) {
      if(token&&/^[A-Za-z]/.test(token))throw new Error(tokens[i]==='('? 'Unknown function “'+token+'”.':'Unknown input “'+token+'”. Add it or check its spelling.');
      throw new Error('Expected a number or input '+(token?'before “'+token+'”':'at the end')+'.');
    }
    expect('(');
    const args=[];
    if(tokens[i]!==')'){
      args.push(nested(expression));
      while (tokens[i]===',') { i++; args.push(nested(expression)); }
    }
    expect(')');
    const arity=formulaFunctions[token];
    if (args.length!==arity) throw new Error(token+' expects '+arity+' argument'+(arity===1?'':'s')+'.');
    if(visitor)return visitor.call(token,args);
    // Avoid allocating an argument array per sample. Only the selected
    // branch of if() is evaluated so users can guard a domain or division.
    const fn=functions[token],[a,b,c]=args;
    return x=>{
      const first=a(x);
      if(!Number.isFinite(first))return NaN;
      if(token==='if')return first?b(x):c(x);
      if(arity===1)return fn(first);
      const second=b(x);
      if(!Number.isFinite(second))return NaN;
      if(arity===2)return fn(first,second);
      const third=c(x);
      return Number.isFinite(third)?fn(first,second,third):NaN;
    };
  }
  function unary() {
    const token=tokens[i];
    if (token==='+'||token==='-') { i++; const fn=nested(unary); return visitor?visitor.unary(token,fn):x=>token==='-' ? -fn(x) : fn(x); }
    const base=atom();
    if (tokens[i]!=='^') return base;
    i++;
    return combine('^',base,nested(unary));
  }
  function sequence(next,plus,minus) {
    let fn=next();
    if(tokens[i]!==plus&&tokens[i]!==minus)return fn;
    const ops=[],operands=[];
    while(tokens[i]===plus||tokens[i]===minus) {
      const op=tokens[i++],right=next();
      if(visitor)fn=combine(op,fn,right);
      else {ops.push(arithmetic[op]);operands.push(right);}
    }
    if(visitor)return fn;
    if(ops.length===1)return binary(fn,ops[0],operands[0]);
    return values=>{
      let a=fn(values);
      for(let j=0;j<ops.length;j++){
        const b=operands[j](values);
        if(!Number.isFinite(a)||!Number.isFinite(b))return NaN;
        a=ops[j](a,b);
      }
      return a;
    };
  }
  function product(){return sequence(unary,'*','/');}
  function sum(){return sequence(product,'+','-');}
  function expression() {
    const left=sum();
    if(!Object.hasOwn(comparisons,tokens[i]))return left;
    const compare=tokens[i++],right=sum();
    if(Object.hasOwn(comparisons,tokens[i]))throw new Error('Use one comparison at a time. Combine two comparisons with min() or max().');
    return combine(compare,left,right);
  }
  const fn=expression();
  if (i!==tokens.length) throw new Error('Unexpected “'+tokens[i]+'”. '+(tokens[i]==='='?'Use == for equality.':'Check operators and parentheses.'));
  if(visitor)return fn;
  return values => {
    const value=fn(values);
    return Number.isFinite(value) ? value : null;
  };
}
