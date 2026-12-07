// Turn whatever the user typed into a list of terms: [{ key, value }, ...].
// value is null when the user asked about a whole key. Several terms mean
// "objects that have all of these".
//
// Accepted forms:
//   mascot                         key
//   mascot=*                       key
//   mimics=chimney                 tag
//   "mimics" = "chimney"           tag (quotes and spaces around '=' are tolerated)
//   man_made=mast + mimics=chimney several terms, joined with + or &
//   name="A & B" + amenity=cafe    quotes protect + and & inside a value
//   https://taginfo.openstreetmap.org/keys/mascot
//   https://taginfo.openstreetmap.org/tags/mimics=chimney
//   https://wiki.openstreetmap.org/wiki/Key:mascot
//   https://wiki.openstreetmap.org/wiki/Tag:mimics=chimney

export class InputError extends Error {}

export const TERM_SEPARATORS = '+&';

// Split text into term segments on + or & that are outside double quotes.
// Each segment carries its trimmed text and its [start, end) offsets in the
// original string, which the autocomplete uses to replace a single term.
export function splitTerms(text) {
  const segments = [];
  let quoted = false;
  let segStart = 0;
  const push = (end) => {
    const raw = text.slice(segStart, end);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    segments.push({ text: trimmed, start: segStart + lead, end: segStart + lead + trimmed.length });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && TERM_SEPARATORS.includes(c)) {
      push(i);
      segStart = i + 1;
    }
  }
  push(text.length);
  return segments;
}

// One term's text -> { key, value }. Returns null for an empty segment.
export function parseTerm(text) {
  const t = text.trim();
  if (!t) return null;
  const eq = indexOfUnquoted(t, '=');
  const key = stripQuotes((eq === -1 ? t : t.slice(0, eq)).trim());
  let value = eq === -1 ? null : stripQuotes(t.slice(eq + 1).trim());
  if (value === '' || value === '*') value = null;
  return { key, value };
}

// Accept either one term or a list of them; everything downstream works on lists.
export function asTerms(input) {
  return Array.isArray(input) ? input : [input];
}

// Single-term parse, for callers that only handle one key or tag.
export function parseInput(raw) {
  const terms = parseQuery(raw);
  if (terms.length > 1) throw new InputError('Expected a single key or tag.');
  return terms[0];
}

export function parseQuery(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw new InputError('Enter a key (like mascot) or a tag (like mimics=chimney).');

  const fromUrl = unwrapUrl(text);
  const segments = fromUrl !== null ? [{ text: fromUrl }] : splitTerms(text);

  const terms = [];
  const seen = new Set();
  for (const seg of segments) {
    const term = parseTerm(seg.text);
    if (!term) continue; // tolerate "a=b +" while typing
    if (!term.key) throw new InputError(`"${seg.text}" has no key. Try something like mimics=chimney.`);
    const id = formatTerm(term);
    if (!seen.has(id)) {
      seen.add(id);
      terms.push(term);
    }
  }
  if (terms.length === 0) throw new InputError('Enter a key (like mascot) or a tag (like mimics=chimney).');
  return terms;
}

// Quote a key or value only when it would otherwise be misread.
function quoteIfNeeded(s) {
  return /[+&="]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '')}"` : s;
}

export function formatTerm({ key, value }) {
  return value === null ? quoteIfNeeded(key) : `${quoteIfNeeded(key)}=${quoteIfNeeded(value)}`;
}

export function formatInput(input) {
  return asTerms(input).map(formatTerm).join(' + ');
}

// If the whole input is a taginfo or wiki URL, return the "key" or "key=value" it points at.
function unwrapUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const path = decodeURIComponent(url.pathname);
  if (url.hostname.startsWith('taginfo.')) {
    const m = path.match(/^\/(?:keys|tags)\/(.+)$/);
    if (m) return m[1];
    const key = url.searchParams.get('key');
    if (key) {
      const value = url.searchParams.get('value');
      return value ? `${key}=${value}` : key;
    }
  }
  if (url.hostname.startsWith('wiki.')) {
    // Underscores stay as-is: OSM keys like man_made use them literally.
    const m = path.match(/\/(?:[A-Za-z-]+:)?(?:Key|Tag):(.+)$/);
    if (m) return m[1];
  }
  return null;
}

function indexOfUnquoted(s, ch) {
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') quoted = !quoted;
    else if (!quoted && s[i] === ch) return i;
  }
  return -1;
}

function stripQuotes(s) {
  const m = s.match(/^"(.*)"$/) || s.match(/^'(.*)'$/);
  return m ? m[1] : s;
}
