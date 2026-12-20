import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogPage } from '../public/orbit-catalog.mjs';

function item(id, name, orbit = 'LEO', type = 'payload') {
  return [id, { id, name, orbit, type, satrec: { privateState: true } }];
}

test('Live catalog ranks IDs, names and aliases without transferring propagation state', () => {
  const catalog = new Map([
    item('350', 'Object 50'), item('500', 'Long name'), item('20', '50'),
    item('50', 'Catalog object'), item('46', 'GRAB-1'),
  ]);
  const { items } = catalogPage(catalog, { query: ' 50 ' });
  assert.deepEqual(items.map(row => row.id), ['50', '20', '500', '350']);
  assert.equal(items.some(row => 'satrec' in row), false);
  assert.equal(catalogPage(catalog, { query: 'SOLRAD-1' }).items[0].id, '46');
});

test('Recently visited and pinned objects appear once, filters and page boundaries agree', () => {
  const catalog = new Map(Array.from({ length: 72 }, (_, i) =>
    item(String(i), 'Sample ' + i, i % 2 ? 'MEO' : 'LEO', i % 4 ? 'payload' : 'debris')));
  const page = index => catalogPage(catalog, { page:index, recent:['17', '4', '17', '99'] }, ['4', '8']);
  const ids = [0, 1, 2].flatMap(i => page(i).items.map(row => row.id));
  assert.deepEqual(ids.slice(0, 4), ['17', '4', '8', '46']);
  assert.deepEqual(new Set(ids), new Set(catalog.keys()));
  assert.equal(ids.length, catalog.size);
  assert.equal(page(19).page, 2);
  const filtered = catalogPage(catalog, { orbit:'LEO', type:'debris' });
  assert.equal(filtered.total, 18);
  assert.ok(filtered.items.every(row => row.orbit === 'LEO' && row.type === 'debris'));
  assert.deepEqual(catalogPage(catalog, { orbit:'HEO', page:7 }), { page:0, first:0, total:0, items:[] });
});
