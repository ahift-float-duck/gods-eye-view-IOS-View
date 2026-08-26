// Port of rocketLaunchesProxy() in vite.config.js.
import { cachedFetch, withTimeout } from '../_lib/cache.js';

const TTL_MS = 15 * 60_000;
const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;

function launchLibraryHeaders(token) {
  const normalized = String(token || '').trim();
  return {
    Accept: 'application/json',
    ...(normalized ? { Authorization: `Token ${normalized}` } : {}),
  };
}

export async function onRequestGet({ env }) {
  return cachedFetch('launches', TTL_MS, async () => {
    const end = new Date();
    const start = new Date(end.getTime() - 30 * 86400000);
    const url = new URL('https://ll.thespacedevs.com/2.3.0/launches/');
    url.searchParams.set('net__gte', start.toISOString());
    url.searchParams.set('net__lte', end.toISOString());
    url.searchParams.set('limit', '100');
    url.searchParams.set('mode', 'detailed');
    const upstream = await fetch(url, {
      signal: withTimeout(20000),
      headers: launchLibraryHeaders(env.LL2_API_TOKEN),
    });
    const body = await upstream.text();
    if (body.length > MAX_RESPONSE_BYTES) throw new Error('upstream response too large');
    if (!upstream.ok) throw new Error(`upstream HTTP ${upstream.status}`);
    const parsed = JSON.parse(body);
    if (!Array.isArray(parsed?.results)) throw new Error('malformed upstream response');
    return { body, contentType: 'application/json; charset=utf-8' };
  });
}
