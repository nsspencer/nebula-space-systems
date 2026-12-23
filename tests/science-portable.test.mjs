import assert from 'node:assert/strict';
import test from 'node:test';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {makeLibraryRevision,inspectLibraryRevision} from '../public/studio-library.mjs';
import {freshScience,definitionOf,calculationKey,withRun,withDefinition,withDataset,lookupDataset} from '../public/science-model.mjs';
import {freezeDataset,scriptDataset,scienceDigest,datasetPages} from '../public/science-data.mjs';
import {packProject,inspectProject,unpackProject,portableInput,portableBudget,portableWorkerMiB} from '../public/portable-project.mjs';
import {prefix,digest,enc} from '../public/portable-index.mjs';
import {artifactTools,createArtifacts} from '../public/automation-artifacts.mjs';

const epoch=Date.UTC(2026,5,20);
const results=[{run:'PrivateRun',output:'errors'}];
const selected={results};
const full={includePrivate:true};
const sourceCode='def analyze(inputs, parameters):\n    raise RuntimeError("Private script should never run on open")';

async function fixture({extraTimes=false}={}){
  const input=await freezeDataset({name:'Private calibration',columns:[{id:'raw',type:'text'}],rows:[['Private data']]});
  const columns=[{id:'utc',type:'time'},{id:'error',name:'Private label',type:'number',frame:'ITRF',unit:'m'},
    {id:'tag',type:'text'}];
  const data={kind:'series',columns,epoch,time:'utc',metadata:{memo:'Private author'},axes:[{id:'Private axis'}],
    rows:[[epoch,0,'start'],[epoch+1000,218,'Private invalid text'],[epoch+2000,null,'end']],
    quality:[{},{error:'excluded',tag:'missing'},{error:'missing'}]};
  if(extraTimes){
    columns.push({id:'processed',type:'time'});
    data.rows[0].push(epoch-9600000);data.quality[0].processed='excluded';
    data.rows[1].push(epoch+9600000);data.quality[1].processed='missing';
    data.rows[2].push(epoch+90000);
  }
  const output=await freezeDataset(data,{pageRows:1});
  const other=await freezeDataset({...data,name:'Private duplicate'},{pageRows:1});
  const definition=definitionOf({version:1,id:'PrivateStudy',name:'Private study',engine:'python',source:sourceCode,
    seed:834,packages:['numpy'],inputs:[{id:'calibration',dataset:'PrivateRaw'}],
    parameters:[{id:'gain',unit:'1',type:'number',value:1.1}],
    outputs:['errors','other'].map(id=>({id,kind:'series',columns,time:'utc',epoch}))});
  const evidence={id:'PrivateRun',analysis:definition.id,definition,key:calculationKey(definition),created:epoch+6000,
    seed:definition.seed,parameters:{gain:1.1},environment:{version:'sample',packages:[{id:'numpy',version:'sample'}],digest:scienceDigest('sample')},
    inputs:[{id:'calibration',digest:input.sha256,binding:input.contentSha256}],
    outputs:[{id:'errors',digest:output.sha256},{id:'other',digest:other.sha256}],warnings:['Private diagnostic']};
  const run={...evidence,digest:scienceDigest(evidence)};
  const science=withRun(withDefinition(withDataset(freshScience(),'PrivateRaw','Private raw',input),definition),
    {run,files:{[output.sha256]:output,[other.sha256]:other}});
  science.views=[{id:'Private chart',settings:{stroke:'#000000'}}];
  const source=createScenario({science,name:'Demo',start:epoch,targets:[{label:'Private site',latitude:44.5,longitude:12,heightKm:0}]});
  return {source,output,input,run};
}

async function reindex({blob,manifest},edit){
  const bytes=new Uint8Array(await blob.slice(0,prefix).arrayBuffer()),view=new DataView(bytes.buffer);
  const body=blob.slice(prefix+view.getUint32(4)),m=structuredClone(manifest);
  edit(m);
  const data=enc.encode(JSON.stringify(m));
  view.setUint32(4,data.length);
  bytes.set(enc.encode(await digest(data)),8);
  return new Blob([bytes,data,body]);
}

test('full .ofp stores each scientific page once, with exact historical inputs, outputs and inert source',async()=>{
  const {source,output,input,run}=await fixture();
  const {manifest,blob}=await packProject(source,full);
  const {ranges}=await inspectProject(blob);
  const pages=manifest.parts.filter(p=>p.path[0]==='scienceData');
  assert.equal(pages.length,7);
  assert.equal(new Set(pages.map(p=>p.hashes[0])).size,4);
  for(const page of [...input.pages,...output.pages]){
    const [a,b]=ranges.get(page.sha256);
    assert.deepEqual(Buffer.from(await blob.slice(a,b).arrayBuffer()),Buffer.from(page.data,'base64'));
  }
  assert.equal((await blob.text()).includes(output.pages[0].data),false);
  const {project}=await unpackProject(blob);
  assert.notEqual(project.id,source.id);
  assert.deepEqual(project.science,source.science);
  assert.deepEqual(project.science.runs,[run]);
  assert.equal(project.science.runs[0].definition.source,sourceCode);
  assert.equal(lookupDataset(project.science,'PrivateRaw').sha256,input.sha256);
  const copy=await packProject(project,full);
  assert.deepEqual(copy.manifest.parts.filter(p=>p.path[0]==='scienceData'),pages);
});

test('results-only .ofp drops scripts, provenance, other files, axis labels and masked measurements',async()=>{
  const {source,output,input}=await fixture();
  const request=portableInput(source,selected);
  assert.deepEqual(Object.keys(request.science.files),[output.sha256]);
  const {manifest,blob}=await packProject(request,selected);
  assert.equal(manifest.scope,'results');
  assert.equal(manifest.locations,0);
  assert.equal(manifest.checkpoint,false);
  const raw=await blob.text();
  assert.doesNotMatch(raw,/Private|RuntimeError|Demo|numpy/);
  for(const hidden of [input.sha256,output.sha256,source.id,source.science.runs[0].digest])
    assert(!raw.includes(hidden));
  const {project}=await unpackProject(blob);
  assert.deepEqual(project.targets,[]);
  const {science}=project;
  assert.deepEqual(science.datasets.map(d=>d.name),['Result 1']);
  assert.deepEqual([science.runs,science.views,science.definitions],[[],[],[]]);
  const file=lookupDataset(science,'result1');
  assert.deepEqual(await scriptDataset(file),await scriptDataset(output));
  const {value:page}=await datasetPages(file).next();
  assert.deepEqual(page.rows,[[epoch,0,'start'],[epoch+1000,null,null],[epoch+2000,null,'end']]);
  assert.deepEqual(page.quality,[{},{error:'excluded',tag:'missing'},{error:'missing'}]);
  const pair=await packProject(source,{results:[...results,{run:'PrivateRun',output:'other'}]});
  const shared=(await unpackProject(pair.blob)).project.science;
  assert.deepEqual(shared.datasets.map(d=>d.id),['result1','result2']);
  assert.equal(Object.keys(shared.files).length,1);
});

test('orbit-only defaults omit science in OFP1, scenario JSON and library revisions. Full versions retain it',async()=>{
  const {source}=await fixture();
  assert.equal(portableInput(source).science,undefined);
  const {blob}=await packProject(source);
  assert.doesNotMatch(await blob.text(),/science|Private|RuntimeError/);
  assert.equal((await unpackProject(blob)).project.science,undefined);
  const json=exportScenario(source);
  assert.doesNotMatch(json,/science|Private/);
  assert.deepEqual(importScenario(exportScenario(source,full)).science,source.science);
  assert.doesNotMatch((await makeLibraryRevision(source)).json,/science|Private/);
  const {json:revision}=await makeLibraryRevision(source,full);
  assert.deepEqual((await inspectLibraryRevision(revision)).project.science,source.science);
  const spoofed=JSON.parse(revision);
  spoofed.revision.scope='orbit';
  await assert.rejects(inspectLibraryRevision(JSON.stringify(spoofed)),/outside/);
  const bad=JSON.parse(revision);
  bad.project.science.runs[0].definition.source='edited';
  assert.throws(()=>importScenario(JSON.stringify(bad)),/Run evidence/);
  const unsafe=JSON.parse(revision);
  unsafe.project.science.grants=['execute'];
  assert.throws(()=>importScenario(JSON.stringify(unsafe)),/Unknown science field grants/);
});

test('selection conflicts, missing or reordered chunks, tampering and relabelled private projects fail closed',async()=>{
  const {source,output}=await fixture();
  for(const options of [{results:[]},{results:[...results,...results]},{results:[{run:'PrivateRun',output:'absent'}]},
    {...selected,includePrivate:true},{...selected,checkpoint:{signature:'secret'}}])
    await assert.rejects(packProject(source,options),/output|result|Results/);
  const saved=await packProject(source,full);
  const {ranges}=await inspectProject(saved.blob),[a]=ranges.get(output.pages[0].sha256);
  const {blob}=saved;
  await assert.rejects(unpackProject(new Blob([blob.slice(0,a),Uint8Array.of(0),blob.slice(a+1)])),/Changed binary chunk/);
  const shuffled=await reindex(saved,m=>{
    const [x,y]=m.parts.filter(p=>p.path[1]===output.sha256);
    [x.hashes,y.hashes]=[y.hashes,x.hashes];
  });
  await assert.rejects(unpackProject(shuffled),/out-of-order/);
  const sterile=createScenario({name:'Selected results',start:Date.UTC(2000,0,1),id:'shared-results',science:source.science});
  const privateFile=await packProject(sterile,full);
  await assert.rejects(inspectProject(await reindex(privateFile,m=>m.scope='orbit')),/private section/);
  await assert.rejects(unpackProject(await reindex(privateFile,m=>m.scope='results')),/private analysis data/);
  const onlyRaw=await packProject({...sterile,science:withDataset(freshScience(),'result1','Result 1',output)},full);
  await assert.rejects(unpackProject(await reindex(onlyRaw,m=>m.scope='results')),/metadata or masked/);
  const missing=await reindex(saved,m=>{
    m.parts.splice(m.parts.findIndex(p=>p.path[1]===output.sha256),1);
    m.expandedBytes-=output.pages[0].bytes;
  });
  await assert.rejects(unpackProject(missing),/out-of-order|Incomplete/);
});

test('of_portable advertises explicit output selectors and requires both run and export grants',async()=>{
  const schema=artifactTools().find(t=>t.name==='of_portable').inputSchema.properties.results;
  assert.deepEqual(schema.items.required,['run','output']);
  assert.equal(schema.minItems,1);
  const context={signal:new AbortController().signal};
  for(const denied of ['run','export']){
    const api=createArtifacts({check(scope){if(scope===denied)throw Error('Denied '+scope)}});
    await assert.rejects(api.execute('of_portable',{action:'pack',results},context),new RegExp('Denied '+denied));
  }
  const api=createArtifacts({check(){}});
  await assert.rejects(api.execute('of_portable',{action:'pack',results,private:true},context),/results-only/);
  await assert.rejects(api.execute('of_portable',{action:'pack',results:[]},context),/results-only/);
});

test('working limits apply before expanding shared pages and do not accidentally include unselected files',async()=>{
  const {source,output}=await fixture();
  const small={maxScienceBytes:output.bytes},large=portableBudget(64);
  const input=portableInput(source,selected);
  assert.throws(()=>portableWorkerMiB(source,0,small),/working memory/);
  assert.equal(portableWorkerMiB(input,0,small),96);
  await assert.rejects(packProject(source,{...full,...small}),/working memory/);
  const {manifest,blob}=await packProject(source,{...full,...large});
  await assert.rejects(inspectProject(blob,{maxIndexBytes:32}),/index exceeds/);
  const raw=new Map(manifest.chunks);
  const scienceBytes=manifest.parts.filter(p=>p.path[0].startsWith('science')).reduce((sum,p)=>
    sum+p.hashes.reduce((n,h)=>n+raw.get(h),0),0);
  await assert.rejects(unpackProject(blob,{maxScienceBytes:scienceBytes-1}),/working memory/);
  const {project}=await unpackProject(blob,{maxScienceBytes:scienceBytes});
  assert.deepEqual(project.science,source.science);
  assert.equal((await packProject(source,{maxScienceBytes:0})).manifest.scope,'orbit');
});

// Exercise the actual standalone editor and Results renderer using a small
// host. No DOM, browser automation, agent connection or Python runtime.
test('the standalone Custom Analysis editor opens shared and historical results offline without invoking a script',async t=>{
  const {source}=await fixture({extraTimes:true});
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected request')});
  const prior=globalThis.Option;
  globalThis.Option=class {constructor(text,value){this.textContent=text;this.value=value}};
  t.after(()=>{if(prior===undefined)delete globalThis.Option;else globalThis.Option=prior});
  const {openScience}=await import('../public/science-editor.mjs');
  for(const scope of [selected,full]){
    const {project}=await unpackProject((await packProject(source,scope)).blob);
    function el(parent,tag,text=''){
      const node={tag,textContent:text,children:[],classList:{add(){},toggle(){}},setAttribute(){},
        addEventListener(){},replaceChildren(...items){this.children=items},add(item){this.children.push(item)}};
      parent?.children.push(node);
      return node;
    }
    function* walk(node){
      yield node;
      for(const child of node.children??[])yield* walk(child);
    }
    const w={body:el(null,'body'),notice:el(null,'notice')};
    const sought=[];
    const ctx={project,el,snapshot:()=>structuredClone(project),openTools:()=>[],windowFor:()=>w,graph:{items:new Map()},
      seek:t=>sought.push(t),
      input:(host,label,key,value)=>Object.assign(el(host,'input'),{value:String(value),valueAsNumber:Number(value)}),
      btn:(host,label,click)=>Object.assign(el(host,'button',label),{click}),
      select:(host,label,key,choices,value)=>Object.assign(el(host,'select'),{value:value??Object.keys(choices)[0]})};
    await openScience(ctx);
    try{
      if(scope===full)await [...walk(w.body)].find(n=>n.tag==='button'&&n.textContent==='Results').click();
      await new Promise(resolve=>setImmediate(resolve));
      const dom=[...walk(w.body)],cells=dom.filter(n=>n.tag==='td').map(n=>n.textContent);
      assert(cells.includes('start')&&cells.includes('0')&&cells.includes('excluded')&&cells.includes('missing'),w.notice.textContent);
      assert(!cells.includes('218'));
      for(const cell of dom.filter(n=>n.tag==='td'))for(const child of cell.children)
        if(child.tag==='button')await child.click();
      assert.deepEqual(sought,[epoch,epoch+1000,epoch+2000,epoch+90000]);
      if(scope===selected)assert.deepEqual([project.start,project.end],[epoch,epoch+90000]);
      assert.equal(dom.some(n=>n.textContent==='Replay saved inputs'),scope===full);
    }finally{w.dispose()}
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('results-only bounds combine only valid timestamps across selected outputs and support long windows',async()=>{
  const day=86400000;
  const a=await freezeDataset({kind:'interval',columns:[{id:'open',type:'time'},{id:'close',type:'time'}],
    rows:[[epoch-30*day,epoch+10*day],[epoch,epoch+40*day]],
    quality:[{open:'missing'},{close:'excluded'}]},{pageRows:1});
  const b=await freezeDataset({kind:'event',columns:[{id:'event',type:'time'}],rows:[[epoch-2*day]]});
  const hidden=await freezeDataset({columns:[{id:'before',type:'time'}],rows:[[0]]});
  const inactive=await freezeDataset({columns:[{id:'instant',type:'time'}],rows:[[epoch-1],[epoch+1]],
    quality:[{instant:'missing'},{instant:'excluded'}],axes:[{id:'utc',type:'time',values:[0,1]}]});
  const outputs={a,b,hidden,inactive};
  const wrapper={science:{runs:[{id:'run',outputs:Object.entries(outputs).map(([id,file])=>({id,digest:file.sha256}))}],
    files:Object.fromEntries(Object.values(outputs).map(f=>[f.sha256,f]))}};
  const round=async(...ids)=>{
    const {blob}=await packProject(wrapper,{results:ids.map(output=>({run:'run',output}))});
    return (await unpackProject(blob)).project;
  };
  const long=await round('a','b');
  assert.equal(long.extended,true);
  assert.deepEqual([long.start,long.time,long.end],[epoch-2*day,epoch-2*day,epoch+10*day]);
  assert.deepEqual((await scriptDataset(lookupDataset(long.science,'result1'))).rows,[[null,epoch+10*day],[epoch,null]]);
  const single=await round('b');
  assert.deepEqual([single.start,single.end],[epoch-2*day,epoch-2*day+60000]);
  const missing=await round('inactive');
  assert.equal(missing.start,Date.UTC(2000,0,1));
  assert.equal(missing.end,Date.UTC(2000,0,2));
  const zero=await round('hidden');
  assert.deepEqual([zero.start,zero.end],[0,60000]);
});

test('old fixed-time result wrappers migrate to sample bounds while unrelated scenario dates fail closed',async()=>{
  const {source}=await fixture();
  const {project:{science}}=await unpackProject((await packProject(source,selected)).blob);
  const legacy=async start=>{
    const wrapper=createScenario({id:'shared-results',name:'Selected results',start,science});
    const file=await packProject(wrapper,full);
    return reindex(file,m=>m.scope='results');
  };
  const {project}=await unpackProject(await legacy(Date.UTC(2000,0,1)));
  assert.deepEqual([project.start,project.end],[epoch,epoch+60000]);
  await assert.rejects(unpackProject(await legacy(Date.UTC(2014,3,1))),/Unexpected scenario data/);
});

test('standalone result captures reject over-budget coordinate expansion before opening a display',async t=>{
  const {scienceResults}=await import('../public/science-results.mjs');
  const {putCompute,getCompute}=await import('../public/compute-settings.mjs');
  const previous=getCompute();
  t.after(()=>putCompute(previous));
  putCompute({...previous,memoryMiB:1});
  const file=await freezeDataset({kind:'grid',shape:[50,50],columns:[{id:'coverage',unit:'%'}],
    axes:['lat','lon'].map(id=>({id,unit:'deg',values:Array.from({length:50},(_,i)=>i)})),
    rows:Array.from({length:2500},()=>[42])});
  assert(file.bytes<131072&&file.bytes+file.total*2*24>131072);
  const project=createScenario({science:withDataset(freshScience(),'grid','Grid',file)});
  const actions=new Map(),el=()=>({replaceChildren(){}});
  const ui={ctx:{project,el},body:el(),button:(parent,name,fn)=>actions.set(name,fn),safe:fn=>fn,
    row:el,select:(parent,label,items,value)=>({value:value??items[0][0]}),field:el};
  scienceResults(ui);
  await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(actions.get('Table')(),{code:'DATASET_BUDGET'});
  await assert.rejects(actions.get('Dashboard')(),{code:'DATASET_BUDGET'});
});
