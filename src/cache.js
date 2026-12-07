// A small least-recently-used cache. Results for this visit are kept here so
// going back to a search (back button, a special clicked twice, flipping a
// setting and back) doesn't ask taginfo or QLever again.
export function createCache(max = 20) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key); // re-insert to mark as most recently used
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      while (map.size > max) map.delete(map.keys().next().value);
    },
    get size() {
      return map.size;
    },
  };
}
