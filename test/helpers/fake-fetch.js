// Shared fake fetch for tests: routes by URL / SPARQL text and records calls.
export function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const body = init.body ? new URLSearchParams(init.body).get('query') : '';
    calls.push({ url: String(url), body });
    for (const [match, reply] of routes) {
      if (match(String(url), body)) {
        if (reply instanceof Error) throw reply;
        const { status = 200, json } = typeof reply === 'function' ? reply(String(url), body) : reply;
        return { ok: status < 400, status, json: async () => json };
      }
    }
    throw new Error(`unrouted fetch: ${url}`);
  };
  fn.calls = calls;
  return fn;
}

export const sparql = (rows) => ({ json: { results: { bindings: rows } } });
export const keyB = (k, c, v) => ({
  key: { value: `https://www.openstreetmap.org/wiki/Key:${k}` },
  count: { value: String(c) },
  ...(v === undefined ? {} : { value: { value: v } }),
});
export const isQlever = (u) => u.startsWith('https://qlever.dev/');
