// A fresh profile contains only the synthetic projects saved through Studio
// below. The paired client uses the public transport and never touches IDB.
import {automationFixture} from './automation-fixture.mjs';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/projects';
const {page,client,connect,disconnect,close,errors}=await automationFixture();
const checks={denied:[]};
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify({name,action:args.action,error:reply.error??reply.code}));
  revision=reply.revision;
  return reply.data;
}
const portable=(action,options={})=>call('of_portable',{action,...options});
const edit=(action,options={})=>portable(action,{revision,...options});
async function reject(action,code,options={}){
  const reply=await client.call('of_portable',{action,...options});
  assert.equal(reply.ok,false,action);
  assert.equal(reply.error.code,code,JSON.stringify(reply.error));
  assert.equal(reply.revision,revision);
  checks.denied.push([action,code]);
}
async function change(...commands){
  const document={version:1,commands};
  await call('of_commands',{mode:'preview',revision,document});
  await call('of_commands',{mode:'commit',revision,document});
}
const project=async()=>JSON.parse((await call('of_export',{kind:'project',private:true})).text).project;
async function download(descriptor){
  const chunks=[];
  await downloadArtifact(client,descriptor,bytes=>chunks.push(bytes));
  const file=Buffer.concat(chunks);
  assert.equal(createHash('sha256').update(file).digest('hex'),descriptor.version.sha256);
  await call('of_transfer',{action:'drop',transfer:descriptor.transfer});
  return file;
}
async function upload(file,code){
  const {transfer}=await uploadArtifact(client,'project',file);
  try{
    if(code)return await reject('importVersion',code,{revision,transfer});
    return (await edit('importVersion',{transfer})).version;
  }finally{await call('of_transfer',{action:'drop',transfer})}
}
const l=selector=>page.locator(selector);
async function guiFile(button){
  const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
  return readFile(await file.path());
}
function preferences(p){
  const {units,timeScale,calculation}=p.workspace;
  return {units,timeScale,calculation};
}
const withoutId=({id,...project})=>project;
try{
  await connect([]);
  await call('of_status');
  assert.equal((await portable('versions')).total,0);
  for(const action of ['save','copy','reopen','removeVersion','importVersion'])await reject(action,'DENIED',{revision});
  await disconnect();

  await connect(['write']);
  await call('of_status');
  const previous=(await edit('save',{label:'Disconnected'})).version;
  await reject('exportVersion','DENIED',{versionId:previous.versionId,private:true});
  await disconnect();

  await connect(['write','export']);
  const {scenario,document}=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await reject('reopen','NO_VERSION',{revision,versionId:previous.versionId});
  await call('of_new',{revision,...scenario,name:'Project study'});
  const settings={units:{distance:'mi',angle:'rad',speed:'m/s'},timeScale:'GPS',
    calculation:{stepSeconds:45,eventStep:8.5,inputFrame:'GCRF',boundaryTolerance:.003}};
  await change(...document.commands,{action:'scenario',spec:{mask:12.5,epoch:scenario.start-17000,time:scenario.start+45000}},
    {action:'configureWorkspace',spec:settings});
  const original=await project(),initial=revision;
  const {version:base}=await edit('save',{label:'Private baseline'});
  assert.equal(revision,initial);
  assert.equal(base.parent,null);
  assert.deepEqual(base.preferences,settings);
  assert.equal(base.mask,12.5);
  assert.equal(base.locations,1);
  const branch=await edit('copy',{label:'Next'});
  assert.notEqual(revision,initial);
  assert.notEqual(branch.scenario.id,original.id);
  assert.equal(branch.version.parent,base.versionId);
  assert.equal(branch.scenario.name,original.name+' copy');
  await reject('removeVersion','STALE',{versionId:base.versionId,revision:initial});
  await reject('copy','STALE',{revision:initial});
  await change({action:'scenario',spec:{mask:25}},{action:'configureWorkspace',spec:{timeScale:'TT'}});
  const changed=(await edit('save',{label:'Next'})).version;
  assert.equal(changed.parent,branch.version.versionId);
  const rows=await portable('versions',{label:'Next',count:1});
  assert.equal(rows.total,2);
  assert.equal(rows.next,1);
  assert.deepEqual((await portable('versions',{label:'Next',offset:rows.next})).rows,[changed]);
  const versionId=base.versionId;
  const opened=await edit('reopen',{versionId});
  assert.notEqual(opened.scenario.id,original.id);
  assert.deepEqual(withoutId(await project()),withoutId(original));
  await call('of_history',{direction:'undo',revision});
  assert.equal((await project()).mask,25);
  await call('of_history',{direction:'redo',revision});
  assert.equal((await project()).id,opened.scenario.id);
  const full=await download(await portable('exportVersion',{versionId,private:true}));
  assert.deepEqual(JSON.parse(full).project,original);
  const redacted=await download(await portable('exportVersion',{versionId}));
  assert.equal(JSON.parse(redacted).revision.scope,'orbit');
  assert.equal(JSON.parse(redacted).project.targets.length,0);
  assert.equal(JSON.parse(redacted).project.workspace,undefined);
  assert.ok(!redacted.toString().includes(original.targets[0].label));
  assert.doesNotMatch(redacted.toString(),/Private baseline/);
  await upload(full,'DUPLICATE_VERSION');
  const tampered=JSON.parse(full);
  tampered.project.mask=80;
  await upload(JSON.stringify(tampered),'ARTIFACT_INVALID');
  assert.equal((await portable('versions')).total,3);
  const orbit=await upload(redacted);
  assert.equal(orbit.checksum,'verified');
  const limited=await edit('reopen',{versionId:orbit.versionId});
  assert.equal(limited.scenario.locations,0);
  assert.equal(limited.scenario.records,1);
  assert.equal(limited.scenario.calculations,0);
  await edit('removeVersion',{versionId:orbit.versionId});
  await reject('reopen','NO_VERSION',{revision,versionId:orbit.versionId});
  const reopened=await edit('reopen',{versionId});
  assert.notEqual(reopened.scenario.id,opened.scenario.id);
  checks.api={base:base.label,copy:branch.scenario.name,preferences:settings,mask:base.mask,
    fullBytes:full.length,orbitBytes:redacted.length,immutable:true,undoRedo:true,disconnectedCleared:true};

  // Save the operator's separate project and its copy. Their IDs are not
  // session version IDs, and neither local save changes the session list.
  await l('#of-pair [data-open]').click();
  await l('#st-save').click();
  await l('#st-status').filter({hasText:'Saved '+original.name+' in this browser'}).waitFor();
  await l('#st-scenario').click();
  assert.equal(await l('#st-dates [name=mask]').inputValue(),'12.5');
  await l('#st-copy').click();
  await l('#st-scenario').getByText(branch.scenario.name,{exact:true}).waitFor();
  await l('#st-scenario').click();
  await l('#st-inspect input[type=checkbox]').check();
  const gui=JSON.parse(await guiFile(l('#st-export'))).project;
  assert.deepEqual(preferences(gui),settings);
  assert.equal(gui.name,branch.scenario.name);
  assert.deepEqual(gui.records,original.records);
  assert.deepEqual(gui.targets,original.targets);
  assert.equal((await portable('versions')).total,3);
  await reject('reopen','NO_VERSION',{revision,versionId:gui.id});
  await reject('removeVersion','NO_VERSION',{revision,versionId:gui.id});
  assert.equal((await project()).id,reopened.scenario.id);

  // Import a GUI version into the paired session and an API version into the
  // GUI using its real file picker. Neither side has a directory handle.
  await l('[data-menu="File"]').click();
  await page.getByRole('menuitem',{name:/Project library/}).click();
  const w=l('#sd-project-library'),button=name=>w.getByRole('button',{name,exact:true});
  await w.locator('[name=includePrivate]').check();
  await w.locator('[name=versionLabel]').fill('Studio version');
  await button('Preview new version').click();
  const guiFileBytes=await guiFile(button('Download version'));
  const fromGui=await upload(guiFileBytes);
  assert.equal(fromGui.label,'Studio version');
  assert.equal(fromGui.checksum,'verified');
  assert.equal((await project()).id,reopened.scenario.id);
  const imported=await edit('reopen',{versionId:fromGui.versionId});
  assert.notEqual(imported.scenario.id,gui.id);
  assert.equal(imported.scenario.name,gui.name);
  assert.deepEqual(preferences(await project()),settings);
  const chooser=page.waitForEvent('filechooser');
  await button('Choose project files…').click();
  await (await chooser).setFiles({name:'api.ofstudio.json',mimeType:'application/json',buffer:full});
  await w.locator('.sd-fields button').click();
  await w.getByText(/SHA-256 verified/).waitFor();
  await button('Open as new local project').click();
  await w.waitFor({state:'detached'});
  await l('#st-scenario').getByText(original.name,{exact:true}).waitFor();
  await l('#st-scenario').click();
  await l('#st-inspect input[type=checkbox]').check();
  const fromApi=JSON.parse(await guiFile(l('#st-export'))).project;
  assert.notEqual(fromApi.id,original.id);
  assert.deepEqual(preferences(fromApi),settings);
  for(const k of ['epoch','start','end','mask','records','targets','lab'])assert.deepEqual(fromApi[k],original[k],k);
  await l('#st-library').click();
  await l('.st-files button').filter({hasText:branch.scenario.name}).waitFor();
  assert.equal(await l('.st-files button').count(),2);
  checks.studio={savedProjects:2,independentCopies:true,verifiedBothDirections:true,privateLibraryIsolated:true};

  // The unpaired workflow runner keeps both the descriptor JSON and a
  // verified local file. It does not consume transfer handles on download.
  await l('#st-workflow-start').click();
  const wf=key=>l('#of-workflow [data-'+key+']');
  const workflow=JSON.parse(await wf('edit').inputValue());
  const ref=$ref=>({$ref});
  workflow.steps.push(
    {id:'csv',tool:'of_export',args:{...workflow.steps.at(-1).args,chunked:true}},
    {id:'save',tool:'of_portable',args:{action:'save',revision:ref('csv.revision'),label:'Studio workflow'}},
    {id:'version',tool:'of_portable',args:{action:'exportVersion',versionId:ref('save.data.version.versionId'),private:true}},
    {id:'status',tool:'of_transfer',args:{action:'status',transfer:ref('version.data.transfer')}},
    {id:'archive',tool:'of_portable',args:{action:'pack'}},
    {id:'trajectory',tool:'of_arc',args:{action:'start',id:'sat:3000000701',format:'CZML'},wait:true},
    {id:'arc',tool:'of_results',args:{job:ref('trajectory.data.id')}}
  );
  await wf('edit').fill(JSON.stringify(workflow));
  await wf('run').click();
  await l('#of-workflow [data-state=complete],#of-workflow [data-state=failed]').waitFor({timeout:45000});
  assert.equal(await wf('status').getAttribute('data-state'),'complete',await wf('status').innerText());
  const select=id=>wf('select').selectOption('r'+workflow.steps.findIndex(s=>s.id===id));
  const getFile=async id=>{
    await select(id);
    const {data}=JSON.parse(await guiFile(wf('result')));
    const file=await guiFile(wf('artifact'));
    const descriptor=data.summary?.file??data;
    assert.equal(file.length,descriptor.bytes);
    assert.equal(createHash('sha256').update(file).digest('hex'),descriptor.sha256);
    return file;
  };
  await select('file');
  assert.ok(await wf('artifact').isHidden());
  const inline=await guiFile(wf('result'));
  assert.deepEqual(await getFile('csv'),inline);
  const studioVersion=await getFile('version');
  assert.equal(JSON.parse(studioVersion).revision.label,'Studio workflow');
  assert.deepEqual(await getFile('status'),studioVersion);
  assert.equal((await getFile('archive')).subarray(0,4).toString(),'OFP1');
  assert.ok(JSON.parse(await getFile('arc'))[1].position.cartesianVelocity.length>0);
  await page.setViewportSize({width:390,height:840});
  assert.ok(await l('#of-workflow').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  checks.workflow={csvBytes:inline.length,versionBytes:studioVersion.length,descriptorPreserved:true,
    statusReused:true,portableBinary:true,nestedTrajectory:true,narrowViewport:true};
  assert.deepEqual(errors,[]);
  await mkdir(out,{recursive:true});
  await writeFile(out+'/verified.json',JSON.stringify(checks,null,2)+'\n');
  console.log('Studio and session versions matched in both directions. Save, copy, reopen, privacy, isolation and checksums passed.');
}finally{
  if(errors.length)console.error(errors);
  await close();
}
