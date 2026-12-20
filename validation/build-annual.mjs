// Package already-computed, independently generated Orekit endpoints.
// No fitted or browser-propagated states are included in the reference set.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const hash=b=>createHash('sha256').update(b).digest('hex');
const seed=await readFile('output/Meridian-Orbit/trim.json');
const {epoch,orbit,record,massKg,commands,thrustN,ispS}=JSON.parse(seed);
const design={epoch,orbit,record,massKg,commands,thrustN,ispS};
// Keep the original data as controls. The matched daily pair uses the
// same independent force inputs, varying only the penumbra ceiling.
const specs=[
  ['daily','Coast · resolve daily drag','plan',365,'daily-wide','adaptive-tight'],
  ['daily-trim','Two burns · resolve daily drag','trim',365,'daily-trim-wide','adaptive-trim-tight'],
  ['daily-wide','Coast · daily drag, 0.9 s shadow check','plan',365,'daily','adaptive-tight'],
  ['daily-trim-wide','Two burns · daily drag, 0.9 s shadow check','trim',365,'daily-trim','adaptive-trim-tight'],
  ['adaptive','Historical coast · 1 s eclipse steps','plan',365,'adaptive-tight'],
  ['adaptive-trim','Historical burns · 1 s eclipse steps','trim',365,'adaptive-trim-tight'],
  ['adaptive-tight','Historical coast · 0.25 s eclipse steps','plan',365,'adaptive'],
  ['adaptive-trim-tight','Historical burns · 0.25 s eclipse steps','trim',365,'adaptive-trim'],
  ['full-5','Full forces · 5 s global steps','plan',7,'adaptive'],
  ['trim-5','Two burns · 5 s global steps','trim',7,'adaptive-trim'],
  ['base','Full forces · ordinary steps','plan',365,'adaptive'],
  ['trim','Two burns · ordinary steps','trim',365,'adaptive-trim'],
  ['without-srp','Solar pressure off','without-srp',365],
  ['central','Central gravity and solar pressure','central',7,'central-5'],
  ['central-5','Central gravity and solar pressure · 5 s','central',7,'central-adaptive'],
  ['central-adaptive','Central gravity and solar pressure · 1 s eclipse steps','central',7,'central-5'],
  ['central-without-srp','Central gravity only','central-without-srp',7],
  ['continuous','Full forces · omit pressure event restarts','plan',30,'adaptive'],
  ['central-continuous','Central gravity and solar pressure · omit pressure event restarts','central',7,'central-5']
];
const controls=[];
for(const [id,name,mode,last,alternate,archive] of specs){
  const daily=id.startsWith('daily');
  const key=daily?'adaptive'+(mode==='trim'?'-trim':'')+(id.endsWith('wide')?'':'-tight'):id;
  const file='orekit-itrf'+(key==='base'?'':'-'+key)+'.json';
  const source=(daily?'output/Annual-resolution/shadow-daily/':'output/Annual-controls/'+(id.endsWith('-tight')?'deep/':''))+file;
  const data=await readFile(source).catch(e=>{
    if(e.code==='ENOENT'&&process.argv.includes('--partial'))return null;throw e;
  });
  if(!data)continue;
  const reference=JSON.parse(data);
  assert.equal(reference.orekit,'orekit-13.1.9.jar');
  if(!process.argv.includes('--partial'))assert.equal(reference.rows.at(-1).day,last);
  assert.deepEqual(reference.rows.map(r=>r.day),[0,1,3,7,30,90,180,365].slice(0,reference.rows.length));
  for(const row of reference.rows){
    for(const vector of [row.p,row.vel,row.itrfM])assert.ok(vector.length===3&&vector.every(Number.isFinite));
  }
  if(daily){
    assert.ok(reference.dailySplit&&reference.shadowController&&!reference.shadowDetectors);
    assert.equal(reference.penumbraStepS,id.endsWith('wide')?.9:.45);
    assert.equal(reference.sha256['ShadowDP853.java'],hash(await readFile('validation/ShadowDP853.java')));
  }
  const scope=daily?'The reference ends each atmospheric day with a 1 ms bridge, and resolves changes in sunlight at steps up to '+reference.penumbraStepS+' s. The historical comparison used 0.25 s shadow steps and could span midnight.':
    id.includes('continuous')?'Diagnostic control with solar-pressure event detectors disabled.':
    reference.penumbraStepS?'Orekit rejects trial steps exceeding '+reference.penumbraStepS+' s while the illuminated fraction varies.':
      'Unmodified Orekit reference. Maximum step '+reference.maxStepS+' s.';
  controls.push({id,name,mode,alternate,archive,scope,source,reference,sha256:hash(data)});
}
for(const s of controls)if(s.alternate&&!process.argv.includes('--partial'))assert.ok(controls.some(r=>r.id===s.alternate&&r.mode===s.mode));
const packageText=JSON.stringify({design,designSource:hash(seed),controls});
await writeFile('public/annual-reference.json',packageText+'\n');
await writeFile('public/annual-checksum.mjs',"export const annualDigest='"+hash(packageText)+"';\n");
console.log(controls.length,'reference controls',hash(packageText));
