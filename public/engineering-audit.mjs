import {runMission} from './engineering-mission.mjs';
import {auditDefaults} from './engineering-design.mjs';
export function runAudit(p,c,lib,notify=()=>{}){
  const a=c.audit??auditDefaults();
  const steps=[...new Set(a.steps.split(/[ ,]+/).filter(Boolean).map(Number))].sort((a,b)=>b-a);
  if(steps.length<2||steps.some(s=>!(s>=.001&&Number.isFinite(s)))||
    !Number.isSafeInteger(a.sparseEvery)||a.sparseEvery<1||!(a.tolerance>=0)||!(a.secondaryTolerance>=0))
    throw Error('Choose at least two step sizes in seconds, valid tolerances and a whole retention interval.');
  const cases=steps.map(stepS=>({stepS,keepEvery:1}));
  if(a.compareSparse)cases.push({stepS:steps[0],keepEvery:a.sparseEvery});
  const rows=cases.map(({stepS,keepEvery},i)=>{
    const q=structuredClone(c);Object.assign(q.operations.timing,{stepS,keepEvery});
    const {metrics:m,review:r}=runMission(p,q,lib,{compact:true});
    const scores=[...r.requirements,...r.budgets,...r.gates].map(x=>({id:x.id,status:x.status,value:x.value,tS:x.tS,margin:x.margin}));
    const row={stepS,keepEvery,status:r.decision.status,metric:a.metric,value:m[a.metric]??null,secondary:a.secondary,
      secondaryValue:m[a.secondary]??null,delivered:m.delivered,cpuPeakPct:m.peakCpuPct,budgetFailures:m.budgetFailures,
      clockP95Ns:m.clockP95Ns,offsetM:m.offsetM,steps:m.steps,scores,metrics:m};
    notify((i+1)/cases.length);return row;
  });
  const result=[];
  for(const row of rows){
    const comparison=row.keepEvery===1?rows[steps.length-1]:rows[0],delta=(k)=>Number.isFinite(row[k])&&Number.isFinite(comparison[k])?Math.abs(row[k]-comparison[k]):null;
    const d=delta('value'),s=delta('secondaryValue');
    const changed=row.scores.filter((x,i)=>x.status!==comparison.scores[i].status).map(x=>x.id);
    const match=row.keepEvery===1||JSON.stringify([row.scores,row.metrics])===JSON.stringify([comparison.scores,comparison.metrics]);
    const pass=d!==null&&s!==null&&d<=a.tolerance&&s<=a.secondaryTolerance&&!changed.length&&match;
    const {scores,metrics,...out}=row;
    result.push({pass,...out,delta:d,secondaryDelta:s,comparedWithStepS:comparison.stepS,changedDecisions:changed.join(', '),retentionMatch:row.keepEvery===1?null:match});
  }
  return result;
}
