import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeSegment, suggestionRequest, suggestionUrl, normalizeSuggestions, applySuggestion } from '../src/suggest.js';

test('activeSegment finds the term under the caret', () => {
  assert.deepEqual(activeSegment('man_made=mast + mim', 19), { text: 'mim', start: 16, end: 19 });
  assert.deepEqual(activeSegment('man_made=ma + mimics', 5), { text: 'man_made=ma', start: 0, end: 11 });
  assert.deepEqual(activeSegment('a=b + ', 6), { text: '', start: 6, end: 6 });
});

test('suggestionRequest: keys before =, values after', () => {
  assert.deepEqual(suggestionRequest({ text: 'mim' }), { mode: 'key', query: 'mim' });
  assert.equal(suggestionRequest({ text: 'm' }), null, 'too short to be useful');
  assert.deepEqual(suggestionRequest({ text: 'man_made=chi' }), { mode: 'value', key: 'man_made', query: 'chi' });
  assert.deepEqual(suggestionRequest({ text: 'man_made=' }), { mode: 'value', key: 'man_made', query: '' });
  assert.equal(suggestionRequest({ text: '=x' }), null);
});

test('suggestionUrl targets taginfo keys/all and key/values', () => {
  const k = new URL(suggestionUrl({ mode: 'key', query: 'mim' }, 'nodes'));
  assert.equal(k.pathname, '/api/4/keys/all');
  assert.equal(k.searchParams.get('query'), 'mim');
  assert.equal(k.searchParams.get('sortname'), 'count_nodes');

  const v = new URL(suggestionUrl({ mode: 'value', key: 'man_made', query: '' }));
  assert.equal(v.pathname, '/api/4/key/values');
  assert.equal(v.searchParams.get('key'), 'man_made');
  assert.equal(v.searchParams.has('query'), false);
});

test('normalizeSuggestions', () => {
  assert.deepEqual(
    normalizeSuggestions({ mode: 'key', query: 'mim' }, { data: [{ key: 'mimics', count_all: 2686, count_ways: 204 }] }, 'ways'),
    [{ kind: 'key', key: 'mimics', value: null, count: 204, description: null }]);
  assert.deepEqual(
    normalizeSuggestions({ mode: 'value', key: 'man_made', query: 'chi' }, { data: [
      { value: 'chimney', count: 119385, description: 'A tall chimney' },
      { value: '', count: 3, description: '' },
    ] }),
    [{ kind: 'value', key: 'man_made', value: 'chimney', count: 119385, description: 'A tall chimney' }]);
});

test('applySuggestion replaces only the active term', () => {
  const text = 'man_made=mast + mim';
  const seg = activeSegment(text, text.length);
  assert.deepEqual(applySuggestion(text, seg, { kind: 'key', key: 'mimics', value: null }),
    { text: 'man_made=mast + mimics=', caret: 23 });

  const t2 = 'man_made=ma + mimics';
  assert.deepEqual(applySuggestion(t2, activeSegment(t2, 5), { kind: 'value', key: 'man_made', value: 'mast' }),
    { text: 'man_made=mast + mimics', caret: 13 });
});

test('applySuggestion spaces out a term typed straight after +', () => {
  const text = 'a=b +';
  assert.deepEqual(applySuggestion(text, activeSegment(text, 5), { kind: 'key', key: 'mimics', value: null }),
    { text: 'a=b + mimics=', caret: 13 });
});

test('applySuggestion quotes values containing separators', () => {
  const text = 'name=A';
  assert.equal(applySuggestion(text, activeSegment(text), { kind: 'value', key: 'name', value: 'A & B' }).text, 'name="A & B"');
});
