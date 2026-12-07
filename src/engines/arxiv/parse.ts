import { XMLParser } from 'fast-xml-parser';
import type { OrganicResult, ParsedFeed } from './types';
import { upstreamError } from '../../lib/errors';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true, // arxiv:comment -> comment, opensearch:totalResults -> totalResults
  parseTagValue: false, // keep text as strings; we coerce counts ourselves
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
});

/** Always get an array, whether the parser returned one item, many, or none. */
function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

/** Collapse arXiv's hard-wrapped whitespace into single spaces. */
function clean(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim();
}

function toInt(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** `http://arxiv.org/abs/2612.07802v1` -> `2612.07802v1` */
function arxivId(idUrl: unknown): string {
  const s = typeof idUrl === 'string' ? idUrl : '';
  const m = s.match(/arxiv\.org\/abs\/(.+)$/i);
  return m?.[1] ?? s;
}

interface LinkNode {
  '@_href'?: string;
  '@_rel'?: string;
  '@_type'?: string;
  '@_title'?: string;
}

function pickLinks(links: LinkNode[], id: string): { link: string; pdf: string | null } {
  let abs: string | null = null;
  let pdf: string | null = null;
  for (const l of links) {
    const href = l['@_href'];
    if (!href) continue;
    if (l['@_type'] === 'application/pdf' || l['@_title'] === 'pdf') pdf = href;
    else if (l['@_rel'] === 'alternate') abs = href;
  }
  const link = abs ?? (id ? `https://arxiv.org/abs/${id}` : '');
  if (!pdf && id) pdf = `https://arxiv.org/pdf/${id}`;
  return { link, pdf };
}

interface CategoryNode {
  '@_term'?: string;
}

function mapEntry(entry: any, index: number): OrganicResult {
  const id = arxivId(entry.id);
  const { link, pdf } = pickLinks(toArray<LinkNode>(entry.link), id);
  const authors = toArray<{ name?: string }>(entry.author)
    .map((a) => clean(a?.name))
    .filter(Boolean);
  const categories = toArray<CategoryNode>(entry.category)
    .map((c) => c?.['@_term'])
    .filter((t): t is string => Boolean(t));
  const primary = (entry.primary_category as CategoryNode | undefined)?.['@_term'] ?? null;

  return {
    position: index + 1,
    arxiv_id: id,
    title: clean(entry.title),
    link,
    pdf_link: pdf,
    summary: clean(entry.summary),
    authors,
    published: typeof entry.published === 'string' ? entry.published : null,
    updated: typeof entry.updated === 'string' ? entry.updated : null,
    primary_category: primary,
    categories,
    comment: entry.comment ? clean(entry.comment) : null,
    doi: entry.doi ? clean(entry.doi) : null,
    journal_ref: entry.journal_ref ? clean(entry.journal_ref) : null,
  };
}

/** Parse an arXiv Atom feed into normalized, SearchAPI-shaped results. */
export function parseArxivFeed(xml: string): ParsedFeed {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch (err) {
    throw upstreamError(`Could not parse arXiv response: ${(err as Error).message}`);
  }
  const feed = doc?.feed;
  if (!feed) throw upstreamError('arXiv response had no <feed> element.');

  const entries = toArray<any>(feed.entry);
  return {
    total_results: toInt(feed.totalResults),
    start_index: toInt(feed.startIndex),
    items_per_page: toInt(feed.itemsPerPage),
    results: entries.map(mapEntry),
  };
}
