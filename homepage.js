import { readFile } from 'node:fs/promises';

const TTL_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 5000;

const MAX_RETRY_MS = 60 * 60 * 1000;

// How long a Retry-After header asks to wait, given in seconds or as a date,
// or 0 when there is none that can be read.
function retryAfterMs(value) {
  if (!value) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return ms > 0 ? ms : 0;
}

// Returns a function that gives the start page's Markdown. With a URL, the
// page is fetched from there and kept for ttlMs, so the list of sites can
// change without a new image. When a fetch fails, the last copy that loaded
// is served, or the bundled file if none has, and the next try waits ttlMs
// too, or as long as Retry-After asks if that is longer, up to an hour.
export function homepageSource({ url, file, ttlMs = TTL_MS, timeoutMs = TIMEOUT_MS }) {
  if (!url) return () => readFile(file, 'utf8');

  let cached = null;
  let etag = null;
  let nextTryAt = 0;
  let pending = null;

  async function refresh() {
    let waitMs = ttlMs;
    try {
      const res = await fetch(url, {
        headers: etag ? { 'If-None-Match': etag } : {},
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        cached = await res.text();
        etag = res.headers.get('etag');
      } else if (res.status !== 304 || cached === null) {
        const retryAfter = res.headers.get('retry-after');
        waitMs = Math.max(ttlMs, Math.min(retryAfterMs(retryAfter), MAX_RETRY_MS));
        throw new Error(`HTTP ${res.status}, Retry-After: ${retryAfter ?? 'none'}`);
      }
    } catch (err) {
      console.warn(`Could not fetch the homepage from ${url}: ${err.message}`);
    }
    nextTryAt = Date.now() + waitMs;
  }

  return async () => {
    if (Date.now() >= nextTryAt) {
      pending ??= refresh().finally(() => {
        pending = null;
      });
      await pending;
    }
    return cached ?? readFile(file, 'utf8');
  };
}
