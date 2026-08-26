// Port of adsbdbProxy() in vite.config.js. Disk cache replaced by a
// module-level Map (warm-isolate only) — negative/positive caching behavior
// is preserved, just not persisted across cold starts.
const TTL_MS = 24 * 3600_000;
const routes = new Map();
const aircraft = new Map();
const inflight = new Map();

const fresh = (e) => e && Date.now() - e.at < TTL_MS;

function parseRoute(json) {
  const fr = json?.response?.flightroute;
  if (!fr?.origin || !fr?.destination) return null;
  const airport = (a) => ({
    code: a.iata_code || a.icao_code || '',
    name: a.municipality || a.name || '',
    lat: Number.isFinite(a.latitude) ? a.latitude : null,
    lon: Number.isFinite(a.longitude) ? a.longitude : null,
  });
  return { airline: fr.airline?.name || null, origin: airport(fr.origin), destination: airport(fr.destination) };
}

function parseAircraft(json) {
  const a = json?.response?.aircraft;
  if (!a) return null;
  return {
    typeCode: a.icao_type || null,
    typeName: a.manufacturer && a.type ? `${a.manufacturer} ${a.type}` : (a.type || null),
    registration: a.registration || null,
  };
}

async function lookup(kind, key) {
  const store = kind === 'route' ? routes : aircraft;
  if (fresh(store.get(key))) return store.get(key).data;
  const ik = `${kind}:${key}`;
  if (!inflight.has(ik)) {
    inflight.set(ik, (async () => {
      try {
        const url = kind === 'route'
          ? `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(key)}`
          : `https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(key)}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
          const data = kind === 'route' ? parseRoute(await res.json()) : parseAircraft(await res.json());
          store.set(key, { at: Date.now(), data });
          return data;
        }
        if (res.status === 404) store.set(key, { at: Date.now(), data: null });
        return fresh(store.get(key)) ? store.get(key).data : null;
      } catch {
        return fresh(store.get(key)) ? store.get(key).data : null;
      } finally {
        inflight.delete(ik);
      }
    })());
  }
  return inflight.get(ik);
}

export async function onRequestGet({ params }) {
  try {
    const kind = String(params.kind || '');
    const rawKey = String(params.key || '');
    if (kind === 'route') {
      const cs = rawKey.toUpperCase();
      if (!/^[A-Z0-9]{2,8}$/.test(cs)) return Response.json({ error: 'invalid callsign' }, { status: 400 });
      const data = await lookup('route', cs);
      return Response.json(data ? { found: true, ...data } : { found: false });
    }
    if (kind === 'type') {
      const hex = rawKey.toLowerCase();
      if (!/^[0-9a-f]{6}$/.test(hex)) return Response.json({ error: 'invalid hex' }, { status: 400 });
      const data = await lookup('aircraft', hex);
      return Response.json(data ? { found: true, ...data } : { found: false });
    }
    return Response.json({ error: 'unknown endpoint' }, { status: 404 });
  } catch (err) {
    return Response.json({ error: String(err?.message || err) }, { status: 500 });
  }
}
