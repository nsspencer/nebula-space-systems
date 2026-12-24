import test from 'node:test';
import assert from 'node:assert/strict';
import {reportMapSchema,resolveReportMap,reportMapData} from '../public/report-map.mjs';
import {transformReport} from '../public/report-transform.mjs';
import {globalGridIndex} from '../public/region-map.mjs';
const col=(id,unit)=>({id,unit,type:'number'});
const columns=[col('latitude','deg'),col('longitude','deg'),col('heightKm','km'),col('coverage','%')];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,JSON.stringify([a,b]));

test('map settings resolve projected IDs, typed coordinates, default selection, signed ranges and stable units',()=>{
  const schema=reportMapSchema();
  const first=resolveReportMap(columns,schema.examples[0]);
  assert.equal(first.height,'heightKm');
  assert.equal(first.unit,'%');
  assert.equal(resolveReportMap(columns,{}).value,'coverage');
  const renamed=columns.map((c,i)=>({...c,id:'alias'+i,sourceColumn:c.id}));
  assert.equal(resolveReportMap(renamed).longitude,'alias1');
  const spec=resolveReportMap(columns,{range:'symmetric',unit:'fraction'});
  const data=reportMapData(columns,spec);
  data.append({rows:[{latitude:1,longitude:240,heightKm:0,coverage:-25},{latitude:1,longitude:0,heightKm:1,coverage:50}]});
  const {sites,scale}=data.frame();
  assert.equal(sites[0].longitude,-120);
  assert.equal(sites[0].value,-.25);
  assert.equal(scale.low,-.5);assert.equal(scale.high,.5);
  assert.equal(scale.color(0),spec.colors[2]);
  assert.equal(scale.color(.9),spec.colors[4]);
  data.restyle(first.unit===spec.unit?first:{...first,unit:spec.unit});
  assert.equal(data.frame().scale.high,100);
  assert.throws(()=>data.restyle(first),/Reload rows/);
});

test('stable row identity survives sort, projection, radians, dateline wrap, height changes and indexed overview',async()=>{
  const rows=[];
  for(const lat of [-45,45])for(const lon of [-135,-45,45,135])
    rows.push({latitude:lat,longitude:lon<0?lon+360:lon,heightKm:2,coverage:rows.length});
  const spec={version:1,sort:[{column:'coverage',direction:'desc'}],select:[
    {column:'latitude',as:'phi',unit:'rad'},{column:'longitude',as:'lambda',unit:'rad'},
    {column:'heightKm',as:'alt',unit:'m'},{column:'coverage',as:'v',unit:'fraction'}]};
  const pages=await Array.fromAsync(transformReport([{id:'input',revision:'r',columns,rows}],spec,{pageSize:3}));
  const map=reportMapData(pages[0].columns,{unit:'%'});
  for(const page of pages)map.append(page);
  const frame=map.frame();
  near(frame.sites[0].value,7);
  assert.equal(frame.cells.length,8);
  assert.equal(frame.targets.length,0);
  const raster=globalGridIndex(frame.cells);
  for(let i=0;i<rows.length;i++){
    const p=raster.at(rows[i].longitude,rows[i].latitude);
    near(p.latitude,rows[i].latitude);near(p.heightKm,2);near(p.value,i);
    assert.equal(p.offset,rows.length-1-i);
  }
  const sparse=reportMapData(pages[0].columns,{});
  sparse.append(pages[0]);
  assert.equal(sparse.frame().targets.length,3);
  assert.throws(()=>sparse.append(pages[2]),/changed/);
});

test('time follows nearest sampled epoch with earlier ties and fixed palette across frames',()=>{
  const timed=[...columns,{id:'time',type:'time'},{id:'name',type:'text'}];
  const data=reportMapData(timed,{clock:true,label:'name',levelKm:0});
  data.append({rows:[
    {time:20,latitude:0,longitude:0,heightKm:0,coverage:100,name:'late'},
    {time:0,latitude:0,longitude:0,heightKm:0,coverage:20,name:'early'},
    {time:10,latitude:1,longitude:0,heightKm:10,coverage:1000,name:'other'},
    {time:null,latitude:1,longitude:0,heightKm:0,coverage:1000,name:'untimed'}]});
  const early=data.frame(10),late=data.frame(11);
  assert.equal(early.epoch,0);assert.equal(late.epoch,20);
  assert.equal(early.sites[0].label,'early');assert.equal(early.sites[0].offset,1);
  assert.equal(data.epochAt(80),20);assert.equal(data.epochAt(-9),0);
  assert.equal(early.other,1);assert.equal(early.invalid,1);
  assert.equal(early.scale.high,100);assert.equal(late.scale.low,20);
});

test('missing and excluded samples have no assigned colors, invalid locations are counted, poles and zero remain valid',()=>{
  const data=reportMapData(columns,{height:'',shape:'cells',widthDeg:10,heightDeg:15});
  data.append({rows:[[90,180,0],[-90,-180,1],[5,0,null],[null,10,42],[92,10,42],[0,9999,42]].map(([latitude,longitude,coverage])=>
    ({latitude,longitude,coverage})),quality:[{},{coverage:'excluded'}]});
  const {cells,scale,invalid}=data.frame();
  assert.equal(cells.length,3);assert.equal(invalid,3);
  assert.equal(scale.valid,1);assert.equal(scale.excluded,1);assert.equal(scale.missing,1);
  assert.equal(cells[0].north,90);assert.equal(cells[1].south,-90);assert.equal(cells[0].longitude,-180);
  assert.equal(scale.color(0),scale.colors[2]);assert.equal(scale.color(null),null);
  assert.equal(cells[1].quality,'excluded');assert.equal(cells[2].quality,'missing');
});

test('invalid map definitions fail with structured recovery guidance',()=>{
  for(const style of [{value:'no'}, {latitude:'coverage'}, {longitude:'latitude'}, {height:'coverage'},
    {time:'latitude'}, {clock:true}, {label:'bad'}, {range:'fixed',minimum:0,maximum:0}, {minimum:0},
    {colors:['red']}, {globe:1}, {unit:'m'}, {digits:30}, {shape:'cells'}, {shape:'cells',widthDeg:0,heightDeg:1},
    {levelKm:Infinity}, {shape:'unknown'}, {unexpected:'bad'}]){
    assert.throws(()=>resolveReportMap(columns,style),e=>e.code==='INVALID_REPORT_MAP'&&e.path.startsWith('view.map')&&!!e.hint,JSON.stringify(style));
  }
});

const timeseries=[...columns,{id:'acquired',type:'time',unit:'ms'}];
const sample=(acquired,longitude,coverage,heightKm=0)=>({acquired,latitude:15,longitude,heightKm,coverage});
test('temporal map aligns reordered rows and longitude wrap, retains source rows, and propagates independent masks',()=>{
  const style={clock:true,interpolation:'linear',gapSeconds:2};
  const model=reportMapData(timeseries,style);
  assert.equal(model.settings.time,'acquired');
  model.append({rows:[sample(2000,90,100),sample(0,-180,0),sample(0,90,45)],quality:[{},{},{coverage:'excluded'}]});
  model.append({rows:[sample(2000,180,40),sample(2000,30,null),sample(0,30,40),sample(2000,14,8)]});
  const start=model.frame(0),middle=model.frame(500),end=model.frame(2000);
  assert.equal(start.sites.length,3);assert.equal(end.sites.length,4);
  assert.equal(middle.sites.length,4);assert.equal(middle.fraction,.25);
  const [blend,excluded,missing,unmatched]=middle.sites;
  assert.equal(blend.longitude,-180);assert.equal(blend.value,10);
  assert.equal(blend.offset,1);assert.equal(blend.nextOffset,3);
  assert.equal(blend.sourceTime,0);assert.equal(blend.nextTime,2000);
  assert.equal(excluded.quality,'excluded');assert.equal(excluded.value,null);
  assert.equal(missing.quality,'missing');assert.equal(unmatched.quality,'missing');
  assert.equal(start.sites[0].value,0);assert.equal(end.sites[0].value,100);
  assert.equal(model.frame(1500).sites[0].value,30);
  assert.equal(middle.sites[0].value,10,'previous frame remains inspectable');
  assert.equal(start.scale,middle.scale);assert.equal(start.scale,end.scale);
  assert.equal(model.frame(-1).sites.length,0);assert.equal(model.frame(2001).sites.length,0);
  model.restyle({...style,gapSeconds:1});
  assert.equal(model.frame(500).sites.length,0);
  assert.equal(model.frame(2000).sites.length,4);
});

test('pin, step and hold select independent epochs without rebuilding or extrapolating into the past',()=>{
  const model=reportMapData(timeseries,{atMs:0,interpolation:'linear'});
  model.append({rows:[sample(2000,0,10),sample(0,0,0)]});
  assert.equal(model.epochAt(1234),0);
  assert.equal(model.stepAt(0,-1),undefined);assert.equal(model.stepAt(2000,1),undefined);
  assert.equal(model.stepAt(0,1),2000);assert.equal(model.stepAt(2000,-1),0);
  assert.equal(model.stepAt(400,1),2000);assert.equal(model.stepAt(400,-1),0);
  model.restyle({atMs:400,interpolation:'linear'});
  assert.equal(model.frame(8500).sites[0].value,2);
  model.restyle({clock:true,interpolation:'previous',gapSeconds:1.5});
  assert.equal(model.epochAt(-1),undefined);assert.equal(model.epochAt(1500),0);
  assert.equal(model.epochAt(1501),undefined);assert.equal(model.epochAt(2200),2000);
  model.restyle({clock:true,interpolation:'nearest',gapSeconds:.5});
  assert.equal(model.epochAt(500),0);assert.equal(model.epochAt(600),undefined);
  assert.equal(model.epochAt(1500),2000);
  for(const bad of [{clock:true,atMs:0},{interpolation:'previous'},{atMs:1.2},{atMs:0,gapSeconds:0},
    {clock:true,interpolation:'spline'},{atMs:-8640000000000001}])
    assert.throws(()=>resolveReportMap(timeseries,bad),{code:'INVALID_REPORT_MAP'});
});

test('linear interpolation does not bridge altitude changes or ambiguous duplicate measurements',()=>{
  const model=reportMapData(timeseries,{clock:true,interpolation:'linear'});
  model.append({rows:[sample(0,0,2),sample(0,0,3),sample(1000,0,4),sample(0,30,1),sample(1000,30,8,1)]});
  const {sites}=model.frame(500);
  assert.equal(sites.length,3);
  assert.ok(sites.every(p=>p.value===null&&p.quality==='missing'));
});
