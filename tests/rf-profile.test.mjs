import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitLinkMounts} from '../public/studio-chains.mjs';
import {rfLab} from '../examples/rf-lab.mjs';
import {rfPaths} from '../public/rf-paths.mjs';

const scenario=rfLab();
const [path]=rfPaths(scenario);
const source=path.profile;
const tx={id:source.txAntennaId,antenna:source.txAntenna};
const rx={id:source.rxAntennaId,antenna:source.rxAntenna};
const other={id:'another-feed',antenna:{model:'helical',turns:9}};

test('copying a radio profile retains the common mount and detaches the previous station',()=>{
  const {profile,cleared}=fitLinkMounts(source,[other],[rx]);
  assert.deepEqual(cleared,['txAntenna']);
  assert.equal(profile.txAntennaId,undefined);
  assert.equal(profile.txAntenna,undefined);
  assert.equal(profile.rxAntennaId,rx.id);
  assert.deepEqual(profile.rxAntenna,rx.antenna);
  profile.frequencyMHz+=1;
  profile.signals[0].powerDbw-=1;
  profile.atmosphere[0][1]+=1;
  assert.deepEqual(source,rfPaths(scenario)[0].profile);
});

test('copying to a selected replacement uses that endpoint’s mount and refreshes the stored model',()=>{
  const original=structuredClone(source);
  original.txAntenna={model:'isotropic'};
  const draft={txAntennaId:other.id,txAntenna:{model:'isotropic'}};
  const {profile,cleared}=fitLinkMounts(original,[other],[rx],draft);
  assert.equal(profile.txAntennaId,other.id);
  assert.equal(profile.txAntenna.model,'helical');
  assert.equal(profile.txAntenna.turns,9);
  assert.equal(profile.rxAntennaId,rx.id);
  assert.deepEqual(cleared,[]);
  assert.equal(fitLinkMounts(original,[tx],[rx]).profile.txAntenna.model,'parabolic');
});

test('reversing an RF link associates both original antennas with their own objects',()=>{
  const {profile,cleared}=fitLinkMounts(source,[rx],[tx]);
  assert.equal(profile.txAntennaId,rx.id);
  assert.equal(profile.rxAntennaId,tx.id);
  assert.deepEqual(cleared,[]);
  assert.deepEqual(fitLinkMounts(source,[],[]).cleared,['txAntenna','rxAntenna']);
});

test('a self-contained antenna and inline gain table survive reuse without a saved object',()=>{
  const embedded={txAntenna:{model:'dipole'},rxPattern:[[0,0,0],[0,180,-20]]};
  const {profile,cleared}=fitLinkMounts(embedded,[],[]);
  assert.equal(profile.txAntenna.model,'dipole');
  assert.equal(profile.txAntennaId,undefined);
  assert.deepEqual(profile.rxPattern,embedded.rxPattern);
  assert.deepEqual(cleared,[]);
});
