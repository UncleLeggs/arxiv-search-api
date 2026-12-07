/** One normalized arXiv paper, in SearchAPI's `organic_results` style. */
export interface OrganicResult {
  position: number;
  arxiv_id: string;
  title: string;
  link: string;
  pdf_link: string | null;
  summary: string;
  authors: string[];
  published: string | null;
  updated: string | null;
  primary_category: string | null;
  categories: string[];
  comment: string | null;
  doi: string | null;
  journal_ref: string | null;
}

/** Everything the parser pulls out of one Atom feed. */
export interface ParsedFeed {
  total_results: number;
  start_index: number;
  items_per_page: number;
  results: OrganicResult[];
}
