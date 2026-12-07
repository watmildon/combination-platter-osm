import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuery, parseInput, splitTerms, formatInput, InputError } from '../src/parse.js';
import { buildQueries, parseRows } from '../src/qlever.js';
import { lookup } from '../src/lookup.js';
import { fakeFetch, sparql, keyB, isQlever } from './helpers/fake-fetch.js';

test('parseQuery splits on + and &, with or without spaces', () => {
  const expected = [{ key: 'man_made', value: 'mast' }, { key: 'mimics', value: 'chimney' }];
  assert.deepEqual(parseQuery('man_made=mast + mimics=chimney'), expected);
  assert.deepEqual(parseQuery('man_made=mast+mimics=chimney'), expected);
  assert.deepEqual(parseQuery('man_made=mast & mimics=chimney'), expected);
});

test('parseQuery mixes keys and tags', () => {
  assert.deepEqual(parseQuery('man_made=mast + mimics'), [{ key: 'man_made', value: 'mast' }, { key: 'mimics', value: null }]);
});

test('quotes protect separators inside values', () => {
  assert.deepEqual(parseQuery('name="A & B" + amenity=cafe'), [{ key: 'name', value: 'A & B' }, { key: 'amenity', value: 'cafe' }]);
  assert.deepEqual(parseQuery('phone="+44 1234"'), [{ key: 'phone', value: '+44 1234' }]);
});

test('trailing separators and duplicate terms are ignored', () => {
  assert.deepEqual(parseQuery('mimics=chimney +'), [{ key: 'mimics', value: 'chimney' }]);
  assert.deepEqual(parseQuery('a=b + a=b'), [{ key: 'a', value: 'b' }]);
});

test('a URL is one term even though it contains &', () => {
  assert.deepEqual(parseQuery('https://taginfo.openstreetmap.org/tags/?key=man_made&value=chimney'), [{ key: 'man_made', value: 'chimney' }]);
});

test('a term with no key is an InputError', () => {
  assert.throws(() => parseQuery('mimics=chimney + =x'), InputError);
});

test('parseInput (single-term) refuses several terms', () => {
  assert.throws(() => parseInput('a=b + c=d'), InputError);
});

test('splitTerms reports trimmed offsets', () => {
  assert.deepEqual(splitTerms('a=b + c'), [{ text: 'a=b', start: 0, end: 3 }, { text: 'c', start: 6, end: 7 }]);
  assert.deepEqual(splitTerms('a=b + '), [{ text: 'a=b', start: 0, end: 3 }, { text: '', start: 6, end: 6 }]);
});

test('formatInput joins terms and quotes values that need it', () => {
  assert.equal(formatInput([{ key: 'man_made', value: 'mast' }, { key: 'mimics', value: null }]), 'man_made=mast + mimics');
  assert.equal(formatInput([{ key: 'name', value: 'A & B' }]), 'name="A & B"');
  assert.deepEqual(parseQuery(formatInput([{ key: 'name', value: 'A & B' }, { key: 'x', value: '1+1' }])),
    [{ key: 'name', value: 'A & B' }, { key: 'x', value: '1+1' }]);
});

test('buildQueries adds one pattern per term', () => {
  const q = buildQueries([{ key: 'man_made', value: 'mast' }, { key: 'mimics', value: null }]);
  assert.match(q.total, /Key:man_made> "mast" \./);
  assert.match(q.total, /Key:mimics> \?inputValue1 \./);
});

test('parseRows keeps the value breakdown of key-only terms', () => {
  const terms = [{ key: 'man_made', value: 'mast' }, { key: 'mimics', value: null }];
  const rows = parseRows(sparql([
    keyB('man_made', 10), keyB('man_made', 10, 'mast'),   // fixed tag: both dropped
    keyB('mimics', 10), keyB('mimics', 7, 'chimney'),     // key-only term: key row dropped, values kept
    keyB('height', 4), keyB('height', 2, '30'),
  ]).json, terms, 10);
  assert.deepEqual(rows.map((r) => [r.key, r.value, !!r.inputKey]), [
    ['mimics', 'chimney', true],
    ['height', null, false],
    ['height', '30', false],
  ]);
});

const qleverRoutes = [
  [(u, b) => isQlever(u) && b.includes('AS ?total'), sparql([{ total: { value: '10' } }])],
  [(u, b) => isQlever(u) && /GROUP BY \?key\n/.test(b), sparql([keyB('height', 4)])],
  [(u, b) => isQlever(u) && b.includes('GROUP BY ?key ?value'), sparql([keyB('mimics', 7, 'chimney')])],
];

test('auto: several terms go straight to QLever', async () => {
  const fetchFn = fakeFetch(qleverRoutes);
  const terms = [{ key: 'man_made', value: 'mast' }, { key: 'mimics', value: null }];
  const r = await lookup(terms, { fetchFn });
  assert.equal(r.source, 'qlever');
  assert.match(r.fallbackReason, /one key or tag at a time/);
  assert.deepEqual(r.terms, terms);
  assert.ok(fetchFn.calls.every((c) => isQlever(c.url)));
});

test('taginfo-only with several terms is an InputError', async () => {
  const fetchFn = fakeFetch([]);
  await assert.rejects(lookup([{ key: 'a', value: null }, { key: 'b', value: null }], { fetchFn, source: 'taginfo' }), InputError);
  assert.equal(fetchFn.calls.length, 0);
});
