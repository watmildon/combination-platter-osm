import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQueries, totalFromKeys, TAG_ROW_LIMIT } from '../src/qlever.js';

const terms = [{ key: 'man_made', value: 'mast' }, { key: 'mimics', value: null }];

test('matching elements come from a DISTINCT subquery holding every input pattern', () => {
  for (const q of Object.values(buildQueries(terms, 'nodes')).slice(1)) {
    const sub = q.match(/\{ SELECT DISTINCT \?element WHERE \{\n([\s\S]*?)\n\s*\} \}/);
    assert.ok(sub, 'has the element subquery');
    assert.match(sub[1], /Key:man_made> "mast" \./);
    assert.match(sub[1], /Key:mimics> \?inputValue1 \./);
    assert.match(sub[1], /\?element a <https:\/\/www\.openstreetmap\.org\/node> \./);
    assert.doesNotMatch(sub[1], /\?key/);
  }
});

test('the key filter runs after grouping', () => {
  const { keys, tags } = buildQueries(terms);
  for (const [q, group] of [[keys, 'GROUP BY ?key\n'], [tags, 'GROUP BY ?key ?value\n']]) {
    const g = q.indexOf(group);
    const f = q.indexOf('FILTER(STRSTARTS(STR(?key)');
    assert.ok(g !== -1 && f !== -1 && g < f, 'FILTER comes after GROUP BY');
    assert.equal(q.match(/FILTER/g).length, 1);
  }
});

test('tags keep the row limit; keys stay complete', () => {
  const { keys, tags } = buildQueries(terms);
  assert.match(tags, new RegExp(`ORDER BY DESC\\(\\?count\\)\\nLIMIT ${TAG_ROW_LIMIT}$`));
  assert.doesNotMatch(keys, /LIMIT/);
});

test('totalFromKeys uses the smallest input key row (a split key like ref counts high)', () => {
  const row = (key, count) => ({ key: { value: `https://www.openstreetmap.org/wiki/Key:${key}` }, count: { value: String(count) } });
  const json = { results: { bindings: [row('ref', 1492865), row('highway', 1345327), row('name', 1040710)] } };
  assert.equal(totalFromKeys(json, [{ key: 'highway', value: 'motorway' }, { key: 'ref', value: null }]), 1345327);
});
