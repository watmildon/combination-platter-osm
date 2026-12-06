export class SourceError extends Error {
  constructor(source, message, { status = null, cause } = {}) {
    super(message, { cause });
    this.source = source;
    this.status = status;
  }
}

// fetch + JSON with a timeout that also respects the caller's abort signal.
export async function fetchJson(source, url, { fetchFn = globalThis.fetch, signal, timeoutMs = 30000, init = {} } = {}) {
  const signals = [AbortSignal.timeout(timeoutMs)];
  if (signal) signals.push(signal);
  let res;
  try {
    res = await fetchFn(url, { ...init, signal: AbortSignal.any(signals) });
  } catch (err) {
    if (signal?.aborted) throw err; // caller cancelled; let them see the AbortError
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new SourceError(source, timedOut ? `${source} timed out after ${Math.round(timeoutMs / 1000)}s` : `${source} could not be reached`, { cause: err });
  }
  if (!res.ok) {
    throw new SourceError(source, `${source} returned HTTP ${res.status}`, { status: res.status });
  }
  try {
    return await res.json();
  } catch (err) {
    throw new SourceError(source, `${source} returned something that is not JSON`, { cause: err });
  }
}
