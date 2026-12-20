import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import * as astro from 'astronomy-engine';
import {measureSuite,signedRTN} from '../public/validation-compute.mjs';
import {localSha256,readReferences} from '../public/validation-worker.mjs';
import {all,DIGEST,presets,score,defaults,settings,profileFile,importProfile,summarize,newRun,checkInventory} from '../public/validation-store.mjs';
import {buildBundle,sha256} from '../validation/build-dashboard.mjs';

const json=readFileSync(new URL('../public/validation-bundle.json',import.meta.url),'utf8').trim();
const data=JSON.parse(json);
const runFor=async(selected,ref=data)=>{
  const r=newRun({...defaults(),selected},'Test');
  for(const key of selected)r.rows.push(...await measureSuite(key,ref,lib,astro));
  return r;
};
test('frozen pack matches generator and raw source hashes, in HTTP and secure contexts',async()=>{
  assert.equal(sha256(json),DIGEST);
  assert.equal(sha256(JSON.stringify(buildBundle())),DIGEST);
  const bytes=s=>new TextEncoder().encode(s);
  for(const text of ['', 'abc','µ · é'.repeat(103),json])assert.equal(localSha256(bytes(text)),sha256(text));
  const loaded=await readReferences(json);
  assert.equal(loaded.arcs.length,66);
  assert.equal(loaded.cases.runs.length,19);
  assert.equal(loaded.frames.source,'ERFA 2.0.1');
  await assert.rejects(readReferences(json+'1'),/checksum/);
});
test('engine checks actual controls including ERFA state, solar lighting, detuned receiver, spectral bins, losses and vehicle dynamics',async()=>{
  const r=await runFor(presets.quick);
  const verdict=score(r,defaults());
  assert.equal(verdict.status,'pass');
  assert.equal(verdict.missing.length,0);
  for(const key of r.selected)checkInventory(key,r.rows.filter(row=>row.suite===key));
  const subset=r.rows.filter(row=>row.suite==='frames');
  assert.throws(()=>checkInventory('frames',subset.slice(1)),/metrics/);
  assert.throws(()=>checkInventory('frames',subset.map(m=>({...m,count:0}))),/samples/);
  assert.ok(subset.every(m=>m.median>=0&&m.median<=m.peak));
  const find=id=>r.rows.find(q=>q.id===id);
  assert.equal(find('frames.position').count,30);
  assert.equal(find('radio.bins').count,320);
  assert.equal(find('geometry.light').count,122);
  assert.equal(find('geometry.sgp4').count,1);
  assert.equal(find('atmosphere.gas').count,11);
  assert.equal(find('systems.energy').count,13);
  assert.equal(find('systems.fuel').count,13);
  for(const key of ['thermal','rotation','aging'])assert.equal(find('systems.'+key).count,13);
  const altered=structuredClone(data);
  altered.frames.cases[0].states.gcrf[1]+=.02;
  altered.radio.samples[0].binsDbw[0]+=.1;
  altered.radio.samples[0].active=!altered.radio.samples[0].active;
  altered.standard.blue.lighting.eclipse[0][0]+=2000;
  const errors=score(await runFor(['frames','geometry','radio'],altered),defaults());
  assert.equal(errors.status,'fail');
  assert.deepEqual(errors.rows.filter(r=>r.status==='fail').map(r=>r.id).sort(),
    ['frames.position','geometry.light','radio.bins','radio.shape']);
  assert.ok(errors.rows.find(r=>r.id==='frames.position').peak>19.9);
  altered.frames.cases[0].states.gcrf[1]=null;
  await assert.rejects(runFor(['frames'],altered),/Invalid vector/);
});
test('gate records absolute overrides separately from the pinned relative comparison and handles incomplete runs',async()=>{
  const r=await runFor(['frames']);
  const baseline=summarize(r),model=baseline.rows.find(m=>m.id==='frames.position');
  assert.ok(!model.points);
  let result=score(r,{...defaults(),limits:{[model.id]:0}},baseline);
  assert.equal(result.status,'fail');
  assert.ok(result.rows.find(m=>m.id===model.id).over>=1);
  assert.equal(result.matched,0);
  baseline.id='pinned';
  model.peak=0;
  result=score(r,{...defaults(),allowancePct:1},baseline);
  assert.equal(result.status,'regression');
  assert.equal(result.matched,3);
  assert.equal(score(r,{...defaults(),regress:false},baseline).status,'pass');
  assert.equal(score(r,{...defaults(),allowancePct:100},baseline).status,'pass');
  assert.equal(score(r,defaults(),{...baseline,reference:'old'}).matched,0);
  assert.equal(score({...r,selected:all},defaults()).status,'missing');
  assert.equal(score({...r,cancelled:true},defaults()).status,'missing');
  assert.equal(score({...r,errors:[{message:'No data'}]},defaults()).status,'missing');
});
test('settings import is bounded, versioned, opt-in only and cannot relax identity constraints',()=>{
  const manual=defaults(),automatic={...manual,auto:'repeat',limits:{'frames.position':0}};
  assert.deepEqual(importProfile(profileFile(automatic)),{...automatic,auto:'off'});
  assert.equal(importProfile(JSON.stringify(automatic)).auto,'off');
  for(const change of [{selected:[]},{selected:['typo']},{keep:200},{minutes:0},{reference:'fake'},{limits:{'frames.shape':2}},
    {limits:{'low.day1':-1}},{limits:{'frames.position':NaN}},{limits:{'frames.unknown':99}},{allowancePct:Infinity}]){
    assert.throws(()=>settings({...manual,...change}));
  }
});
test('real forecast error stays distinct from change in the archived software result',async()=>{
  const ref=structuredClone(data),arc=ref.arcs.find(a=>a.spec.name==='G03');
  ref.arcs=[arc];
  const r=await runFor(['gnss'],ref);
  const v=score(r,defaults());
  assert.equal(v.status,'pass');
  assert.equal(v.state.observed,13);
  for(const day of [1,3,7]){
    const point=key=>v.rows.find(m=>m.id==='gnss.day'+day+key).points[0];
    const signed=[0,1,2].map(i=>point('rtn'+i)[1]);
    assert.ok(Math.abs(Math.hypot(...signed)-point('')[3])<1e-7);
  }
  const observed=v.rows.find(m=>m.id==='gnss.day7');
  const drift=v.rows.find(m=>m.id==='gnss.drift');
  assert.ok(observed.peak>10);
  assert.ok(drift.peak<.05);
  assert.equal(observed.status,'observed');
  const scored=score(r,{...defaults(),limits:{'gnss.day7':1}});
  assert.equal(scored.status,'fail');
  assert.equal(scored.rows.find(m=>m.id==='gnss.day7').over,1);
  ref.arcs[0].truth[24][0]+=1000;
  const changed=score(await runFor(['gnss'],ref),defaults());
  assert.equal(changed.status,'fail');
  assert.ok(changed.rows.find(r=>r.id==='gnss.drift').peak>100);
});
test('grid and parameter studies use all independent cells and alternatives',async()=>{
  const r=await runFor(['mapping']);
  assert.equal(score(r,defaults()).status,'pass');
  assert.equal(r.rows.find(m=>m.id==='mapping.duration').count,9);
  assert.equal(r.rows.find(m=>m.id==='mapping.coverage').count,56);
});
test('reference RTN keeps signs, including retrograde motion, and rejects a singular plane',()=>{
  assert.deepEqual(signedRTN([9,2,-1],[10,0,0],[1,2,0]),[-1,2,-1]);
  assert.deepEqual(signedRTN([9,2,-1],[10,0,0],[1,-2,0]),[-1,-2,1]);
  assert.throws(()=>signedRTN([9,2,-1],[10,0,0],[1,0,0]),/RTN/);
});
test('four held-out Orekit arcs exercise signed crossing timing and both solver refinements',async()=>{
  const run=await runFor(['envelopes']);
  checkInventory('envelopes',run.rows);
  const result=score(run,defaults());
  assert.equal(result.status,'pass');
  assert.equal(result.checks,156);
  for(const d of [1,3,7]){
    const field=k=>run.rows.find(r=>r.id==='envelopes.day'+d+k);
    assert.deepEqual(field('position').points.map(p=>p[0].split(' · ')[0]),['LEO','HEO','MEO','GEO']);
    for(const [i,p] of field('position').points.entries()){
      const signed=[0,1,2].map(j=>field('rtn'+j).points[i][1]);
      assert.ok(Math.abs(Math.hypot(...signed)-p[3])<1e-8);
    }
  }
  assert.equal(score(run,{...defaults(),limits:{'envelopes.day7position':0}}).status,'fail');
  const broken=structuredClone(data);
  broken.accuracy.oracle.runs.LEO.pop();
  await assert.rejects(runFor(['envelopes'],broken),/horizon/);
  const ref=structuredClone(data);
  ref.accuracy.oracle.runs.LEO[1].event.bounds=[1,2];
  await assert.rejects(runFor(['envelopes'],ref),/bracket/);
});
test('repeat uses visible Studio tabs, skips busy workers, survives unavailable storage and stops on opt out',async()=>{
  const {controller}=await import('../public/validation-store.mjs?test-schedule');
  const actual=await runFor(['frames']);
  const ctx={root:{hidden:false}};
  let scheduled,launches=0,last;
  const previous={};
  const replace=(name,value)=>{
    previous[name]=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
  };
  try{
    replace('document',{hidden:false});
    replace('localStorage',{getItem:()=>null,setItem:()=>{throw Error('unavailable');}});
    replace('indexedDB',undefined);
    replace('setTimeout',(callback,ms)=>scheduled={callback,ms});
    replace('clearTimeout',id=>{if(scheduled===id)scheduled=null;});
    replace('Worker',class{
      constructor(){last=this;launches++;}
      terminate(){this.finished=true;}
      postMessage(data){this.sent=data;}
    });
    const service=controller(ctx);
    await service.startMonitor(ctx);
    assert.equal(launches,0);
    service.apply({...defaults(),selected:['frames'],auto:'repeat',minutes:5,keep:1});
    await service.startMonitor(ctx);
    assert.equal(launches,1);
    assert.deepEqual(last.sent,{selected:['frames']});
    await service.run();
    assert.equal(launches,1);
    assert.throws(()=>service.apply(defaults()),/Stop|stop/);
    const next=()=>new Promise(resolve=>{
      const off=service.subscribe(k=>{if(k==='finish'){off();resolve();}});
    });
    let completed=next();
    last.onmessage({data:{kind:'result',rows:actual.rows,suite:'frames',ms:1}});
    last.onmessage({data:{kind:'done'}});
    await completed;
    assert.equal(last.finished,true);
    assert.equal(service.latest.status,'pass');
    assert.match(service.issue,/storage unavailable/i);
    assert.equal(scheduled.ms,300000);
    document.hidden=true;scheduled.callback();
    assert.equal(launches,1);
    document.hidden=false;ctx.root.hidden=true;scheduled.callback();
    assert.equal(launches,1);
    ctx.root.hidden=false;scheduled.callback();await Promise.resolve();
    assert.equal(launches,2);
    assert.equal(service.job.origin,'Interval');
    completed=next();service.cancel();await completed;
    assert.equal(service.latest.status,'missing');
    assert.equal(service.history.length,1);
    assert.throws(()=>service.setBaseline(service.latest),/incomplete/);
    service.apply(defaults());
    assert.equal(scheduled,null);
  }finally{
    for(const [name,descriptor] of Object.entries(previous)){
      if(descriptor)Object.defineProperty(globalThis,name,descriptor);
      else delete globalThis[name];
    }
  }
});
