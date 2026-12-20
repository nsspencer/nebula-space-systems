// Calculated channels use the same dimensional analysis and bounded parser as Studio.
import {compileScalar} from './component-math.mjs';
import {checkFormula,scaledFormula} from './studio-units.mjs';
import {telemetryUnit} from './engineering-settings.mjs';
import {navigationAntennas} from './engineering-signals.mjs';
export function auditDefaults(){
  return {steps:'10, 5, 2, 1',metric:'delivered',tolerance:0,secondary:'minBatteryPct',secondaryTolerance:.5,compareSparse:true,sparseEvery:100};
}
export const designChoices={reducer:['time mean','minimum','maximum','last','true duration','true fraction']};
export function calculationDefaults(){
  return [{id:'netPower',enabled:true,formula:'solarW - curtailedW - powerW',units:'W',reducer:'minimum',checked:true},
    {id:'deficit',enabled:true,formula:'calc_netPower < 0',units:'1',reducer:'true duration',checked:true}];
}
export function antennaDefaults(){
  return {enabled:false,firstIncluded:true,partNumber:'Example patch',revision:'A',massKg:.055,activeW:.45,
    costUsd:350,rail:'logic',node:'bus',nominalV:5,tolerancePct:10,heatPct:95,priority:6,mtbfHours:180000};
}
export function assembledVehicle(input,signals){
  const c=structuredClone(input),a=c.patch;
  if(a?.enabled){
    const antenna=navigationAntennas(signals.navigation);
    for(const item of antenna.slice(a.firstIncluded?1:0)){
      const [xM,yM,zM]=item.mountM;
      c.components.push({id:'patch'+item.name,type:'auxiliary',activation:'navigation',
        xM,yM,zM,idleW:0,activeW:a.activeW,massKg:a.massKg,costUsd:a.costUsd,rail:a.rail,node:a.node,
        nominalV:a.nominalV,tolerancePct:a.tolerancePct,heatPct:a.heatPct,priority:a.priority,mtbfHours:a.mtbfHours,
        partNumber:a.partNumber,revision:a.revision});
    }
  }
  return c;
}
export const channelUnits=(config,key)=>key.startsWith('calc_')?
  config.calculations?.find(x=>'calc_'+x.id===key)?.units||'1':telemetryUnit(key);
export function formulas(definition,restore){
  const rules=(definition.calculations??[]).filter(q=>q.enabled);
  let pipeline;
  const totals=restore??rules.map(()=>({valid:0,duration:0,truth:0,sum:0,lo:null,hi:null,last:null}));
  function compile(sample){
    const known=new Map(Object.keys(sample).map(name=>[name,telemetryUnit(name)]));
    return rules.map((r,i)=>{
      const key='calc_'+r.id;
      if(!/^[a-zA-Z][\w]{0,25}$/.test(r.id)||known.has(key)||!designChoices.reducer.includes(r.reducer))throw Error('Check calculation ID or statistic for '+r.id+'.');
      const tokens=r.formula.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z][\w]*/g)??[];
      const names=[...new Set(tokens.filter(v=>known.has(v)&&v!=='t'))],units=Object.fromEntries(names.map(v=>[v,known.get(v)]));
      let calc;
      try{
        const fn=compileScalar(r.formula,names);
        calc=r.checked?scaledFormula(fn,checkFormula(r.formula,units,r.units)):fn;
      }catch(e){throw Error(key+' · '+e.message);}
      known.set(key,r.units);
      return {key,names,calc,total:totals[i]};
    });
  }
  return {
    totals,
    step(row){
      pipeline??=compile(row);
      for(const {key,names,calc,total:s} of pipeline){
        const args={t:row.tS};
        for(const k of names)args[k]=row[k]==null?NaN:Number(row[k]);
        const x=calc(args);
        row[key]=Number.isFinite(x)?x:null;
        s.duration+=row.dtS;
        if(row[key]==null){s.last=null;continue;}
        s.valid+=row.dtS;s.truth+=x!==0?row.dtS:0;s.sum+=x*row.dtS;
        s.lo=Math.min(s.lo??x,x);s.hi=Math.max(s.hi??x,x);s.last=x;
      }
    },
    finish(metrics){
      return rules.map((r,i)=>{
        const s=totals[i],metric='calc_'+r.id;
        const validPct=s.duration?100*s.valid/s.duration:0;
        const value=s.valid>0&&validPct>=100-1e-9?({'time mean':s.sum/s.valid,minimum:s.lo,maximum:s.hi,last:s.last,
          'true duration':s.truth,'true fraction':s.truth/s.valid})[r.reducer]:null;
        metrics[metric]=value;
        return {metric,formula:r.formula,inputs:pipeline[i].names.join(', '),sampleUnit:r.units,statistic:r.reducer,value,
          summaryUnit:r.reducer==='true duration'?'s':r.reducer==='true fraction'?'1':r.units,validPct,checked:r.checked};
      });
    }
  };
}
// Preserve array membership, values and all user edits in earlier scenario files.
export function fillDefinition(saved,defaults){
  function fill(data,model){
    if(data===undefined)return structuredClone(model);
    if(Array.isArray(data)&&Array.isArray(model)){
      for(const row of data)if(row&&typeof row==='object'&&!Array.isArray(row))fill(row,model.find(o=>o.id&&o.id===row.id)??model[0]);
    }else if(data&&model&&typeof data==='object'&&typeof model==='object'){
      for(const [k,v] of Object.entries(model))data[k]=fill(data[k],v);
    }
    return data;
  }
  return fill(structuredClone(saved),defaults);
}
