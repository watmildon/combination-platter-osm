// Pure helpers for the results table: filtering, sorting, formatting.

export const SORTABLE = ['key', 'value', 'count', 'ofInput', 'ofOther'];

// show: 'both' | 'keys' | 'tags'
export function selectRows(rows, { show = 'both', text = '', sortBy = 'count', sortDir = 'desc' } = {}) {
  const needle = text.trim().toLowerCase();
  const out = rows.filter((r) => {
    if (show === 'keys' && r.value !== null) return false;
    if (show === 'tags' && r.value === null) return false;
    if (!needle) return true;
    return r.key.toLowerCase().includes(needle) || (r.value ?? '').toLowerCase().includes(needle);
  });
  const dir = sortDir === 'asc' ? 1 : -1;
  out.sort((a, b) => {
    const av = a[sortBy] ?? null;
    const bv = b[sortBy] ?? null;
    // Missing values (a key-only row's value, QLever's "% of other") go last either way.
    if (av === null && bv !== null) return 1;
    if (bv === null && av !== null) return -1;
    const c = av === null ? 0 : compare(av, bv);
    if (c !== 0) return c * dir;
    // Tie-break: by key, key-only rows before their values.
    return compare(a.key, b.key) || compare(a.value ?? '', b.value ?? '');
  });
  return out;
}

function compare(a, b) {
  if (a === b) return 0;
  if (typeof a === 'string') return a.localeCompare(b);
  return a < b ? -1 : 1;
}

const countFmt = new Intl.NumberFormat('en-US');
export function formatCount(n) {
  return n === null || n === undefined ? '—' : countFmt.format(n);
}

export function formatPercent(fraction) {
  if (fraction === null || fraction === undefined) return '—';
  const pct = fraction * 100;
  if (pct === 0) return '0%';
  if (pct < 0.01) return '<0.01%';
  if (pct < 1) return `${pct.toFixed(2)}%`;
  if (pct >= 99.95 && pct < 100) return '>99.9%';
  return `${pct.toFixed(1)}%`;
}

export function wikiUrl({ key, value }) {
  const page = value === null || value === undefined ? `Key:${key}` : `Tag:${key}=${value}`;
  return `https://wiki.openstreetmap.org/wiki/${encodeURIComponent(page).replace(/%3A/g, ':').replace(/%3D/g, '=')}`;
}
