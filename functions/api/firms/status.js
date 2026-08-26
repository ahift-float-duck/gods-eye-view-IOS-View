// Port of the /status route in firmsProxy() (vite.config.js).
import { state, TTL_MS, STATUS_TTL_MS } from '../../_lib/firmsState.js';

function sendJson(status, obj) {
  return Response.json(obj, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function getTransactions(key) {
  const now = Date.now();
  if (state.statusCache && now - state.statusCache.at < STATUS_TTL_MS) return state.statusCache.transactions;
  if (!state.statusInflight) {
    state.statusInflight = (async () => {
      try {
        const url = `https://firms.modaps.eosdis.nasa.gov/mapserver/mapkey_status/?MAP_KEY=${encodeURIComponent(key)}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        const used = Number(body?.current_transactions);
        const limit = Number(body?.transaction_limit);
        return Number.isFinite(used) && Number.isFinite(limit) ? { used, limit } : null;
      } catch {
        return null;
      }
    })()
      .then((transactions) => {
        state.statusCache = { at: Date.now(), transactions };
        return transactions;
      })
      .finally(() => { state.statusInflight = null; });
  }
  return state.statusInflight;
}

export async function onRequestGet({ env }) {
  const key = String(env.FIRMS_MAP_KEY || '').trim();
  if (!key) return sendJson(200, { hasKey: false, lastFetch: null, count: null, stale: false, ttlMs: TTL_MS, transactions: null });

  const transactions = await getTransactions(key);
  const mem = state.mem;
  return sendJson(200, {
    hasKey: true,
    lastFetch: mem ? mem.at : null,
    count: mem ? mem.fires.length : null,
    stale: mem ? Date.now() - mem.at >= TTL_MS : false,
    ttlMs: TTL_MS,
    transactions,
  });
}
