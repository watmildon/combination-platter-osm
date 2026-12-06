import { fetchJson, SourceError } from './http.js';

export const QLEVER_API = 'https://qlever.dev/api/osm-planet';
export const QLEVER_UI = 'https://qlever.dev/osm-planet/';
export const KEY_IRI_BASE = 'https://www.openstreetmap.org/wiki/Key:';
export const TAG_ROW_LIMIT = 1000;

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

// Graph patterns that select the elements carrying the user's input.
function inputPattern({ key, value }, filter) {
  const lines = [`  ?element ${keyIri(key)} ${value === null ? '?inputValue' : sparqlString(value)} .`];
  if (TYPE_IRI[filter]) lines.push(`  ?element a <${TYPE_IRI[filter]}> .`);
  return lines.join('\n');
}

const OTHER_TAGS = `  ?element ?key ?value .
  FILTER(STRSTARTS(STR(?key), "${KEY_IRI_BASE}"))`;

export function buildQueries(input, filter = 'all') {
  const where = inputPattern(input, filter);
  return {
    total: `SELECT (COUNT(DISTINCT ?element) AS ?total) WHERE {
${where}
}`,
    // An element has at most one value per key, so COUNT(?element) == distinct elements.
    keys: `SELECT ?key (COUNT(?element) AS ?count) WHERE {
${where}
${OTHER_TAGS}
}
GROUP BY ?key
ORDER BY DESC(?count)`,
    tags: `SELECT ?key ?value (COUNT(?element) AS ?count) WHERE {
${where}
${OTHER_TAGS}
}
GROUP BY ?key ?value
ORDER BY DESC(?count)
LIMIT ${TAG_ROW_LIMIT}`,
  };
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

// QLever bindings -> our common row shape. Rows for the input key are dropped
// (every element has it, so it tells the user nothing).
export function parseRows(json, input, total) {
  const rows = [];
  for (const b of bindingRows(json)) {
    const key = keyFromIri(b.key.value);
    if (key === null || key === input.key) continue;
    const count = Number(b.count.value);
    rows.push({
      key,
      value: b.value ? b.value.value : null,
      count,
      ofInput: total ? count / total : null,
      ofOther: null, // would need a global count per key; not worth the query cost
    });
  }
  return rows;
}

async function runQuery(query, { fetchFn, signal }) {
  return fetchJson('QLever', QLEVER_API, {
    fetchFn,
    signal,
    timeoutMs: 90000,
    init: {
      method: 'POST',
      headers: {
        Accept: 'application/sparql-results+json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ query }).toString(),
    },
  });
}

export async function fetchQlever(input, { filter = 'all', fetchFn, signal } = {}) {
  const queries = buildQueries(input, filter);
  const opts = { fetchFn, signal };
  const [totalJson, keysJson, tagsJson] = await Promise.all([
    runQuery(queries.total, opts),
    runQuery(queries.keys, opts),
    runQuery(queries.tags, opts),
  ]);
  const total = parseTotal(totalJson);
  const tagRows = parseRows(tagsJson, input, total);
  return {
    source: 'qlever',
    total,
    rows: [...parseRows(keysJson, input, total), ...tagRows],
    tagRowsTruncated: bindingRows(tagsJson).length >= TAG_ROW_LIMIT,
    keysOnly: false,
    dataUntil: null,
    queries,
    links: { qlever: qleverUiUrl(queries.tags) },
  };
}
