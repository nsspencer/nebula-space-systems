// Nearest rank. Report sample size and avoid treating failed loads as 0 ms.
export function timingSummary(rows){
  const values=rows.filter(x=>!x.error&&Number.isFinite(x.readyMs)).map(x=>x.readyMs).sort((a,b)=>a-b);
  const p=q=>values[Math.ceil(values.length*q)-1]??null;
  return {n:values.length,failed:rows.length-values.length,p50ms:p(.5),p95ms:p(.95),maxMs:p(1)};
}

export function gateStatus(attempts){
  const checks=attempts.filter(v=>v.category==='gate');
  if(!checks.length)return 'not run';
  // A passing diagnostic retry cannot erase a failed first attempt.
  return checks.every(v=>v.code===0)?'pass':'fail';
}
