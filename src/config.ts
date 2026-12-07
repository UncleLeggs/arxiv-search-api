/**
 * Runtime configuration, read once from the environment.
 * Every value has a safe default so the service boots with zero config.
 */
function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  port: int('PORT', 8080),

  /** When set, callers must authenticate (mirrors SearchAPI's api_key). */
  demoApiKey: process.env.DEMO_API_KEY?.trim() || undefined,

  arxiv: {
    base: process.env.ARXIV_BASE?.trim() || 'https://export.arxiv.org/api/query',
    userAgent:
      process.env.USER_AGENT?.trim() ||
      'arxiv-search-api/0.1 (+https://github.com/UncleLeggs/arxiv-search-api)',
    timeoutMs: int('UPSTREAM_TIMEOUT_MS', 15_000),
    /** Minimum gap between two upstream calls — arXiv asks clients to go easy. */
    minIntervalMs: int('MIN_UPSTREAM_INTERVAL_MS', 1_000),
  },

  cache: {
    ttlMs: int('CACHE_TTL_MS', 300_000),
    max: int('CACHE_MAX', 500),
  },

  /** Result-count guardrails, matching the shape of SearchAPI's `num`. */
  defaultNum: 10,
  maxNum: 100,
} as const;

export type Config = typeof config;
