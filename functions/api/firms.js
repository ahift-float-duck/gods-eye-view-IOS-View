// Port of firmsProxy()'s main GET /api/firms route in vite.config.js.
import { filterTrailing24h, parseFirmsCsv } from '../../src/data/firmsCsv.js';
import { state, TTL_MS, SOURCES } from '../_lib/firmsState.js';

async function fetchSource(key, source) {
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(key)}/${source}/world/2`;
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const records = parseFirmsCsv(await res.text());
  if (records === null) throw new Error('non-CSV upstream response');
  return records;
}

async function refreshUpstream(key) {
  const now = Date.now();
  const sources = [];
  const fires = [];
  for (const source of SOURCES) {
    try {
      const records = filterTrailing24h(await fetchSource(key, source), now);
      sources.push({ source, count: records.length, ok: true });
      fires.push(...records);
    } catch {
      sources.push({ source, count: 0, ok: false });
    }
  }
  if (!sources.some((s) => s.ok)) throw new Error('all FIRMS sources failed');
  return { at: now, sources, fires };
}

function buildPayload(entry, stale) {
  const fires = filterTrailing24h(entry.fires, Date.now());
  return { fetchedAt: entry.at, stale, ttlMs: TTL_MS, sources: entry.sources, count: fires.length, fires };
}

function sendJson(status, obj) {
  return Response.json(obj, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function onRequestGet({ env }) {
  const key = String(env.FIRMS_MAP_KEY || '').trim();
  if (!key) return sendJson(503, { error: 'no_key' });

  const entry = state.mem;
  if (entry && Date.now() - entry.at < TTL_MS) return sendJson(200, buildPayload(entry, false));

  if (!state.inflight) {
    state.inflight = refreshUpstream(key)
      .then((fresh) => { state.mem = fresh; return fresh; })
      .catch(() => null)
      .finally(() => { state.inflight = null; });
  }
  const fresh = await state.inflight;
  if (fresh) return sendJson(200, buildPayload(fresh, false));
  if (entry) return sendJson(200, buildPayload(entry, true));
  return sendJson(502, { error: 'firms fetch failed and no cache available' });
}
