// Port of the /api/route handler inside overpassProxy() in vite.config.js —
// real OSM routing via the public FOSSGIS OSRM servers.
import { withTimeout } from '../_lib/cache.js';

const ROUTE_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const ROUTE_MAX_LEG_KM = 600;
const ROUTE_MAX_TOTAL_KM = 2500;
const ROUTE_CACHE_MS = 600000;

const routeCache = new Map();

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function onRequestGet({ request }) {
  const fail = (msg) => Response.json({ ok: false, error: msg });
  try {
    const url = new URL(request.url);
    const raw = (url.searchParams.get('profile') || 'foot').toLowerCase();
    const profile = (raw === 'car' || raw === 'driving') ? 'car'
      : (raw === 'bike' || raw === 'cycling' || raw === 'bicycle') ? 'bike'
        : (raw === 'foot' || raw === 'walking' || raw === 'walk') ? 'foot'
          : null;
    if (!profile) return fail('invalid profile');
    const osrmProfile = profile === 'car' ? 'driving' : profile;
    const pairs = (url.searchParams.get('coords') || '').split(';').map((s) => s.trim()).filter(Boolean);
    if (pairs.length < 2 || pairs.length > 12) return fail('need 2-12 coordinates');
    const clean = [];
    const pts = [];
    for (const pr of pairs) {
      const parts = pr.split(',');
      if (parts.length !== 2) return fail('invalid coordinate');
      const lon = Number(parts[0]);
      const lat = Number(parts[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        return fail('invalid coordinate');
      }
      clean.push(`${lon},${lat}`);
      pts.push([lon, lat]);
    }
    let totalKm = 0;
    for (let i = 1; i < pts.length; i += 1) {
      const legKm = haversineKm(pts[i - 1][1], pts[i - 1][0], pts[i][1], pts[i][0]);
      if (legKm > ROUTE_MAX_LEG_KM) return fail('route leg too long');
      totalKm += legKm;
    }
    if (totalKm > ROUTE_MAX_TOTAL_KM) return fail('route too long');
    const coords = clean.join(';');
    const cacheKey = `${profile}|${coords}`;
    const now = Date.now();
    const cached = routeCache.get(cacheKey);
    if (cached && now - cached.cachedAt <= ROUTE_CACHE_MS) {
      return Response.json(cached.payload);
    }
    const upstream = `https://routing.openstreetmap.de/routed-${profile}/route/v1/${osrmProfile}/${coords}?overview=full&geometries=geojson&alternatives=false&steps=false`;
    const upstreamRes = await fetch(upstream, {
      signal: withTimeout(12000),
      headers: { 'User-Agent': 'gods-eye-view/cloudflare (github.com/ahift-float-duck/gods-eye-view-IOS-View)' },
    });
    if (!upstreamRes.ok) return fail('no route found');
    const ctype = upstreamRes.headers.get('content-type') || '';
    if (!ctype.includes('json')) return fail('no route found');
    const text = await upstreamRes.text();
    if (text.length > ROUTE_MAX_RESPONSE_BYTES) return fail('no route found');
    const osrm = JSON.parse(text);
    const route = osrm?.routes?.[0];
    if (osrm?.code !== 'Ok' || !route?.geometry?.coordinates?.length) return fail('no route found');
    const payload = {
      ok: true,
      profile,
      distanceM: Math.round(route.distance),
      durationS: Math.round(route.duration),
      geometry: route.geometry.coordinates,
    };
    routeCache.set(cacheKey, { payload, cachedAt: now });
    if (routeCache.size > 200) routeCache.delete(routeCache.keys().next().value);
    return Response.json(payload);
  } catch (e) {
    return fail('route proxy error');
  }
}
