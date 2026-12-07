import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { DISHES } from '../src/dishes.js';
import { parseQuery } from '../src/parse.js';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

test('every dish is a single key or tag', () => {
  for (const d of DISHES) assert.equal(parseQuery(d.q).length, 1, d.q);
});

test('dishes, names and tags are all distinct', () => {
  for (const field of ['icon', 'name', 'q']) {
    assert.equal(new Set(DISHES.map((d) => d[field])).size, DISHES.length, `duplicate ${field}`);
  }
});

test('every dish icon has a CSS class pointing at an SVG that exists', () => {
  for (const d of DISHES) {
    const m = css.match(new RegExp(String.raw`\.i-${d.icon}\s*\{\s*--icon:\s*url\("([^"]+)"\)`));
    assert.ok(m, `.i-${d.icon} is defined in style.css`);
    assert.ok(existsSync(new URL(`../${m[1]}`, import.meta.url)), `${m[1]} exists`);
  }
});

test('the belt has enough dishes to stay wider than the card', () => {
  // style.css spaces dishes so 16 make a set (~1040px) wider than the card (≤984px).
  assert.ok(DISHES.length >= 16);
});
