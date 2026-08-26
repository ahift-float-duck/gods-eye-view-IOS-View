// Port of adsbLolProxy() in vite.config.js.
import { cachedFetch, withTimeout } from '../../_lib/cache.js';

export async function onRequestGet() {
  return cachedFetch('adsblol:mil', 12_000, async () => {
    const res = await fetch('https://api.adsb.lol/v2/mil', {
      headers: { 'User-Agent': 'gods-eye-view-adsblol-proxy/1.0' },
      signal: withTimeout(12000),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { body, contentType: 'application/json; charset=utf-8' };
  });
}
