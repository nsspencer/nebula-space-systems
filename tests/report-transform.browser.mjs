// Exercise the real browser worker and IndexedDB rather than a JavaScript
// replacement. The fixture serves only worker entry code. No mission data
// leaves the worker except final test counters.
import {chromium} from 'playwright-core';
import {launchOptions} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

async function exercise(){
  const {transformReport}=await import('/report-transform.mjs');
  const check=(v,message)=>{if(!v)throw Error(message);};
  const temporary=async()=> (await indexedDB.databases()).filter(db=>db.name.startsWith('orbital-report-sort-')).length;
  const source=(n,broken=false)=>({
    id:'raw',revision:'fixed-'+n,columns:[{id:'i'},{id:'a'},{id:'b'},{id:'x',unit:'km'}],
    *rows(){
      for(let i=0;i<n;i++)yield [i,i%613,i%3,broken&&i===n-1?'invalid':i%7===0?null:i%19];
    }
  });
  const abandoned=await temporary();
  check(abandoned===1,'Expected the forcibly terminated worker to leave one temporary run.');
  const start=performance.now(),runRows=1024,pageSize=173,n=100003;
  const progress={};
  const options={pageSize,runRows,onProgress:p=>{progress[p.stage]=p;}};
  const byGroup={version:1,
    derive:[{id:'distance',unit:'m',formula:'a+a',refs:{a:'x'}}],
    groupBy:['a','b'],aggregates:[
      {id:'n',op:'count'},{id:'sum',op:'sum',column:'distance'},{id:'missing',op:'missing',column:'x'},
      {id:'first',op:'first',column:'i'},{id:'last',op:'last',column:'i'}
    ],sort:[{column:'a',direction:'desc'},{column:'b'}]};
  let groups=0,pages=0;
  for await(const page of transformReport([source(n)],byGroup,options)){
    check(page.offset===groups&&page.rows.length<=pageSize,'Incorrect output cursor.');
    for(const row of page.rows){
      check(row.a===612-Math.floor(groups/3)&&row.b===groups%3,'Wrong group sort.');
      let index=row.a,count=0,missing=0,total=0;
      while(index%3!==row.b)index+=613;
      const first=index;
      for(;index<n;index+=613*3){
        count++;
        if(index%7===0)missing++;
        else total+=2000*(index%19);
      }
      check(row.n===count&&row.missing===missing&&row.sum===total,'Incorrect aggregation.');
      check(row.first===first&&row.last===index-613*3,'Group order changed.');
      groups++;
    }
    check(page.next===null?page.total===groups:page.next===groups,'Wrong next page cursor.');
    pages++;
  }
  check(groups===613*3,'Missing groups.');
  check(progress.group?.runs===Math.ceil(n/runRows)&&progress.sort?.runs===2,'External sort not exercised.');
  check((await temporary())===0,'Temporary storage remained after group sort.');
  const groupMs=Math.round(performance.now()-start);
  const order={version:1,sort:[{column:'b'}],select:[{column:'i'},{column:'b'}]};
  const m=32771;
  let ordered=0,expected=0;
  for await(const page of transformReport([source(m)],order,{runRows:777,pageSize:111})){
    for(const row of page.rows){
      check(row.i===expected&&row.b===expected%3,'Lost stable order across unequal sort runs.');
      expected+=3;
      if(expected>=m)expected=expected%3+1;
      ordered++;
    }
  }
  check(ordered===m,'Missing records.');
  check((await temporary())===0,'Temporary storage remained after sort.');
  let aborted=false,error=false;
  const cancellation=new AbortController();
  try{
    for await(const _ of transformReport([source(4096)],order,{runRows:128,signal:cancellation.signal,
      onProgress:p=>{if(p.runs===3)cancellation.abort();}}))throw Error('Output delivered after cancellation.');
  }catch(e){aborted=e.name==='AbortError';}
  check(aborted&&(await temporary())===0,'Cancellation did not clean up.');
  try{
    for await(const _ of transformReport([source(1024,true)],order,{runRows:128}))throw Error('Malformed input was accepted.');
  }catch(e){error=e.message.includes('expects number');}
  check(error&&(await temporary())===0,'Validation error did not clean up.');
  for await(const page of transformReport([source(2048)],order,{runRows:128,pageSize:50})){
    check((await temporary())===1,'Expected an active temporary database while consuming.');
    break;
  }
  const leftover=await temporary();
  check(!leftover,'Closing output iterator did not clean up.');
  return {worker:typeof document==='undefined',abandoned,n,groups,pages,runRows,pageSize,sortRuns:progress.group.runs,
    groupMs,ordered,aborted,error,earlyClose:true,leftover,elapsedMs:Math.round(performance.now()-start)};
}

const app=await start({host:'127.0.0.1',port:0,offline:true});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage({serviceWorkers:'block'});
  const suspicious=[];
  page.on('request',request=>{
    if(request.method()!=='GET'||!request.url().startsWith(app.url+'/'))suspicious.push(request.url());
  });
  await page.route('**/report-exercise.mjs',route=>route.fulfill({
    contentType:'text/javascript',
    body:'('+exercise.toString()+')().then(postMessage.bind(self),e=>postMessage({errorDetail:e.stack}));'
  }));
  await page.route('**/report-interrupt.mjs',route=>route.fulfill({
    contentType:'text/javascript',
    body:"import {transformReport} from '/report-transform.mjs';" +
      "const s={id:'source',revision:'1',columns:[{id:'x'}],rows:[[1],[3],[4],[2]]};"+
      "for await(const page of transformReport([s],{version:1,sort:[{column:'x'}]},{runRows:2,pageSize:1})){"+
      "postMessage('started');await new Promise(()=>{});}"
  }));
  await page.goto(app.url+'/report-transform.mjs');
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const worker=new Worker('/report-interrupt.mjs',{type:'module'});
    worker.onerror=e=>reject(Error(e.message));
    worker.onmessage=()=>{worker.terminate();resolve();};
  }));
  const evidence=await page.evaluate(()=>new Promise((resolve,reject)=>{
    const worker=new Worker('/report-exercise.mjs',{type:'module'});
    worker.onerror=e=>reject(Error(e.message));
    worker.onmessage=event=>{worker.terminate();resolve(event.data);};
  }));
  assert.ok(!evidence.errorDetail,evidence.errorDetail);
  assert.equal(evidence.worker,true);
  assert.deepEqual(suspicious,[]);
  const result={date:new Date().toISOString(),browser:browser.version(),...evidence};
  await mkdir('output/Report-transforms',{recursive:true});
  await writeFile('output/Report-transforms/worker.json',JSON.stringify(result,null,2)+'\n');
  console.log(result);
}finally{
  await browser?.close();
  await app.close();
}
