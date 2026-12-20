// Recompute from the selected Studio mission. Reference states, event times
// and cell hits are never supplied to the flight, access or coverage solvers.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {design,dynamics} from './tidewatch-studio.mjs';
import {geometry} from './tidewatch-geometry.mjs';
import {importScenario} from '../public/scenarios.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
export const ref=read(new URL('tidewatch-reference.json',import.meta.url));
export const dir=new URL('../output/Tidewatch-validation/',import.meta.url);
const vdiff=(a,b,j=0)=>Math.hypot(...[0,1,2].map(k=>a[j+k]-b[j+k]));
const peak=values=>Math.max(...values.map(Math.abs));
const rms=values=>Math.sqrt(values.reduce((sum,x)=>sum+x*x,0)/values.length);
const seconds=rows=>rows.reduce((s,[x,y])=>s+y-x,0);
export function replay(){
  const project=importScenario(readFileSync(new URL('../output/Tidewatch-advanced.json',import.meta.url),'utf8'));
  const original=design(ref.environment);
  for(const k of ['records','targets','start','end','coverageDefinitions','lab','workspace']){
    assert.deepEqual(project[k],original[k],'Stale advanced export · '+k);
  }
  return {...dynamics(project),...geometry(project,ref.footprints.map(p=>p.t))};
}

function paired(x,y,label,mapper){
  assert.equal(x.length,y.length,'Count mismatch · '+label);
  return x.map((a,i)=>mapper(a,y[i],i));
}
function intervals(rows,truth,label){
  return paired(rows,truth,label,([a,b],[c,d])=>{
    assert.ok(a<b && c<d && a>=0 && b<=172800,label);
    return {a,b,c,d,entryMs:1000*(a-c),exitMs:1000*(b-d)};
  });
}
export function compare(actual,expected=ref){
  const burns=paired(actual.burns,expected.burns,'segments',(a,b,i)=>({
    segment:['Raise apogee','Coast to apogee','Circularize'][i], t:a.t,refT:b.t,deltaUs:1e6*(a.t-b.t),
    dv:a.dv,refDv:b.dv,dvDiff:a.dv-b.dv,fuel:a.fuel,refFuel:b.fuel,fuelDiff:a.fuel-b.fuel,
    positionM:vdiff(a.pv,b.pv),velocityMps:vdiff(a.pv,b.pv,3)
  }));
  const states=paired(actual.states,expected.states,'states',(a,b,i)=>{
    assert.equal(a[0],300*i);
    assert.equal(a[0],b[0]);
    return {t:a[0],inertialM:vdiff(a,b,1),inertialMps:vdiff(a,b,4),fixedM:vdiff(a,b,7),fixedMps:vdiff(a,b,10)};
  });
  assert.deepEqual(actual.rays,expected.rays);
  const footprint=paired(actual.footprints,expected.footprints,'footprint epochs',(a,b)=>{
    assert.equal(a.t,b.t);
    const rays=paired(a.points,b.points,'intersections',(x,y,j)=>({
      t:a.t,u:actual.rays[j][0],v:actual.rays[j][1],x:x[0],y:x[1],z:x[2],
      refX:y[0],refY:y[1],refZ:y[2],differenceM:vdiff(x,y)
    }));
    return {t:a.t,rays,peakM:peak(rays.map(p=>p.differenceM))};
  });
  const access=intervals(actual.access,expected.access,'Wallops');
  const grids=paired(actual.grids,expected.grids,'grids',(a,b)=>{
    assert.equal(a.spacing,b.spacing);
    const cells=paired(a.cells,b.cells,'locations',(x,y)=>{
      assert.equal(x.latitude,y.latitude);
      assert.equal(x.longitude,y.longitude);
      return {lat:x.latitude,lon:x.longitude,windows:intervals(x.intervals,y.intervals,[x.latitude,x.longitude].join(','))};
    });
    const windows=cells.flatMap(c=>c.windows);
    return {spacing:a.spacing,cells,areaPct:a.areaPct,refAreaPct:b.areaPct,
      hits:cells.filter(c=>c.windows.length).length,count:windows.length,
      maxMs:peak(windows.flatMap(r=>[r.entryMs,r.exitMs])),shortest:Math.min(...windows.map(r=>r.d-r.c))};
  });
  const distances=footprint.flatMap(f=>f.rays.map(r=>r.differenceM));
  const summary={
    maxDvMps:peak(burns.map(b=>b.dvDiff)),maxFuelKg:peak(burns.map(b=>b.fuelDiff)),maxTimeUs:peak(burns.map(b=>b.deltaUs)),
    maxBurnM:peak(burns.map(b=>b.positionM)),maxBurnMps:peak(burns.map(b=>b.velocityMps)),
    maxM:peak(states.map(s=>s.inertialM)),maxMps:peak(states.map(s=>s.inertialMps)),
    maxItrfM:peak(states.map(s=>s.fixedM)),maxItrfMps:peak(states.map(s=>s.fixedMps)),
    footprintSamples:distances.length,footprintMaxM:peak(distances),footprintRmsM:rms(distances),
    passes:access.length,visibleS:seconds(actual.access),refVisibleS:seconds(expected.access),
    maxAccessMs:peak(access.flatMap(r=>[r.entryMs,r.exitMs])),
    grids:grids.map(({cells,...rest})=>({...rest,locations:cells.length}))
  };
  return {summary,burns,states,footprint,access,grids};
}

export function check({summary:s,burns,states,footprint}){
  assert.equal(burns.length,3);
  assert.equal(states.length,577);
  assert.equal(footprint.length,108);
  assert.equal(s.footprintSamples,3564);
  assert.equal(s.passes,6);
  assert.deepEqual(s.grids.map(g=>[g.locations,g.hits,g.count]),[[120,105,167],[480,421,663]]);
  // Numerical regression bounds for this single matched-force comparison.
  // Guard burn speed tightly enough to catch misuse of moving TEME velocity.
  for(const [field,limit] of Object.entries({maxDvMps:1e-6,maxFuelKg:1e-7,maxTimeUs:5,maxBurnM:.04,
    maxBurnMps:.00005,maxM:.025,maxMps:.00005,maxItrfM:.025,maxItrfMps:.00005,
    footprintMaxM:.03,maxAccessMs:1.01})){
    assert.ok(s[field]>=0&&s[field]<limit,field+' '+s[field]+' exceeds '+limit);
  }
  for(const g of s.grids){
    assert.ok(g.maxMs<1.01);
    assert.ok(Math.abs(g.areaPct-g.refAreaPct)<1e-8);
  }
}

export function exportFiles(data){
  mkdirSync(dir,{recursive:true});
  function save(name,rows){
    // All labels here are fixed, all other columns are numeric.
    const keys=Object.keys(rows[0]);
    writeFileSync(new URL(name+'.csv',dir),[keys,...rows.map(r=>keys.map(k=>r[k]))].map(r=>r.join(',')).join('\r\n')+'\r\n');
  }
  save('maneuvers',data.burns);
  save('states',data.states);
  save('footprints',data.footprint.flatMap(f=>f.rays));
  save('wallops',data.access);
  save('coverage',data.grids.flatMap(g=>g.cells.flatMap(c=>c.windows.map(w=>({spacing:g.spacing,lat:c.lat,lon:c.lon,...w})))));
  save('locations',data.grids.flatMap(g=>g.cells.map(c=>({spacing:g.spacing,lat:c.lat,lon:c.lon,contacts:c.windows.length,
    seconds:c.windows.reduce((a,w)=>a+w.b-w.a,0),refSeconds:c.windows.reduce((a,w)=>a+w.d-w.c,0)}))));
  writeFileSync(new URL('summary.json',dir),JSON.stringify(data.summary,null,2)+'\n');
  const template=readFileSync(new URL('tidewatch-template.html',import.meta.url),'utf8');
  // Keep the offline report small. Individual ray coordinates are available in the CSV.
  const view={...data,footprint:data.footprint.map(({t,peakM})=>({t,peakM}))};
  const image=readFileSync(new URL('../Tidewatch-advanced-footprint.jpg',dir)).toString('base64');
  writeFileSync(new URL('index.html',dir),template.replace('/*MEASUREMENTS*/',JSON.stringify(view))
    .replace('FOOTPRINT_PREVIEW','data:image/jpeg;base64,'+image));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const data=compare(replay());
  console.log(JSON.stringify(data.summary,null,2));
  check(data);
  exportFiles(data);
}
