import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {newEngine,buildGraph,reportCSV,compileRecipe,studioExample,exportScenario,importScenario,createScenario} from '../analysis.mjs';
import {gridLayout,gridPoints} from '../public/lab-model.mjs';

const sample=await studioExample();
test('graph tracks all upstream inputs, including indirect users and scoped coverage',()=>{
  const g=buildGraph(sample);
  const used=g.walk('sat:3000000010',g.users);
  for(const id of ['panel-charge','survey','contact','footprint','coverage:global','coverage:ocean','fleet']) assert.ok(used.has(id),id);
  assert.equal(g.walk('point:indian',g.users).has('coverage:ocean'),false);
  assert.equal(g.walk('contact').has('sun'),false);
  assert.throws(()=>compileRecipe(sample,'remove panel-watts'),/uses/);
  assert.throws(()=>compileRecipe(sample,'set panel-normal {"refs":{"vector":"panel-normal"}}'),/Circular/);
  assert.throws(()=>compileRecipe(sample,'add test magnitude {"refs":{"vector":"contact"}}'),/valid/);
  assert.throws(()=>compileRecipe(sample,'add test integral {"refs":{"value":"unknown"}}'),/uses/);
  assert.throws(()=>compileRecipe(sample,'set contact {"params":{"__proto__":{"x":1}}}'),/Invalid/);
});

test('cached plots isolate user edits and reuse only unaffected channels',()=>{
  const e=newEngine(library,astronomy);
  const first=e.run(sample,{id:'survey'});
  assert.deepEqual(first.stats,{reused:0,calculated:4});
  assert.equal(first.series[1].intervals.length,6);
  first.series[0].values[0]=NaN;
  const edited=compileRecipe(sample,'set panel-watts {"params":{"areaM2":2}}\nrun survey');
  const again=e.run(edited.project,edited.request);
  assert.ok(Number.isFinite(again.series[0].values[0]));
  assert.deepEqual(again.stats,{reused:2,calculated:2});
  assert.deepEqual(again.series[1].intervals,first.series[1].intervals);
  assert.equal(Math.max(...again.series[2].values),2*Math.max(...first.series[2].values));
  const renamed=compileRecipe(sample,'set elevation {"name":"=unsafe"}');
  const third=e.run(renamed.project,{id:'survey'});
  assert.deepEqual(third.stats,{reused:4,calculated:0});
  assert.match(reportCSV(third),/"'=unsafe/);
  assert.equal(reportCSV(third,true).trim().split('\n').length,7);
  assert.equal(reportCSV(third).trim().split('\n').length,third.times.length+1);
});

test('condition samples include final instant and blank channels stay missing',()=>{
  const {project}=compileRecipe(sample,[
    'add c constant {"params":{"value":1}}',
    'add yes threshold {"params":{"threshold":0},"refs":{"value":"c"}}',
    'add zero vector {"refs":{"from":"earth","to":"earth"}}',
    'add missing unitVector {"refs":{"vector":"zero"}}',
    'add scale magnitude {"refs":{"vector":"missing"}}',
    'add unset threshold {"refs":{"value":"scale"}}',
    'report test 600 yes unset',
  ].join('\n'));
  const {series:[a,b]}=newEngine(library,astronomy).run(project,{id:'test'});
  assert.ok(a.values.every(x=>x===1));
  assert.deepEqual(a.intervals,[{start:project.start,end:project.end}]);
  assert.ok(b.values.every(x=>x===null));
  assert.equal(b.known.length,0);
});

test('private round trip restores points, graph and event windows. Public output omits the whole lab',()=>{
  const round=importScenario(exportScenario(sample,{includePrivate:true}));
  assert.deepEqual(round.lab,sample.lab);
  const clean=exportScenario(sample);
  for (const s of ['point:atlantic','contact','Station elevation','"lab"']) assert.ok(!clean.includes(s));
  const e=newEngine(library,astronomy);
  assert.deepEqual(e.run(round,{id:'contact'}).series,e.run(sample,{id:'contact'}).series);
  const p=createScenario({targets:[{latitude:0,longitude:0,label:'Zero'}]});
  delete p.targets[0].id;
  const {project}=compileRecipe(p,'add distance range {"refs":{"from":"point:target-0","to":"moon"}}');
  assert.equal(project.targets[0].id,'target-0');
  assert.ok(e.run(project,{mode:'at',id:'distance'}).value>300000);
});

test('wrapped longitudes, multi-height samples and origin dependence of a spatial field',()=>{
  const {project}=compileRecipe(sample,'set footprint {"component":"elevation","stat":"instant","south":0,"north":0,"west":170,"east":-170,"spacing":10}');
  const grid=project.lab.grids[0];
  assert.deepEqual(gridPoints(grid).map(s=>s.longitude),[170,180,-170,170,180,-170]);
  const e=newEngine(library,astronomy);
  const r=e.run(project,{id:'footprint'});
  assert.equal(r.sites.length,6);
  assert.ok(r.sites.every(p=>Number.isFinite(p.value)));
  assert.notEqual(r.sites[0].value,r.sites[3].value);
  assert.equal(e.run(project,{id:'footprint',time:project.start+10000}).stats.calculated,1);
  assert.throws(()=>compileRecipe(project,'set footprint {"component":"sunlight"}'),/target/);
  const layout=gridLayout({...grid,north:90,spacing:.01});
  assert.equal(layout.length,9001*2001*grid.heights.length);
  assert.deepEqual(layout.at(layout.length-1),{latitude:90,longitude:-170,heightKm:grid.heights.at(-1)});
});
