import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combinationsUrl, statsUrl, taginfoPageUrl, totalFromStats, normalizeCombinations } from '../src/taginfo.js';

test('combinationsUrl picks the key or tag endpoint', () => {
  const k = new URL(combinationsUrl({ key: 'mascot', value: null }));
  assert.equal(k.pathname, '/api/4/key/combinations');
  assert.equal(k.searchParams.get('key'), 'mascot');
  assert.equal(k.searchParams.has('value'), false);
  assert.equal(k.searchParams.get('rp'), '999');

  const t = new URL(combinationsUrl({ key: 'man_made', value: 'chimney' }, 'nodes'));
  assert.equal(t.pathname, '/api/4/tag/combinations');
  assert.equal(t.searchParams.get('value'), 'chimney');
  assert.equal(t.searchParams.get('filter'), 'nodes');
});

test('statsUrl and page URL', () => {
  assert.equal(new URL(statsUrl({ key: 'mimics', value: 'chimney' })).pathname, '/api/4/tag/stats');
  assert.equal(taginfoPageUrl({ key: 'mimics', value: 'chimney' }), 'https://taginfo.openstreetmap.org/tags/mimics=chimney#combinations');
  assert.equal(taginfoPageUrl({ key: 'addr:street', value: null }), 'https://taginfo.openstreetmap.org/keys/addr%3Astreet#combinations');
});

test('totalFromStats picks the row for the element filter', () => {
  const stats = { data: [
    { type: 'all', count: 463 }, { type: 'nodes', count: 460 },
    { type: 'ways', count: 3 }, { type: 'relations', count: 0 },
  ] };
  assert.equal(totalFromStats(stats), 463);
  assert.equal(totalFromStats(stats, 'ways'), 3);
  assert.equal(totalFromStats({ data: [] }), null);
});

test('normalizeCombinations maps fractions and blank values', () => {
  const rows = normalizeCombinations({ data: [
    { other_key: 'backrest', other_value: '', together_count: 10, to_fraction: 0.5, from_fraction: 0.9 },
    { other_key: 'backrest', other_value: 'yes', together_count: 8, to_fraction: 0.4, from_fraction: 0.8 },
    { other_key: 'name', together_count: 7, to_fraction: 0.3, from_fraction: 0.01 },
  ] });
  assert.deepEqual(rows, [
    { key: 'backrest', value: null, count: 10, ofInput: 0.5, ofOther: 0.9 },
    { key: 'backrest', value: 'yes', count: 8, ofInput: 0.4, ofOther: 0.8 },
    { key: 'name', value: null, count: 7, ofInput: 0.3, ofOther: 0.01 },
  ]);
});
