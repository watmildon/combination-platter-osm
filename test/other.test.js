import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOtherQueries, applyOtherCounts, fetchOtherCounts, OTHER_TAG_LIMIT, tagRowsByCount, rowId, fetchKeyTotals, fetchTagTotals, withOtherTotals } from '../src/qlever.js';
import { fakeFetch, sparql, keyB, isQlever } from './helpers/fake-fetch.js';

const rows = [
  { key: 'location', value: null, count: 397, ofInput: 0.86, ofOther: null },
  { key: 'location', value: 'roof', count: 396, ofInput: 0.85, ofOther: null },
  { key: 'operator', value: 'Vodafone', count: 50, ofInput: 0.1, ofOther: null },
];

test('no global-count queries when filtering by element type', () => {
  assert.equal(buildOtherQueries(rows, 'nodes'), null);
});

test('key counts use VALUES over distinct keys', () => {
  const q = buildOtherQueries(rows, 'all');
  assert.match(q.keys, /VALUES \?key \{ <[^>]+Key:location> <[^>]+Key:operator> \}/);
});

test('tag counts are a UNION of indexed subqueries, biggest first', () => {
  const q = buildOtherQueries(rows, 'all');
  assert.deepEqual(q.tagRows.map((r) => r.value), ['roof', 'Vodafone']);
  assert.match(q.tags, /SELECT \(0 AS \?i\) .*Key:location> "roof"/);
  assert.match(q.tags, /UNION/);
  assert.match(q.tags, /SELECT \(1 AS \?i\) .*Key:operator> "Vodafone"/);
});

test('tag counts are capped', () => {
  const many = Array.from({ length: OTHER_TAG_LIMIT + 5 }, (_, i) => ({ key: 'k', value: `v${i}`, count: i }));
  assert.equal(buildOtherQueries(many, 'all').tagRows.length, OTHER_TAG_LIMIT);
});

test('applyOtherCounts divides by planet-wide totals and leaves gaps as null', () => {
  const other = buildOtherQueries(rows, 'all');
  const out = applyOtherCounts(rows, other,
    sparql([keyB('location', 4000)]).json,
    sparql([{ i: { value: '0' }, count: { value: '1000' } }]).json);
  assert.deepEqual(out.map((r) => r.ofOther), [397 / 4000, 396 / 1000, null]);
  assert.equal(rows[0].ofOther, null, 'input rows are not mutated');
});

test('fetchOtherCounts runs both queries against QLever', async () => {
  const fetchFn = fakeFetch([
    [(u, b) => isQlever(u) && b.includes('VALUES ?key'), sparql([keyB('location', 4000), keyB('operator', 500)])],
    [(u, b) => isQlever(u) && b.includes('UNION'), sparql([{ i: { value: '0' }, count: { value: '1000' } }, { i: { value: '1' }, count: { value: '100' } }])],
  ]);
  const out = await fetchOtherCounts({ rows, filter: 'all' }, { fetchFn });
  assert.deepEqual(out.map((r) => r.ofOther), [397 / 4000, 396 / 1000, 0.5]);
  assert.equal(fetchFn.calls.length, 2);
});

test('fetchOtherCounts is a no-op with a type filter', async () => {
  const fetchFn = fakeFetch([]);
  assert.equal(await fetchOtherCounts({ rows, filter: 'ways' }, { fetchFn }), rows);
  assert.equal(fetchFn.calls.length, 0);
});

test('tagRowsByCount orders tag rows most common first and skips key rows', () => {
  const ranked = tagRowsByCount([...rows].reverse());
  assert.deepEqual(ranked.map((r) => r.value), ['roof', 'Vodafone']);
});

test('fetchKeyTotals sends one VALUES query and maps keys to totals', async () => {
  const fetchFn = fakeFetch([[(u, b) => isQlever(u) && b.includes('VALUES ?key'), sparql([keyB('location', 4000)])]]);
  const totals = await fetchKeyTotals(rows, { fetchFn });
  assert.equal(totals.get('location'), 4000);
  assert.equal(fetchFn.calls.length, 1);
});

test('fetchTagTotals counts just the given batch', async () => {
  const batch = tagRowsByCount(rows).slice(1, 2); // only operator=Vodafone
  const fetchFn = fakeFetch([[(u, b) => isQlever(u) && b.includes('UNION') === false && b.includes('"Vodafone"'),
    sparql([{ i: { value: '0' }, count: { value: '100' } }])]]);
  const totals = await fetchTagTotals(batch, { fetchFn });
  assert.deepEqual([...totals.entries()], [[rowId(batch[0]), 100]]);
  assert.doesNotMatch(fetchFn.calls[0].body, /"roof"/);
});

test('fetchKeyTotals and fetchTagTotals make no request when there is nothing to count', async () => {
  const fetchFn = fakeFetch([]);
  assert.equal((await fetchKeyTotals([], { fetchFn })).size, 0);
  assert.equal((await fetchTagTotals([], { fetchFn })).size, 0);
  assert.equal(fetchFn.calls.length, 0);
});

test('withOtherTotals merges key and tag totals independently', () => {
  const afterKeys = withOtherTotals(rows, new Map([['location', 4000]]), null);
  const afterBoth = withOtherTotals(afterKeys, null, new Map([[rowId(rows[2]), 100]]));
  assert.deepEqual(afterBoth.map((r) => r.ofOther), [397 / 4000, null, 0.5]);
});

test('batches are 100 tag rows', () => {
  assert.equal(OTHER_TAG_LIMIT, 100);
});
