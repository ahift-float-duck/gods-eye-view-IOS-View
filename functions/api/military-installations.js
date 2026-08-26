// Simplified port of militaryInstallationsProxy() in vite.config.js.
// Drops the 30-day disk cache and per-IP rate limiter for scope, keeping the
// bbox validation/snapping (so viewport panning still shares cache entries)
// and the element cap/saturation flag the client depends on.
import { cachedFetch, jsonResponse, withTimeout } from '../_lib/cache.js';

const ELEMENT_CAP = 700;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const BBOX_STEP_DEG = 0.05;
const CACHE_TTL_MS = 5 * 60_000;
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function requiredFiniteQueryNumber(params, name) {
  const value = Number(params.get(name));
  return Number.isFinite(value) ? value : NaN;
}

function validBox(params) {
  const south = requiredFiniteQueryNumber(params, 'south');
  const west = requiredFiniteQueryNumber(params, 'west');
  const north = requiredFiniteQueryNumber(params, 'north');
  const east = requiredFiniteQueryNumber(params, 'east');
  if (![south, west, north, east].every(Number.isFinite)) return null;
  if (south < -90 || north > 90 || west < -180 || east > 180 || south >= north || west >= east) return null;
  if (north - south > 10 || east - west > 10) return null;
  return { south, west, north, east };
}

function quantizeBox(box, stepDeg = BBOX_STEP_DEG) {
  const snap = (value, grow) => {
    const cells = Number((value / stepDeg).toFixed(9));
    return Number(((grow > 0 ? Math.ceil(cells) : Math.floor(cells)) * stepDeg).toFixed(6));
  };
  return {
    south: Math.max(-90, snap(box.south, -1)),
    west: Math.max(-180, snap(box.west, -1)),
    north: Math.min(90, snap(box.north, 1)),
    east: Math.min(180, snap(box.east, 1)),
  };
}

function cacheKey(box, decimals = 3) {
  return [box.south, box.west, box.north, box.east].map((v) => v.toFixed(decimals)).join(',');
}

async function fetchOverpass(ql) {
  const body = `data=${encodeURIComponent(ql)}`;
  let lastError = null;
  for (const mirror of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(mirror, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: withTimeout(25000),
      });
      const text = await res.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new Error('response too large');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return text;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('all Overpass mirrors failed');
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const requested = validBox(url.searchParams);
  if (!requested) {
    return jsonResponse(400, { error: 'A non-dateline bbox no larger than 10 degrees is required' });
  }
  const exact = url.searchParams.get('exact') === '1';
  const box = exact ? requested : quantizeBox(requested);
  const key = exact ? `exact:${cacheKey(box, 5)}` : cacheKey(box);

  const response = await cachedFetch(`military-installations:${key}`, CACHE_TTL_MS, async () => {
    const bbox = `${box.south},${box.west},${box.north},${box.east}`;
    const ql = `[out:json][timeout:20];(nwr["military"~"^(airfield|naval_base|range|barracks|base)$"](${bbox});nwr["landuse"="military"](${bbox}););out center tags geom ${ELEMENT_CAP};`;
    const text = await fetchOverpass(ql);
    const parsed = JSON.parse(text);
    const elements = Array.isArray(parsed?.elements) ? parsed.elements.slice(0, ELEMENT_CAP) : [];
    const payload = {
      elements,
      saturated: elements.length >= ELEMENT_CAP,
      elementCap: ELEMENT_CAP,
      retrievedAt: new Date().toISOString(),
      status: 'ready',
    };
    return { body: JSON.stringify(payload), contentType: 'application/json; charset=utf-8' };
  });
  return response;
}
