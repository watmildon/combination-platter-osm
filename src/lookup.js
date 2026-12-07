import { fetchTaginfo } from './taginfo.js';
import { fetchQlever } from './qlever.js';
import { formatInput, asTerms, InputError } from './parse.js';

// source: 'auto' (taginfo, then QLever if taginfo has nothing) | 'taginfo' | 'qlever'
// input: one { key, value } term or a list of them (objects having all of them).
// Resolves to a result object; result.fallbackReason explains why QLever was used in auto mode.
export async function lookup(input, { source = 'auto', filter = 'all', fetchFn, signal, onProgress = () => {} } = {}) {
  const terms = asTerms(input);
  const opts = { filter, fetchFn, signal };
  const base = { input: terms.length === 1 ? terms[0] : terms, terms, filter };
  let fallbackReason = null;

  if (terms.length > 1 && source === 'taginfo') {
    throw new InputError('taginfo can only look up one key or tag at a time. Switch the source to Auto or QLever.');
  }

  if (source !== 'qlever') {
    if (terms.length > 1) {
      fallbackReason = 'taginfo can only look up one key or tag at a time, so these numbers come from QLever.';
    } else {
      onProgress('taginfo');
      try {
        const result = await fetchTaginfo(terms[0], opts);
        if (result.rows.length > 0 || source === 'taginfo') return { ...result, ...base, fallbackReason };
        fallbackReason = `taginfo has no combination data for ${formatInput(terms)}, so these numbers come from QLever.`;
      } catch (err) {
        if (signal?.aborted || source === 'taginfo') throw err;
        fallbackReason = `${err.message}, so these numbers come from QLever.`;
      }
    }
  }

  onProgress('qlever');
  const result = await fetchQlever(terms, opts);
  return { ...result, ...base, fallbackReason };
}
