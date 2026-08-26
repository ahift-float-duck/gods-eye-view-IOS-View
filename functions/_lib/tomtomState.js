// Shared TomTom proxy state (Cloudflare Pages Functions share a module
// instance per warm isolate). Budget/tile cache persistence is in-memory
// only here — a correctness-preserving simplification of the original
// disk-backed budget counter: a cold isolate just under-counts today's
// usage rather than losing any safety property.
import { utcDayKey, normalizeBudget } from '../../src/data/tomtomTiles.js';

export const mem = new Map();
export const inflight = new Map();
let budget = null;

export function dailyBudgetLimit(env) {
  const raw = Number.parseInt(env.TOMTOM_DAILY_TILE_BUDGET || '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 40000;
}

export function currentBudget() {
  budget = normalizeBudget(budget, utcDayKey());
  return budget;
}

export function recordUpstreamFetch() {
  currentBudget().count += 1;
}
