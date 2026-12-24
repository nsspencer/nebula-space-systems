// Evaluate one rule against immutable, authorized snapshots. The enclosing
// review owns schema validation, reference provenance and trust labels.
import {compareOutputs,summarizeOutput} from './science-summary.mjs';
import {datasetPages,scriptAxes,validateDataset} from './science-data.mjs';

const finite=Number.isFinite,nonnegative=x=>finite(x)&&x>=0;
const fraction=x=>nonnegative(x)&&x<=1;
const quality=(flags,id)=>Object.hasOwn(flags,id)?flags[id]:'valid';
function ensure(ok,message,code='INVALID_EVIDENCE'){
  if(!ok)throw Object.assign(Error(message),{code});
}
function representable(value){
  ensure(finite(value),'The validation metric exceeds floating-point range. Rescale the inputs.','EVIDENCE_RANGE');
  return value;
}
function column(file,id,unit){
  const field=file?.table?.columns?.find(c=>c.id===id);
  ensure(field,'Choose an existing evidence column. Check '+String(id)+'.','COMPARE_COLUMNS');
  ensure(field.type==='number','Choose a numeric measurement column for '+id+'.','COMPARE_TYPE');
  ensure(typeof unit==='string'&&unit.trim()&&unit===field.unit,'Expected '+unit+' for '+id+
    '. Convert the measurement to the reference unit before validation.','COMPARE_UNIT');
  return field;
}
const tolerance=(rule,expected)=>representable(rule.atol+(rule.rtol??0)*Math.abs(expected));
function result(rule,field,total,actual,expected,info){
  const minCoverage=rule.minCoverage??1,coverage=total?info.valid/total:0;
  const allowed=expected===null?null:tolerance(rule,expected);
  const error=actual===null||expected===null?null:Math.abs(representable(actual-expected));
  const details={total,coverage,minCoverage,tolerance:allowed,error,frame:field.frame??null,unit:field.unit,...info};
  if(!details.reason){
    if(!info.valid)details.reason='No valid measurements are available.';
    else if(error===null)details.reason='Insufficient valid measurements for this metric.';
    else if(coverage<minCoverage)details.reason='Valid sample coverage is below the required minimum.';
    else if(error>allowed)details.reason='Absolute discrepancy exceeds the requested tolerance.';
  }
  return {actual,expected,passed:!details.reason,details};
}

// Reserve one decoded page, masks and the selected alignment clock. The
// entire dataset can exceed the working allowance because pages stream.
function projection(file,rule,{signal,maxBytes=32*1024*1024}){
  validateDataset(file,{deep:false,signal});
  const clock=file.table.time??file.table.columns.find(c=>c.type==='time')?.id;
  const ids=new Set([rule.column]);
  if(rule.kind==='uncertainty')ids.add(rule.sigma);
  if(clock)ids.add(clock);
  const columns=[...ids],index=columns.indexOf(clock),sigmaIndex=columns.indexOf(rule.sigma);
  let pageBytes=0;
  for(const page of file.pages)pageBytes=Math.max(pageBytes,page.bytes*6+page.count*(256+64*columns.length));
  const dimension=clock?-1:file.axes?.findIndex(a=>a.type==='time'&&a.values)??-1;
  const size=file.shape[dimension]??0;
  const needed=2048+pageBytes+320*file.table.columns.length+file.pages.length*128+24*size;
  ensure((Number.isSafeInteger(maxBytes)||maxBytes===Infinity)&&maxBytes>=needed,
    'Validation needs an estimated '+needed+' working bytes. Use smaller pages or raise the allowance.','MEMORY');
  if(index>=0)return {columns,sigmaIndex,time:(row,flags)=>quality(flags,clock)==='valid'?row[index]:null};
  if(size){
    const {axes}=scriptAxes({kind:'vector',total:size,shape:[size],axes:[file.axes[dimension]]},
      {includeAxes:true,signal,maxAxisBytes:Math.min(Number.MAX_SAFE_INTEGER,maxBytes-needed)});
    const stride=file.shape.slice(dimension+1).reduce((v,n)=>v*n,1);
    return {columns,sigmaIndex,time:(_,flags,i)=>axes[0].values[Math.floor(i/stride)%size]};
  }
  return {columns,sigmaIndex,time:()=>null};
}
function invariant(rule){
  const expected=rule.expected,allowed=tolerance(rule,expected);
  let worst=null,maxAbs=null,violations=0;
  return {
    add(x,row,time){
      const delta=representable(x-expected),magnitude=Math.abs(delta);
      if(maxAbs===null||magnitude>maxAbs){
        maxAbs=magnitude;
        worst={row,time,actual:x,expected,delta};
      }
      if(magnitude>allowed)violations++;
    },
    finish(){
      return {actual:worst?.actual??null,expected,info:{worst,maxAbs,violations}};
    }
  };
}
function convergence(rule,total){
  const hasRatio=rule.ratio!==undefined;
  let earlier=null,previous=null,final=null,at=null;
  return {
    add(x,row,time){
      if(row===total-3)earlier=x;
      if(row===total-2)previous=x;
      if(row===total-1){final=x;at=time}
    },
    finish(){
      // Never close a gap by substituting an earlier valid observation.
      const paired=previous!==null&&final!==null;
      const lastDelta=paired?Math.abs(representable(final-previous)):null;
      const previousDelta=previous!==null&&earlier!==null?Math.abs(representable(previous-earlier)):null;
      const ratio=lastDelta!==null&&previousDelta>0?lastDelta/previousDelta:null;
      const info={lastDelta,previousDelta,ratio:finite(ratio)?ratio:null,
        worst:paired?{row:total-1,time:at,actual:final,expected:previous,delta:final-previous}:null};
      if(!paired)info.reason='Convergence requires valid measurements at both final adjacent refinement levels.';
      if(hasRatio){
        info.stationary=lastDelta===0&&previousDelta===0;
        info.ratioPassed=paired&&previousDelta!==null&&
          (lastDelta===0||previousDelta>0&&rule.ratio>0&&ratio<=rule.ratio);
        if(paired&&previousDelta===null)info.reason='The refinement ratio needs three adjacent valid final levels.';
        else if(paired&&!info.ratioPassed)info.reason='The last refinement change exceeds the allowed ratio.';
      }
      return {actual:paired?final:null,expected:previous,info};
    }
  };
}
function uncertainty(rule){
  let inside=0,scale=0,squares=0,worst=null;
  return {
    add(x,row,time,sigma){
      const normalized=representable(x/sigma),z=Math.abs(normalized);
      if(Math.abs(x)<=rule.multiplier*sigma)inside++;
      // Scale the sum of squares to avoid overflow in intermediate terms.
      if(z>scale){squares*=(scale/z)**2;scale=z}
      if(scale)squares+=(z/scale)**2;
      if(!worst||z>Math.abs(worst.normalized))worst={row,time,actual:x,expected:0,delta:x,sigma,normalized};
    },
    finish(valid){
      return {actual:valid?inside/valid:null,expected:rule.expected,info:{unit:'1',sourceUnit:rule.unit,
        inside,outside:valid-inside,normalizedRms:valid?scale*Math.sqrt(squares/valid):null,worst}};
    }
  };
}
async function observations(rule,file,field,options){
  const {signal}=options,paired=rule.kind==='uncertainty';
  const {columns,time,sigmaIndex}=projection(file,rule,options);
  const reducer=paired?uncertainty(rule):rule.kind==='invariant'?invariant(rule):convergence(rule,file.total);
  const counts={valid:0,missing:0,excluded:0};
  for await(const page of datasetPages(file,{columns,signal})){
    for(let i=0;i<page.rows.length;i++){
      signal?.throwIfAborted();
      const row=page.rows[i],flags=page.quality[i],index=page.offset+i;
      const a=quality(flags,rule.column),b=paired?quality(flags,rule.sigma):'valid';
      if(paired&&b==='valid'&&!(row[sigmaIndex]>0))
        ensure(false,'Standard uncertainty must be strictly positive at row '+index+'.','INVALID_SIGMA');
      // Count a pair only once. Exclusion takes precedence over absence.
      if(a==='excluded'||b==='excluded'){counts.excluded++;continue}
      if(a==='missing'||b==='missing'){counts.missing++;continue}
      counts.valid++;
      reducer.add(row[0],index,time(row,flags,index),row[sigmaIndex]);
    }
  }
  const {actual,expected,info}=reducer.finish(counts.valid);
  return result(rule,field,file.total,actual,expected,{...counts,...info});
}

export async function evaluateRule(rule,file,{reference,signal,maxBytes}={}){
  signal?.throwIfAborted();
  ensure(rule&&nonnegative(rule.atol)&&(rule.rtol===undefined||nonnegative(rule.rtol))&&
    (rule.minCoverage===undefined||fraction(rule.minCoverage)),
    'Use finite nonnegative tolerances and a minimum coverage fraction from zero to one.');
  const field=column(file,rule.column,rule.unit),options={columns:[field.id],signal,maxBytes};
  if(rule.kind==='series'){
    ensure(['bias','maxAbs','mae','rmse'].includes(rule.metric),'Choose a series discrepancy metric.');
    ensure(reference,'Select a locked reference dataset for this series.','MISSING_REFERENCE');
    const {columns:[c]}=await compareOutputs(reference,file,options);
    const {left,right,paired,changed,maskChanges,bias,mae,rmse,maxAbs,worst}=c;
    return result(rule,field,file.total,c[rule.metric],0,
      {metric:rule.metric,reference:left,observed:right,valid:paired,unpaired:file.total-paired,
        changed,maskChanges,bias,mae,rmse,maxAbs,
        worst:worst?{row:worst.row,time:worst.time,expected:worst.left,actual:worst.right,delta:worst.delta}:null});
  }
  if(rule.kind==='statistic'){
    ensure(['mean','sd','min','max','rms'].includes(rule.metric)&&finite(rule.expected),
      'Choose a supported statistic and finite expected value.');
    const {columns:[c]}=await summarizeOutput(file,options);
    const {valid,missing,excluded,min,max,mean,sd,rms}=c;
    return result(rule,field,file.total,c[rule.metric],rule.expected,
      {metric:rule.metric,valid,missing,excluded,min,max,mean,sd,rms});
  }
  if(rule.kind==='uncertainty'){
    ensure(fraction(rule.expected)&&finite(rule.multiplier)&&rule.multiplier>0,
      'Provide a positive uncertainty multiplier and an expected fraction from zero to one.');
    ensure(rule.sigma!==rule.column,'Choose a separate standard uncertainty column.','INVALID_SIGMA');
    const sigma=column(file,rule.sigma,rule.unit);
    ensure((field.frame??null)===(sigma.frame??null),'Choose residuals and uncertainties in the same frame.','COMPARE_FRAME');
  }else if(rule.kind==='invariant')ensure(finite(rule.expected),'Provide a finite invariant value.');
  else if(rule.kind==='convergence')ensure(rule.ratio===undefined||nonnegative(rule.ratio),'Use a finite nonnegative refinement ratio.');
  else ensure(false,'Unknown validation rule.');
  return observations(rule,file,field,options);
}
