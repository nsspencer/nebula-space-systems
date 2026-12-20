// State validation runs while building the graph. Do not import a solver here.
import {studyRun} from './run-manifest.mjs';
import {validateSetup} from './engineering-settings.mjs';
import {installationNode} from './rf-installation.mjs';

export function engineeringPlan(p,g,{id,source}){
  const config=p.workspace?.engineering;
  if(source!=='@engineering'||!config)throw Error('Apply a mission engineering model first. Use the source @engineering.');
  validateSetup(config);
  const {spacecraft,installationId,operations,fleet}=config;
  const satellite='sat:'+spacecraft;
  const record=g.items.get(satellite)?.record;
  if(!record)throw Error('Missing mission spacecraft '+satellite+'.');
  // An enabled fleet can choose the next unassigned spacecraft in scenario order.
  const records=fleet.settings.enabled?p.records:[record];
  const wanted=new Set([...operations.stations,...operations.beacons].map(s=>s.sourceId).filter(Boolean));
  const targets=p.targets.filter(t=>wanted.has(t.id));
  if(targets.length!==wanted.size)throw Error('Restore the missing mission point or edit station and beacon assignments.');
  const refs=[...records.map(r=>'sat:'+r[0]),...targets.map(t=>'point:'+t.id)];
  const constraints=Object.fromEntries(refs.filter(k=>p.workspace.constraints?.[k]).map(k=>[k,p.workspace.constraints[k]]));
  const project={start:p.start,end:p.end,records,targets,workspace:{constraints}};
  if(installationId){
    project.lab={nodes:[installationNode(p,installationId,satellite)]};
    refs.push(installationId);
  }
  if(config.appliedDose)project.workspace.radiation={[spacecraft]:p.workspace.radiation?.[spacecraft]};
  const input={project,config};
  const run=studyRun(p,id,source,input,refs,{referenceOrbit:'Executed mission',stepSeconds:operations.timing.stepS,
    offsetSeconds:operations.timing.offsetS,durationSeconds:operations.timing.durationS});
  return {id,source,title:record[1]+' · Mission engineering',run,input};
}
