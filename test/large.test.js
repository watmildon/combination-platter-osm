import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup, LargeLookupError } from '../src/lookup.js';
import { fakeFetch, sparql, keyB, isQlever } from './helpers/fake-fetch.js';

// taginfo /stats for one key: answers with the given count per element type.
const stats = (key, all, types = {}) => [
  (u) => u.includes('/stats') && new URL(u).searchParams.get('key') === key,
  { json: { data: [{ type: 'all', count: all }, ...Object.entries(types).map(([type, count]) => ({ type, count }))] } },
];
const qlever = [isQlever, sparql([keyB('mimics', 3), keyB('height', 2)])];
const isStats = (u) => u.includes('/stats');
const LIMIT = 1_000_000;

test('QLever-only: a big input is stopped before QLever is asked', async () => {
  const fetchFn = fakeFetch([stats('postal_code', 1_325_602), qlever]);
  await assert.rejects(
    lookup({ key: 'postal_code', value: null }, { fetchFn, source: 'qlever', warnAbove: LIMIT }),
    (err) => {
      assert.ok(err instanceof LargeLookupError);
      assert.deepEqual(err.term, { key: 'postal_code', value: null });
      assert.equal(err.count, 1_325_602);
      return true;
    });
  assert.ok(!fetchFn.calls.some((c) => isQlever(c.url)));
});

test('QLever-only: a small input goes ahead', async () => {
  const fetchFn = fakeFetch([stats('mimics', 2682), qlever]);
  const r = await lookup({ key: 'mimics', value: null }, { fetchFn, source: 'qlever', warnAbove: LIMIT });
  assert.equal(r.source, 'qlever');
  assert.equal(r.total, 3);
});

test('several terms: only the rarest term counts', async () => {
  const terms = [{ key: 'building', value: 'yes' }, { key: 'mimics', value: 'chimney' }];
  const fetchFn = fakeFetch([stats('building', 566_585_713), stats('mimics', 463), qlever]);
  const r = await lookup(terms, { fetchFn, warnAbove: LIMIT });
  assert.equal(r.source, 'qlever');
});

test('several terms: stopped when even the rarest is big, naming it', async () => {
  const terms = [{ key: 'building', value: 'yes' }, { key: 'amenity', value: 'bench' }];
  const fetchFn = fakeFetch([stats('building', 566_585_713), stats('amenity', 3_492_365), qlever]);
  await assert.rejects(lookup(terms, { fetchFn, warnAbove: LIMIT }), (err) => {
    assert.deepEqual(err.term, { key: 'amenity', value: 'bench' });
    assert.equal(err.count, 3_492_365);
    return true;
  });
});

test('auto fallback reuses the count taginfo already gave', async () => {
  const fetchFn = fakeFetch([
    [(u) => u.includes('/combinations'), { json: { total: 0, data: [] } }],
    stats('mimics', 2_000_000),
    qlever,
  ]);
  await assert.rejects(lookup({ key: 'mimics', value: null }, { fetchFn, warnAbove: LIMIT }), LargeLookupError);
  assert.equal(fetchFn.calls.filter((c) => isStats(c.url)).length, 1);
});

test('the count for the chosen element type is used', async () => {
  const fetchFn = fakeFetch([stats('amenity', 3_492_365, { nodes: 900_000 }), qlever]);
  const r = await lookup({ key: 'amenity', value: 'bench' }, { fetchFn, source: 'qlever', filter: 'nodes', warnAbove: LIMIT });
  assert.equal(r.source, 'qlever');
});

test('if taginfo cannot give the count, the lookup goes ahead', async () => {
  const fetchFn = fakeFetch([[isStats, { status: 503, json: {} }], qlever]);
  const r = await lookup({ key: 'mimics', value: null }, { fetchFn, source: 'qlever', warnAbove: LIMIT });
  assert.equal(r.source, 'qlever');
});

test('without warnAbove there is no size check', async () => {
  const fetchFn = fakeFetch([qlever]);
  await lookup({ key: 'postal_code', value: null }, { fetchFn, source: 'qlever' });
  assert.ok(!fetchFn.calls.some((c) => isStats(c.url)));
});
