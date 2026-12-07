import { describe, it, expect } from 'vitest';
import {
  parseSearchParams,
  buildSearchQuery,
  buildUpstreamUrl,
} from '../src/engines/arxiv/params';
import { ApiError } from '../src/lib/errors';

describe('parseSearchParams', () => {
  it('applies defaults for page, num and sort_by', () => {
    const p = parseSearchParams({ engine: 'arxiv', q: 'graphene' });
    expect(p.page).toBe(1);
    expect(p.num).toBe(10);
    expect(p.sort_by).toBe('relevance');
  });

  it('coerces numeric strings and caps num at the maximum', () => {
    const p = parseSearchParams({ engine: 'arxiv', q: 'x', page: '3', num: '500' });
    expect(p.page).toBe(3);
    expect(p.num).toBe(100); // max
  });

  it('rejects a request with no searchable field', () => {
    expect(() => parseSearchParams({ engine: 'arxiv' })).toThrow(ApiError);
  });

  it('rejects an unknown sort_by', () => {
    expect(() =>
      parseSearchParams({ engine: 'arxiv', q: 'x', sort_by: 'citations' }),
    ).toThrow(ApiError);
  });
});

describe('buildSearchQuery', () => {
  it('maps q to all: and quotes phrases', () => {
    const p = parseSearchParams({ engine: 'arxiv', q: 'quantum computing' });
    expect(buildSearchQuery(p)).toBe('all:"quantum computing"');
  });

  it('ANDs multiple field filters together', () => {
    const p = parseSearchParams({
      engine: 'arxiv',
      author: 'Hinton',
      category: 'cs.LG',
    });
    expect(buildSearchQuery(p)).toBe('au:Hinton AND cat:cs.LG');
  });
});

describe('buildUpstreamUrl', () => {
  it('sets start from page/num and maps sort_by=date to submittedDate', () => {
    const p = parseSearchParams({
      engine: 'arxiv',
      q: 'llm',
      page: '2',
      num: '20',
      sort_by: 'date',
    });
    const url = new URL(buildUpstreamUrl(p));
    expect(url.searchParams.get('start')).toBe('20'); // (2-1)*20
    expect(url.searchParams.get('max_results')).toBe('20');
    expect(url.searchParams.get('sortBy')).toBe('submittedDate');
    expect(url.searchParams.get('sortOrder')).toBe('descending');
    expect(url.searchParams.get('search_query')).toBe('all:llm');
  });

  it('passes id_list straight through', () => {
    const p = parseSearchParams({ engine: 'arxiv', id_list: '2612.07802' });
    const url = new URL(buildUpstreamUrl(p));
    expect(url.searchParams.get('id_list')).toBe('2612.07802');
  });
});
