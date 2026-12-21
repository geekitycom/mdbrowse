const TTL_MS = 5 * 60 * 1000;
const MAX_SITES = 100;

// Remembers what `load(origin)` answers for each site for ttlMs, so moving
// around a site asks it once. A load that throws is remembered as null.
export function siteCache(load, { ttlMs = TTL_MS } = {}) {
  const cache = new Map();
  return (origin) => {
    const now = Date.now();
    for (const [key, entry] of cache) if (now - entry.fetchedAt >= ttlMs) cache.delete(key);
    if (!cache.has(origin)) {
      // Oldest first, so a flood of sites can't hold more than MAX_SITES entries.
      if (cache.size >= MAX_SITES) cache.delete(cache.keys().next().value);
      cache.set(origin, { value: load(origin).catch(() => null), fetchedAt: now });
    }
    return cache.get(origin).value;
  };
}
