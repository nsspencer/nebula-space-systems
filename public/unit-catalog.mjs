// Primitive units, dimensions and coordinate names without an evaluator.
const base=['m','kg','s','°','K','bit','A'];
export const dimensionPowers=d=>Object.fromEntries(base.flatMap((k,i)=>d[i]?[[k,d[i]]]:[]));
const zero=()=>base.map(()=>0);
const signature=(...values)=>zero().map((_,i)=>values[i]??0);
const table=new Map(),preferred=[];
function define(d,choices){
  const names=Object.keys(choices);
  for(const name of names)table.set(name,{d,scale:choices[name]});
  const preferredName=names.find(name=>choices[name]===1);
  if(preferredName)preferred.push({name:preferredName,d});
}
define(zero(),{'1':1,fraction:1,'%':.01,ppm:1e-6,ppb:1e-9,ppt:1e-12});
define(signature(1),{m:1,km:1000,cm:.01,mm:.001,ft:.3048,nmi:1852,mi:1609.344,au:149597870700});
define(signature(0,0,0,0,0,0,1),{A:1,mA:1e-3});
define(signature(0,1,-2,0,0,0,-1),{T:1,nT:1e-9,'µT':1e-6});
define(signature(0,1),{kg:1,g:.001});
define(signature(0,0,1),{s:1,ms:.001,µs:1e-6,us:1e-6,ns:1e-9,min:60,h:3600,d:86400});
define(signature(0,0,0,1),{'°':1,deg:1,rad:180/Math.PI,arcsec:1/3600,arcmin:1/60});
define(signature(0,0,0,0,1),{K:1});
define(signature(0,0,0,0,0,1),{bit:1,kbit:1e3,Mbit:1e6,Gbit:1e9,B:8,MB:8e6,GB:8e9});
define(signature(0,0,-1),{Hz:1,kHz:1e3,MHz:1e6,GHz:1e9,'ppb/d':1e-9/86400,'1/s':1});
define(signature(1,0,-1),{'m/s':1,'km/s':1e3,'km/h':1/3.6,'ft/s':.3048,kn:1852/3600});
define(signature(1,0,-2),{'m/s²':1,'km/s²':1e3,'mm/s²':.001,'nm/s²':1e-9});
define(signature(0,1,-2),{sfu:1e-22}); // W / m² / Hz
define(signature(0,0,-1,1),{'°/s':1,'rad/s':180/Math.PI,'arcsec/s':1/3600});
define(signature(1,1,-2),{N:1,mN:1e-3});
define(signature(-1,1,-2),{Pa:1,kPa:1000});
define(signature(2,1,-3),{W:1,mW:.001,kW:1000,MW:1e6});
define(signature(2,1,-2),{J:1,kJ:1e3,MJ:1e6,Wh:3600,kWh:3.6e6});
define(signature(2,0,-2),{Gy:1,'Gy(Si)':1,'rad(Si)':.01,'krad(Si)':10});
define(signature(2,0,-3),{'Gy/s':1,'rad(Si)/s':.01,'rad(Si)/h':.01/3600});
define(signature(2),{'m²':1,'km²':1e6,'cm²':1e-4});
define(signature(0,0,-1,0,0,1),{'bit/s':1,'kbit/s':1e3,'Mbit/s':1e6,'Gbit/s':1e9});
const same=(a,b)=>a.every((v,i)=>v===b[i]);
const error=message=>{throw new Error(message);};
function clean(d){
  if(d.some(k=>!Number.isInteger(k)||Math.abs(k)>24))error('The resulting unit needs fractional or excessive powers. Choose manual units for this expression.');
  return d;
}
function combine(a,b,sign){
  return clean(a.map((v,i)=>v+sign*b[i]));
}
function label(d){
  const common=preferred.find(p=>same(p.d,d));
  if(common)return common.name;
  const parts=sign=>base.map((symbol,i)=>{
    const p=d[i]*sign;
    return p<=0?'':symbol+(p===1?'':p===2?'²':p===3?'³':'^'+p);
  }).filter(Boolean);
  const numerator=parts(1).join('·')||'1',denominator=parts(-1);
  return numerator+(denominator.length?'/'+denominator.join('/'):'');
}
export function unitInfo(value){
  const text=String(value??'').trim();
  if(!text)error('An input has no units. Set its unit to 1 for a unitless quantity.');
  if(text.length>128)error('Unit is too long.');
  if(table.has(text))return table.get(text);
  // Bounded compound labels cover derivatives, integrals, dot products
  // and common equivalent forms such as kg·m²/s³ and km/(s^2).
  const tokens=text.replaceAll('²','^2').replaceAll('³','^3').match(/[^*·/()^\s]+|[*/·()^]/gu);
  let i=0;
  function atom(){
    const token=tokens[i++];
    let info;
    if(token==='('){
      info=expr();
      if(tokens[i++]!==')')error('Missing ) in unit '+text+'.');
    }else info=table.get(token);
    if(!info)error('Unsupported unit “'+text+'”. Choose known units or keep manual values.');
    if(tokens[i]==='^'){
      i++;
      const n=Number(tokens[i++]);
      if(!Number.isInteger(n)||Math.abs(n)>24)error('Unit powers must be integers from −24 to 24.');
      info={d:clean(info.d.map(v=>v*n)),scale:info.scale**n};
    }
    return info;
  }
  function expr(){
    let a=atom();
    while(['*','·','/'].includes(tokens[i])){
      const sign=tokens[i++]==='/'?-1:1,b=atom();
      a={d:combine(a.d,b.d,sign),scale:a.scale*b.scale**sign};
    }
    return a;
  }
  const result=expr();
  if(i!==tokens.length||!Number.isFinite(result.scale)||result.scale<=0)error('Check unit “'+text+'”.');
  return result;
}
export function compatibleUnits(source){
  try{
    const {d}=unitInfo(source);
    return [...table.keys()].filter(k=>same(d,table.get(k).d));
  }catch{return [];}
}
export function coordinateContext(value){
  const name=String(value??'').trim().toUpperCase();
  if(['GCRF','GCRS'].includes(name))return 'GCRF';
  if(['J2000','EME2000'].includes(name))return 'EME2000';
  if(['EARTH FIXED','EARTH-FIXED','ECEF','ITRF'].includes(name)||/^ITRF\d{2,4}$/.test(name))return 'ITRF';
  return ['TEME','RIC','LVLH','VNB','ENU'].includes(name)?name:null;
}
export function conversionFactor(from,to){
  const a=unitInfo(from),b=unitInfo(to);
  if(!same(a.d,b.d))error('Cannot convert '+from+' to '+to+'. The dimensions differ.');
  const factor=a.scale/b.scale;
  if(!Number.isFinite(factor)||factor<=0)error('The conversion scale is out of range.');
  return factor;
}
export {zero,signature,same,error,clean,combine,label};
