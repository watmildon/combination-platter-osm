import { fetchTaginfo } from './taginfo.js';
import { fetchQlever } from './qlever.js';
import { formatInput } from './parse.js';

// source: 'auto' (taginfo, then QLever if taginfo has nothing) | 'taginfo' | 'qlever'
// Resolves to a result object; result.fallbackReason explains why QLever was used in auto mode.
export async function lookup(input, { source = 'auto', filter = 'all', fetchFn, signal, onProgress = () => {} } = {}) {
  const opts = { filter, fetchFn, signal };
  let fallbackReason = null;

  if (source !== 'qlever') {
    onProgress('taginfo');
    try {
      const result = await fetchTaginfo(input, opts);
      if (result.rows.length > 0 || source === 'taginfo') return { ...result, input, filter, fallbackReason };
      fallbackReason = `taginfo has no combination data for ${formatInput(input)}.`;
    } catch (err) {
      if (signal?.aborted || source === 'taginfo') throw err;
      fallbackReason = `${err.message}.`;
    }
  }

  onProgress('qlever');
  const result = await fetchQlever(input, opts);
  return { ...result, input, filter, fallbackReason };
}
