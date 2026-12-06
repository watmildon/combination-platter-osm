import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectRows, formatPercent, formatCount, wikiUrl } from '../src/table.js';

const rows = [
  { key: 'location', value: null, count: 397, ofInput: 0.86, ofOther: null },
  { key: 'location', value: 'roof', count: 396, ofInput: 0.85, ofOther: null },
  { key: 'man_made', value: null, count: 463, ofInput: 1, ofOther: null },
  { key: 'operator', value: 'Vodafone', count: 50, ofInput: 0.1, ofOther: null },
];
const ids = (rs) => rs.map((r) => (r.value === null ? r.key : `${r.key}=${r.value}`));

test('default sort is count descending', () => {
  assert.deepEqual(ids(selectRows(rows)), ['man_made', 'location', 'location=roof', 'operator=Vodafone']);
});

test('show keys / tags', () => {
  assert.deepEqual(ids(selectRows(rows, { show: 'keys' })), ['man_made', 'location']);
  assert.deepEqual(ids(selectRows(rows, { show: 'tags' })), ['location=roof', 'operator=Vodafone']);
});

test('text filter matches key or value, case-insensitively', () => {
  assert.deepEqual(ids(selectRows(rows, { text: 'ROOF' })), ['location=roof']);
  assert.deepEqual(ids(selectRows(rows, { text: 'loc' })), ['location', 'location=roof']);
});

test('null values sort last in both directions', () => {
  assert.deepEqual(ids(selectRows(rows, { sortBy: 'value', sortDir: 'asc' })).slice(0, 2), ['location=roof', 'operator=Vodafone']);
  assert.deepEqual(ids(selectRows(rows, { sortBy: 'value', sortDir: 'desc' })).slice(0, 2), ['operator=Vodafone', 'location=roof']);
});

test('does not mutate the input array', () => {
  const copy = [...rows];
  selectRows(rows, { sortBy: 'key', sortDir: 'asc' });
  assert.deepEqual(rows, copy);
});

test('formatPercent', () => {
  assert.equal(formatPercent(null), '—');
  assert.equal(formatPercent(0), '0%');
  assert.equal(formatPercent(0.00001), '<0.01%');
  assert.equal(formatPercent(0.0042), '0.42%');
  assert.equal(formatPercent(0.8553), '85.5%');
  assert.equal(formatPercent(0.99999), '>99.9%');
  assert.equal(formatPercent(1), '100.0%');
});

test('formatCount', () => {
  assert.equal(formatCount(2404621), '2,404,621');
  assert.equal(formatCount(null), '—');
});

test('wikiUrl', () => {
  assert.equal(wikiUrl({ key: 'man_made', value: null }), 'https://wiki.openstreetmap.org/wiki/Key:man_made');
  assert.equal(wikiUrl({ key: 'mimics', value: 'chimney' }), 'https://wiki.openstreetmap.org/wiki/Tag:mimics=chimney');
});
