import { fetchTaginfo, fetchCount } from './taginfo.js';
import { fetchQlever } from './qlever.js';
import { formatInput, asTerms, InputError } from './parse.js';

// Above this many objects, QLever lookups usually hit the time limit. In
// December 2026, shop=supermarket (~500k objects) took 15s, while postal_code
// (~1.3M) and amenity=bench (~3.5M) gave up after 90s.
export const QLEVER_WARN_AT = 1_000_000;

// Thrown instead of asking QLever when the input looks too big (see warnAbove).
// term: the rarest term, count: its object count from taginfo. With several
// terms, the combination has at most that many objects.
export class LargeLookupError extends Error {
  constructor(term, count) {
    super(`${formatInput(term)} is on about ${count} objects`);
    this.term = term;
    this.count = count;
  }
}

// source: 'auto' (taginfo, then QLever if taginfo has nothing) | 'taginfo' | 'qlever'
// input: one { key, value } term or a list of them (objects having all of them).
// warnAbove: if set, check the size with taginfo before asking QLever, and throw
//   LargeLookupError if even the rarest term is on more objects than this.
// region: { type, id, name } (see region.js) to count only objects inside it.
//   taginfo only covers the whole planet, so a region always means QLever, and
//   warnAbove is skipped: taginfo's planet-wide counts say little about a region.
// Resolves to a result object; result.fallbackReason explains why QLever was used in auto mode.
export async function lookup(input, { source = 'auto', filter = 'all', region = null, fetchFn, signal, onProgress = () => {}, warnAbove = null } = {}) {
  const terms = asTerms(input);
  const opts = { filter, fetchFn, signal };
  const base = { input: terms.length === 1 ? terms[0] : terms, terms, filter, region };
  let fallbackReason = null;
  let knownCount; // the single term's count, when taginfo already said

  if (region && source === 'taginfo') {
    throw new InputError('taginfo only counts the whole planet. Switch the source to Auto or QLever to look up a region.');
  }
  if (terms.length > 1 && source === 'taginfo') {
    throw new InputError('taginfo can only look up one key or tag at a time. Switch the source to Auto or QLever.');
  }

  if (source !== 'qlever') {
    if (region) {
      fallbackReason = 'taginfo only counts the whole planet, so these numbers come from QLever.';
    } else if (terms.length > 1) {
      fallbackReason = 'taginfo can only look up one key or tag at a time, so these numbers come from QLever.';
    } else {
      onProgress('taginfo');
      try {
        const result = await fetchTaginfo(terms[0], opts);
        if (result.rows.length > 0 || source === 'taginfo') return { ...result, ...base, fallbackReason };
        knownCount = result.total;
        fallbackReason = `taginfo has no combination data for ${formatInput(terms)}, so these numbers come from QLever.`;
      } catch (err) {
        if (signal?.aborted || source === 'taginfo') throw err;
        fallbackReason = `${err.message}, so these numbers come from QLever.`;
      }
    }
  }

  if (warnAbove !== null && !region) {
    const rarest = await rarestTerm(terms, knownCount, opts);
    if (rarest && rarest.count > warnAbove) throw new LargeLookupError(rarest.term, rarest.count);
  }

  onProgress('qlever');
  const result = await fetchQlever(terms, { ...opts, region });
  return { ...result, ...base, fallbackReason };
}

// The term on the fewest objects, with its count: { term, count }. null if
// taginfo can't give every count; the check is a courtesy, so it never blocks
// a lookup on its own failure.
async function rarestTerm(terms, knownCount, { filter, fetchFn, signal }) {
  let counts;
  try {
    counts = knownCount !== undefined
      ? [knownCount]
      : await Promise.all(terms.map((t) => fetchCount(t, { filter, fetchFn, signal })));
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
  if (counts.some((c) => typeof c !== 'number')) return null;
  const i = counts.indexOf(Math.min(...counts));
  return { term: terms[i], count: counts[i] };
}
