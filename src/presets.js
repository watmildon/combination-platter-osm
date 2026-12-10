// Matches plain words typed in the search box ("street lamp") against the iD
// editor's presets, so they can become tags (highway=street_lamp). Adapted
// from XofY's presets.js.
//
// data/presets.json is built by scripts/build-presets.mjs and fetched the
// first time the search box gets focus. Importing this module makes no
// request, so the matcher runs in Node tests.
//
// Preset data: id-tagging-schema, © OpenStreetMap contributors, ISC licence.

export const PRESETS_URL = 'data/presets.json';

// Match tiers, best first. Starting any word of the name counts the same as
// starting the name, so usage decides between "Swimming Pool" and
// "Pool Supply Store" for "pool".
const TIER_NAME_EXACT = 0;
const TIER_NAME_PREFIX = 1;
const TIER_NAME_SUBSTRING = 2;
const TIER_TERM = 3;
// Added when only the singular matched, so "castles" finds Castle without
// outranking a direct match.
const PLURAL_PENALTY = 4;
// A multi-tag preset's count is an upper bound; trust it a little less.
const APPROX_DISCOUNT = 0.5;
const RETRY_AFTER_MS = 30_000;

let loading = null;
let loaded = null;
let failedAt = 0;

// Fetch the presets once per page. A failure is retried after a pause, not on
// every keystroke.
export function loadPresets({ url = PRESETS_URL, fetchFn = globalThis.fetch } = {}) {
  if (loaded) return Promise.resolve(loaded);
  if (!loading && failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return Promise.resolve(null);
  loading ??= fetchFn(url)
    .then((res) => {
      if (!res.ok) throw new Error(`presets: HTTP ${res.status}`);
      return res.json();
    })
    .then((data) => {
      loaded = Array.isArray(data) ? data : [];
      return loaded;
    })
    .catch((err) => {
      console.warn('Could not load the feature list:', err);
      failedAt = Date.now();
      return null;
    })
    .finally(() => { loading = null; });
  return loading;
}

// The presets if they've arrived, else null. Suggestions never wait for them.
export function peekPresets() {
  return loaded;
}

// For tests.
export function resetPresets() {
  loading = null;
  loaded = null;
  failedAt = 0;
}

// A preset's tags as search terms: [{ key, value }], value null for key=*.
export function presetTerms(preset) {
  return Object.entries(preset?.tags ?? {}).map(([key, value]) => ({ key, value: value === '*' ? null : String(value) }));
}

// Strip simple English plurals: "castles" -> "castle", "golf courses" -> "golf course".
export function singularize(query) {
  return String(query ?? '').split(' ').map((w) => {
    if (w.length > 3 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
    if (w.length > 3 && /(ch|sh|ss|x|z)es$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
  }).join(' ');
}

function hasWordPrefix(name, query) {
  for (let i = name.indexOf(query); i > 0; i = name.indexOf(query, i + 1)) {
    if (!/[a-z0-9]/i.test(name[i - 1])) return true;
  }
  return false;
}

function scoreAgainst(preset, query) {
  const name = String(preset?.name ?? '').toLowerCase();
  if (name === query) return TIER_NAME_EXACT;
  if (name.startsWith(query) || hasWordPrefix(name, query)) return TIER_NAME_PREFIX;
  if (name.includes(query)) return TIER_NAME_SUBSTRING;
  if ((preset?.terms ?? []).some((t) => String(t).toLowerCase().includes(query))) return TIER_TERM;
  return null;
}

function score(preset, query, singular) {
  const direct = scoreAgainst(preset, query);
  if (direct !== null || singular === query) return direct;
  const plural = scoreAgainst(preset, singular);
  return plural === null ? null : plural + PLURAL_PENALTY;
}

const rankingCount = (p) => (Number(p.count) || 0) * (p.approx ? APPROX_DISCOUNT : 1);

// Presets matching the typed words, best first: exact name, then a name (or a
// word of it) starting with them, then a name containing them, then search
// terms. Within a tier, the most used tags come first, then the shorter name.
export function matchPresets(presets, query, { limit = 8 } = {}) {
  const needle = String(query ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!Array.isArray(presets) || !needle) return [];
  const singular = singularize(needle);
  const scored = [];
  presets.forEach((preset, index) => {
    const s = score(preset, needle, singular);
    if (s !== null) scored.push({ preset, s, index });
  });
  scored.sort((a, b) => a.s - b.s
    || rankingCount(b.preset) - rankingCount(a.preset)
    || a.preset.name.length - b.preset.name.length
    || a.preset.name.localeCompare(b.preset.name)
    || a.index - b.index);
  return scored.slice(0, limit).map((x) => x.preset);
}
