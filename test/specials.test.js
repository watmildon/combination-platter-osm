import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COURSES, dayNumber, specialsFor, shuffled } from '../src/specials.js';
import { parseQuery, formatInput } from '../src/parse.js';

const at = (iso) => new Date(iso);

test('dayNumber follows the UTC calendar day', () => {
  assert.equal(dayNumber(at('2026-12-06T00:00:00Z')), dayNumber(at('2026-12-06T23:59:59.999Z')));
  assert.equal(dayNumber(at('2026-12-07T00:00:00Z')), dayNumber(at('2026-12-06T00:00:00Z')) + 1);
  // 23:30 in New York on the 6th is already the 7th in UTC.
  assert.equal(dayNumber(at('2026-12-06T23:30:00-05:00')), dayNumber(at('2026-12-07T12:00:00Z')));
});

test('everyone sees the same specials all day', () => {
  assert.deepEqual(specialsFor(at('2026-12-06T00:00:01Z')), specialsFor(at('2026-12-06T23:59:00Z')));
});

test('the specials change from one day to the next', () => {
  const ids = (d) => specialsFor(d).map((s) => s.q).join('|');
  assert.notEqual(ids(at('2026-12-06T12:00:00Z')), ids(at('2026-12-07T12:00:00Z')));
});

test('a day has the expected courses, in order, with no duplicates', () => {
  const s = specialsFor(at('2026-12-06T12:00:00Z'));
  const expected = COURSES.flatMap((c) => Array(c.picks).fill(c.name));
  assert.deepEqual(s.map((x) => x.course), expected);
  assert.equal(new Set(s.map((x) => x.q)).size, s.length);
  for (const x of s) assert.ok(x.note, `${x.q} has a note`);
});

test('each course serves its whole pool before repeating', () => {
  for (const course of COURSES) {
    const days = Math.ceil(course.items.length / course.picks);
    const served = [];
    for (let d = 0; d < days; d++) {
      const date = new Date((20000 + d) * 86_400_000 + 3_600_000);
      served.push(...specialsFor(date).filter((x) => x.course === course.name).map((x) => x.q));
    }
    const fullCycle = served.slice(0, course.items.length);
    assert.equal(new Set(fullCycle).size, course.items.length, `${course.name} repeats before finishing its pool`);
  }
});

test('every pool entry parses; platters have several terms, other courses one', () => {
  const seen = new Set();
  for (const course of COURSES) {
    for (const [q, note] of course.items) {
      const terms = parseQuery(q);
      assert.ok(note, `${q} has a note`);
      if (course.name === 'Combination platter') assert.ok(terms.length > 1, `${q} should combine terms`);
      else assert.equal(terms.length, 1, `${q} should be a single term`);
      const id = formatInput(terms);
      assert.ok(!seen.has(id), `${q} appears twice`);
      seen.add(id);
    }
  }
});

test('shuffled is deterministic and a permutation', () => {
  const items = ['a', 'b', 'c', 'd', 'e', 'f'];
  assert.deepEqual(shuffled(items, 'seed'), shuffled(items, 'seed'));
  assert.deepEqual([...shuffled(items, 'seed')].sort(), items);
  assert.deepEqual(items, ['a', 'b', 'c', 'd', 'e', 'f'], 'input not mutated');
});
