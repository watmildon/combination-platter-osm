import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchPresets, presetTerms, singularize, loadPresets, peekPresets, resetPresets } from '../src/presets.js';
import { suggestionPlan, presetSuggestions, applySuggestion } from '../src/suggest.js';

const PRESETS = JSON.parse(readFileSync(new URL('../data/presets.json', import.meta.url), 'utf8'));
const names = (query, limit = 5) => matchPresets(PRESETS, query, { limit }).map((p) => p.name);

test('the shipped preset file has names, tags and counts', () => {
  assert.ok(PRESETS.length > 1000);
  for (const p of PRESETS) {
    assert.equal(typeof p.name, 'string');
    assert.ok(Object.keys(p.tags).length > 0, p.name);
    assert.ok(Object.keys(p.tags).every((k) => !k.includes('*')), p.name);
    assert.equal(typeof p.count, 'number', p.name);
  }
});

test('plain words find the matching feature first', () => {
  assert.equal(names('street lamp')[0], 'Street Lamp');
  assert.equal(names('bench')[0], 'Bench');
  assert.equal(names('supermarket')[0], 'Supermarket');
  assert.ok(names('streetlight').includes('Street Lamp'), 'via the search terms');
  assert.equal(names('benches')[0], 'Bench', 'plurals still match');
  assert.deepEqual(names(''), []);
});

test('within a tier, the more used tag ranks first', () => {
  const presets = [
    { name: 'Pool Supply Store', tags: { shop: 'swimming_pool' }, count: 3000 },
    { name: 'Swimming Pool', tags: { leisure: 'swimming_pool' }, count: 3_000_000 },
  ];
  assert.deepEqual(matchPresets(presets, 'pool').map((p) => p.name), ['Swimming Pool', 'Pool Supply Store']);
});

test('singularize handles the common English plurals', () => {
  assert.equal(singularize('castles'), 'castle');
  assert.equal(singularize('golf courses'), 'golf course');
  assert.equal(singularize('libraries'), 'library');
  assert.equal(singularize('churches'), 'church');
  assert.equal(singularize('grass'), 'grass');
});

test('a preset becomes search terms; * means the whole key', () => {
  assert.deepEqual(presetTerms({ tags: { highway: 'street_lamp' } }), [{ key: 'highway', value: 'street_lamp' }]);
  assert.deepEqual(presetTerms({ tags: { amenity: 'place_of_worship', religion: 'christian' } }),
    [{ key: 'amenity', value: 'place_of_worship' }, { key: 'religion', value: 'christian' }]);
  assert.deepEqual(presetTerms({ tags: { advertising: '*' } }), [{ key: 'advertising', value: null }]);
});

test('suggestionPlan: words ask the presets, key-like text asks taginfo', () => {
  assert.deepEqual(suggestionPlan({ text: 'bench' }), { taginfo: { mode: 'key', query: 'bench' }, words: 'bench' });
  assert.deepEqual(suggestionPlan({ text: 'street lamp' }), { taginfo: null, words: 'street lamp' });
  assert.deepEqual(suggestionPlan({ text: 'lamp_type' }), { taginfo: { mode: 'key', query: 'lamp_type' }, words: null });
  assert.deepEqual(suggestionPlan({ text: 'addr:st' }), { taginfo: { mode: 'key', query: 'addr:st' }, words: null });
  assert.deepEqual(suggestionPlan({ text: 'highway=st' }), { taginfo: { mode: 'value', key: 'highway', query: 'st' }, words: null });
  assert.deepEqual(suggestionPlan({ text: 'b' }), { taginfo: null, words: null });
});

test('picking a feature puts its tags in place of the words', () => {
  const [lamp] = presetSuggestions(PRESETS, 'street lamp', 1);
  assert.deepEqual(lamp, { kind: 'preset', name: 'Street Lamp', terms: [{ key: 'highway', value: 'street_lamp' }], count: lamp.count, approx: false });
  assert.deepEqual(applySuggestion('street lamp', { text: 'street lamp', start: 0, end: 11 }, lamp),
    { text: 'highway=street_lamp', caret: 19 });

  const church = { kind: 'preset', terms: [{ key: 'amenity', value: 'place_of_worship' }, { key: 'religion', value: 'christian' }] };
  const text = 'wheelchair=yes + church';
  assert.equal(applySuggestion(text, { text: 'church', start: 17, end: 23 }, church).text,
    'wheelchair=yes + amenity=place_of_worship + religion=christian');
});

test('loadPresets fetches once and shares the answer', async () => {
  resetPresets();
  let calls = 0;
  const fetchFn = async () => { calls++; return { ok: true, json: async () => PRESETS.slice(0, 3) }; };
  const [a, b] = await Promise.all([loadPresets({ fetchFn }), loadPresets({ fetchFn })]);
  assert.equal(calls, 1);
  assert.equal(a.length, 3);
  assert.equal(b, a);
  assert.equal(peekPresets(), a);
  await loadPresets({ fetchFn });
  assert.equal(calls, 1);
  resetPresets();
});

test('a failed preset load resolves to null and is not retried at once', async () => {
  resetPresets();
  let calls = 0;
  const fetchFn = async () => { calls++; return { ok: false, status: 404 }; };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await loadPresets({ fetchFn }), null);
    assert.equal(await loadPresets({ fetchFn }), null);
    assert.equal(calls, 1);
  } finally {
    console.warn = warn;
    resetPresets();
  }
});
