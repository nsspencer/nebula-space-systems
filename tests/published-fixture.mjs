import * as library from 'satellite.js';
import {runPnt} from '../public/pnt-model.mjs';
import {pntExample} from '../public/pnt-example.mjs';
import {publishPnt} from '../public/pnt-results.mjs';
import {validateScenario} from '../public/scenarios.mjs';
import {defineChain} from '../public/studio-chains.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {studyRun} from '../public/run-manifest.mjs';
import {defineAccess} from '../public/studio-catalog.mjs';

export function transferFixture(){
  const p=validateScenario({...pntExample(),lab:{}}),bank=p.workspace.pnt;
  const sat='sat:'+p.selectedId,ground='point:station';
  bank.active='space';
  const {result:q}=runPnt(p,bank,library);
  q.manifest=studyRun(p,'pnt','@pnt:space',{bank,records:p.records,targets:p.targets},[sat,ground,'@clock:'+q.c.local]);
  publishPnt(buildGraph(p),p,q,['phaseSigmaNs','phaseNs']);
  p.lab=defineChain(p,{name:'S-band timing',mode:'adaptive',paths:[{nodes:[sat,ground],legs:[{}]}]},'relay').lab;
  p.lab=defineAccess(p,{name:'In view',from:sat,to:ground,mask:5},'view').lab;
  const delay=p.lab.nodes.find(n=>n.quantity==='delayMs').id;
  const sigma=p.lab.nodes.find(n=>n.origin?.quantity==='phaseSigmaNs').id;
  return {p:validateScenario(p),delay,sigma};
}
