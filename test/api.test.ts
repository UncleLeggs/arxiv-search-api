import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const xml = readFileSync(join(__dirname, 'fixtures', 'arxiv-multi.xml'), 'utf8');

let app: Express;
let fetchStub: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  // Make the limiter instant and import config fresh with these settings.
  process.env.MIN_UPSTREAM_INTERVAL_MS = '0';
  process.env.CACHE_TTL_MS = '0';
  delete process.env.DEMO_API_KEY;

  // Stub the arXiv upstream so the test is deterministic and offline.
  // A small delay keeps a flight open long enough for concurrent callers
  // to pile onto it, which is what the coalescing test needs.
  fetchStub = vi.fn(async () => {
    await new Promise((r) => setTimeout(r, 25));
    return new Response(xml, { status: 200 });
  });
  vi.stubGlobal('fetch', fetchStub);

  const mod = await import('../src/app');
  app = mod.createApp();
});

describe('GET /api/v1/search', () => {
  it('returns a SearchAPI-shaped envelope for a valid query', async () => {
    const res = await request(app).get(
      '/api/v1/search?engine=arxiv&q=superconductivity',
    );
    expect(res.status).toBe(200);

    const body = res.body;
    expect(body.search_metadata.status).toBe('Success');
    expect(body.search_metadata.id).toMatch(/^search_[0-9a-f]+$/);
    expect(body.search_metadata.source_url).toContain('export.arxiv.org');
    expect(body.search_parameters).toMatchObject({
      engine: 'arxiv',
      q: 'superconductivity',
      page: 1,
      num: 10,
    });
    expect(body.search_information.query_displayed).toBe('superconductivity');
    expect(Array.isArray(body.organic_results)).toBe(true);
    expect(body.organic_results.length).toBeGreaterThan(0);

    const first = body.organic_results[0];
    expect(first).toHaveProperty('arxiv_id');
    expect(first).toHaveProperty('pdf_link');
    expect(first).toHaveProperty('authors');
    expect(first.position).toBe(1);
  });

  it('exposes pagination with a next page when more results exist', async () => {
    const res = await request(app).get('/api/v1/search?engine=arxiv&q=x&num=1');
    expect(res.body.pagination.current).toBe(1);
    expect(res.body.pagination.next_page).toBe(2);
    expect(res.body.pagination.next).toContain('page=2');
    expect(res.body.pagination.previous_page).toBeNull();
  });

  it('400s on a missing/unknown engine', async () => {
    const res = await request(app).get('/api/v1/search?q=test');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/engine/i);
  });

  it('400s when no searchable field is given', async () => {
    const res = await request(app).get('/api/v1/search?engine=arxiv');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least one/i);
  });

  it('serves a self-describing root', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.body.engines).toContain('arxiv');
    expect(res.body.endpoint).toBe('/api/v1/search');
  });

  // CACHE_TTL_MS is 0 here, so the cache is off and request coalescing is
  // the only thing that can hold this to a single upstream call.
  it('coalesces concurrent identical queries into one upstream call', async () => {
    const before = fetchStub.mock.calls.length;

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(app).get('/api/v1/search?engine=arxiv&q=coalesce+me'),
      ),
    );

    expect(fetchStub.mock.calls.length - before).toBe(1);
    expect(responses.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(new Set(responses.map((r) => r.body.organic_results.length)).size).toBe(1);
  });

  it('still makes one upstream call per distinct query', async () => {
    const before = fetchStub.mock.calls.length;

    await Promise.all(
      ['alpha', 'beta', 'gamma'].map((q) =>
        request(app).get(`/api/v1/search?engine=arxiv&q=${q}+distinct`),
      ),
    );

    expect(fetchStub.mock.calls.length - before).toBe(3);
  });
});
