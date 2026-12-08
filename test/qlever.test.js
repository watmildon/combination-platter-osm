import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyIri, sparqlString, buildQueries, keyFromIri, parseRows, parseTotal, totalFromKeys, qleverUiUrl } from '../src/qlever.js';

const binding = (key, count, value) => ({
  key: { type: 'uri', value: `https://www.openstreetmap.org/wiki/Key:${key}` },
  count: { type: 'literal', value: String(count) },
  ...(value === undefined ? {} : { value: { type: 'literal', value } }),
});
const bindings = (rows) => ({ results: { bindings: rows } });

test('keyIri keeps colons and encodes IRI-illegal characters', () => {
  assert.equal(keyIri('addr:street'), '<https://www.openstreetmap.org/wiki/Key:addr:street>');
  assert.equal(keyIri('bad key>'), '<https://www.openstreetmap.org/wiki/Key:bad%20key%3E>');
});

test('sparqlString escapes quotes and backslashes', () => {
  assert.equal(sparqlString('chimney'), '"chimney"');
  assert.equal(sparqlString('a "b" \\ c'), '"a \\"b\\" \\\\ c"');
});

test('tag input binds the literal value', () => {
  const q = buildQueries({ key: 'mimics', value: 'chimney' });
  assert.match(q.total, /\?element <https:\/\/www\.openstreetmap\.org\/wiki\/Key:mimics> "chimney" \./);
  assert.match(q.keys, /GROUP BY \?key\n/);
  assert.match(q.tags, /GROUP BY \?key \?value/);
  assert.match(q.tags, /LIMIT 1000/);
  assert.doesNotMatch(q.total, /\ba </);
});

test('key input uses a variable for the value', () => {
  const q = buildQueries({ key: 'mascot', value: null });
  assert.match(q.keys, /Key:mascot> \?inputValue \./);
});

test('element type filter adds a type pattern', () => {
  const q = buildQueries({ key: 'mimics', value: 'chimney' }, 'nodes');
  assert.match(q.total, /\?element a <https:\/\/www\.openstreetmap\.org\/node> \./);
  assert.doesNotMatch(buildQueries({ key: 'x', value: null }, 'all').total, /\ba </);
});

test('keyFromIri decodes and rejects non-key IRIs', () => {
  assert.equal(keyFromIri('https://www.openstreetmap.org/wiki/Key:addr:street'), 'addr:street');
  assert.equal(keyFromIri('https://www.openstreetmap.org/wiki/Key:bad%20key'), 'bad key');
  assert.equal(keyFromIri('http://www.w3.org/1999/02/22-rdf-syntax-ns#type'), null);
});

test('parseRows computes share of input and drops the input key', () => {
  const rows = parseRows(bindings([
    binding('mimics', 463),
    binding('man_made', 463),
    binding('location', 396, 'roof'),
  ]), { key: 'mimics', value: 'chimney' }, 463);
  assert.deepEqual(rows, [
    { key: 'man_made', value: null, count: 463, ofInput: 1, ofOther: null },
    { key: 'location', value: 'roof', count: 396, ofInput: 396 / 463, ofOther: null },
  ]);
});

test('parseTotal reads the count, 0 when empty', () => {
  assert.equal(parseTotal(bindings([{ total: { value: '463' } }])), 463);
  assert.equal(parseTotal(bindings([])), 0);
});

test('totalFromKeys reads the input key row, 0 when empty', () => {
  const json = bindings([binding('man_made', 500), binding('mimics', 463), binding('location', 396)]);
  assert.equal(totalFromKeys(json, { key: 'mimics', value: 'chimney' }), 463);
  assert.equal(totalFromKeys(json, [{ key: 'mimics', value: null }, { key: 'height', value: '30' }]), 463);
  assert.equal(totalFromKeys(bindings([]), { key: 'mimics', value: null }), 0);
  assert.throws(() => totalFromKeys({ exception: 'boom' }, { key: 'x', value: null }), /unexpected response/);
});

test('malformed QLever responses raise', () => {
  assert.throws(() => parseTotal({ exception: 'boom' }), /unexpected response/);
});

test('qleverUiUrl links to the osm-planet UI', () => {
  const url = new URL(qleverUiUrl('SELECT 1'));
  assert.equal(url.origin + url.pathname, 'https://qlever.dev/osm-planet/');
  assert.equal(url.searchParams.get('query'), 'SELECT 1');
  assert.equal(url.searchParams.get('exec'), 'true');
});
