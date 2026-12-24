// Structural validation is synchronous and data-only. Importing a project
// never starts a runtime, reads a page or changes an assessment.
import {scienceDigest} from './science-digest.mjs';

const finite=Number.isFinite;
const fields={
  series:['reference','metric'],statistic:['expected','metric'],invariant:['expected'],
  convergence:['ratio'],uncertainty:['sigma','multiplier','expected']
};
const text=x=>typeof x==='string'&&x.trim().length;
const plain=x=>x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
export function validateRules(d){
  if(d.rules===undefined)return;
  const ids=new Set();
  let index;
  const check=(valid,message,field='')=>{
    if(!valid)throw Object.assign(Error(message),{code:'INVALID_RULE',
      path:'rules'+(index==null?'':'['+index+']')+(field?'.'+field:'')});
  };
  check(Array.isArray(d.rules),'Supply validation rules as an array.');
  for(index=0;index<d.rules.length;index++){
    const rule=d.rules[index];
    check(plain(rule)&&Object.hasOwn(fields,rule.kind),'Choose a validation method.','kind');
    const {id,output,column,kind,atol,rtol,unit,minCoverage,metric,reference,expected}=rule;
    check(text(id)&&/^[A-Za-z][\w-]*$/.test(id)&&!['constructor','prototype'].includes(id)&&!ids.has(id),'Give each rule a distinct identifier.','id');
    ids.add(id);
    const allowed=['id','output','column','kind','unit','atol','rtol','minCoverage',...fields[kind]];
    for(const k of Object.keys(rule))check(allowed.includes(k),'Unknown '+kind+' field '+k+'.',k);
    const port=d.outputs.find(p=>p.id===output);
    check(port,'Choose a defined output.','output');
    check(text(unit),'Specify a unit, or 1 for dimensionless values.','unit');
    const numeric=(name,field)=>{
      check(text(name),'Specify the '+field+' column.',field);
      if(!port.columns)return;
      const c=port.columns.find(c=>c.id===name);
      check(c&&['number','scalar'].includes(c.type??'number')&&c.unit===unit,
        'Choose a numerical column declared in '+unit+'.',field);
    };
    numeric(column,'column');
    check(finite(atol)&&atol>=0&&(!Object.hasOwn(rule,'rtol')||finite(rtol)&&rtol>=0),'Use nonnegative tolerances.','atol');
    if(Object.hasOwn(rule,'minCoverage'))check(finite(minCoverage)&&minCoverage>=0&&minCoverage<=1,
      'Use a minimum eligible fraction between 0 and 1.','minCoverage');
    if(fields[kind].includes('expected'))check(finite(expected),'Supply a finite expected value.','expected');
    if(kind==='series'){
      check(['maxAbs','mae','rmse','bias'].includes(metric),'Choose an error metric.','metric');
      check(plain(reference),'Choose a locked reference.','reference');
      check(Object.keys(reference).length===1&&text(reference.control)||
        Object.keys(reference).length===2&&text(reference.citation)&&typeof reference.digest==='string'&&/^[0-9a-f]{64}$/.test(reference.digest),
        'Select a built-in control or pin a dataset digest and give its citation.','reference');
    }
    if(kind==='statistic')check(['mean','sd','rms','min','max'].includes(metric),'Choose a statistic.','metric');
    if(kind==='convergence'&&Object.hasOwn(rule,'ratio'))
      check(finite(rule.ratio)&&rule.ratio>=0,'Choose a nonnegative refinement ratio.','ratio');
    if(kind==='uncertainty'){
      numeric(rule.sigma,'sigma');
      check(rule.sigma!==column,'Choose a separate uncertainty column.','sigma');
      check(expected>=0&&expected<=1&&finite(rule.multiplier)&&rule.multiplier>0,
        'Use a positive sigma multiplier and an expected fraction from 0 to 1.');
    }
  }
}
export function referenceFiles(d){
  return (d.rules??[]).flatMap(r=>r.reference?.digest?[r.reference.digest]:[]);
}
export function rulesDigest(d){
  return scienceDigest([d.checks??[],d.library?.tests??[],d.rules??[]]);
}
