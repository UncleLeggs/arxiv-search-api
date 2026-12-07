import { z } from 'zod';
import { config } from '../../config';
import { badRequest } from '../../lib/errors';

/**
 * Public query contract, deliberately shaped like SearchAPI.io:
 *   engine, q, api_key, page, num  — plus arXiv-specific field filters.
 */
export const SORT_VALUES = ['relevance', 'date', 'last_updated'] as const;
export type SortBy = (typeof SORT_VALUES)[number];

const trimmed = z.string().trim().min(1);

export const searchParamsSchema = z
  .object({
    engine: z.literal('arxiv'),
    q: trimmed.optional(),
    title: trimmed.optional(),
    author: trimmed.optional(),
    category: trimmed.optional(),
    id_list: trimmed.optional(),
    sort_by: z.enum(SORT_VALUES).default('relevance'),
    page: z.coerce.number().int().min(1).default(1),
    // Over-large `num` is clamped, not rejected, so a client asking for more
    // than arXiv will serve still gets results (SearchAPI behaves this way too).
    num: z.coerce
      .number()
      .int()
      .min(1)
      .default(config.defaultNum)
      .transform((n) => Math.min(n, config.maxNum)),
  })
  .refine(
    (v) => Boolean(v.q || v.title || v.author || v.category || v.id_list),
    { message: 'Provide at least one of: q, title, author, category, id_list.' },
  );

export type SearchParams = z.infer<typeof searchParamsSchema>;

/** Parse raw Express query into validated params, or throw a 400. */
export function parseSearchParams(raw: unknown): SearchParams {
  const result = searchParamsSchema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.join('.') || 'query';
    throw badRequest(`${first?.message ?? 'Invalid query.'} (at: ${where})`);
  }
  return result.data;
}

const SORT_MAP: Record<SortBy, { sortBy: string; sortOrder: string }> = {
  relevance: { sortBy: 'relevance', sortOrder: 'descending' },
  date: { sortBy: 'submittedDate', sortOrder: 'descending' },
  last_updated: { sortBy: 'lastUpdatedDate', sortOrder: 'descending' },
};

const quoteIfPhrase = (v: string) => (/\s/.test(v) ? `"${v}"` : v);

/** Compose the arXiv `search_query` expression from the field filters. */
export function buildSearchQuery(p: SearchParams): string {
  const parts: string[] = [];
  if (p.q) parts.push(`all:${quoteIfPhrase(p.q)}`);
  if (p.title) parts.push(`ti:${quoteIfPhrase(p.title)}`);
  if (p.author) parts.push(`au:${quoteIfPhrase(p.author)}`);
  if (p.category) parts.push(`cat:${p.category}`);
  return parts.join(' AND ');
}

/** Build the fully-encoded upstream arXiv Atom URL for these params. */
export function buildUpstreamUrl(p: SearchParams): string {
  const url = new URL(config.arxiv.base);
  const searchQuery = buildSearchQuery(p);
  if (searchQuery) url.searchParams.set('search_query', searchQuery);
  if (p.id_list) url.searchParams.set('id_list', p.id_list);
  url.searchParams.set('start', String((p.page - 1) * p.num));
  url.searchParams.set('max_results', String(p.num));
  const sort = SORT_MAP[p.sort_by];
  url.searchParams.set('sortBy', sort.sortBy);
  url.searchParams.set('sortOrder', sort.sortOrder);
  return url.toString();
}

/** A human-readable echo of what was searched, for `search_information`. */
export function queryDisplayed(p: SearchParams): string {
  if (p.q) return p.q;
  if (p.id_list) return `id_list: ${p.id_list}`;
  return buildSearchQuery(p);
}
