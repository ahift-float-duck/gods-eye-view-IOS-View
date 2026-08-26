// Port of weatherEffectsProxy() in vite.config.js.
import { cachedFetch, jsonResponse } from '../_lib/cache.js';
import { validRegionalPoint, fetchRegionalWeather, pointCacheKey } from '../_lib/regional.js';

const CACHE_TTL_MS = 5 * 60_000;

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const point = validRegionalPoint(url.searchParams);
  if (!point) return jsonResponse(400, { error: 'Valid latitude and longitude are required' });

  return cachedFetch(`weather-effects:${pointCacheKey(point)}`, CACHE_TTL_MS, async () => {
    const weather = await fetchRegionalWeather(point);
    if (!weather) throw new Error('Weather observation unavailable');
    const payload = {
      status: 'ready',
      retrievedAt: new Date().toISOString(),
      coordinates: point,
      weather,
    };
    return { body: JSON.stringify(payload), contentType: 'application/json; charset=utf-8' };
  });
}
