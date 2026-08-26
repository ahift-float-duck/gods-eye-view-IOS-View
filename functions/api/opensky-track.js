// Port of the /api/opensky-track handler in trackBackfillProxies() (vite.config.js).
import { cachedFetch, jsonResponse, withTimeout } from '../_lib/cache.js';

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const icao24 = String(url.searchParams.get('icao24') || '').trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(icao24)) {
    return jsonResponse(400, { error: 'icao24 must be a 6-char hex string' });
  }
  return cachedFetch(`osky-track:${icao24}`, 60_000, async () => {
    const res = await fetch(`https://opensky-network.org/api/tracks/all?icao24=${icao24}&time=0`, {
      signal: withTimeout(12000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Track source HTTP ${res.status}`);
    return { body: text, contentType: 'application/json; charset=utf-8' };
  });
}
