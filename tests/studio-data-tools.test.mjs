import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {rfLab} from '../examples/rf-lab.mjs';
import {rfPaths} from '../public/rf-paths.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {objectRows,propertyRows,propertyPage,timelineRows,sampleRadio,radioEstimate,radioCSV} from '../public/studio-data-tools.mjs';

test('directory and applied properties preserve types, dependencies, times and coordinates',()=>{
  const g=buildGraph(rfLab()),items=[...g.items.values()];
  const records=objectRows(g,items);
  assert.equal(records.length,items.length+1);
  for(const row of records.slice(1)){
    assert.equal(row[6],g.inputs.get(row[2])?.length??0);
    assert.equal(row[7],g.users.get(row[2])?.length??0);
  }
  const point=items.find(n=>n.point);
  const coords=propertyRows(g,[point],{search:'latitude deg'});
  assert.equal(coords.length,2);
  assert.equal(coords[1][5],point.point.latitude);
  const sat=items.find(n=>n.record);
  const epoch=propertyRows(g,[sat]).find(r=>r[3]==='epoch');
  assert.equal(epoch[5],new Date(sat.record[2]).toISOString());
  assert.equal(epoch[6],'UTC');
});

test('wide property columns distinguish duplicate names, missing settings and zero',()=>{
  const graph={items:new Map([['a',{name:'Receiver Azure'}]])};
  const one={name:'Unit',id:'1',effective:{path:{gainDb:0,receiver:'a'}}};
  const two={name:'Unit',id:'2',effective:{path:{gainDb:2},flag:false}};
  const [header,gain,,flag]=propertyRows(graph,[one,two],{compare:true});
  assert.deepEqual(header.slice(3),['Unit (1)','Unit (2)']);
  assert.deepEqual(gain.slice(3),[0,2]);
  assert.deepEqual(flag.slice(3),[null,false]);
  assert.equal(propertyRows(graph,[one],{search:'receiver azure'})[1][7],'Receiver Azure');
});

test('timeline clips at the requested viewport, keeping original numbering and rejecting incomplete lanes',()=>{
  const g={items:new Map([['y',{name:'Service'}]])};
  const lane={id:'y',eventStep:.5,data:{yes:[{start:0,end:500},{start:1000,end:3500},{start:4000,end:6000}]}};
  const [,row,...others]=timelineRows([lane],g,1700,4000);
  assert.equal(others.length,0);
  assert.equal(row[2],2);
  assert.deepEqual(row.slice(5),[1.8,true,.5]);
  assert.throws(()=>timelineRows([{id:'y'}],g),/finish computing/);
});

test('RF histories align all links and clocks, derive light time in ms and respect endpoint cadence',()=>{
  const p=rfLab(),paths=rfPaths(p),t=(p.start+p.end)/2;
  const [keys,...rows]=sampleRadio(paths,t,t+1200,500,lib);
  assert.equal(rows.length,3*paths.length);
  assert.deepEqual(rows.slice(0,paths.length).map(r=>r[2]),paths.map(path=>path.id));
  assert.equal(rows.at(-1)[0],new Date(t+1000).toISOString());
  assert.ok(Date.parse(rows[0][3])<Date.parse(rows[0][4]));
  assert.ok(Math.abs(rows[0][keys.indexOf('Range')]-600)<.01);
  assert.ok(Math.abs(rows[0][keys.indexOf('Applied light time')]-600000/299792.458)<.0001);
  assert.ok(Number.isFinite(rows[0][keys.indexOf('In-band C/(N+I)')]));
  assert.equal(sampleRadio(paths,t,t,1,lib).length,1+paths.length);
  const estimate=radioEstimate(paths.length,t,t+50000,1);
  assert.equal(estimate.rows,50001*paths.length);
  assert.ok(estimate.formatMiB>estimate.csvMiB);
  assert.throws(()=>sampleRadio(paths,t,t,0,lib),/positive/);
});

test('streamed history bounds CSV blocks and preserves provenance and the final row',()=>{
  const p=rfLab(),[path]=rfPaths(p),t=(p.start+p.end)/2;
  const parts=[...radioCSV({revision:'rev'},[path],t,t+1024,1,lib)];
  assert.equal(parts.length,4);
  assert.equal(JSON.parse(parts[0].split('\r\n')[0].replace(/^# Nebula Space Systems /,'')).run.revision,'rev');
  assert.deepEqual(parts.slice(1).map(text=>text.split('\r\n').length-1),[512,512,1]);
  assert.ok(parts.at(-1).startsWith(new Date(t+1024).toISOString()));
});

test('paged property exports match Studio values, references and effective path profiles',()=>{
  const p=rfLab(),g=buildGraph(p),all=[...g.items.values()];
  for(const selection of [{view:'dependencies'},{view:'objects'},{view:'profiles',layout:'wide'},
    {view:'properties',scope:'hardware',layout:'wide'},{view:'properties',scope:'links'},{view:'scenario'}]){
    const full=propertyPage(p,g,selection,0,Number.MAX_SAFE_INTEGER);
    assert.ok(full.total>0,JSON.stringify(selection));
    const chunk=Math.ceil(full.total/4),rows=[];
    let at=0;
    do{
      const next=propertyPage(p,g,selection,at,chunk);
      assert.deepEqual(next.rows[0],full.rows[0]);
      rows.push(...next.rows.slice(1));
      at=next.next;
    }while(at!==null);
    assert.deepEqual(rows,full.rows.slice(1));
    if(selection.view==='objects')assert.deepEqual(full.rows,objectRows(g,all));
    if(selection.view==='profiles')assert.deepEqual(full.rows,propertyRows(g,rfPaths(p).map(path=>({
      id:path.id,name:path.name,type:'RF link',effective:path.profile})),{compare:true}));
  }
});

test('large results can be read past 200,000 scalar values without retaining earlier rows',()=>{
  const page={offset:200000,size:2};
  const item={name:'Synthetic',id:'example',type:'data',effective:{v:new Float64Array(200003)}};
  item.effective.v[200001]=9;
  const rows=propertyRows({items:new Map()},[item],{page});
  assert.equal(page.total,200003);
  assert.equal(rows.length,3);
  assert.equal(rows[2][3],'v[200001]');
  assert.equal(rows[2][5],9);
});
