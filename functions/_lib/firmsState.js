// Shared FIRMS proxy state — in-memory only (no disk cache; see cache.js header note).
export const state = { mem: null, inflight: null, statusCache: null, statusInflight: null };
export const TTL_MS = 30 * 60_000;
export const STATUS_TTL_MS = 5 * 60_000;
export const SOURCES = ['VIIRS_NOAA20_NRT', 'VIIRS_NOAA21_NRT', 'VIIRS_SNPP_NRT'];
