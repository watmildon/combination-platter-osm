import { fetchJson, SourceError } from './http.js';
import { asTerms } from './parse.js';
import { regionIri } from './region.js';

export const QLEVER_API = 'https://qlever.dev/api/osm-planet';
export const QLEVER_UI = 'https://qlever.dev/osm-planet/';
export const KEY_IRI_BASE = 'https://www.openstreetmap.org/wiki/Key:';
export const TAG_ROW_LIMIT = 1000;
// "% of other" needs one global count per tag row, so tag rows are counted in
// batches of this size (most common first), with "load more" for the rest.
export const OTHER_TAG_LIMIT = 100;

const TYPE_IRI = {
  nodes: 'https://www.openstreetmap.org/node',
  ways: 'https://www.openstreetmap.org/way',
  relations: 'https://www.openstreetmap.org/relation',
};

// Characters that cannot appear raw inside a SPARQL IRIREF get percent-encoded.
// Everything else (including ':' as in addr:street) is kept verbatim.
export function keyIri(key) {
  const safe = key.replace(/[\u0000- <>"{}|\\^`]/g, (c) => encodeURIComponent(c));
  return `<${KEY_IRI_BASE}${safe}>`;
}

export function sparqlString(value) {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

const WKT = '<http://www.opengis.net/ont/geosparql#hasGeometry>/<http://www.opengis.net/ont/geosparql#asWKT>';
const SF_INTERSECTS = '<http://www.opengis.net/def/function/geosparql/sfIntersects>';

// Graph patterns that select the elements carrying every one of the user's
// terms, optionally of one element type and inside a region. The region test
// is sfIntersects, so a way or relation crossing the border counts, as it
// would in a regional extract.
function inputPattern(terms, filter, region) {
  const lines = terms.map(({ key, value }, i) =>
    `  ?element ${keyIri(key)} ${value === null ? `?inputValue${i || ''}` : sparqlString(value)} .`);
  if (TYPE_IRI[filter]) lines.push(`  ?element a <${TYPE_IRI[filter]}> .`);
  if (region) {
    lines.push(
      `  ?element ${WKT} ?elementGeometry .`,
      `  <${regionIri(region)}> ${WKT} ?regionGeometry .`,
      `  FILTER(${SF_INTERSECTS}(?regionGeometry, ?elementGeometry))`,
    );
  }
  return lines.join('\n');
}

const indent = (text, spaces) => text.replace(/^/gm, ' '.repeat(spaces));

// Count the keys (groupBy '?key') or tags ('?key ?value') on the matching
// elements. Two things keep this fast on big inputs (measured December 2026,
// see DEVELOPING.md):
//   - The matching elements come from a DISTINCT subquery. QLever then often
//     reads only the part of the index holding them (postal_code: 2.4B rows
//     read instead of 33B, about 15s instead of timing out).
//   - The FILTER that drops non-tag predicates (rdf:type, geometry, metadata)
//     runs on the grouped rows, not on every joined row. Before grouping it
//     took 41 of 46 seconds for place on nodes.
// COUNT(?element) counts triples, which is the number of elements except for
// keys osm2rdf splits into one triple per value (see DEVELOPING.md).
function groupedQuery(where, groupBy) {
  return `SELECT ${groupBy} ?count WHERE {
  {
    SELECT ${groupBy} (COUNT(?element) AS ?count) WHERE {
      { SELECT DISTINCT ?element WHERE {
${indent(where, 6)}
      } }
      ?element ?key ?value .
    }
    GROUP BY ${groupBy}
  }
  FILTER(STRSTARTS(STR(?key), "${KEY_IRI_BASE}"))
}
ORDER BY DESC(?count)`;
}

// region: { type, id } (see region.js) or null for the whole planet.
export function buildQueries(input, filter = 'all', region = null) {
  const where = inputPattern(asTerms(input), filter, region);
  return {
    // Not run by the site (the total comes from the keys result, see
    // totalFromKeys). Kept for the "SPARQL used" panel and check-specials.
    total: `SELECT (COUNT(DISTINCT ?element) AS ?total) WHERE {
${where}
}`,
    keys: groupedQuery(where, '?key'),
    tags: `${groupedQuery(where, '?key ?value')}\nLIMIT ${TAG_ROW_LIMIT}`,
  };
}

// Queries for the planet-wide count of each key and tag in the results, which
// "% of other" divides by. Only built for the 'all' element filter: joining
// on element type makes these slow for big keys like building or name.
export function buildOtherQueries(rows, filter = 'all') {
  if (filter !== 'all') return null;
  const keys = [...new Set(rows.map((r) => r.key))];
  const tagRows = tagRowsByCount(rows).slice(0, OTHER_TAG_LIMIT);
  return { keys: keyTotalsQuery(keys), tags: tagTotalsQuery(tagRows), tagRows };
}

// Tag (key=value) rows, most common first: the order "% of other" counts them in.
export function tagRowsByCount(rows) {
  return rows.filter((r) => r.value !== null).sort((a, b) => b.count - a.count);
}

// A stable id for a row, for matching counts back to rows.
export function rowId(r) {
  return r.value === null ? r.key : `${r.key}\u0000${r.value}`;
}

export function keyTotalsQuery(keys) {
  return keys.length ? `SELECT ?key (COUNT(?element) AS ?count) WHERE {
  VALUES ?key { ${keys.map(keyIri).join(' ')} }
  ?element ?key ?value .
}
GROUP BY ?key` : null;
}

// A UNION of one tiny count per tag. A VALUES (?key ?value) join looks
// neater, but QLever's planner turns it into a full scan.
export function tagTotalsQuery(tagRows) {
  return tagRows.length ? `SELECT ?i ?count WHERE {
${tagRows.map((r, i) => `  { SELECT (${i} AS ?i) (COUNT(?element) AS ?count) WHERE { ?element ${keyIri(r.key)} ${sparqlString(r.value)} } }`).join('\n  UNION\n')}
}` : null;
}

export function qleverUiUrl(query, { exec = true } = {}) {
  const params = new URLSearchParams({ query });
  if (exec) params.set('exec', 'true');
  return `${QLEVER_UI}?${params}`;
}

export function keyFromIri(iri) {
  if (!iri.startsWith(KEY_IRI_BASE)) return null;
  const raw = iri.slice(KEY_IRI_BASE.length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function bindingRows(json) {
  if (!Array.isArray(json?.results?.bindings)) {
    throw new SourceError('QLever', 'QLever returned an unexpected response');
  }
  return json.results.bindings;
}

export function parseTotal(json) {
  const b = bindingRows(json)[0];
  return b ? Number(b.total.value) : 0;
}

// The number of objects with the input, read off the keys result instead of a
// separate COUNT query. Every match has every input key, so each input key's
// row counts at least the matches, and exactly that many unless osm2rdf split
// the key's values on ';' (see DEVELOPING.md, "Known limits"). The smallest
// input key row is used, so the total is exact if any input key isn't split.
// No rows means no matches.
export function totalFromKeys(json, input) {
  const inputKeys = new Set(asTerms(input).map((t) => t.key));
  let total = null;
  for (const b of bindingRows(json)) {
    if (!inputKeys.has(keyFromIri(b.key.value))) continue;
    const count = Number(b.count.value);
    if (total === null || count < total) total = count;
  }
  return total ?? 0;
}

// QLever bindings -> our common row shape.
// Rows that every result has are dropped: the key row for each input key, and
// the tag row for each input tag. For a key-only term (like "mascot") the
// key=value rows stay, flagged inputKey, because they show how that key's
// values break down.
export function parseRows(json, input, total) {
  const terms = asTerms(input);
  const inputKeys = new Set(terms.map((t) => t.key));
  const fixedKeys = new Set(terms.filter((t) => t.value !== null).map((t) => t.key));
  const rows = [];
  for (const b of bindingRows(json)) {
    const key = keyFromIri(b.key.value);
    if (key === null) continue;
    const value = b.value ? b.value.value : null;
    if (value === null ? inputKeys.has(key) : fixedKeys.has(key)) continue;
    const count = Number(b.count.value);
    const row = { key, value, count, ofInput: total ? count / total : null, ofOther: null };
    if (inputKeys.has(key)) row.inputKey = true;
    rows.push(row);
  }
  return rows;
}

// Fill in ofOther from the planet-wide counts. Rows without a count keep null.
export function applyOtherCounts(rows, other, keysJson, tagsJson) {
  const keyTotals = new Map();
  if (keysJson) {
    for (const b of bindingRows(keysJson)) keyTotals.set(keyFromIri(b.key.value), Number(b.count.value));
  }
  const tagTotals = new Map();
  if (tagsJson) {
    for (const b of bindingRows(tagsJson)) {
      const r = other.tagRows[Number(b.i.value)];
      if (r) tagTotals.set(r, Number(b.count.value));
    }
  }
  return rows.map((r) => {
    const global = r.value === null ? keyTotals.get(r.key) : tagTotals.get(r);
    return global ? { ...r, ofOther: r.count / global } : r;
  });
}

// How long QLever may work on one request, in seconds. It's sent as QLever's
// `timeout` parameter: when the page stops waiting (a new search, or giving
// up), closing the connection doesn't stop QLever, so this is what makes an
// abandoned query stop. qlever.dev accepts up to 300s.
export const QLEVER_TIMEOUT_S = { results: 90, other: 60 };
// Wait a little longer than the server-side limit, so QLever's own
// "timed out" reply arrives before the browser gives up.
const CLIENT_GRACE_MS = 5000;

async function runQuery(query, { fetchFn, signal, timeoutS = QLEVER_TIMEOUT_S.results }) {
  try {
    return await fetchJson('QLever', QLEVER_API, {
      fetchFn,
      signal,
      timeoutMs: timeoutS * 1000 + CLIENT_GRACE_MS,
      init: {
        method: 'POST',
        headers: {
          Accept: 'application/sparql-results+json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ query, timeout: `${timeoutS}s` }).toString(),
      },
    });
  } catch (err) {
    // QLever answers a timeout with HTTP 429 and "Operation timed out" in the body.
    if (err instanceof SourceError && /timed out/i.test(err.detail ?? '')) {
      throw new SourceError('QLever', `QLever gave up after ${timeoutS} seconds`, { status: err.status, cause: err });
    }
    throw err;
  }
}

export async function fetchQlever(input, { filter = 'all', region = null, fetchFn, signal } = {}) {
  const terms = asTerms(input);
  const queries = buildQueries(terms, filter, region);
  const opts = { fetchFn, signal };
  const [keysJson, tagsJson] = await Promise.all([
    runQuery(queries.keys, opts),
    runQuery(queries.tags, opts),
  ]);
  const total = totalFromKeys(keysJson, terms);
  return {
    source: 'qlever',
    total,
    rows: [...parseRows(keysJson, terms, total), ...parseRows(tagsJson, terms, total)],
    tagRowsTruncated: bindingRows(tagsJson).length >= TAG_ROW_LIMIT,
    keysOnly: false,
    dataUntil: null,
    // The "% of other" totals are planet-wide, so they don't fit a region.
    otherAvailable: filter === 'all' && !region,
    queries,
    links: { qlever: qleverUiUrl(queries.tags) },
  };
}

// Planet-wide count of every key in rows: Map key -> count. One cheap query.
export async function fetchKeyTotals(rows, { fetchFn, signal } = {}) {
  const query = keyTotalsQuery([...new Set(rows.map((r) => r.key))]);
  const totals = new Map();
  if (!query) return totals;
  const json = await runQuery(query, { fetchFn, signal, timeoutS: QLEVER_TIMEOUT_S.other });
  for (const b of bindingRows(json)) totals.set(keyFromIri(b.key.value), Number(b.count.value));
  return totals;
}

// Planet-wide count of each given tag row: Map rowId -> count. One request,
// but QLever runs one small count per row, so callers send rows in batches.
export async function fetchTagTotals(tagRows, { fetchFn, signal } = {}) {
  const query = tagTotalsQuery(tagRows);
  const totals = new Map();
  if (!query) return totals;
  const json = await runQuery(query, { fetchFn, signal, timeoutS: QLEVER_TIMEOUT_S.other });
  for (const b of bindingRows(json)) {
    const r = tagRows[Number(b.i.value)];
    if (r) totals.set(rowId(r), Number(b.count.value));
  }
  return totals;
}

// Fill in ofOther from key and/or tag totals (either may be null). Rows
// without a total come back unchanged.
export function withOtherTotals(rows, keyTotals, tagTotals) {
  return rows.map((r) => {
    const global = r.value === null ? keyTotals?.get(r.key) : tagTotals?.get(rowId(r));
    return global ? { ...r, ofOther: r.count / global } : r;
  });
}

// Second pass for QLever results: look up planet-wide counts and return rows
// with ofOther filled in. Throws SourceError on failure; callers treat it as optional.
export async function fetchOtherCounts(result, { fetchFn, signal } = {}) {
  const other = buildOtherQueries(result.rows, result.filter);
  if (!other) return result.rows;
  const opts = { fetchFn, signal, timeoutS: QLEVER_TIMEOUT_S.other };
  const [keysJson, tagsJson] = await Promise.all([
    other.keys ? runQuery(other.keys, opts) : null,
    other.tags ? runQuery(other.tags, opts) : null,
  ]);
  return applyOtherCounts(result.rows, other, keysJson, tagsJson);
}
