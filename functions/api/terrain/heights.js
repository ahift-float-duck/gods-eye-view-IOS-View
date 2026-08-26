// Port of terrainHeightsProxy() in vite.config.js. Reuses the pure,
// Workers-portable mechanics from src/data/terrainHeightsProxy.js. The
// per-point disk cache is replaced by a module-level Map, which persists
// only for the lifetime of a warm Worker isolate — a correctness-preserving
// simplification (a cold isolate just refetches; nothing is ever served
// wrong, only less cached than the original disk-backed version).
import {
  parseTerrainPoints,
  fetchTerrainChunkWithRetry,
  resolveTerrainHeightRequest,
} from '../../../src/data/terrainHeightsProxy.js';

const TTL_MS = 30 * 24 * 3600_000;
const UPSTREAM_CHUNK = 256;
const MAX_POINTS = 2000;

const mem = new Map();
const inflight = new Map();

async function fetchUpstreamAll(points) {
  const results = [];
  for (let i = 0; i < points.length; i += UPSTREAM_CHUNK) {
    const chunk = points.slice(i, i + UPSTREAM_CHUNK);
    const chunkResults = await fetchTerrainChunkWithRetry(chunk);
    for (let j = 0; j < chunk.length; j += 1) results.push(chunkResults[j] ?? null);
  }
  return results;
}

function fetchMissingSingleFlight(points) {
  const key = points.map(([lon, lat]) => `${lon},${lat}`).join(';');
  if (!inflight.has(key)) {
    const request = fetchUpstreamAll(points).finally(() => {
      if (inflight.get(key) === request) inflight.delete(key);
    });
    inflight.set(key, request);
  }
  return inflight.get(key);
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const points = parseTerrainPoints(url.searchParams.get('points'));
  if (!points) {
    return Response.json({ error: 'invalid points parameter — expected "lon,lat;lon,lat;…" with finite numbers' }, { status: 400 });
  }
  if (points.length > MAX_POINTS) {
    return Response.json({ error: `too many points (${points.length}); max ${MAX_POINTS} per request` }, { status: 500 });
  }

  try {
    const outcome = await resolveTerrainHeightRequest({
      points,
      cache: mem,
      fetchMissing: fetchMissingSingleFlight,
      ttlMs: TTL_MS,
    });
    return Response.json(outcome.body, { status: outcome.status });
  } catch (err) {
    return Response.json({ error: `terrain heights proxy error: ${err?.message || err}` }, { status: 500 });
  }
}
