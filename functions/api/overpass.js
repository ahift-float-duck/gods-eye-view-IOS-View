// Port of overpassProxy()'s /api/overpass handler in vite.config.js. Keeps
// the query sanitizer (protects the public Overpass mirrors from abuse via
// this proxy — important for staying welcome on a free community API) and
// tries the same mirror list in sequence. Drops the elaborate in-process
// rate limiter/concurrency guard in favor of Cloudflare's own free-tier
// request caps, and the disk cache in favor of the Cache API.
import { cachedFetch, jsonResponse, withTimeout } from '../_lib/cache.js';

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];
const OVERPASS_MAX_BODY_BYTES = 24 * 1024;
const OVERPASS_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const OVERPASS_MAX_QL_TIMEOUT = 30;
const OVERPASS_MAX_AROUND_M = 50000;
const OVERPASS_MAX_BBOX_DEG = 12;
const OVERPASS_ELEMENT_TYPES = 'node|way|relation|nwr|nw|nr|wr|rel';
const OVERPASS_SELECTOR_RE = new RegExp(`\\b(?:${OVERPASS_ELEMENT_TYPES}|area)\\b`);
const OVERPASS_AREA_ELEMENT_RE = new RegExp(`\\b(?:${OVERPASS_ELEMENT_TYPES})\\s*\\(\\s*area\\b`, 'i');
const OVERPASS_BBOX_RE = /\(\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\)/;
const CACHE_TTL_MS = 6 * 3600_000;

function stripOverpassNoise(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const quote = c;
      i += 1;
      while (i < n) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === quote) { i += 1; break; }
        i += 1;
      }
      out += quote + quote;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i += 1;
      out += ' ';
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function sanitizeOverpassBody(rawBody) {
  let params;
  try { params = new URLSearchParams(rawBody); } catch { return { ok: false, error: 'Malformed query body' }; }
  const all = params.getAll('data');
  if (all.length !== 1) return { ok: false, error: 'Exactly one data query is required' };
  const data = all[0];
  if (!data || !data.trim()) return { ok: false, error: 'Missing Overpass data query' };

  const stripped = stripOverpassNoise(data);

  for (const m of stripped.matchAll(/around(?:\.\w+)?:\s*([\d.eE+-]+)/gi)) {
    const radius = Number(m[1]);
    if (!Number.isFinite(radius) || radius > OVERPASS_MAX_AROUND_M) {
      return { ok: false, error: 'Overpass around radius too large' };
    }
  }
  for (const m of stripped.matchAll(/\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g)) {
    const s = Number(m[1]); const w = Number(m[2]); const n = Number(m[3]); const e = Number(m[4]);
    if (Math.abs(n - s) > OVERPASS_MAX_BBOX_DEG || Math.abs(e - w) > OVERPASS_MAX_BBOX_DEG) {
      return { ok: false, error: 'Overpass bbox too large' };
    }
  }
  if (/\b(?:foreach|complete|retro|compare|convert|make)\b/i.test(stripped)) {
    return { ok: false, error: 'Unsupported Overpass construct' };
  }
  if (/\bpoly\s*:/i.test(stripped)) {
    return { ok: false, error: 'Overpass poly filter not allowed' };
  }

  const boundedSets = new Set();
  for (let stmt of stripped.split(';')) {
    stmt = stmt.trim();
    if (!stmt || stmt.startsWith('[') || /^out\b/.test(stmt)) continue;
    const outSets = [];
    const body = stmt.replace(/->\s*\.(\w+)/g, (_, name) => { outSets.push(name); return ' '; });
    const probe = body.replace(/\[[^\]]*\]/g, ' ');
    if (OVERPASS_AREA_ELEMENT_RE.test(probe)) {
      return { ok: false, error: 'Overpass area-bounded element selector not allowed' };
    }
    const hasSelector = OVERPASS_SELECTOR_RE.test(probe);
    const inputSets = [...probe.matchAll(/(?<!\d)\.([a-z_]\w*)/gi)].map((m) => m[1]);
    const directBound = /around:\s*\d/.test(probe)
      || OVERPASS_BBOX_RE.test(probe)
      || /is_in\s*\(/.test(probe)
      || /\barea\s*\(/.test(probe);
    const setBound = inputSets.some((s) => boundedSets.has(s));
    const bounded = directBound || setBound;
    if (hasSelector && !bounded) {
      return { ok: false, error: 'Overpass query has an unbounded selector' };
    }
    if (bounded) for (const name of outSets) boundedSets.add(name);
  }

  const clamped = data.replace(
    /\[timeout:\s*(\d+)\s*\]/gi,
    (_, n) => `[timeout:${Math.min(Number(n) || OVERPASS_MAX_QL_TIMEOUT, OVERPASS_MAX_QL_TIMEOUT)}]`,
  );
  return { ok: true, body: `data=${encodeURIComponent(clamped)}` };
}

async function fetchOverpassPayload(body) {
  let lastError = null;
  for (const mirror of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(mirror, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: withTimeout(35000),
      });
      const text = await res.text();
      if (text.length > OVERPASS_MAX_RESPONSE_BYTES) throw new Error('response too large');
      const lower = text.toLowerCase();
      const rateLimited = lower.includes('rate_limited') || lower.includes('too many requests');
      if (res.ok && !rateLimited) return text;
      lastError = new Error(rateLimited ? 'rate limited' : `HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('all Overpass mirrors failed');
}

export async function onRequestPost({ request }) {
  const rawBody = await request.text();
  if (rawBody.length > OVERPASS_MAX_BODY_BYTES) {
    return jsonResponse(413, { error: 'Overpass query too large' });
  }
  if (!rawBody) return jsonResponse(400, { error: 'Missing Overpass query body' });

  const sanitized = sanitizeOverpassBody(rawBody);
  if (!sanitized.ok) return jsonResponse(400, { error: sanitized.error });

  const cacheKey = `overpass:${sanitized.body.replace(/\s+/g, ' ').trim()}`;
  const response = await cachedFetch(cacheKey, CACHE_TTL_MS, async () => {
    const body = await fetchOverpassPayload(sanitized.body);
    return { body, contentType: 'application/json; charset=utf-8' };
  });
  return response;
}
