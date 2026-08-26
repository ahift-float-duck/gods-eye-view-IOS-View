// Port of the /flow/:z/:x/:y.pbf route in tomtomProxy() (vite.config.js).
import { isValidTileCoord, isOverBudget } from '../../../../../../src/data/tomtomTiles.js';
import { mem, inflight, currentBudget, dailyBudgetLimit, recordUpstreamFetch } from '../../../../../_lib/tomtomState.js';

const TILE_TTL_MS = 120_000;
const UPSTREAM_TIMEOUT_MS = 15000;

function sendJson(status, obj) {
  return Response.json(obj, { status, headers: { 'Cache-Control': 'no-store' } });
}

function sendTile(buf, cacheStatus) {
  return new Response(buf, {
    status: 200,
    headers: { 'Content-Type': 'application/x-protobuf', 'Cache-Control': 'no-store', 'x-tomtom-cache': cacheStatus },
  });
}

async function fetchUpstream(z, x, y, apiKey) {
  const url = `https://api.tomtom.com/traffic/map/4/tile/flow/relative/${z}/${x}/${y}.pbf?key=${encodeURIComponent(apiKey)}`;
  recordUpstreamFetch();
  const res = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0) throw new Error('empty tile body');
  return buf;
}

export async function onRequestGet({ params, env }) {
  const z = Number(params.z);
  const x = Number(params.x);
  const y = Number(params.y);
  const yBase = String(params.y || '').replace(/\.pbf$/, '');
  const yNum = Number(yBase);
  if (!isValidTileCoord(z, x, yNum)) return sendJson(400, { error: 'invalid_tile' });
  if (!env.TOMTOM_API_KEY) return sendJson(503, { error: 'no_key' });

  const key = `${z}/${x}/${yNum}`;
  const now = Date.now();
  let entry = mem.get(key);
  if (entry && now - entry.at < TILE_TTL_MS) return sendTile(entry.buf, 'HIT');

  if (isOverBudget(currentBudget(), dailyBudgetLimit(env))) {
    return entry ? sendTile(entry.buf, 'STALE-BUDGET') : sendJson(429, { error: 'budget' });
  }

  if (!inflight.has(key)) {
    inflight.set(key, fetchUpstream(z, x, yNum, env.TOMTOM_API_KEY)
      .then((buf) => {
        const fresh = { at: Date.now(), buf };
        mem.set(key, fresh);
        return fresh;
      })
      .catch(() => null)
      .finally(() => inflight.delete(key)));
  }
  const fresh = await inflight.get(key);
  if (fresh) return sendTile(fresh.buf, 'MISS');
  if (entry) return sendTile(entry.buf, 'STALE-ERROR');
  return sendJson(502, { error: 'upstream' });
}
