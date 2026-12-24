import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutFigure,renderFigure,validateFigure} from '../public/science-figures.mjs';

const t=Date.UTC(2026,3,7);
const grid={version:1,name:'Residual',kind:'array',shape:[2,3,3],
  axes:[{id:'epoch',unit:'ms',type:'time',values:[t,t+30000]},
    {id:'north',unit:'km',values:[3,5,10]},{id:'east',unit:'km',values:[2,6,12]}],
  columns:[{id:'height',unit:'m',type:'number'}],
  rows:Array.from({length:18},(_,i)=>[i-9])};
const pair={version:1,name:'Pair',columns:[{id:'a',unit:'km'},{id:'b',unit:'m'}],rows:[
  [0,0],[1,3],[2,6],[200,300],[null,1]],quality:[{},{},{},{a:'excluded'},{a:'missing'}]};
const invalid={code:'INVALID_FIGURE'};

test('contour lattice uses real coordinates, time slice, coverage, units, selected source row and color limits',()=>{
  const view=layoutFigure(grid,{kind:'contour',slice:1,selection:9,levels:6,min:-10,max:10});
  assert.deepEqual(view.stats,{count:9,missing:0,excluded:0,cells:4,colorLimits:[-10,10]});
  assert.equal(view.slices,2);assert.equal(view.spec.x,'east');assert.equal(view.spec.y,'north');
  assert.equal(view.spec.z,'height');assert.equal(view.points[0].row,9);
  const [p,q,r]=view.points;
  assert.ok(Math.abs((q.x-p.x)/(r.x-p.x)-.4)<1e-10);
  assert.match(view.svg,/east \(km\)/);
  assert.match(view.svg,/height \(m\)/);
  assert.match(view.svg,/Row 9/);
  assert.match(view.svg,/2026-04-07T00:00:30/);
  assert.doesNotMatch(view.svg,/NaN|undefined|Infinity/);
  assert.equal(renderFigure(grid,{kind:'contour',slice:1,selection:9,levels:6,min:-10,max:10}),view.svg);
});

test('masked corners remove complete cells and a missing column never gets bridged',()=>{
  const quality=grid.rows.map(()=>({}));
  quality[0]={height:'excluded'};
  const view=layoutFigure({...grid,quality},{kind:'surface',selection:0});
  assert.equal(view.stats.cells,3);assert.equal(view.stats.excluded,1);
  assert.match(view.svg,/Row 0 unavailable/);
  for(const i of [1,4,7])quality[i]={height:'missing'};
  assert.throws(()=>renderFigure({...grid,quality},{kind:'contour'}),/complete/);
  assert.throws(()=>renderFigure(grid,{slice:2}),invalid);
  assert.equal(layoutFigure(grid,{kind:'distribution',sliceBy:null,x:'height'}).stats.count,18);
});

test('ordinal matrix axes and rotated surfaces preserve source values and row linkage',()=>{
  const data={...grid,axes:undefined,shape:[3,3],rows:grid.rows.slice(0,9)};
  const a=layoutFigure(data,{kind:'surface'}),b=layoutFigure(data,{kind:'surface',azimuth:119,elevation:15});
  assert.deepEqual(a.stats,b.stats);
  assert.deepEqual(a.points.map(p=>p.row),b.points.map(p=>p.row));
  assert.notEqual(a.points[0].x,b.points[0].x);
  assert.equal(a.spec.x,'axis2');assert.equal(a.spec.y,'axis1');
  assert.doesNotMatch(b.svg,/NaN|undefined|Infinity/);
});

test('vector magnitude uses both components and preserves zero, units and frames',()=>{
  const data={name:'Drift',columns:[{id:'x'},{id:'y'},{id:'u',unit:'m/s',frame:'ENU'},{id:'v',unit:'m/s',frame:'ENU'}],
    rows:[[0,0,0,0],[1,2,3,4],[0,1,0,-1]]};
  const view=layoutFigure(data,{kind:'vector'});
  assert.equal(view.stats.maxMagnitude,5);
  assert.equal(view.points.length,3);
  assert.match(view.svg,/m\/s/);
  assert.doesNotMatch(view.svg,/NaN|undefined|Infinity/);
  assert.throws(()=>renderFigure(data,{kind:'vector',u:'x'}),/matching units/);
});

test('sample covariance, rank deficiency, excluded and missing observations',()=>{
  const {stats,points}=layoutFigure(pair,{kind:'covariance',sigma:2});
  assert.equal(stats.mx,1);assert.equal(stats.my,3);
  assert.equal(stats.sx,1);assert.equal(stats.sy,3);
  assert.equal(stats.rho,1);assert.equal(stats.covariance,3);
  assert.equal(stats.missing,1);assert.equal(stats.excluded,1);
  assert.deepEqual(points.map(p=>p.row),[0,1,2]);
  const constant=layoutFigure({...pair,rows:[[0,2],[0,3]]});
  assert.equal(constant.stats.rho,null);
  assert.doesNotMatch(constant.svg,/NaN|undefined|Infinity/);
});

test('bins include lower and upper edge, selection and valid zeros',()=>{
  const view=layoutFigure(pair,{kind:'distribution',x:'a',bins:2,selection:2});
  assert.deepEqual(view.stats.bins.map(b=>b.n),[1,2]);
  assert.match(view.svg,/Row 2/);
  assert.equal(view.points[0].row,0);
  const single=layoutFigure({columns:[{id:'residual'}],rows:[[0]],shape:[1]});
  assert.equal(single.spec.kind,'distribution');
  assert.equal(single.stats.bins[0].n,1);
});

test('SVG labels are escaped and arbitrary active fields and oversized geometry fail closed',()=>{
  const text='<image href="https://invalid.example/" onerror="bad()"/>\u0001 & →';
  const svg=renderFigure({...pair,name:text},{kind:'distribution',width:640,height:440});
  assert.match(svg,/&lt;image/);assert.doesNotMatch(svg,/<image|\u0001/);
  assert.match(svg,/width="640" height="440"/);
  for(const settings of [{kind:'unknown'},{bins:1e9},{height:1e10},{levels:0},{min:1,max:1},
    {palette:'constructor'},{onclick:'bad()'},{sigma:NaN},{azimuth:Infinity},{selection:-1}]){
    assert.throws(()=>validateFigure(settings),invalid);
  }
  assert.throws(()=>renderFigure(grid,{}, {maxBytes:1024}),/budget/);
  assert.throws(()=>renderFigure(pair,{kind:'distribution',x:'absent'}),invalid);
});
