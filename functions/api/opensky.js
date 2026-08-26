// Simplified port of openSkyProxy() in vite.config.js. Supports anonymous
// (default, no key) and Basic-auth (OPENSKY_USERNAME/OPENSKY_PASSWORD, more
// polling credits) modes. Drops the OAuth mode and the adsb.lol regional
// fallback for scope; the client already backs off 30s on its own on a 429
// (src/data/flights.js), so a short in-isolate cache plus honoring
// Retry-After covers the same "don't hammer a rate limit" goal.
const TTL_MS = 8_000;
let cacheBody = null;
let cacheStatus = 200;
let cacheTime = 0;
let cooldownUntil = 0;

function authHeaders(env) {
  const user = env.OPENSKY_USERNAME || '';
  const pass = env.OPENSKY_PASSWORD || '';
  if (user && pass) {
    return {
      headers: { Authorization: `Basic ${btoa(`${user}:${pass}`)}` },
      usedMode: 'basic',
      reason: 'basic_credentials',
    };
  }
  return { headers: {}, usedMode: 'anon', reason: 'forced_anonymous' };
}

export async function onRequestGet({ env }) {
  const now = Date.now();
  const inCooldown = now < cooldownUntil;

  if (cacheBody && (now - cacheTime < TTL_MS || inCooldown)) {
    return new Response(cacheBody, {
      status: cacheStatus,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-OpenSky-Cache': now - cacheTime < TTL_MS ? 'HIT' : 'STALE',
      },
    });
  }
  if (inCooldown) {
    return Response.json(
      { error: 'OpenSky rate limited; proxy cooling down.' },
      { status: 429, headers: { 'Retry-After': String(Math.ceil((cooldownUntil - now) / 1000)) } }
    );
  }

  const { headers, usedMode, reason } = authHeaders(env);
  try {
    const upstream = await fetch('https://opensky-network.org/api/states/all?extended=1', {
      headers: { Accept: 'application/json', ...headers },
    });
    const body = await upstream.text();

    if (upstream.status === 429) {
      const retryAfterSec = Number(upstream.headers.get('x-rate-limit-retry-after-seconds'));
      const cooldownMs = Math.min(Math.max(Number.isFinite(retryAfterSec) ? retryAfterSec * 1000 : 120_000, 30_000), 30 * 60_000);
      cooldownUntil = now + cooldownMs;
      if (cacheBody && cacheStatus === 200) {
        return new Response(cacheBody, {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-OpenSky-Cache': 'STALE' },
        });
      }
      return Response.json({ error: 'OpenSky rate limited' }, { status: 429 });
    }

    if (upstream.ok) {
      cacheBody = body;
      cacheStatus = 200;
      cacheTime = now;
    }
    return new Response(body, {
      status: upstream.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-OpenSky-Cache': 'MISS',
        'X-OpenSky-Auth': usedMode,
        'X-OpenSky-Auth-Mode-Used': usedMode,
        'X-OpenSky-Auth-Reason': reason,
      },
    });
  } catch (err) {
    if (cacheBody) {
      return new Response(cacheBody, {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-OpenSky-Cache': 'STALE-ERROR' },
      });
    }
    return Response.json({ error: `OpenSky proxy error: ${err?.message || err}` }, { status: 502 });
  }
}
