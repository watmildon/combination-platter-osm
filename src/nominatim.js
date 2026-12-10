// Finds regions by name with OpenStreetMap's Nominatim geocoder. Adapted from
// XofY (github.com/watmildon/XofY).
//
// Nominatim's usage policy forbids autocomplete, so this only runs when the
// user asks (Enter, or the "Search places" row), never per keystroke.
// Requests are at least a second apart, and answers are cached in
// localStorage for a week.
//
// Only relations and ways are kept: QLever needs an area to search in, which
// a node can't give.
import { fetchJson } from './http.js';

export const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search';
const MIN_REQUEST_INTERVAL_MS = 1000;
const RESULT_LIMIT = 8;
const CACHE_KEY = 'combination-platter-places';
const CACHE_LIMIT = 25;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Lines rather than places: a street matches its name many times over and
// none of them is an area.
const LINEAR_CATEGORIES = ['highway', 'railway', 'waterway'];

let lastRequestAt = 0;

export function normalizeQuery(query) {
  return String(query ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function buildSearchUrl(query) {
  const params = new URLSearchParams({ format: 'jsonv2', limit: String(RESULT_LIMIT), q: query });
  return `${NOMINATIM_SEARCH}?${params}`;
}

// Rough area of a Nominatim bounding box ([minLat, maxLat, minLon, maxLon]) in
// km², treating it as flat. Only meant to tell "Nice the city" from "Nice the
// arrondissement".
export function boundingBoxAreaKm2(bbox) {
  if (!Array.isArray(bbox) || bbox.length < 4) return null;
  const [minLat, maxLat, minLon, maxLon] = bbox.map(Number);
  if (![minLat, maxLat, minLon, maxLon].every(Number.isFinite)) return null;
  const kmPerDegree = 111.32;
  const midLat = (minLat + maxLat) / 2;
  const area = Math.abs(maxLat - minLat) * kmPerDegree
    * Math.abs(maxLon - minLon) * kmPerDegree * Math.cos((midLat * Math.PI) / 180);
  return area > 0 ? area : null;
}

export function formatAreaKm2(km2) {
  if (!km2 || !Number.isFinite(km2) || km2 <= 0) return '';
  return `~${Number(km2.toPrecision(2)).toLocaleString('en-US')} km²`;
}

// Nominatim jsonv2 results -> { places, total }. A place is a region
// ({ type, id, name }) plus a hint like "city · ~150 km²". total counts every
// result, so the picker can explain when none of them was an area.
export function mapResults(results) {
  const list = Array.isArray(results) ? results : [];
  const places = [];
  for (const r of list) {
    const type = String(r.osm_type ?? '').toLowerCase();
    const id = Number(r.osm_id);
    if ((type !== 'relation' && type !== 'way') || !Number.isInteger(id) || id <= 0) continue;
    if (LINEAR_CATEGORIES.includes(String(r.category ?? '').toLowerCase())) continue;
    const kind = String(r.addresstype || r.type || r.category || '');
    places.push({
      type,
      id,
      name: String(r.display_name || r.name || `${type} ${id}`),
      hint: [kind, formatAreaKm2(boundingBoxAreaKm2(r.boundingbox))].filter(Boolean).join(' · '),
    });
  }
  return { places, total: list.length };
}

function safeStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readCache(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(CACHE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Keep the newest CACHE_LIMIT entries younger than CACHE_TTL_MS.
export function pruneCache(cache, now = Date.now()) {
  return Object.fromEntries(Object.entries(cache ?? {})
    .filter(([, e]) => typeof e?.at === 'number' && now - e.at < CACHE_TTL_MS)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, CACHE_LIMIT));
}

function writeCache(storage, key, value, now = Date.now()) {
  if (!storage) return;
  try {
    storage.setItem(CACHE_KEY, JSON.stringify(pruneCache({ ...readCache(storage), [key]: { ...value, at: now } }, now)));
  } catch {
    // Storage full or blocked: the search still worked.
  }
}

function waitForTurn(signal) {
  const wait = Math.max(0, lastRequestAt + MIN_REQUEST_INTERVAL_MS - Date.now());
  if (wait === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, wait);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

// Look up places by name: { places, total, cached }. Throws SourceError
// (with .status) on failure, or the AbortError if signal aborts.
export async function searchPlaces(query, { fetchFn, signal, storage = safeStorage() } = {}) {
  const key = normalizeQuery(query);
  if (!key) return { places: [], total: 0, cached: false };
  const hit = readCache(storage)[key];
  if (Array.isArray(hit?.places)) return { places: hit.places, total: hit.total ?? 0, cached: true };

  await waitForTurn(signal);
  lastRequestAt = Date.now();
  const json = await fetchJson('Nominatim', buildSearchUrl(query), {
    fetchFn, signal, timeoutMs: 15000, init: { headers: { Accept: 'application/json' } },
  });
  const mapped = mapResults(json);
  writeCache(storage, key, mapped);
  return { ...mapped, cached: false };
}

// For tests: forget when the last request went out.
export function resetRateLimit() {
  lastRequestAt = 0;
}
