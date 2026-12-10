import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regionParam, parseRegionParam, parseRegionText, regionLabel } from '../src/region.js';
import { buildQueries, buildOtherQueries } from '../src/qlever.js';
import { lookup } from '../src/lookup.js';
import { InputError } from '../src/parse.js';
import { mapResults, searchPlaces, resetRateLimit, buildSearchUrl } from '../src/nominatim.js';
import { fakeFetch, sparql, keyB, isQlever } from './helpers/fake-fetch.js';

const france = { type: 'relation', id: 2202162, name: 'France' };
const lamp = { key: 'highway', value: 'street_lamp' };

test('region URL parameter round-trips', () => {
  assert.equal(regionParam(france), 'r2202162');
  assert.equal(regionParam({ type: 'way', id: 5 }), 'w5');
  assert.equal(regionParam(null), null);
  assert.deepEqual(parseRegionParam('r2202162', 'France'), france);
  assert.deepEqual(parseRegionParam('W5'), { type: 'way', id: 5, name: null });
  for (const bad of [null, '', 'n5', 'r', 'r0', 'r12x', 'France']) assert.equal(parseRegionParam(bad), null, bad);
});

test('an OSM id or URL can be typed instead of a place name', () => {
  const rel = { type: 'relation', id: 2202162, name: null };
  for (const text of ['r2202162', 'relation/2202162', 'relation 2202162', 'https://www.openstreetmap.org/relation/2202162',
    'openstreetmap.org/relation/2202162#map=5/46/2']) {
    assert.deepEqual(parseRegionText(text), rel, text);
  }
  assert.deepEqual(parseRegionText('https://www.openstreetmap.org/way/42'), { type: 'way', id: 42, name: null });
  for (const name of ['France', 'Relation Street', 'node/5', 'r2202162 France']) assert.equal(parseRegionText(name), null, name);
  assert.equal(regionLabel(rel), 'relation 2202162');
  assert.equal(regionLabel(france), 'France');
});

test('the region test sits in the element subquery of every query', () => {
  const q = buildQueries([lamp], 'nodes', france);
  for (const text of [q.keys, q.tags]) {
    const sub = text.match(/\{ SELECT DISTINCT \?element WHERE \{\n([\s\S]*?)\n\s*\} \}/)[1];
    assert.match(sub, /\?element <http:\/\/www\.opengis\.net\/ont\/geosparql#hasGeometry>\/<http:\/\/www\.opengis\.net\/ont\/geosparql#asWKT> \?elementGeometry \./);
    assert.match(sub, /<https:\/\/www\.openstreetmap\.org\/relation\/2202162> <[^>]+hasGeometry>\/<[^>]+asWKT> \?regionGeometry \./);
    assert.match(sub, /FILTER\(<http:\/\/www\.opengis\.net\/def\/function\/geosparql\/sfIntersects>\(\?regionGeometry, \?elementGeometry\)\)/);
    assert.match(sub, /\?element a <https:\/\/www\.openstreetmap\.org\/node> \./);
  }
  assert.match(q.total, /sfIntersects/);
  assert.doesNotMatch(buildQueries([lamp]).keys, /Geometry/);
  assert.match(buildQueries([lamp], 'all', { type: 'way', id: 7 }).keys, /<https:\/\/www\.openstreetmap\.org\/way\/7> /);
});

test('auto: a region goes straight to QLever, without the planet-wide size check', async () => {
  const fetchFn = fakeFetch([[isQlever, sparql([keyB('highway', 797465), keyB('lamp_type', 199932)])]]);
  const r = await lookup(lamp, { fetchFn, region: france, warnAbove: 1_000_000 });
  assert.equal(r.source, 'qlever');
  assert.equal(r.total, 797465);
  assert.deepEqual(r.region, france);
  assert.match(r.fallbackReason, /whole planet/);
  assert.ok(fetchFn.calls.every((c) => isQlever(c.url)), 'no taginfo requests');
  assert.ok(fetchFn.calls.every((c) => c.body.includes('relation/2202162')));
});

test('a region has no "% of other": those totals are planet-wide', async () => {
  const fetchFn = fakeFetch([[isQlever, sparql([keyB('highway', 9), keyB('lamp_type', 3)])]]);
  const r = await lookup(lamp, { fetchFn, region: france, source: 'qlever' });
  assert.equal(r.otherAvailable, false);
  const planet = await lookup(lamp, { fetchFn, source: 'qlever' });
  assert.equal(planet.otherAvailable, true);
  assert.equal(planet.region, null);
  assert.notEqual(buildOtherQueries(planet.rows), null);
});

test('taginfo only: a region is refused', async () => {
  const fetchFn = fakeFetch([]);
  await assert.rejects(lookup(lamp, { fetchFn, region: france, source: 'taginfo' }), InputError);
  assert.equal(fetchFn.calls.length, 0);
});

// Nominatim jsonv2 result, trimmed to the fields we read.
const place = (osm_type, osm_id, display_name, extra = {}) => ({
  osm_type, osm_id, display_name, category: 'boundary', type: 'administrative', addresstype: 'city',
  boundingbox: ['39.6', '39.9', '-89.8', '-89.5'], ...extra,
});

test('place search keeps areas only: relations and ways that are not streets', () => {
  const { places, total } = mapResults([
    place('relation', 126326, 'Springfield, Sangamon County, Illinois, United States'),
    place('node', 1, 'Springfield (a point)'),
    place('way', 2, 'Springfield Road', { category: 'highway', type: 'residential' }),
    place('way', 3, 'Springfield Park', { category: 'leisure', type: 'park', addresstype: 'park', boundingbox: null }),
  ]);
  assert.equal(total, 4);
  assert.deepEqual(places.map((p) => [p.type, p.id]), [['relation', 126326], ['way', 3]]);
  assert.equal(places[0].name, 'Springfield, Sangamon County, Illinois, United States');
  assert.match(places[0].hint, /^city · ~\d[\d,]* km²$/);
  assert.equal(places[1].hint, 'park');
});

// In-memory stand-in for localStorage.
const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};

test('place searches are cached, so asking again sends nothing', async () => {
  resetRateLimit();
  const isNominatim = (u) => u.startsWith('https://nominatim.openstreetmap.org/search?');
  const fetchFn = fakeFetch([[isNominatim, { json: [place('relation', 2202162, 'France', { addresstype: 'country' })] }]]);
  const storage = memoryStorage();
  const first = await searchPlaces('France', { fetchFn, storage });
  assert.equal(first.cached, false);
  assert.deepEqual(first.places.map((p) => p.id), [2202162]);
  const again = await searchPlaces('  france ', { fetchFn, storage });
  assert.equal(again.cached, true);
  assert.equal(fetchFn.calls.length, 1);
  assert.equal(new URL(buildSearchUrl('France')).searchParams.get('format'), 'jsonv2');
});

test('a failed place search reports the status code', async () => {
  resetRateLimit();
  const fetchFn = fakeFetch([[() => true, { status: 429, json: null }]]);
  await assert.rejects(searchPlaces('Paris', { fetchFn, storage: memoryStorage() }), (err) => err.status === 429);
});
