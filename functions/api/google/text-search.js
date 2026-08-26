// Port of /api/google/text-search in googlePlacesContextProxy() (vite.config.js).
import { approximateDistanceM, placesJson } from '../../_lib/googlePlaces.js';

export async function onRequestGet({ request, env }) {
  const apiKey = env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return placesJson(503, { error: 'GOOGLE_MAPS_API_KEY is not set', places: [] });

  const url = new URL(request.url);
  const textQuery = String(url.searchParams.get('q') || '').trim();
  const latitude = Number(url.searchParams.get('lat'));
  const longitude = Number(url.searchParams.get('lon'));
  const radiusM = Math.max(50, Math.min(50000, Number(url.searchParams.get('radiusM')) || 4000));
  if (!textQuery || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return placesJson(400, { error: 'q, lat and lon are required', places: [] });
  }

  try {
    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': [
          'places.id', 'places.displayName', 'places.formattedAddress', 'places.location',
          'places.viewport', 'places.primaryType', 'places.types',
        ].join(','),
      },
      body: JSON.stringify({
        textQuery,
        locationBias: { circle: { center: { latitude, longitude }, radius: radiusM } },
        maxResultCount: 5,
      }),
    });
    const data = await response.json().catch(() => ({}));
    const places = Array.isArray(data.places) ? data.places
      .map((place) => {
        const placeLatitude = place.location?.latitude ?? null;
        const placeLongitude = place.location?.longitude ?? null;
        const types = Array.isArray(place.types) ? place.types.slice(0, 8) : [];
        const vp = place.viewport;
        const viewport = (
          Number.isFinite(vp?.low?.latitude) && Number.isFinite(vp?.low?.longitude)
          && Number.isFinite(vp?.high?.latitude) && Number.isFinite(vp?.high?.longitude)
        ) ? {
          low: { latitude: vp.low.latitude, longitude: vp.low.longitude },
          high: { latitude: vp.high.latitude, longitude: vp.high.longitude },
        } : null;
        return {
          id: place.id || null,
          name: place.displayName?.text || null,
          address: place.formattedAddress || null,
          latitude: placeLatitude,
          longitude: placeLongitude,
          distanceM: approximateDistanceM(latitude, longitude, placeLatitude, placeLongitude),
          primaryType: place.primaryType || null,
          types,
          viewport,
        };
      })
      .filter((place) => place.name) : [];

    return placesJson(response.ok ? 200 : response.status, {
      places,
      error: response.ok ? null : data.error?.message || 'Google Places request failed',
    });
  } catch (error) {
    return placesJson(502, { error: error?.message || 'Google Places request failed', places: [] });
  }
}
