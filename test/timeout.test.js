import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchQlever, fetchKeyTotals, fetchTagTotals, QLEVER_TIMEOUT_S } from '../src/qlever.js';
import { fakeFetch, sparql, keyB, isQlever } from './helpers/fake-fetch.js';

// The fake fetch records the parsed `query`; read the raw body for `timeout`.
function recordingFetch(reply) {
  const bodies = [];
  const fn = async (url, init = {}) => {
    bodies.push(new URLSearchParams(init.body));
    const { status = 200, json } = reply(new URLSearchParams(init.body).get('query'));
    return { ok: status < 400, status, json: async () => json };
  };
  fn.bodies = bodies;
  return fn;
}

const okFor = (q) => (q.includes('AS ?total') ? sparql([{ total: { value: '1' } }]) : sparql([keyB('height', 1)]));

test('results queries ask QLever to stop after 90 seconds', async () => {
  const fetchFn = recordingFetch(okFor);
  await fetchQlever({ key: 'mimics', value: 'chimney' }, { fetchFn });
  assert.equal(fetchFn.bodies.length, 3);
  for (const b of fetchFn.bodies) assert.equal(b.get('timeout'), `${QLEVER_TIMEOUT_S.results}s`);
  assert.equal(QLEVER_TIMEOUT_S.results, 90);
});

test('"% of other" queries ask QLever to stop after 60 seconds', async () => {
  const rows = [{ key: 'location', value: 'roof', count: 1, ofInput: 1, ofOther: null }];
  const fetchFn = recordingFetch(() => sparql([]));
  await fetchKeyTotals(rows, { fetchFn });
  await fetchTagTotals(rows, { fetchFn });
  assert.deepEqual(fetchFn.bodies.map((b) => b.get('timeout')), ['60s', '60s']);
});

test('timeouts stay within what qlever.dev accepts (300s)', () => {
  for (const s of Object.values(QLEVER_TIMEOUT_S)) assert.ok(s > 0 && s <= 300);
});

test('a QLever timeout becomes a plain-language error', async () => {
  const fetchFn = fakeFetch([[isQlever, { status: 429, json: { exception: 'Operation timed out. Last operation: Sort (internal order) on ?key' } }]]);
  await assert.rejects(fetchQlever({ key: 'x', value: null }, { fetchFn }), (err) => {
    assert.equal(err.message, 'QLever gave up after 90 seconds');
    assert.equal(err.status, 429);
    return true;
  });
});

test('other 429s keep the status-code message', async () => {
  const fetchFn = fakeFetch([[isQlever, { status: 429, json: { exception: 'Too many requests' } }]]);
  await assert.rejects(fetchQlever({ key: 'x', value: null }, { fetchFn }), /QLever returned HTTP 429/);
});
