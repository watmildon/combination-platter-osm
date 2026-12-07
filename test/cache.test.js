import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCache } from '../src/cache.js';

test('stores and returns values', () => {
  const c = createCache(3);
  c.set('a', 1);
  assert.equal(c.get('a'), 1);
  assert.equal(c.get('missing'), undefined);
});

test('evicts the least recently used entry', () => {
  const c = createCache(2);
  c.set('a', 1);
  c.set('b', 2);
  c.get('a'); // a is now more recent than b
  c.set('c', 3);
  assert.equal(c.get('b'), undefined);
  assert.equal(c.get('a'), 1);
  assert.equal(c.get('c'), 3);
  assert.equal(c.size, 2);
});

test('setting an existing key replaces it without growing', () => {
  const c = createCache(2);
  c.set('a', 1);
  c.set('a', 2);
  assert.equal(c.get('a'), 2);
  assert.equal(c.size, 1);
});
