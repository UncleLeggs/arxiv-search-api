import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const xml = readFileSync(join(__dirname, 'fixtures', 'arxiv-multi.xml'), 'utf8');

let createMcpServer: typeof import('../src/mcp/server')['createMcpServer'];
let fetchStub: ReturnType<typeof vi.fn>;

/** Text of the first content block, which is what a model actually reads. */
function textOf(result: unknown): string {
  const content = (result as { content: Array<{ type: string; text: string }> }).content;
  return content[0]!.text;
}

/** A connected client/server pair over the SDK's in-memory transport. */
async function connect() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

beforeAll(async () => {
  process.env.MIN_UPSTREAM_INTERVAL_MS = '0';
  process.env.CACHE_TTL_MS = '0';
  createMcpServer = (await import('../src/mcp/server')).createMcpServer;
});

beforeEach(() => {
  fetchStub = vi.fn(async () => new Response(xml, { status: 200 }));
  vi.stubGlobal('fetch', fetchStub);
});

describe('MCP server', () => {
  it('completes a handshake and reports its identity', async () => {
    const client = await connect();

    expect(client.getServerVersion()).toMatchObject({ name: 'arxiv-search' });
  });

  it('advertises both tools as read-only', async () => {
    const { tools } = await (await connect()).listTools();
    const names = tools.map((t) => t.name).sort();

    expect(names).toEqual(['get_arxiv_paper', 'search_arxiv']);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it('exposes the search filters, none of them required', async () => {
    const { tools } = await (await connect()).listTools();
    const search = tools.find((t) => t.name === 'search_arxiv')!;

    expect(Object.keys(search.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(['query', 'title', 'author', 'category', 'id_list', 'sort_by', 'page', 'num']),
    );
    expect(search.inputSchema.required ?? []).toEqual([]);
  });

  it('requires arxiv_id on get_arxiv_paper', async () => {
    const { tools } = await (await connect()).listTools();
    const get = tools.find((t) => t.name === 'get_arxiv_paper')!;

    expect(get.inputSchema.required).toEqual(['arxiv_id']);
  });

  describe('search_arxiv', () => {
    it('returns readable text and structured content', async () => {
      const result = await (await connect()).callTool({
        name: 'search_arxiv',
        arguments: { query: 'superconductivity', num: 3 },
      });

      expect(result.isError).toBeFalsy();
      expect(textOf(result)).toContain('matching arXiv paper');
      expect(textOf(result)).toMatch(/arXiv:\s+\d+\.\d+/);
      expect(result.structuredContent).toMatchObject({
        page: 1,
        results_per_page: 3,
        query_displayed: 'superconductivity',
      });
    });

    it('passes the query through to arXiv as an all: field search', async () => {
      await (await connect()).callTool({
        name: 'search_arxiv',
        arguments: { query: 'quantum computing' },
      });

      // URLSearchParams encodes a space as '+', and decodeURIComponent does
      // not turn that back into a space — hence the explicit replace.
      const url = decodeURIComponent(String(fetchStub.mock.calls[0]![0])).replace(/\+/g, ' ');
      expect(url).toContain('all:"quantum computing"');
    });

    it('maps sort_by=date onto arXiv submittedDate', async () => {
      await (await connect()).callTool({
        name: 'search_arxiv',
        arguments: { category: 'cs.CL', sort_by: 'date' },
      });

      expect(String(fetchStub.mock.calls[0]![0])).toContain('sortBy=submittedDate');
    });

    // The tool's parameter is `query`; the REST API's is `q`. An error that
    // said "provide q" would send a model to invent a parameter the schema
    // does not have.
    it('names missing filters using the tool’s own vocabulary, not the REST API’s', async () => {
      const result = await (await connect()).callTool({ name: 'search_arxiv', arguments: {} });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('query');
      expect(textOf(result)).not.toMatch(/\bq\b/);
      expect(textOf(result)).not.toContain('(at:');
      expect(fetchStub).not.toHaveBeenCalled();
    });

    it('reports an upstream failure as a tool error the model can read', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));

      const result = await (await connect()).callTool({
        name: 'search_arxiv',
        arguments: { query: 'x' },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/arXiv responded with HTTP 503/);
    });

    // The SDK validates against the tool's own schema before our code runs.
    // Note the transport decides how that surfaces: over stdio it rejects,
    // over the in-memory transport it comes back as an error result. Assert
    // on the outcome rather than the mechanism.
    it('rejects an out-of-range num at the schema boundary, before calling arXiv', async () => {
      const result = await (await connect()).callTool({
        name: 'search_arxiv',
        arguments: { query: 'x', num: 5000 },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/validation|Too big/i);
      expect(textOf(result)).toContain('num');
      expect(fetchStub).not.toHaveBeenCalled();
    });
  });

  describe('get_arxiv_paper', () => {
    it('returns one paper without a search-results header', async () => {
      const result = await (await connect()).callTool({
        name: 'get_arxiv_paper',
        arguments: { arxiv_id: '1603.03851' },
      });

      expect(result.isError).toBeFalsy();
      expect(textOf(result)).not.toContain('matching arXiv paper');
      expect(textOf(result)).toContain('arXiv:');
      expect(result.structuredContent).toMatchObject({ found: true });
    });

    it('queries arXiv by id_list', async () => {
      await (await connect()).callTool({
        name: 'get_arxiv_paper',
        arguments: { arxiv_id: '1706.03762' },
      });

      expect(String(fetchStub.mock.calls[0]![0])).toContain('id_list=1706.03762');
    });

    it('reports a missing paper as a tool error, not a crash', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">' +
                '<opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">0</opensearch:totalResults>' +
                '</feed>',
              { status: 200 },
            ),
        ),
      );

      const result = await (await connect()).callTool({
        name: 'get_arxiv_paper',
        arguments: { arxiv_id: '0000.00000' },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('No arXiv paper found');
      expect(result.structuredContent).toMatchObject({ found: false });
    });
  });
});
