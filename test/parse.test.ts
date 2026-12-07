import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { parseArxivFeed } from '../src/engines/arxiv/parse';

const fixture = (name: string) =>
  readFileSync(join(__dirname, 'fixtures', name), 'utf8');

describe('parseArxivFeed', () => {
  it('parses the single-result electron feed', () => {
    const feed = parseArxivFeed(fixture('arxiv-electron.xml'));
    expect(feed.total_results).toBe(190000);
    expect(feed.items_per_page).toBe(1);
    expect(feed.results).toHaveLength(1);

    const r = feed.results[0]!;
    expect(r.position).toBe(1);
    expect(r.arxiv_id).toBe('cond-mat/0011267v1');
    expect(r.link).toBe('https://arxiv.org/abs/cond-mat/0011267v1');
    expect(r.pdf_link).toBe('https://arxiv.org/pdf/cond-mat/0011267v1');
    expect(r.title).toContain('electronic structure of cuprates');
    // whitespace must be collapsed, not hard-wrapped
    expect(r.summary).not.toMatch(/\n/);
    expect(r.summary.startsWith(' ')).toBe(false);
  });

  it('parses the cs.CL feed with categories and a primary category', () => {
    const feed = parseArxivFeed(fixture('arxiv-cs-cl.xml'));
    const r = feed.results[0]!;
    expect(r.primary_category).toBe('cs.AI');
    expect(r.categories).toEqual(['cs.AI', 'cs.CL', 'cs.IR']);
    expect(r.authors).toEqual(['Tengfei Shao']);
    expect(r.comment).toBe('30 pages, 6 figures, 5 tables');
    expect(r.published).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('parses a multi-author feed and keeps doi / journal_ref when present', () => {
    const feed = parseArxivFeed(fixture('arxiv-multi.xml'));
    expect(feed.results.length).toBeGreaterThan(1);
    // at least one result in this fixture carries a doi and a journal_ref
    expect(feed.results.some((r) => r.doi)).toBe(true);
    expect(feed.results.some((r) => r.journal_ref)).toBe(true);
    // authors always come back as a string[]
    for (const r of feed.results) {
      expect(Array.isArray(r.authors)).toBe(true);
      for (const a of r.authors) expect(typeof a).toBe('string');
    }
  });

  it('returns an empty result set for a feed with no entries', () => {
    const empty = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom"
            xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
        <opensearch:totalResults>0</opensearch:totalResults>
        <opensearch:startIndex>0</opensearch:startIndex>
        <opensearch:itemsPerPage>0</opensearch:itemsPerPage>
      </feed>`;
    const feed = parseArxivFeed(empty);
    expect(feed.total_results).toBe(0);
    expect(feed.results).toEqual([]);
  });
});
