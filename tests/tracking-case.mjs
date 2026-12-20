import {readFileSync} from 'node:fs';
import {createScenario,applyActions} from '../analysis.mjs';

const input=new URL('../validation/inputs/tracking-reference.json',import.meta.url);
export const fixture=JSON.parse(readFileSync(input,'utf8'));
export const plan=()=>{
  const {epoch,end,initial,offset,stations}=fixture;
  const state=initial.map((x,i)=>(x+offset[i])/1000);
  const commands=[{action:'insert',kind:'vehicle',id:'sat:3000000460',spec:{
    epoch:Date.parse(epoch),name:'Clock relay',kind:'ideal',propagator:'two-body',
    definition:{sourceType:'cartesian',frame:'GCRF',positionKm:state.slice(0,3),velocityKmS:state.slice(3)}}}];
  for(const [label,[latitude,longitude,h]] of Object.entries(stations)){
    commands.push({action:'insert',kind:'point',id:'point:'+label,spec:{label,latitude,longitude,heightKm:h/1000}});
  }
  return {name:'Civil tracking',epoch:epoch.slice(0,16),end:end.slice(0,16),commands};
};
export function request(options){
  const {epoch,end,product,cutoff}=fixture;
  const p=createScenario({start:Date.parse(epoch),end:Date.parse(end)});
  const {project}=applyActions(p,{version:1,commands:plan().commands});
  return {trial:project.records[0],stations:project.targets,product:structuredClone(product),cutoff,options};
}
export function score(result){
  const distance=(a,b,k)=>Math.hypot(...a.slice(k,k+3).map((x,i)=>x-b[k+i]));
  const rejected=result.rows.filter(r=>r.status==='rejected').map(r=>r.index);
  const injected=fixture.expected.flatMap((r,i)=>r.outlier?[i]:[]);
  const {prediction,training,byKind,downweighted,excluded}=result;
  return {training,prediction,byKind,downweighted,excluded,rejected,injected,
    fitM:distance(result.fitted.state,fixture.atCutoff,0),fitMps:distance(result.fitted.state,fixture.atCutoff,3),
    finalM:distance(result.final.state,fixture.final,0),finalMps:distance(result.final.state,fixture.final,3),
    finalSigma:result.final.sigma,biases:result.fitted.biases};
}
