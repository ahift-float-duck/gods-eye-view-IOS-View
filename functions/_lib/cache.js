// Shared helpers for Cloudflare Pages Functions ports of the Vite dev-server
// proxies in vite.config.js. Workers have no filesystem, so the disk+memory
// caches those proxies use are replaced by the platform Cache API
// (`caches.default`), keyed on a synthetic same-origin URL rather than the
// real request (so query-string variants can be cached distinctly on
// purpose, and internal cache keys never collide with a real client route).
//
// Freshness is tracked explicitly via an `x-cached-at` header rather than
// relying on Cache API's own expiry, so a response can be served *stale*
// after its TTL if the upstream fetch fails — the same "stale beats empty"
// behavior the original disk caches implement. The stored Cache-Control
// max-age is deliberately longer than the freshness TTL so the entry lingers
// as a stale fallback instead of being evicted the moment it "expires".

const STALE_GRACE_MULTIPLIER = 4;

export function textResponse(status, body, headers = {}) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', ...headers },
  });
}

export function jsonResponse(status, obj, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

/**
 * Fetch-with-cache-and-stale-fallback.
 *
 * @param {string} cacheKey - unique key for this resource (any string; turned into a synthetic URL).
 * @param {number} ttlMs - how long a cached entry is considered fresh.
 * @param {() => Promise<{ body: string, contentType?: string }>} fetchFn - fetches the upstream body on a cache miss/stale.
 * @returns {Promise<Response>}
 */
export async function cachedFetch(cacheKey, ttlMs, fetchFn) {
  const cache = caches.default;
  const key = new Request(`https://gev-proxy-cache.internal/${encodeURIComponent(cacheKey)}`);

  let cached = null;
  try {
    cached = await cache.match(key);
  } catch { /* Cache API unavailable in this context — fall through to upstream */ }

  const cachedAt = cached ? Number(cached.headers.get('x-cached-at')) : NaN;
  const isFresh = cached && Number.isFinite(cachedAt) && Date.now() - cachedAt < ttlMs;

  if (isFresh) {
    const body = await cached.clone().text();
    return textResponse(200, body, {
      'Content-Type': cached.headers.get('x-content-type') || 'text/plain; charset=utf-8',
      'x-cache-status': 'HIT',
    });
  }

  try {
    const fresh = await fetchFn();
    const stored = new Response(fresh.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'x-content-type': fresh.contentType || 'text/plain; charset=utf-8',
        'x-cached-at': String(Date.now()),
        'Cache-Control': `public, max-age=${Math.ceil((ttlMs * STALE_GRACE_MULTIPLIER) / 1000)}`,
      },
    });
    try {
      await cache.put(key, stored.clone());
    } catch { /* best-effort; still serve the fresh response below */ }
    return textResponse(200, fresh.body, {
      'Content-Type': fresh.contentType || 'text/plain; charset=utf-8',
      'x-cache-status': cached ? 'MISS' : 'MISS',
    });
  } catch (err) {
    if (cached) {
      const body = await cached.clone().text();
      return textResponse(200, body, {
        'Content-Type': cached.headers.get('x-content-type') || 'text/plain; charset=utf-8',
        'x-cache-status': 'STALE-ERROR',
      });
    }
    return textResponse(502, `proxy error: ${err?.message || err}`, { 'x-cache-status': 'NONE' });
  }
}

/** Standard fetch timeout wrapper — mirrors AbortSignal.timeout usage across the original proxies. */
export function withTimeout(ms) {
  return AbortSignal.timeout(ms);
}
