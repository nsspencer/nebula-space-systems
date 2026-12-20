import {radiationCaseKey} from './specialist-radiation-state.mjs';

export function radiationSources(project){
  return project.records.filter(r=>project.workspace?.radiation?.[r[0]]).map(r=>({
    id:'radiation',source:'@radiation:'+r[0],name:r[1]+' · Radiation'
  }));
}
export function radiationBatches(result,plan){
  const {settings}=plan.input;
  const seen=new Set();
  return result.runs.flatMap(q=>{
    const key=radiationCaseKey(q);
    if(seen.has(key))throw Error('Duplicate radiation case '+key+'.');
    seen.add(key);
    const history=q.history;
    const title=q.name+' · '+settings.depth+' mm · '+q.source;
    const batches=[{id:'dose-'+key,title,summary:q.focus,frame:'Shielded silicon',columns:{
      total:['Total ionizing dose','rad(Si)'],electron:['Electron dose','rad(Si)'],
      brems:['Bremsstrahlung dose','rad(Si)'],proton:['Trapped proton dose','rad(Si)'],
      solar:['Solar proton dose','rad(Si)'],requiredKrad:['Required rating','krad(Si)'],
      headroomKrad:['Headroom','krad(Si)'],mass:['Shield mass','kg']
    }}];
    // Imported integrated spectra have a lifetime dose but no timestamped belt
    // history. Avoid manufacturing a constant local rate in that case.
    if(history.length)batches.push({id:'belt-'+key,title,rows:{length:history.length+1},at:j=>j,
      time:j=>j?history[j-1].end:q.interval.start,gapSeconds:settings.step*q.stats.bins,
      frame:'Silicon · sampled trapped particles',columns:{
        rate:['Belt dose rate','rad(Si)/h','hold',j=>history[Math.min(j,history.length-1)].rate*3600],
        tid:['Belt dose','rad(Si)','linear',j=>j?history[j-1].cumulative:0]
      }});
    return batches;
  });
}
export const radiationAdapter={
  label:'Radiation environment',worker:'radiation-worker.mjs',example:'@radiation:3000000701',
  description:'Calculate shielded silicon dose with the saved spectrum and comparison orbits. Sampled environments also expose belt-dose histories.',
  summary:result=>({runs:result.runs.map(({id,source,model,interval,pedigree,warnings,focus,foldError,arcDose})=>({
    id,source,model,interval,pedigree,warnings,depthMm:focus.depth,totalRadSi:focus.total,foldError,arcDoseRadSi:arcDose
  }))}),
  batches:radiationBatches
};
