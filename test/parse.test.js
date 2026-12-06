import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, formatInput, InputError } from '../src/parse.js';

test('bare key', () => {
  assert.deepEqual(parseInput('mascot'), { key: 'mascot', value: null });
});

test('key=* and key= are treated as a key', () => {
  assert.deepEqual(parseInput('mascot=*'), { key: 'mascot', value: null });
  assert.deepEqual(parseInput('mascot='), { key: 'mascot', value: null });
});

test('tag, with whitespace and quotes tolerated', () => {
  assert.deepEqual(parseInput('mimics=chimney'), { key: 'mimics', value: 'chimney' });
  assert.deepEqual(parseInput('  "mimics" = "chimney" '), { key: 'mimics', value: 'chimney' });
});

test('only the first = splits key from value', () => {
  assert.deepEqual(parseInput('note=a=b'), { key: 'note', value: 'a=b' });
});

test('keys with colons survive', () => {
  assert.deepEqual(parseInput('addr:street'), { key: 'addr:street', value: null });
  assert.deepEqual(parseInput('tower:type=communication'), { key: 'tower:type', value: 'communication' });
});

test('taginfo URLs', () => {
  assert.deepEqual(parseInput('https://taginfo.openstreetmap.org/keys/mascot#combinations'), { key: 'mascot', value: null });
  assert.deepEqual(parseInput('https://taginfo.openstreetmap.org/tags/mimics=chimney'), { key: 'mimics', value: 'chimney' });
  assert.deepEqual(parseInput('https://taginfo.openstreetmap.org/tags/?key=man_made&value=chimney'), { key: 'man_made', value: 'chimney' });
});

test('wiki URLs, including language-prefixed pages', () => {
  assert.deepEqual(parseInput('https://wiki.openstreetmap.org/wiki/Key:man_made'), { key: 'man_made', value: null });
  assert.deepEqual(parseInput('https://wiki.openstreetmap.org/wiki/Tag:man_made%3Dchimney'), { key: 'man_made', value: 'chimney' });
  assert.deepEqual(parseInput('https://wiki.openstreetmap.org/wiki/DE:Tag:amenity=bench'), { key: 'amenity', value: 'bench' });
});

test('empty input is an InputError', () => {
  assert.throws(() => parseInput('   '), InputError);
  assert.throws(() => parseInput('=chimney'), InputError);
});

test('formatInput round-trips', () => {
  assert.equal(formatInput({ key: 'mascot', value: null }), 'mascot');
  assert.equal(formatInput({ key: 'mimics', value: 'chimney' }), 'mimics=chimney');
});
