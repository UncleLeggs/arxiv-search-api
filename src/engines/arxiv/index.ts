import { randomBytes } from 'node:crypto';
import { config } from '../../config';
import { TtlCache } from '../../lib/cache';
import { RateLimiter, fetchText } from '../../lib/http';
import type { OrganicResult, ParsedFeed } from './types';
import { parseArxivFeed } from './parse';
import {
  buildUpstreamUrl,
  queryDisplayed,
  type SearchParams,
} from './params';

const cache = new TtlCache<ParsedFeed>(config.cache.ttlMs, config.cache.max);
const limiter = new RateLimiter(config.arxiv.minIntervalMs);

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

  // --- fetch (rate-limited, cached) + parse, each timed separately ---
  let requestMs = 0;
  let parseMs = 0;
  let feed = cache.get(sourceUrl);

  if (!feed) {
    const t0 = performance.now();
    const xml = await limiter.schedule(() =>
      fetchText(sourceUrl, {
        timeoutMs: config.arxiv.timeoutMs,
        userAgent: config.arxiv.userAgent,
      }),
    );
    requestMs = performance.now() - t0;

    const t1 = performance.now();
    feed = parseArxivFeed(xml);
    parseMs = performance.now() - t1;

    cache.set(sourceUrl, feed);
  }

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
