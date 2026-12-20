// Build the same radiation worker input as the Studio editor. The receipt
// covers the selected trajectories and settings, including imported fluence.
import {normalizeRadiation,shieldPlan,radiationInterval} from './radiation-settings.mjs';
import {studyRun} from './run-manifest.mjs';

const models=['worst','min','max','import'];
export function radiationCaseKey({id,model}){
  if(typeof id!=='string'||!/^\d{1,10}$/.test(id)||!models.includes(model))
    throw Error('Radiation outputs need a spacecraft ID and a resolved environment model.');
  return id+'-'+model;
}
function receipt(p,source,input){
  const {records,settings}=input;
  return studyRun(p,'radiation',source,input,records.map(r=>'sat:'+r[0]),{referenceOrbit:'Scenario trajectories',model:settings.model,
    material:settings.material,depthMm:settings.depth,geometry:settings.geometry,solar:settings.solar,stepSeconds:settings.step});
}

// Only the original specialist receipt can identify an old positional result.
// The historical order was records outermost, minimum before maximum. Never
// interpret the ordinal in a new solve, even if its number of runs matches.
function legacyCase(saved,ordinal){
  try{
    const {records,settings,project,refine}=JSON.parse(saved.inputs);
    const ids=records.map(r=>Array.isArray(r)&&r[0]);
    const phases=settings.model==='both'?['min','max']:[settings.model];
    const index=Number(ordinal);
    if(!Number.isSafeInteger(index)||String(index)!==ordinal||index>=ids.length*phases.length||
      !ids.every(id=>typeof id==='string'&&/^\d{1,10}$/.test(id))||new Set(ids).size!==ids.length||
      saved.source!=='@radiation:'+ids[0]||JSON.stringify(ids.slice(1))!==JSON.stringify(settings.compare)||
      settings.model==='import'&&ids.length!==1||refine!==false||project.start!==saved.start||project.end!==saved.end)
      throw Error();
    const proof=receipt(saved,saved.source,{project,records,settings:normalizeRadiation(settings),refine});
    if(proof.inputs!==saved.inputs||proof.revision!==saved.revision||
      JSON.stringify(proof.dependencies)!==JSON.stringify(saved.dependencies)||
      JSON.stringify(proof.settings)!==JSON.stringify(saved.settings))throw Error();
    return radiationCaseKey({id:ids[Math.floor(index/phases.length)],model:phases[index%phases.length]});
  }catch{
    throw Error('Ambiguous legacy radiation case. The saved run cannot identify the original spacecraft and model. Bind a replacement.');
  }
}

export function radiationBinding(quantity,saved,{records,settings}){
  const match=/^(dose|belt)-(\d+)(?:-(worst|min|max|import))?\/([a-zA-Z]+)$/.exec(quantity);
  if(!match)throw Error('Invalid radiation quantity. Choose a returned study output.');
  const [,group,id,model,field]=match;
  const key=model?radiationCaseKey({id,model}):legacyCase(saved,id);
  const [record,phase]=key.split('-');
  const available=settings.model==='both'?['min','max']:[settings.model];
  if(!records.some(r=>r[0]===record)||!available.includes(phase)||phase==='import'&&group==='belt')
    throw Error('Radiation case '+key+' is unavailable. Restore the original spacecraft and model or bind a replacement.');
  return group+'-'+key+'/'+field;
}

export function radiationPlan(p,g,{id,source}){
  const primary=source.match(/^@radiation:([0-9]+)$/)?.[1];
  const saved=primary&&p.workspace?.radiation?.[primary];
  if(!saved)throw Error('Configure radiation for a spacecraft first. Use the source @radiation:<record ID>.');
  const settings=normalizeRadiation(saved);
  shieldPlan(settings);radiationInterval(p,settings);
  const ids=[primary,...settings.compare].map(k=>'sat:'+k);
  const records=ids.map(key=>{
    const record=g.items.get(key)?.record;
    if(!record)throw Error('Missing radiation trajectory '+key+'.');
    return record;
  });
  const input={project:{start:p.start,end:p.end},records,settings,refine:false};
  const run=receipt(p,source,input);
  return {id,source,title:records[0][1]+' · Radiation',run,input};
}
