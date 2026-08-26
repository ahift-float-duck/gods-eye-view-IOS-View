// Port of regionalBriefProxy() in vite.config.js.
import { cachedFetch, jsonResponse } from '../_lib/cache.js';
import {
  validRegionalPoint,
  fetchRegionalPlace,
  fetchRegionalWeather,
  fetchRegionalNews,
  regionalBriefHasAnySource,
  pointCacheKey,
} from '../_lib/regional.js';

const CACHE_TTL_MS = 5 * 60_000;

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const point = validRegionalPoint(url.searchParams);
  if (!point) return jsonResponse(400, { error: 'Valid latitude and longitude are required' });

  return cachedFetch(`regional-brief:${pointCacheKey(point)}`, CACHE_TTL_MS, async () => {
    const [placeResult, weatherResult] = await Promise.allSettled([
      fetchRegionalPlace(point),
      fetchRegionalWeather(point),
    ]);
    const place = placeResult.status === 'fulfilled' ? placeResult.value : null;
    const weather = weatherResult.status === 'fulfilled' ? weatherResult.value : null;
    const news = await fetchRegionalNews(place);
    if (!regionalBriefHasAnySource({ place, weather, news })) {
      throw new Error('All regional briefing sources unavailable');
    }
    const payload = {
      status: place && weather && news.status !== 'unavailable' ? 'ready' : 'partial',
      retrievedAt: new Date().toISOString(),
      coordinates: point,
      place,
      placeStatus: place ? 'ready' : 'unavailable',
      weather,
      weatherStatus: weather ? 'ready' : 'unavailable',
      newsStatus: news.status,
      newsQuery: news.query,
      newsSource: news.source,
      articles: news.articles,
    };
    return { body: JSON.stringify(payload), contentType: 'application/json; charset=utf-8' };
  });
}
