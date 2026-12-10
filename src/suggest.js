// Autocomplete logic (no DOM): work out which term the caret is in, ask
// taginfo for matching keys or values and the iD presets for matching feature
// names, and splice the chosen one back in.
import { splitTerms, parseTerm, formatTerm, formatInput, TERM_SEPARATORS } from './parse.js';
import { TAGINFO_API } from './taginfo.js';
import { matchPresets, presetTerms } from './presets.js';

export const SUGGEST_ROWS = 10;
export const MIN_KEY_CHARS = 2;
// Rows per group when both features and keys are listed.
export const GROUP_ROWS = 6;

// The term segment the caret sits in: { text, start, end } with offsets into text.
export function activeSegment(text, caret = text.length) {
  const segments = splitTerms(text);
  let seg = segments[0];
  for (const s of segments) if (s.start <= caret) seg = s;
  return seg;
}

// What to ask taginfo for the segment the caret is in, or null for nothing.
//   { mode: 'key', query }               no '=' typed yet: suggest keys
//   { mode: 'value', key, query }        'key=' typed: suggest that key's values
export function suggestionRequest(segment) {
  const raw = segment.text;
  const eq = raw.indexOf('=');
  if (eq === -1) {
    const query = raw.replace(/^"|"$/g, '');
    return query.length >= MIN_KEY_CHARS ? { mode: 'key', query } : null;
  }
  const term = parseTerm(raw.slice(0, eq));
  if (!term?.key) return null;
  const query = raw.slice(eq + 1).trim().replace(/^"|"$/g, '');
  return { mode: 'value', key: term.key, query: query === '*' ? '' : query };
}

// Which sources to ask for the segment the caret is in:
//   taginfo: a suggestionRequest, or null
//   words:   text to match against preset names, or null
// "bench" asks both; "street lamp" (a space) only the presets; "addr:street",
// "lamp_type" (look like keys) and "highway=" only taginfo.
export function suggestionPlan(segment) {
  const req = suggestionRequest(segment);
  const raw = segment.text.trim();
  const wordy = raw.length >= MIN_KEY_CHARS && !/[=:_"]/.test(raw);
  return {
    taginfo: req && !(req.mode === 'key' && /\s/.test(req.query)) ? req : null,
    words: wordy ? raw : null,
  };
}

// Preset matches as suggestions: { kind: 'preset', name, terms, count, approx }.
export function presetSuggestions(presets, words, limit = SUGGEST_ROWS) {
  return matchPresets(presets, words, { limit }).map((p) => ({
    kind: 'preset', name: p.name, terms: presetTerms(p), count: p.count, approx: Boolean(p.approx),
  }));
}

export function suggestionUrl(req, filter = 'all') {
  const countCol = filter === 'all' ? 'count_all' : `count_${filter}`;
  if (req.mode === 'key') {
    const p = new URLSearchParams({ query: req.query, sortname: countCol, sortorder: 'desc', page: '1', rp: String(SUGGEST_ROWS) });
    return `${TAGINFO_API}/keys/all?${p}`;
  }
  const p = new URLSearchParams({ key: req.key, filter, sortname: 'count', sortorder: 'desc', page: '1', rp: String(SUGGEST_ROWS) });
  if (req.query) p.set('query', req.query);
  return `${TAGINFO_API}/key/values?${p}`;
}

export function normalizeSuggestions(req, json, filter = 'all') {
  const data = json?.data ?? [];
  if (req.mode === 'key') {
    const countCol = filter === 'all' ? 'count_all' : `count_${filter}`;
    return data.map((d) => ({ kind: 'key', key: d.key, value: null, count: d[countCol] ?? d.count_all, description: null }));
  }
  return data
    .filter((d) => d.value !== '')
    .map((d) => ({ kind: 'value', key: req.key, value: d.value, count: d.count, description: d.description || null }));
}

// Replace the active segment with the chosen suggestion.
// Picking a key inserts "key=" so value suggestions can follow straight away;
// "key=" on its own still means "the whole key" when the form is submitted.
// A preset inserts its tags, joined with + when it has several.
export function applySuggestion(text, segment, suggestion) {
  let replacement;
  if (suggestion.kind === 'preset') replacement = formatInput(suggestion.terms);
  else if (suggestion.kind === 'key') replacement = `${formatTerm({ key: suggestion.key, value: null })}=`;
  else replacement = formatTerm({ key: suggestion.key, value: suggestion.value });
  // "a=b +" then a pick: keep the terms visually apart.
  if (segment.start > 0 && TERM_SEPARATORS.includes(text[segment.start - 1])) replacement = ` ${replacement}`;
  const next = text.slice(0, segment.start) + replacement + text.slice(segment.end);
  return { text: next, caret: segment.start + replacement.length };
}
