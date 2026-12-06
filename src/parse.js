// Turn whatever the user typed into { key, value }.
// value is null when the user asked about a whole key.
//
// Accepted forms:
//   mascot                 key
//   mascot=*               key
//   mimics=chimney         tag
//   "mimics" = "chimney"   tag (quotes and spaces around '=' are tolerated)
//   https://taginfo.openstreetmap.org/keys/mascot
//   https://taginfo.openstreetmap.org/tags/mimics=chimney
//   https://wiki.openstreetmap.org/wiki/Key:mascot
//   https://wiki.openstreetmap.org/wiki/Tag:mimics=chimney

export class InputError extends Error {}

export function parseInput(raw) {
  let text = String(raw ?? '').trim();
  if (!text) throw new InputError('Enter a key (like mascot) or a tag (like mimics=chimney).');

  text = unwrapUrl(text);

  const eq = text.indexOf('=');
  let key = eq === -1 ? text : text.slice(0, eq);
  let value = eq === -1 ? null : text.slice(eq + 1);

  key = stripQuotes(key.trim());
  if (value !== null) {
    value = stripQuotes(value.trim());
    if (value === '' || value === '*') value = null;
  }

  if (!key) throw new InputError('The key is empty. Try something like mimics=chimney.');
  return { key, value };
}

export function formatInput({ key, value }) {
  return value === null ? key : `${key}=${value}`;
}

function unwrapUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return text;
  }
  const path = decodeURIComponent(url.pathname);
  if (url.hostname.startsWith('taginfo.')) {
    const m = path.match(/^\/(?:keys|tags)\/(.+)$/);
    if (m) return m[1].replace(/#.*$/, '');
    const key = url.searchParams.get('key');
    if (key) {
      const value = url.searchParams.get('value');
      return value ? `${key}=${value}` : key;
    }
  }
  if (url.hostname.startsWith('wiki.')) {
    const m = path.match(/\/(?:[A-Za-z-]+:)?(?:Key|Tag):(.+)$/);
    // Underscores stay as-is: OSM keys like man_made use them literally.
    if (m) return m[1];
  }
  return text;
}

function stripQuotes(s) {
  const m = s.match(/^(["'])(.*)\1$/);
  return m ? m[2] : s;
}
