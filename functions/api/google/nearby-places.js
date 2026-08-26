// Port of /api/google/nearby-places in googlePlacesContextProxy() (vite.config.js).
import { placeContextPriority, approximateDistanceM, placesJson } from '../../_lib/googlePlaces.js';

export async function onRequestGet({ request, env }) {
  const apiKey = env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return placesJson(503, { error: 'GOOGLE_MAPS_API_KEY is not set', places: [] });

  const url = new URL(request.url);
  const latitude = Number(url.searchParams.get('lat'));
  const longitude = Number(url.searchParams.get('lon'));
  const radiusM = Math.max(25, Math.min(5000, Number(url.searchParams.get('radiusM')) || 250));
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return placesJson(400, { error: 'Valid lat and lon are required', places: [] });
  }

  try {
    const response = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': [
          'places.id', 'places.displayName', 'places.formattedAddress', 'places.shortFormattedAddress',
          'places.location', 'places.primaryType', 'places.primaryTypeDisplayName', 'places.types',
        ].join(','),
      },
      body: JSON.stringify({
        maxResultCount: 20,
        rankPreference: 'DISTANCE',
        locationRestriction: { circle: { center: { latitude, longitude }, radius: radiusM } },
      }),
    });
    const data = await response.json().catch(() => ({}));
    const seenPlaces = new Set();
    const places = Array.isArray(data.places) ? data.places
      .map((place) => {
        const placeLatitude = place.location?.latitude ?? null;
        const placeLongitude = place.location?.longitude ?? null;
        const types = Array.isArray(place.types) ? place.types.slice(0, 8) : [];
        return {
          id: place.id || null,
          name: place.displayName?.text || null,
          address: place.shortFormattedAddress || place.formattedAddress || null,
          latitude: placeLatitude,
          longitude: placeLongitude,
          distanceM: approximateDistanceM(latitude, longitude, placeLatitude, placeLongitude),
          primaryType: place.primaryTypeDisplayName?.text || place.primaryType || null,
          types,
          contextPriority: placeContextPriority(types),
        };
      })
      .filter((place) => {
        const key = `${place.name}:${place.address || ''}`.toLowerCase();
        if (!place.name || seenPlaces.has(key)) return false;
        seenPlaces.add(key);
        return true;
      })
      .sort((a, b) => b.contextPriority - a.contextPriority || a.distanceM - b.distanceM)
      .map(({ contextPriority, ...place }) => place)
      .slice(0, 20) : [];

    return placesJson(response.ok ? 200 : response.status, {
      places,
      error: response.ok ? null : data.error?.message || 'Google Places request failed',
    });
  } catch (error) {
    return placesJson(502, { error: error?.message || 'Google Places request failed', places: [] });
  }
}
