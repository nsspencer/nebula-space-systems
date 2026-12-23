// Checked expressions normalize once per input and once per output.
// Expressions use SI base quantities, with angles in degrees to match
// the existing trigonometric grammar. A radian unit still carries an
// angle dimension. rad(x) explicitly drops that dimension for arc length.
import {compileScalar} from './component-math.mjs';

import {unitInfo,coordinateContext,zero,signature,same,error,clean,combine,label} from './unit-catalog.mjs';
export {unitInfo,compatibleUnits,coordinateContext,conversionFactor} from './unit-catalog.mjs';
// Unit conversion changes scale only. It cannot align axes. Check declared
// coordinate components separately from frame-independent scalar quantities.
export function checkCoordinateInputs(node,objects){
  const seen=new Set(),frames=new Set();
  const declared=coordinateContext(node.external?.frame);
  if(declared)frames.add(declared);
  function visit(id){
    if(seen.has(id))return;
    seen.add(id);
    const n=objects.get(id);
    if(!n)return;
    if(n.external){
      const frame=coordinateContext(n.external.frame);
      if(frame)frames.add(frame);
    }
    if(n.op==='constant'&&n.origin?.domain==='table'){
      const frame=coordinateContext(n.frame);
      if(frame)frames.add(frame);
    }
    if(n.op==='convertUnit'||n.op==='derivative'||n.op==='restrict'||n.op==='gate')return visit(n.refs.value);
    if(n.live?.column&&n.live.stat!=='count')return visit(n.live.column);
    if(n.params?.unitPolicy==='checked')return Object.values(n.refs??{}).forEach(visit);
    if(n.op==='eopPosition'||n.op==='eopVelocity')frames.add('ITRF');
    if(n.op==='frameProjection')frames.add('named frame '+n.refs.basis);
    if(n.op==='property'&&/^(positionKm|velocityKmS)[012]$/.test(n.params.key)){
      const frame=coordinateContext(objects.get(n.refs.object)?.record?.[16]?.definition?.frame);
      if(frame)frames.add(frame);
    }
    if(n.op==='property'&&/^seq\d+_(ricMps|direction)[012]$/.test(n.params.key))frames.add('RIC');
    if(n.op==='component'||n.op==='measurements'){
      const frame=coordinateContext(n.params.frame??'TEME');
      if(frame)frames.add(frame);
    }
  }
  for(const id of Object.values(node.refs??{}))visit(id);
  if(frames.size>1)throw Error('Coordinate frames differ ('+[...frames].join(', ')+'). Resolve the vectors in a common frame first. For frame-independent measurements use Scalar.');
}
const scalar=()=>({d:zero()});
const angle=()=>({d:signature(0,0,0,1)});
function common(op,a,b){
  // Zero is the additive identity in every linear unit.
  if(a.number===0)return b;
  if(b.number===0)return a;
  if(!same(a.d,b.d))error(op+' requires matching dimensions. Received '+label(a.d)+' and '+label(b.d)+'.');
  return {d:a.d};
}
function needNumber(op,a){
  if(!same(a.d,zero()))error(op+' requires a unitless input. Received '+label(a.d)+'.');
}
function power(a,b){
  needNumber('Power',b);
  if(same(a.d,zero()))return scalar();
  if(!Number.isFinite(b.number))error('A dimensional base requires a constant exponent.');
  return {d:clean(a.d.map(v=>v*b.number))};
}
export function checkFormula(formula,units,output=''){
  const names=Object.keys(units),sources=new Map([['t',unitInfo('s')]]);
  const inferred=compileScalar(formula,names,{
    variable(k){
      if(!sources.has(k)){
        try{sources.set(k,unitInfo(units[k]));}
        catch(e){error('Input '+k+' · '+e.message);}
      }
      return {d:sources.get(k).d};
    },
    literal:number=>({...scalar(),number}),
    unary:(op,a)=>op==='-'&&a.number!=null?{d:a.d,number:-a.number}:a,
    binary(op,a,b){
      if(op==='^')return power(a,b);
      if(op==='*'||op==='/')return {d:combine(a.d,b.d,op==='*'?1:-1)};
      const result=common(op,a,b);
      return op==='+'||op==='-'?{d:result.d}:scalar();
    },
    call(op,args){
      const [a,b,c]=args;
      if(op==='if'){needNumber('if',a);return {d:common('if branches',b,c).d};}
      if(op==='pow')return power(a,b);
      if(op==='sqrt')return {d:clean(a.d.map(n=>n/2))};
      if(op==='atan2'){common(op,a,b);return angle();}
      if(['abs','floor','ceil','round'].includes(op))return {d:a.d};
      if(op==='sign')return scalar();
      if(['max','min','mod','hypot','clamp'].includes(op))return {d:args.reduce((x,y)=>common(op,x,y)).d};
      if(['sin','cos','tan','rad'].includes(op)){
        if(!same(a.d,angle().d)&&!same(a.d,zero()))error(op+' expects an angle in degrees. Received '+label(a.d)+'.');
        return scalar();
      }
      needNumber(op,a);
      if(['asin','acos','atan','deg'].includes(op))return angle();
      return scalar();
    }
  });
  const inferredUnit=label(inferred.d),unit=output.trim()||inferredUnit;
  const dest=unitInfo(unit);
  if(!same(inferred.d,dest.d))error('Expression returns '+inferredUnit+'. The declared output '+unit+' is incompatible.');
  return {inferredUnit,unit,outputScale:dest.scale,
    factors:[...sources].filter(([k,u])=>k!=='t'&&u.scale!==1).map(([k,u])=>[k,u.scale])};
}
export function scaledFormula(fn,plan){
  if(!plan.factors.length&&plan.outputScale===1)return fn;
  return values=>{
    // The evaluator allocates this object for the current node and epoch.
    for(const [k,factor] of plan.factors)values[k]*=factor;
    const raw=fn(values);
    return raw==null?null:raw/plan.outputScale;
  };
}
