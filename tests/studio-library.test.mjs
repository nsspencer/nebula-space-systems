import test from 'node:test';
import assert from 'node:assert/strict';
import {makeLibraryRevision,inspectLibraryRevision,listLibraryFiles,writeLibraryRevision} from '../public/studio-library.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import * as library from 'satellite.js';

const start=Date.UTC(2024,2,1);
function project(){
  const sat=createVehicle({kind:'ideal',epoch:start,name:'Survey',perigeeKm:550,inclination:42},library);
  const sample=createVehicle({kind:'ephemeris',name:'Private observed orbit',
    source:JSON.stringify([[start,7100,0,0,0,7,0],[start+10000,7099,70,0,0,7,0]])},library);
  return createScenario({name:'Shared / study 📍',start,targets:[{label:'Private station',latitude:23,longitude:3}],records:[sat,sample],
    workspace:{},lab:{nodes:[{op:'constant',type:'scalar',id:'test',name:'Private coefficient',refs:{},params:{value:2,unit:'1'}}]}});
}

test('orbit-only is the default, includes no private analysis, imports natively and allocates a fresh ID',async()=>{
  const p=project(),a=await makeLibraryRevision(p),b=await makeLibraryRevision(p);
  assert.notEqual(a.filename,b.filename);
  assert.match(a.filename,/^[\w-]+\.ofstudio\.json$/);
  assert.doesNotMatch(a.json,/Private/);
  const originalImporter=importScenario(a.json),copy=await inspectLibraryRevision(a.json);
  assert.notEqual(copy.project.id,originalImporter.id);
  assert.notEqual(copy.project.id,p.id);
  assert.equal(copy.project.records.length,1);
  assert.equal(copy.meta.scope,'orbit');
  assert.equal(copy.project.targets.length,0);
  assert.equal(copy.project.lab,undefined);
});

test('full version restores measurements, checks metadata and catches changed values',async()=>{
  const p=project(),a=await makeLibraryRevision(p,{includePrivate:true,label:'Test'});
  const b=await makeLibraryRevision(p,{includePrivate:true,parent:a.meta.id});
  const copy=await inspectLibraryRevision(b.json);
  assert.equal(copy.meta.parent,a.meta.id);
  assert.deepEqual(copy.project.records,p.records);
  assert.deepEqual(copy.project.lab,p.lab);
  assert.equal(copy.project.targets[0].label,'Private station');
  if(globalThis.crypto?.subtle)await assert.rejects(inspectLibraryRevision(a.json.replace('Private station','Changed')),/checksum/);
  await assert.rejects(inspectLibraryRevision(a.json.replace('"scope":"full"','"scope":"orbit"')),/orbit-only/);
  const standard=await inspectLibraryRevision(exportScenario(p));
  assert.equal(standard.meta,null);
});

test('selection lists only project revision files and refuses an existing version without opening it',async()=>{
  const v=await makeLibraryRevision(project());
  const file={kind:'file',getFile(){throw Error('No file content may be accessed during listing')}};
  const folder={async *entries(){yield ['unrelated.json',file];yield [v.filename,file];yield ['nested.ofstudio.json',{kind:'directory'}]},
    async getFileHandle(){return file}};
  assert.deepEqual((await listLibraryFiles(folder)).map(f=>f.name),[v.filename]);
  await assert.rejects(writeLibraryRevision(folder,v),/already exists/);
  await assert.rejects(writeLibraryRevision({...folder,requestPermission:async()=>'denied'},v),/permission/);
  await assert.rejects(writeLibraryRevision(folder,{...v,filename:'../other.json'}),/fresh revision/);
});

test('concurrent name collision aborts before writing content',async()=>{
  let aborted=false;
  const folder={async getFileHandle(name,opt){
    if(!opt)throw Object.assign(new Error(),{name:'NotFoundError'});
    return {getFile:async()=>({size:8}),createWritable:async()=>({abort:async()=>{aborted=true}})};
  }};
  await assert.rejects(writeLibraryRevision(folder,await makeLibraryRevision(project())),/occupied/);
  assert.ok(aborted);
});
