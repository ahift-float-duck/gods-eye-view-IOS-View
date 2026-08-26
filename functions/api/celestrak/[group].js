// Port of celestrakProxy() in vite.config.js — see functions/_lib/cache.js
// for the caching strategy (Cache API instead of disk).
import { cachedFetch, textResponse, withTimeout } from '../../_lib/cache.js';

const TLE_TTL_MS = 6 * 3600_000;

export async function onRequestGet({ params }) {
  const group = String(params.group || '');
  if (!/^[a-z0-9-]+$/i.test(group)) {
    return textResponse(400, 'invalid group');
  }

  return cachedFetch(`celestrak:${group}`, TLE_TTL_MS, async () => {
    const url = new URL('https://celestrak.org/NORAD/elements/gp.php');
    url.searchParams.set('GROUP', group);
    url.searchParams.set('FORMAT', 'tle');
    const res = await fetch(url.toString(), {
      signal: withTimeout(20000),
      headers: { 'User-Agent': 'gods-eye-view-celestrak-proxy/1.0 (+https://github.com/bilawalsidhu/gods-eye-view)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    if (!/^1 /m.test(body)) throw new Error('no TLE lines in response');
    return { body };
  });
}
