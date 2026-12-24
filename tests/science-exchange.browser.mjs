import assert from 'node:assert/strict';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {measureExchange,largerImport} from './science-exchange-profile.mjs';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);

// Use the checksummed production bridge only for an explicit release check.
const liveScience=process.env.NEBULA_SCIENCE_LIVE==='yes';
const profile=process.env.NEBULA_EXCHANGE_PROFILE;
const holdEarth=process.env.NEBULA_EXCHANGE_HOLD_EARTH==='yes';
assert.ok(!holdEarth||!liveScience,'Use the delayed texture fixture locally only');
if(profile)assert.match(profile,/^(routed-)?(desktop|software)$/);
const {page,connect,client,errors,close}=await automationFixture({agentOnly:true,liveScience,
  staticScience:process.env.NEBULA_EXCHANGE_STATIC==='yes',
  observeOnly:liveScience&&!!profile&&!profile.startsWith('routed-'),
  softwareGraphics:profile?profile.endsWith('software'):liveScience});
const {mark,observe,sample}=measureExchange(page,!!profile);
const editor=page.locator('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
let revision;
async function call(name,args){
  const reply=await client.call(name,args,{signal:AbortSignal.timeout(liveScience||profile?60000:15000)});
  assert.ok(reply.ok,name+' '+args.mode+' '+args.format+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  mark([name,args.mode,args.format].filter(Boolean).join(' '));
  return reply.data;
}
const custom=args=>call('of_custom',args);
const capture=(id,dataset)=>custom({mode:'capture',id,dataset,commit:true,revision});
const drop=transfer=>call('of_transfer',{action:'drop',transfer});
const sizes={};
async function read(file){
  const chunks=[];
  await downloadArtifact(client,file,data=>chunks.push(data));
  await drop(file.transfer);
  return Buffer.concat(chunks);
}
let releaseEarth;
try{
  page.setDefaultTimeout(liveScience||profile?45000:10000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  let delayed=false;
  if(holdEarth){
    const gate=new Promise(resolve=>{releaseEarth=resolve});
    assert.equal(await page.locator('#orbit-canvas').getAttribute('data-earth-memory'),null,'No WebGL during pairing');
    await page.route('**/orbit-assets/earth-ocean.jpg',async route=>{
      delayed=true;
      await gate;
      await route.continue().catch(()=>{});
    });
  }
  if(profile)await observe();
  const start=Date.UTC(2026,0,1);
  await call('of_new',{revision,start,end:start+3600000,epoch:start,name:'Field exchange'});
  const data={version:1,name:'Signal',columns:[{id:'z',unit:'m'}],rows:[[0],[116],[2],[3]],
    quality:[{},{z:'excluded'},{},{}],kind:'matrix',shape:[2,2],
    axes:[{id:'x',unit:'km',values:[20,25]},{id:'y',unit:'km',values:[2,7]}]};
  await capture('sample',data);
  for(const format of profile?['parquet','parquet']:['arrow','parquet','hdf5','netcdf','npz','mat','npy','ipynb','oem','aem']){
    const arc=['oem','aem'].includes(format),rotation=format==='aem';
    if(arc){
      const columns=[{id:'time',type:'time',unit:'ms'},...(rotation?['qx','qy','qz','qw']:['x','y','z','vx','vy','vz'])
        .map((id,i)=>({id,unit:rotation?'1':i<3?'km':'km/s',frame:'TEME'}))];
      const rows=[0,1].map(i=>[start+i*10000,...rotation?[0,0,0,1]:[7000,10*i,0,0,7,0]]);
      await capture('ephemeris',{version:1,name:'Ephemeris',time:'time',columns,rows,kind:'series'});
    }
    const options={format,...arc?{id:'ephemeris',objectId:'2026-001A'}:{id:'sample',includeAxes:format!=='npy'}};
    const {preview}=await custom({mode:'disclosure',...options});
    assert.equal(preview.axes.length,options.includeAxes?2:0);
    const {file}=await custom({mode:'encode',...options,disclosure:preview.digest});
    const bytes=await read(file);
    sizes[format]=bytes.length;
    const {transfer}=await uploadArtifact(client,'science',new Blob([bytes]));
    mark('transfer');
    const decoded=await custom({mode:'decode',id:'checked',transfer,format});
    assert.equal(decoded.preview.rows,arc?2:4,format);
    if(!arc)assert.deepEqual(decoded.preview.shape,[2,2],format);
    await drop(transfer);
    if(profile)await sample();
  }
  if(!profile)await capture('grid',{...data,quality:[{},{},{},{}]});
  for(const format of profile?[]:['png','svg']){
    const {file}=await custom({mode:'figure',format,id:'grid',includeAxes:true,figure:{kind:'surface',x:'x',y:'y',z:'z'}});
    const bytes=await read(file);sizes[format]=bytes.length;
    assert.ok(format==='png'?bytes.subarray(1,4).toString()==='PNG':bytes.includes('<svg'));
  }
  await custom({mode:'show',tab:'Exchange',datasetId:'sample'});
  const pick=editor.locator('select[name="Exchange source"]');
  await pick.waitFor();
  assert.equal(await pick.inputValue(),'data:sample');
  await editor.locator('select[name="File format"]').selectOption('parquet');
  mark('GUI ready');
  await click('Preview disclosure');
  await editor.getByText('Coordinate axes omitted.',{exact:true}).waitFor();
  mark('GUI disclosure');
  await editor.getByLabel('Include coordinate axes').check();
  assert.equal(await editor.getByRole('button',{name:'Save reviewed file'}).isVisible(),false);
  await click('Preview disclosure');
  await editor.getByText(/x · 2 coordinates/).first().waitFor();
  mark('GUI disclose axes');
  const ready=page.waitForEvent('download');
  await click('Save reviewed file');
  const download=await ready,chunks=[];
  for await(const chunk of await download.createReadStream())chunks.push(chunk);
  await download.delete();
  mark('GUI save');
  await editor.locator('summary').filter({hasText:'Import a scientific file'}).click();
  await editor.getByLabel('Scientific file',{exact:true}).setInputFiles({name:'sample.parquet',
    mimeType:'application/octet-stream',buffer:Buffer.concat(chunks)});
  await editor.locator('input[name="New dataset ID"]').fill('newgrid');
  mark('GUI selected');
  await click('Preview file');
  await editor.getByRole('button',{name:'Import dataset',exact:true}).waitFor();
  mark('GUI preview');
  await click('Import dataset');
  await editor.getByText(/Imported newgrid/).waitFor();
  const extra=mark('GUI import');
  if(profile)await sample();
  else assert.equal(extra,0,'Accepting this preview must not start another worker');
  const {comparison}=await custom({mode:'compare',id:'sample',otherId:'newgrid'});
  assert.equal(comparison.columns[0].maskChanges,0);
  assert.equal(comparison.columns[0].rmse,0);
  const {summary}=await custom({mode:'summary',id:'newgrid'});
  assert.equal(summary.columns[0].max,3);
  assert.equal(summary.columns[0].excluded,1);
  if(holdEarth){
    assert.ok(delayed,'Expected the renderer to request Earth imagery');
    assert.equal(await page.locator('#orbit-canvas').getAttribute('data-earth-quality'),null);
    releaseEarth();
    await page.locator('#orbit-canvas[data-earth-quality="full"]').waitFor({state:'attached',timeout:30000});
    mark('Earth released to full shading');
    console.log('MCP and GUI round-trip complete before Earth imagery, full shading restored');
  }
  if(profile?.endsWith('desktop'))await largerImport({editor,click,custom,mark});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({sizes,masked:true,reviewed:true}));
}catch(error){
  console.error(sizes,errors.slice(0,2),await editor.locator('.sd-notice').allTextContents());
  throw error;
}finally{releaseEarth?.();await close()}
