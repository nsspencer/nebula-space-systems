// Exercise the same Workbench access relationship, native grid, figure and
// mounted instrument rays that Studio uses. Inputs shared with the external
// reference are sample times and positions on the normalized camera plane.
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {evaluateFigures} from '../public/figures.mjs';
import {createEvaluator} from '../public/components.mjs';
import {beamFrame,beamEndpoint,rectangularRay} from '../public/instrument-math.mjs';
import {temeToEarthFixed} from '../public/forces.mjs';

const corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
const samples=[[0,0],...corners,...corners.flatMap((a,i)=>Array.from({length:7},(_,k)=>
  a.map((v,j)=>v+(corners[(i+1)%4][j]-v)*(k+1)/8)))];

export function geometry(project,times,rays=samples){
  const {start}=project;
  const graph=buildGraph(project);
  const device=project.coverageDefinitions.find(d=>d.id===project.activeCoverageId);
  const id=device.settings.sensorId;
  const parent=graph.items.get(id).device.parent;
  const record=graph.items.get(parent).record;
  const field=graph.items.get(id+'-cone');
  assert.equal(field.params.shape,'rectangle');
  const asSeconds=rows=>rows.map(w=>[(w.start-start)/1000,(w.end-start)/1000]);
  const relation=project.lab.nodes.find(n=>n.relationship);
  const service=newEngine(library,astronomy).run(project,{id:relation.id,mode:'intervals',
    stepSeconds:project.workspace.calculation?.eventStep??10});
  const access=asSeconds(service.yes);
  const evaluator=createEvaluator({project,library,astronomy,objects:graph.objects});
  const footprints=times.map(t=>{
    const time=start+Math.round(t*1000);
    const fixed=([x,y,z])=>{
      const v=temeToEarthFixed({position:{x,y,z}},time,record[16].forces,library).position;
      return [v.x,v.y,v.z];
    };
    const p=fixed(evaluator.at(parent,time));
    const frame=beamFrame(evaluator,id,field,time);
    const axes=frame.axes.map(fixed);
    const points=rays.map(([u,v])=>{
      const point=beamEndpoint(p,rectangularRay(axes,u,v,frame.config));
      assert.ok(point,'Missing camera intersection at '+t+' s');
      return point.map(km=>1000*km);
    });
    return {t,points};
  });
  const input=coverageInputs(project,device);
  assert.equal(input.grid.mode,'refined');
  const grids=[input.grid.spacing,input.grid.spacing/2].map(spacing=>{
    const result=computeCoverage({...input,grid:{...input.grid,spacing},sensitivity:false},library);
    const [figure]=evaluateFigures(result,device.figures);
    assert.equal(figure.validPct,100);
    assert.equal(result.missingMs,0);
    const cells=result.cells.map(({latitude,longitude,intervals})=>({latitude,longitude,intervals:asSeconds(intervals)}));
    return {spacing,areaPct:figure.satisfiedPct,cells};
  });
  return {access,grids,footprints,rays};
}
