import { fetchJson, SourceError } from './http.js';

export const TAGINFO_API = 'https://taginfo.openstreetmap.org/api/4';
export const TAGINFO_SITE = 'https://taginfo.openstreetmap.org';
export const TAGINFO_MAX_ROWS = 999; // API refuses rp >= 1000

// Element type filter: 'all' | 'nodes' | 'ways' | 'relations' (taginfo's own names).

export function combinationsUrl({ key, value }, filter = 'all') {
  const params = new URLSearchParams({ key });
  if (value !== null) params.set('value', value);
  params.set('filter', filter);
  params.set('sortname', 'together_count');
  params.set('sortorder', 'desc');
  params.set('page', '1');
  params.set('rp', String(TAGINFO_MAX_ROWS));
  return `${TAGINFO_API}/${value === null ? 'key' : 'tag'}/combinations?${params}`;
}

export function statsUrl({ key, value }) {
  const params = new URLSearchParams({ key });
  if (value !== null) params.set('value', value);
  return `${TAGINFO_API}/${value === null ? 'key' : 'tag'}/stats?${params}`;
}

export function taginfoPageUrl({ key, value }) {
  const path = value === null
    ? `keys/${encodeURIComponent(key)}`
    : `tags/${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  return `${TAGINFO_SITE}/${path}#combinations`;
}

// Pull the object count for the chosen element type out of a /stats response.
export function totalFromStats(json, filter = 'all') {
  const row = json?.data?.find((d) => d.type === filter);
  return row ? row.count : null;
}

// taginfo rows -> our common row shape.
// to_fraction   = together / (objects with the input)  -> "% of input"
// from_fraction = together / (objects with the other)   -> "% of other"
export function normalizeCombinations(json) {
  return (json?.data ?? []).map((d) => ({
    key: d.other_key,
    value: d.other_value ? d.other_value : null,
    count: d.together_count,
    ofInput: d.to_fraction,
    ofOther: d.from_fraction,
  }));
}

// How many objects have this key or tag (of the chosen element type), from
// taginfo's /stats. null when taginfo doesn't say.
export async function fetchCount(input, { filter = 'all', fetchFn, signal } = {}) {
  const stats = await fetchJson('taginfo', statsUrl(input), { fetchFn, signal, timeoutMs: 10000 });
  return totalFromStats(stats, filter);
}

export async function fetchTaginfo(input, { filter = 'all', fetchFn, signal } = {}) {
  const opts = { fetchFn, signal, timeoutMs: 20000 };
  const [combos, stats] = await Promise.all([
    fetchJson('taginfo', combinationsUrl(input, filter), opts),
    fetchJson('taginfo', statsUrl(input), opts),
  ]);
  if (combos.error) throw new SourceError('taginfo', `taginfo error: ${combos.error}`);
  return {
    source: 'taginfo',
    total: totalFromStats(stats, filter),
    rows: normalizeCombinations(combos),
    availableRows: combos.total ?? 0,
    keysOnly: input.value === null, // taginfo's key combinations never include values
    dataUntil: combos.data_until ?? null,
    links: { taginfo: taginfoPageUrl(input) },
  };
}
