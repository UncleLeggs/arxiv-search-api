import { randomBytes } from 'node:crypto';
import { config } from '../../config';
import { TtlCache } from '../../lib/cache';
import { RateLimiter, fetchText } from '../../lib/http';
import { SingleFlight } from '../../lib/single-flight';
import type { OrganicResult, ParsedFeed } from './types';
import { parseArxivFeed } from './parse';
import {
  buildUpstreamUrl,
  queryDisplayed,
  type SearchParams,
} from './params';

const cache = new TtlCache<ParsedFeed>(config.cache.ttlMs, config.cache.max);
const limiter = new RateLimiter(config.arxiv.minIntervalMs);

/** The feed, plus how long getting it actually took. */
interface FetchOutcome {
  feed: ParsedFeed;
  requestMs: number;
  parseMs: number;
}

const flights = new SingleFlight<FetchOutcome>();

/**
 * Runs inside a SingleFlight, so only one call per source URL is in here
 * at a time. Returns the timings alongside the feed: a coalesced follower
 * reports the upstream timing of the call that actually produced its
 * data, which is more honest than reporting zero as a cache hit would.
 */
async function fetchAndCache(sourceUrl: string): Promise<FetchOutcome> {
  // Double-check. Between missing the cache and winning the flight, the
  // previous leader may have filled it — then there is nothing to do.
  const cached = cache.get(sourceUrl);
  if (cached) return { feed: cached, requestMs: 0, parseMs: 0 };

  const t0 = performance.now();
  const xml = await limiter.schedule(() =>
    fetchText(sourceUrl, {
      timeoutMs: config.arxiv.timeoutMs,
      userAgent: config.arxiv.userAgent,
    }),
  );
  const requestMs = performance.now() - t0;

  const t1 = performance.now();
  const feed = parseArxivFeed(xml);
  const parseMs = performance.now() - t1;

  cache.set(sourceUrl, feed);
  return { feed, requestMs, parseMs };
}

export interface SearchContext {
  /** The public URL of the incoming request, echoed into search_metadata. */
  requestUrl: string;
}

export interface SearchResponse {
  search_metadata: {
    id: string;
    status: 'Success';
    created_at: string;
    request_time_taken: number;
    parsing_time_taken: number;
    total_time_taken: number;
    request_url: string;
    source_url: string;
  };
  search_parameters: {
    engine: 'arxiv';
    q?: string;
    title?: string;
    author?: string;
    category?: string;
    id_list?: string;
    sort_by: string;
    page: number;
    num: number;
  };
  search_information: {
    total_results: number;
    page: number;
    results_per_page: number;
    query_displayed: string;
  };
  organic_results: OrganicResult[];
  pagination: {
    current: number;
    previous_page: number | null;
    next_page: number | null;
    previous: string | null;
    next: string | null;
  };
}

function withPage(requestUrl: string, page: number): string {
  const u = new URL(requestUrl);
  u.searchParams.set('page', String(page));
  return u.toString();
}

/** Round seconds to millisecond precision for the timing fields. */
const secs = (ms: number) => Math.round(ms) / 1000;

export async function runArxivSearch(
  params: SearchParams,
  ctx: SearchContext,
): Promise<SearchResponse> {
  const sourceUrl = buildUpstreamUrl(params);

  // --- serve from cache, or coalesce onto one rate-limited fetch ---
  const cached = cache.get(sourceUrl);
  const { feed, requestMs, parseMs } = cached
    ? { feed: cached, requestMs: 0, parseMs: 0 }
    : await flights.run(sourceUrl, () => fetchAndCache(sourceUrl));

  const totalMs = requestMs + parseMs;
  const hasPrev = params.page > 1;
  const hasNext = feed.start_index + feed.results.length < feed.total_results;

  return {
    search_metadata: {
      id: `search_${randomBytes(12).toString('hex')}`,
      status: 'Success',
      created_at: new Date().toISOString(),
      request_time_taken: secs(requestMs),
      parsing_time_taken: secs(parseMs),
      total_time_taken: secs(totalMs),
      request_url: ctx.requestUrl,
      source_url: sourceUrl,
    },
    search_parameters: {
      engine: 'arxiv',
      ...(params.q ? { q: params.q } : {}),
      ...(params.title ? { title: params.title } : {}),
      ...(params.author ? { author: params.author } : {}),
      ...(params.category ? { category: params.category } : {}),
      ...(params.id_list ? { id_list: params.id_list } : {}),
      sort_by: params.sort_by,
      page: params.page,
      num: params.num,
    },
    search_information: {
      total_results: feed.total_results,
      page: params.page,
      results_per_page: params.num,
      query_displayed: queryDisplayed(params),
    },
    organic_results: feed.results,
    pagination: {
      current: params.page,
      previous_page: hasPrev ? params.page - 1 : null,
      next_page: hasNext ? params.page + 1 : null,
      previous: hasPrev ? withPage(ctx.requestUrl, params.page - 1) : null,
      next: hasNext ? withPage(ctx.requestUrl, params.page + 1) : null,
    },
  };
}
