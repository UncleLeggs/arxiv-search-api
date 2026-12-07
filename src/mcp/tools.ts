import { z } from 'zod';
import { badRequest } from '../lib/errors';
import { parseSearchParams, SORT_VALUES } from '../engines/arxiv/params';
import { runArxivSearch } from '../engines/arxiv';
import type { OrganicResult } from '../engines/arxiv/types';

/**
 * The MCP surface over the same arXiv engine the HTTP API uses.
 *
 * Both surfaces funnel into `parseSearchParams` and `runArxivSearch`, so a
 * tool call gets the identical validation, rate limiting, request
 * coalescing and caching as an HTTP request. One engine, two front doors.
 */

/** Tool input, as a zod raw shape — what registerTool wants. */
export const searchInputShape = {
  query: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Free-text search across title, abstract and authors.'),
  title: z.string().trim().min(1).optional().describe('Search titles only.'),
  author: z.string().trim().min(1).optional().describe('Search by author name.'),
  category: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('arXiv category, e.g. "cs.CL", "hep-th", "math.AT".'),
  id_list: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Comma-separated arXiv IDs, e.g. "1706.03762,2411.18583".'),
  sort_by: z
    .enum(SORT_VALUES)
    .optional()
    .describe('relevance (default), date (newest first), or last_updated.'),
  page: z.number().int().min(1).optional().describe('1-based page number. Default 1.'),
  num: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Results per page, 1-100. Default 10.'),
} as const;

export const paperInputShape = {
  arxiv_id: z
    .string()
    .trim()
    .min(1)
    .describe('A single arXiv ID, e.g. "1706.03762" or "1706.03762v7".'),
} as const;

/**
 * The filters a caller may search by, named as the MCP schema names them.
 *
 * This list exists so error messages speak the tool's own vocabulary. The
 * REST API calls the free-text field `q`; this tool calls it `query`. A
 * message telling a model to "provide q" would send it to invent a
 * parameter that does not exist in the schema, and the retry would fail
 * validation — so the check happens here, before delegating.
 */
const SEARCHABLE: readonly string[] = ['query', 'title', 'author', 'category', 'id_list'];

export type SearchInput = {
  [K in keyof typeof searchInputShape]?: z.infer<(typeof searchInputShape)[K]>;
};

/**
 * Render results as text. An agent reads the text block, so it has to be
 * genuinely readable: abstracts truncated, every field labelled, and the
 * links present so the model can cite or fetch the paper.
 */
function renderResults(
  results: OrganicResult[],
  header: string | null,
): string {
  if (results.length === 0) {
    return 'No matching arXiv papers found. Try broader terms, or drop a filter.';
  }

  const body = results
    .map((r) => {
      const authors =
        r.authors.length > 6
          ? `${r.authors.slice(0, 6).join(', ')}, et al. (${r.authors.length} total)`
          : r.authors.join(', ') || 'unknown';

      const abstract =
        r.summary.length > 600 ? `${r.summary.slice(0, 600).trimEnd()}…` : r.summary;

      const lines = [
        `${r.position}. ${r.title}`,
        `   arXiv:    ${r.arxiv_id}`,
        `   authors:  ${authors}`,
        `   category: ${[r.primary_category, ...r.categories.filter((c) => c !== r.primary_category)].filter(Boolean).join(', ')}`,
        `   date:     ${r.published?.slice(0, 10) ?? 'unknown'}${
          r.updated && r.updated !== r.published ? ` (updated ${r.updated.slice(0, 10)})` : ''
        }`,
        `   abstract: ${abstract}`,
        `   links:    ${r.link}  |  PDF: ${r.pdf_link ?? 'n/a'}`,
      ];

      if (r.doi) lines.push(`   doi:      ${r.doi}`);
      if (r.journal_ref) lines.push(`   journal:  ${r.journal_ref}`);

      return lines.join('\n');
    })
    .join('\n\n');

  return header === null ? body : `${header}\n\n${body}`;
}

/** "1 paper" / "2 papers" — getting this wrong reads as a bug to a reader. */
function plural(n: number, word: string) {
  return `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
}

/** Run a search and shape it for MCP: readable text plus structured data. */
export async function searchArxiv(input: SearchInput) {
  // Same validator the HTTP endpoint uses. `query` is the MCP-facing name
  // for what the REST API calls `q` — clearer for a model reading a tool
  // description, identical underneath.
  if (!SEARCHABLE.some((key) => input[key as keyof SearchInput] !== undefined)) {
    throw badRequest(`Provide at least one of: ${SEARCHABLE.join(', ')}.`);
  }

  const params = parseSearchParams({
    engine: 'arxiv',
    q: input.query,
    title: input.title,
    author: input.author,
    category: input.category,
    id_list: input.id_list,
    sort_by: input.sort_by,
    page: input.page,
    num: input.num,
  });

  // The pagination helper builds absolute URLs from the caller's URL. MCP
  // has no request URL, so we pass a synthetic one and expose only page
  // numbers in the result, never these placeholder links.
  const result = await runArxivSearch(params, { requestUrl: 'mcp://arxiv/search' });

  return {
    text: renderResults(
      result.organic_results,
      `Found ${plural(result.search_information.total_results, 'matching arXiv paper')} ` +
        `(page ${result.search_information.page}, showing ${result.organic_results.length}).`,
    ),
    structured: {
      total_results: result.search_information.total_results,
      page: result.search_information.page,
      results_per_page: result.search_information.results_per_page,
      query_displayed: result.search_information.query_displayed,
      has_next_page: result.pagination.next_page !== null,
      source_url: result.search_metadata.source_url,
      results: result.organic_results,
    },
  };
}

/** Fetch one paper by ID. Thin wrapper over an `id_list` search. */
export async function getArxivPaper(arxivId: string) {
  const { structured } = await searchArxiv({ id_list: arxivId, num: 1 });
  const paper = structured.results[0];

  if (!paper) {
    return {
      text: `No arXiv paper found with ID "${arxivId}". IDs look like 1706.03762 or 1706.03762v7.`,
      structured: { found: false as const, arxiv_id: arxivId },
      isError: true,
    };
  }

  return {
    text: renderResults([paper], null),
    structured: { found: true as const, paper },
    isError: false,
  };
}
