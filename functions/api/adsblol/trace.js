// Port of the /api/adsblol/trace handler in trackBackfillProxies() (vite.config.js).
import { cachedFetch, jsonResponse, withTimeout } from '../../_lib/cache.js';

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const hex = String(url.searchParams.get('hex') || '').trim().toLowerCase();
  if (!/^[0-9a-f~]{6,7}$/.test(hex)) {
    return jsonResponse(400, { error: 'hex must be a 6-7 char hex string' });
  }
  return cachedFetch(`lol-trace:${hex}`, 60_000, async () => {
    const res = await fetch(`https://adsb.lol/data/traces/${hex.slice(-2)}/trace_full_${hex}.json`, {
      signal: withTimeout(12000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Track source HTTP ${res.status}`);
    return { body: text, contentType: 'application/json; charset=utf-8' };
  });
}
