import { test } from 'node:test';
import assert from 'node:assert/strict';
import { equalsInValue } from '../src/parse.js';

test('two tags missing a + are spotted, with the + suggested', () => {
  assert.deepEqual(equalsInValue('highway=motorway lanes=6'),
    { value: 'motorway lanes=6', suggestion: 'highway=motorway + lanes=6' });
});

test('values with spaces split before the next key', () => {
  assert.deepEqual(equalsInValue('name=Main Street lanes=2'),
    { value: 'Main Street lanes=2', suggestion: 'name=Main Street + lanes=2' });
  assert.equal(equalsInValue('highway=motorway lanes=6 maxspeed=100').suggestion,
    'highway=motorway + lanes=6 + maxspeed=100');
});

test('spaces around = are kept with their tag', () => {
  assert.equal(equalsInValue('highway = motorway lanes = 6').suggestion, 'highway = motorway + lanes = 6');
});

test('other terms are kept as they are', () => {
  assert.equal(equalsInValue('amenity=cafe + highway=motorway lanes=6').suggestion,
    'amenity=cafe + highway=motorway + lanes=6');
});

test('an = with no word before it to split at: warning, no suggestion', () => {
  assert.deepEqual(equalsInValue('a=b=c'), { value: 'b=c', suggestion: null });
});

test('no warning for ordinary input, quoted values or URLs', () => {
  assert.equal(equalsInValue('highway=motorway + lanes=6'), null);
  assert.equal(equalsInValue('name=Main Street'), null);
  assert.equal(equalsInValue('mascot'), null);
  assert.equal(equalsInValue('website="https://example.com/?a=b"'), null);
  assert.equal(equalsInValue("website='https://example.com/?a=b'"), null);
  assert.equal(equalsInValue('https://taginfo.openstreetmap.org/tags/?key=man_made&value=chimney'), null);
});
