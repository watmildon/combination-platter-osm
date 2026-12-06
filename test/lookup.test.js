import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup } from '../src/lookup.js';

// A fake fetch that routes by URL / SPARQL text and records what was called.
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const body = init.body ? new URLSearchParams(init.body).get('query') : '';
    calls.push({ url, body });
    for (const [match, reply] of routes) {
      if (match(url, body)) {
        if (reply instanceof Error) throw reply;
        const { status = 200, json } = typeof reply === 'function' ? reply() : reply;
        return { ok: status < 400, status, json: async () => json };
      }
    }
    throw new Error(`unrouted fetch: ${url}`);
  };
  fn.calls = calls;
  return fn;
}

const taginfoCombos = (data) => ({ json: { total: data.length, data_until: '2026-12-06T00:59:04Z', data } });
const taginfoStats = (count) => ({ json: { data: [{ type: 'all', count }] } });
const sparql = (rows) => ({ json: { results: { bindings: rows } } });
const keyB = (k, c, v) => ({
  key: { value: `https://www.openstreetmap.org/wiki/Key:${k}` },
  count: { value: String(c) },
  ...(v ? { value: { value: v } } : {}),
});

const isCombos = (u) => String(u).includes('/combinations');
const isStats = (u) => String(u).includes('/stats');
const isQlever = (u) => String(u).startsWith('https://qlever.dev/');
const qTotal = (u, b) => isQlever(u) && b.includes('AS ?total');
const qKeys = (u, b) => isQlever(u) && /GROUP BY \?key\n/.test(b);
const qTags = (u, b) => isQlever(u) && b.includes('GROUP BY ?key ?value');

const qleverRoutes = [
  [qTotal, sparql([{ total: { value: '463' } }])],
  [qKeys, sparql([keyB('mimics', 463), keyB('man_made', 463)])],
  [qTags, sparql([keyB('mimics', 463, 'chimney'), keyB('location', 396, 'roof')])],
];

test('auto: uses taginfo when it has combinations', async () => {
  const fetchFn = fakeFetch([
    [isCombos, taginfoCombos([{ other_key: 'height', other_value: '', together_count: 5, to_fraction: 0.1, from_fraction: 0 }])],
    [isStats, taginfoStats(50)],
  ]);
  const r = await lookup({ key: 'man_made', value: 'chimney' }, { fetchFn });
  assert.equal(r.source, 'taginfo');
  assert.equal(r.total, 50);
  assert.equal(r.fallbackReason, null);
  assert.equal(r.rows.length, 1);
  assert.ok(!fetchFn.calls.some((c) => isQlever(c.url)));
});

test('auto: falls back to QLever when taginfo has no combinations', async () => {
  const fetchFn = fakeFetch([[isCombos, taginfoCombos([])], [isStats, taginfoStats(463)], ...qleverRoutes]);
  const r = await lookup({ key: 'mimics', value: 'chimney' }, { fetchFn });
  assert.equal(r.source, 'qlever');
  assert.match(r.fallbackReason, /no combination data for mimics=chimney/);
  assert.equal(r.total, 463);
  assert.deepEqual(r.rows.map((x) => [x.key, x.value]), [['man_made', null], ['location', 'roof']]);
});

test('auto: falls back to QLever when taginfo errors', async () => {
  const fetchFn = fakeFetch([[isCombos, { status: 503, json: {} }], [isStats, taginfoStats(1)], ...qleverRoutes]);
  const r = await lookup({ key: 'mimics', value: 'chimney' }, { fetchFn });
  assert.equal(r.source, 'qlever');
  assert.match(r.fallbackReason, /HTTP 503/);
});

test('taginfo-only: returns an empty result instead of falling back', async () => {
  const fetchFn = fakeFetch([[isCombos, taginfoCombos([])], [isStats, taginfoStats(463)]]);
  const r = await lookup({ key: 'mimics', value: 'chimney' }, { fetchFn, source: 'taginfo' });
  assert.equal(r.source, 'taginfo');
  assert.equal(r.rows.length, 0);
});

test('qlever-only: never calls taginfo', async () => {
  const fetchFn = fakeFetch(qleverRoutes);
  const r = await lookup({ key: 'mimics', value: 'chimney' }, { fetchFn, source: 'qlever' });
  assert.equal(r.source, 'qlever');
  assert.ok(fetchFn.calls.every((c) => isQlever(c.url)));
});

test('QLever HTTP errors surface with the status code', async () => {
  const fetchFn = fakeFetch([[isQlever, { status: 429, json: {} }]]);
  await assert.rejects(lookup({ key: 'x', value: null }, { fetchFn, source: 'qlever' }), /QLever returned HTTP 429/);
});
