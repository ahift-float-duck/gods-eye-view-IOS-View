// Port of gbfsProxy() in vite.config.js. Accepts GET /api/gbfs/<encoded-upstream-URL>.
const GBFS_PROXY_TIMEOUT_MS = 12000;
const GBFS_MAX_BODY_BYTES = 5 * 1024 * 1024;
const GBFS_ALLOWED_HOSTS = new Set([
  'gbfs.lyft.com',
  'gbfs.bluebikes.com',
  'gbfs.bcycle.com',
  'gbfs.biketownpdx.com',
  'gbfs.cogobikeshare.com',
  'austin.publicbikesystem.net',
  'hon.publicbikesystem.net',
  'chat.publicbikesystem.net',
]);

function isAllowedGbfsHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase();
  if (!host) return false;
  if (GBFS_ALLOWED_HOSTS.has(host)) return true;
  return host.endsWith('.publicbikesystem.net');
}

function isAllowedGbfsPath(pathname) {
  return /\/station_(information|status)\.json$/i.test(String(pathname || ''));
}

function gbfsCacheControl(pathname) {
  if (/\/station_information\.json$/i.test(String(pathname || ''))) return 'public, max-age=300';
  return 'no-store';
}

function fail(status, error) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const encodedTarget = url.pathname.replace(/^\/api\/gbfs\/+/, '');
  if (!encodedTarget) return fail(400, 'Missing GBFS upstream target');

  let decodedTarget = '';
  try {
    decodedTarget = decodeURIComponent(encodedTarget);
  } catch {
    return fail(400, 'Invalid GBFS target encoding');
  }

  let upstreamUrl;
  try {
    upstreamUrl = new URL(decodedTarget);
  } catch {
    return fail(400, 'Invalid GBFS upstream URL');
  }

  if (upstreamUrl.protocol !== 'https:') return fail(400, 'Only https GBFS targets are allowed');
  if (!isAllowedGbfsHost(upstreamUrl.hostname)) return fail(403, 'GBFS host not allowed');
  if (!isAllowedGbfsPath(upstreamUrl.pathname)) return fail(400, 'Only station_information/station_status endpoints are allowed');

  try {
    const upstream = await fetch(upstreamUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'gods-eye-view-gbfs-proxy/1.0' },
      signal: AbortSignal.timeout(GBFS_PROXY_TIMEOUT_MS),
    });
    const body = await upstream.text();
    if (body.length > GBFS_MAX_BODY_BYTES) return fail(502, 'GBFS upstream response too large');
    return new Response(body, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('content-type') || 'application/json',
        'Cache-Control': gbfsCacheControl(upstreamUrl.pathname),
        'X-GBFS-Upstream': upstreamUrl.hostname,
        'X-GBFS-Cache': 'MISS',
      },
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return fail(504, 'GBFS upstream timeout');
    return fail(502, 'GBFS proxy error');
  }
}
